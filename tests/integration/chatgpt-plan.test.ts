import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fixture } from "../helpers/plan-issuer.js";
import { planRuntime } from "../../src/services/chatgpt/runtime.service.js";
import type { PlanHttp } from "../../src/services/chatgpt/contracts.js";
import { planJournal } from "../../src/services/run/oplog.service.js";
import { preflight, reconcilePlanCall } from "../../src/services/run/plan-agent.service.js";
import { rl } from "../../src/services/run/terminal.service.js";
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

const model = "gpt-6.3-astra";
const completed = (...output: unknown[]) => ({ type: "response.completed", response: { status: "completed", output } });
const sse = (...frames: unknown[]) => new Response(frames.map(f => `data: ${JSON.stringify(f)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });
const text = (answer: string) => sse(completed({ type: "message", role: "assistant", content: [{ type: "output_text", text: answer }] }));

test("Navigator · signed login, intercepted Astra, approved read once, restart + follow-up, limit freezes children", async t => {
  process.env.CAMP_CHATGPT_PLAN = "1";
  process.env.OPENAI_API_KEY = "sk-test-sentinel";
  const f = fixture(t);
  const ref = await f.login();
  const target = { provider: "chatgpt_plan" as const, model, registrationRef: ref };
  const path = `pilot-${randomUUID()}.txt`;
  const name = `Project-${randomUUID()}`;
  writeFileSync(path, name, { flag: "wx" });
  t.after(() => unlinkSync(path));
  const frames: Response[] = [text("OUTPOST_OK")];
  const requests: string[] = [], sources: string[] = [];
  const paid = t.mock.method(globalThis, "fetch", () => { throw new Error("unexpected network"); });
  const http: PlanHttp = async (bearer, request) => {
    sources.push(`${bearer.source}:${bearer.registrationRef}:${bearer.accessToken}`);
    if (request.method === "GET") return Response.json({ models: [{ slug: model, display_name: "Astra", visibility: "list" }] });
    requests.push(String(request.body));
    return frames.shift() ?? Response.error();
  };
  const open = () => planRuntime(() => true, f.owner, f.owner, http);
  let app = open();
  assert.deepEqual((await app.settings.test(target)).ok, true);
  const call = { type: "function_call", namespace: "outpost", name: "read_file", call_id: "call_1", id: "fc_1", arguments: JSON.stringify({ path }) };
  const reasoning = { type: "reasoning", id: "rs_1", encrypted_content: "opaque", summary: [] };
  frames.push(sse({ type: "response.output_item.added", item: { ...call, arguments: "" } },
    { type: "response.function_call_arguments.delta", item_id: call.id, delta: call.arguments }, completed(reasoning, call)), text(name));
  const first = app.queue.start(target, "Read the project name", path);
  await app.queue.idle();
  const record = app.queue.recent(ref)[0];
  assert.equal(record.state, "completed", String(record.issue));
  assert.equal(record.text, name);
  assert.ok(!requests[1].includes(name));
  const items = JSON.parse(requests[2]).input;
  assert.deepEqual(items.slice(1, 3), [reasoning, call]);
  assert.equal(items[3].call_id, call.call_id);
  assert.equal(items[3].type, "function_call_output");
  assert.ok(items[3].output.includes(name));
  f.restart(); app = open();
  const restored = await app.settings.status();
  assert.ok(restored.enabled && restored.connection.astraVerified);
  assert.equal(requests.length, 3);
  frames.push(text(name));
  app.queue.start(target, "Which project?", undefined, [], first);
  await app.queue.idle();
  assert.equal(app.queue.recent(ref)[0].text, name);
  assert.ok(requests[3].includes(name));
  assert.equal(f.owner.db.prepare("SELECT COUNT(*) n FROM plan_ops WHERE state='done'").get()?.n, 1);
  t.diagnostic("OAuth -> listing -> explicit test -> Navigator -> [reasoning, outpost.read_file(call_1)] -> journal done -> function_call_output(call_1) -> completed -> reopen -> completed; one operation");
  frames.push(sse({ type: "response.output_text.delta", delta: "partial" }, { type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } }));
  const parent = app.queue.start(target, "Limit");
  app.queue.start(target, "queued", undefined, [], parent, "child");
  await app.queue.idle();
  assert.equal(app.queue.recent(ref).filter(x => x.issue === "usage_limit").length, 2);
  assert.equal(app.queue.recent(ref).find(x => x.id === parent)?.text, "partial");
  assert.equal(requests.length, 5);
  assert.equal(paid.mock.callCount(), 0);
  assert.deepEqual([...new Set(sources)], [`chatgpt_plan:${ref}:synthetic-access`]);
  t.diagnostic("response.output_text.delta -> response.failed(usage_limit_exceeded) -> partial checkpoint -> registration paused; child HTTP=0, paid HTTP=0");
});

test("hosted and media capabilities fail before dispatch", () => {
  for (const tool of ["mcp", "file_search", "computer_use", "code_interpreter", "image_generation", "audio", "video"]) assert.throws(() => preflight([tool]), /No request sent/);
});

test("Resume re-reads an approved file if a crash left its operation started", async t => {
  process.env.CAMP_CHATGPT_PLAN = "1";
  const f = fixture(t);
  const ref = await f.login();
  const target = { provider: "chatgpt_plan" as const, model, registrationRef: ref };
  const path = `resume-${randomUUID()}.txt`;
  writeFileSync(path, "before crash", { flag: "wx" });
  t.after(() => unlinkSync(path));
  const call = { type: "function_call", namespace: "outpost", name: "read_file", call_id: "call_1", id: "fc_1", arguments: JSON.stringify({ path }) };
  const frames = [text("OUTPOST_OK"), sse(completed(call)), text("continued")];
  const requests: string[] = [];
  const open = () => planRuntime(() => true, f.owner, f.owner, async (_, request) => {
    if (request.method === "GET") return Response.json({ models: [{ slug: model, display_name: "Astra", visibility: "list" }] });
    requests.push(String(request.body));
    return frames.shift() ?? Response.error();
  });
  let app = open();
  assert.ok((await app.settings.test(target)).ok);
  // Lose the result after the durable 'started' insert. The temporary trigger dies on restart.
  f.owner.db.exec(`CREATE TEMP TRIGGER crash BEFORE UPDATE ON plan_ops BEGIN SELECT RAISE(ABORT, 'crash'); END`);
  const id = app.queue.start(target, "Read the file", path);
  await app.queue.idle();
  assert.equal(f.owner.db.prepare("SELECT state FROM plan_ops WHERE thread=? AND call=?").get(id, call.call_id)?.state, "started");
  f.restart(); app = open();
  assert.equal(app.queue.recent(ref)[0].issue, "interrupted");
  assert.equal(requests.length, 2);
  writeFileSync(path, "after restart");
  await app.resume(id, ref);
  await app.queue.idle();
  const record = app.queue.recent(ref)[0];
  assert.equal(record.state, "completed", String(record.issue));
  assert.equal(record.text, "continued");
  const op = f.owner.db.prepare("SELECT state, result FROM plan_ops WHERE thread=? AND call=?").get(id, call.call_id);
  assert.equal(op?.state, "done");
  assert.match(String(op?.result), /after restart/);
  assert.deepEqual(JSON.parse(requests[2]).input.at(-1), { type: "function_call_output", call_id: call.call_id, output: op?.result });
});

test("crash after side effect reconciles; replay never repeats; altered arguments refused", async t => {
  const f = fixture(t);
  const op = planJournal(f.owner.db);
  let executions = 0;
  const write = async () => {
    assert.equal(f.owner.db.prepare("SELECT state FROM plan_ops").get()?.state, "started");
    executions++; throw new Error("crash");
  };
  const attempt = (done: boolean, arg = 1) => op("a", "1", "write_file", arg, true, write,
    async () => done ? { state: "done", result: "saved" } : reconcilePlanCall("write_file", write));
  await assert.rejects(attempt(false), /crash/);
  await assert.rejects(attempt(false), /Uncertain/);
  assert.equal(await attempt(true), "saved");
  assert.equal(await attempt(false), "saved");
  await assert.rejects(attempt(false, 2));
  assert.equal(executions, 1);
});


test("pinned parent, scheduled task, helpers, children, retry and explicit resume use OAuth only", async t => {
  process.env.CAMP_CHATGPT_PLAN = "1";
  process.env.OPENAI_API_KEY = "sk-test-sentinel";
  const f = fixture(t);
  const ref = await f.login();
  const target = { provider: "chatgpt_plan" as const, model, registrationRef: ref };
  const paid = t.mock.method(globalThis, "fetch", () => { throw new Error("unexpected network"); });
  const seen: string[] = [];
  const replies = [text("OUTPOST_OK"), Response.json({}, { status: 401 }), text("success"),
    Response.json({ error: { code: "subscription_sharing_usage_unavailable" } }, { status: 503 }), text("retry"),
    text("summary"), text("title"), text("scheduled"), sse({ type: "response.output_text.delta", delta: "partial" }), text("resumed")];
  const app = planRuntime(() => true, f.owner, f.owner, async (b, req) => {
    seen.push(`${b.source}:${b.registrationRef}:${b.accessToken}`);
    if (req.method === "GET") return Response.json({ models: [{ slug: model, display_name: "Astra", visibility: "list" }] });
    return replies.shift() ?? Response.error();
  });
  assert.ok((await app.settings.test(target)).ok);
  const original = { ...target };
  const parent = app.queue.start(target, "root");
  target.model = "changed";
  assert.throws(() => app.queue.start(target, "substitute", undefined, [], parent, "child"));
  for (const job of ["child", "summary", "title", "scheduled"] as const) app.queue.start(original, job, undefined, [], parent, job);
  const interrupted = app.queue.start(original, "pause");
  await app.queue.idle();
  assert.equal(app.queue.recent(ref).filter(x => x.state === "completed").length, 5);
  assert.equal(app.queue.recent(ref).find(x => x.id === interrupted)?.state, "paused");
  await app.resume(interrupted, ref);
  await app.queue.idle();
  assert.equal(app.queue.recent(ref).find(x => x.id === interrupted)?.text, "resumed");
  const stop = app.queue.start(original, "stop");
  const child = app.queue.start(original, "child", undefined, [], stop, "child");
  app.queue.start(original, "descendant", undefined, [], child, "child");
  app.queue.cancel(stop);
  await app.queue.idle();
  assert.equal(app.queue.recent(ref).filter(x => x.issue === "cancelled").length, 3);
  assert.equal(seen.length, 11);
  assert.ok(seen.every((x, i) => x === `chatgpt_plan:${ref}:${i < 3 ? "synthetic-access" : "fresh-access"}`));
  assert.equal(paid.mock.callCount(), 0);
});

test("denied local function does not execute or enter the journal", async t => {
  const f = fixture(t);
  let executed = false;
  await assert.rejects(planJournal(f.owner.db)("run", "call", "read_file", {}, false,
    async () => { executed = true; return "bad"; }, async () => ({ state: "unknown" })));
  assert.equal(executed, false);
  assert.equal(f.owner.db.prepare("SELECT count(*) n FROM plan_ops").get()?.n, 0);
});

test("flag off leaves legacy API provider and Claude key paths independent", async t => {
  // Keys saved in camp/providers.json win over the environment: run in an empty camp of its own.
  const home = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), "outpost-plan-keys-"));
  mkdirSync(join(dir, "camp"));
  process.chdir(dir);
  t.after(() => { process.chdir(home); rmSync(dir, { recursive: true, force: true }); });
  const { providerKey, anthropicKey } = await import("../../src/providers/providers.provider.js");
  const { withPlan } = await import("../../src/services/chatgpt/scope.service.js");
  const { snapshotPolicy } = await import("../../src/services/chatgpt/policy.service.js");
  process.env.CAMP_CHATGPT_PLAN = "0";
  process.env.OPENAI_API_KEY = "sk-test-sentinel";
  process.env.ANTHROPIC_API_KEY = "claude-test-sentinel";
  const policy = snapshotPolicy({ provider: "chatgpt_plan", model, registrationRef: "mock" });
  assert.equal(providerKey("openai"), "sk-test-sentinel");
  assert.equal(anthropicKey(), "claude-test-sentinel");
  assert.throws(() => withPlan(policy, new AbortController().signal, () => {}));
  process.env.CAMP_CHATGPT_PLAN = "1";
  withPlan(policy, new AbortController().signal, () => {
    assert.throws(() => providerKey("openai"), /Paused/);
    assert.throws(() => anthropicKey(), /Paused/);
  });
});


test("declined consent, unlisted slug and sign-out cannot reach inference", async t => {
  process.env.CAMP_CHATGPT_PLAN = "1";
  const f = fixture(t);
  const { callback } = await f.start();
  callback.searchParams.delete("code");
  callback.searchParams.set("error", "access_denied");
  await fetch(callback);
  assert.equal((await f.done()).connection.signedIn, false);
  const seen: string[] = [];
  const app = planRuntime(() => true, f.owner, f.owner, async (_, req) => {
    seen.push(req.method);
    return Response.json({ models: [{ slug: "another", display_name: "Other", visibility: "list" }] });
  });
  const target = { provider: "chatgpt_plan" as const, model, registrationRef: "missing" };
  assert.equal((await app.settings.test(target)).ok, false);
  assert.deepEqual(seen, []);
  target.registrationRef = await f.login();
  assert.equal((await app.settings.test(target)).ok, false);
  assert.ok((await app.settings.signout({ registrationRef: target.registrationRef })).ok);
  app.queue.start(target, "signed out");
  await app.queue.idle();
  assert.deepEqual(seen, ["GET"]);
});

test("legacy send cannot silently discard a provider-shaped model or selection", async () => {
  const { SENT, sendMessage } = await import("../../src/services/run/send.service.js");
  const { fields } = await import("../../src/utils/body.js");
  for (const input of [{ model: { provider: "chatgpt_plan" } }, { provider: "chatgpt_plan" }, { registrationRef: "test" }, { model: "chatgpt_plan:astra" }]) {
    const answer = await sendMessage(fields(SENT)(input));
    assert.match(JSON.stringify(answer.body), /No request sent/);
    assert.equal(answer.status, 400);
  }
});
