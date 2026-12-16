import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fakeAuthorization, fixturePolicy as policy } from "../../tests/helpers/chatgpt-plan.js";
import type { PlanAuthorization, PlanHttp, PlanTurn } from "../services/chatgpt/contracts.js";
import { allowPlanDispatch, restorePolicy, snapshotPolicy } from "../services/chatgpt/policy.service.js";
import { createChatGPTPlan } from "./chatgpt-plan.provider.js";

const { registrationRef: ref, model, provider } = policy;
const selection = { provider, registrationRef: ref, model };
const list = { registrationRef: ref, refresh: false };
const astra = { slug: model, display_name: "Astra", visibility: "list" };
const other = { ...astra, slug: "other", display_name: "Other" };
const listing = () => Response.json({ models: [other, { ...astra, visibility: "hide" }, astra] });
const message = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
const delta = (text: string) => ({ type: "response.output_text.delta", delta: text });
const completed = (...output: unknown[]) => ({ type: "response.completed", response: { status: "completed", output } });
const sse = (...frames: unknown[]) => new Response(frames.map(f => `data: ${JSON.stringify(f)}\r\n\r\n`).join(""), {
  headers: { "Content-Type": "text/event-stream", "x-request-id": "req_fixture" },
});
const verified = () => sse(delta("OUTPOST_"), delta("OK"), completed(message("OUTPOST_OK")));
const call = (id: string) => ({ type: "function_call", id, call_id: `call_${id}`, name: "read", arguments: JSON.stringify({ path: id }), namespace: "outpost" });
const add = (id: string) => ({ type: "response.output_item.added", item: { ...call(id), arguments: "" } });
const args = (id: string, delta: string) => ({ type: "response.function_call_arguments.delta", item_id: id, delta });
const failed = (code: string) => ({ type: "response.failed", response: { error: { code: `subscription_sharing_${code}`, message: "private" } } });
const tool = { namespace: "outpost", name: "read", description: "Read fixture", parameters: {
  type: "object", required: ["path"], properties: { path: { type: "string" } }, additionalProperties: false,
} } as const;

beforeEach(t => {
  const env = { CAMP_CHATGPT_PLAN: "1", OPENAI_API_KEY: "sk-paid-sentinel", OPENAI_BASE_URL: "https://invalid.example",
    OPENAI_PROJECT_ID: "paid", OPENAI_ORG_ID: "paid" };
  for (const [key, value] of Object.entries(env)) {
    const prior = process.env[key];
    process.env[key] = value;
    if ("after" in t) t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
  }
});

function fixture(overrides: Partial<Parameters<typeof createChatGPTPlan>[0]> = {}) {
  const replies: Response[] = [];
  const requests: Parameters<PlanHttp>[1][] = [];
  const credentials: string[] = [];
  const partial: string[] = [];
  const live: string[] = [];
  const paused: string[] = [];
  const state = { epoch: 1, token: "synthetic-plan-only", eligible: true, permitted: true };
  const controller = new AbortController();
  const authorization: PlanAuthorization = {
    withBearer: (ref, signal, dispatch) => fakeAuthorization().withBearer(ref, signal,
      bearer => dispatch({ ...bearer, epoch: state.epoch, accessToken: state.token })),
    pause: async id => { paused.push(id); },
  };
  const plan = createChatGPTPlan({
    refresh401: "withBearer", eligible: () => state.eligible, preflight: () => state.permitted, onPartial: (_, text) => partial.push(text), authorization,
    registrations: { session: async registrationRef => ({ registration: { registrationRef, label: "local", issuer: "issuer", subject: "sub", clientId: "id" },
      state: "connected", epoch: state.epoch }) },
    accountStatus: async () => ({ enabled: true, revocationUnconfirmed: false, profiles: [], attempt: { state: "idle" }, connection: {
      signedIn: true, profile: { registrationRef: ref, label: "local" }, planPermission: "granted", usage: "open", tested: [], astraListed: "unknown", astraVerified: false,
    } }),
    http: async (bearer, request) => {
      credentials.push(`${bearer.source}:${bearer.registrationRef}:${bearer.accessToken}`);
      requests.push(request);
      return replies.shift() ?? Response.error();
    }, ...overrides,
  });
  const turn: PlanTurn = { policy, instructions: "Developer instructions", tools: [tool], input: [{ kind: "message", role: "user", content: "read" }],
    signal: controller.signal, onDelta: text => live.push(text) };
  async function ready() {
    replies.push(listing(), verified());
    assert.equal((await plan.discovery.models(list)).ok, true);
    assert.equal((await plan.discovery.test(selection)).ok, true);
  }
  return { ...plan, replies, requests, credentials, live, partial, paused, state, turn, controller, ready };
}

test("deep frozen snapshots and actual destination guard reject paid, principal, source and epoch mismatches", () => {
  const saved = snapshotPolicy(selection);
  assert.ok(saved && Object.isFrozen(saved) && Object.isFrozen(saved.allowedProviders));
  assert.deepEqual(restorePolicy(JSON.parse(JSON.stringify(saved))), policy);
  assert.equal(snapshotPolicy({ ...selection, token: "secret" }), null);
  assert.equal(restorePolicy({ ...policy, allowPaidFallback: true }), null);
  assert.equal(restorePolicy({ ...policy, allowedProviders: [provider, "openai"] }), null);
  const target = { ...selection, source: provider, credential: "oauth", epoch: 1, sessionEpoch: 1 };
  assert.ok(allowPlanDispatch(saved, target));
  for (const override of [{ provider: "openai" }, { provider: "claude-code" }, { model: "auto" }, { credential: "api-key" },
    { registrationRef: "switched" }, { source: "platform" }, { epoch: 2 }]) assert.ok(!allowPlanDispatch(saved, { ...target, ...override }));
});

test("default off, ineligible, absent credentials and switched principals produce zero HTTP", async () => {
  const f = fixture();
  delete process.env.CAMP_CHATGPT_PLAN;
  assert.deepEqual(await f.status(), { enabled: false });
  assert.deepEqual(await f.discovery.models(list), { ok: false, issue: "disabled" });
  process.env.CAMP_CHATGPT_PLAN = "true";
  assert.equal((await f.transport.respond(f.turn)).ok, false);
  process.env.CAMP_CHATGPT_PLAN = "1";
  f.state.eligible = false;
  assert.equal((await f.discovery.test(selection)).ok, false);
  f.state.eligible = true;
  for (const token of ["", "  ", "bad\nheader"]) {
    f.state.token = token;
    assert.deepEqual(await f.discovery.models(list), { ok: false, issue: "identity" });
  }
  assert.equal(f.requests.length, 0);
  const g = fixture({ authorization: fakeAuthorization() });
  await g.ready();
  g.state.epoch++;
  assert.equal((await g.discovery.models(list)).ok, false);
  assert.equal(g.requests.length, 2);
});

test("intercept fetch: each list, test and run is OAuth only, fixed origin, no paid provider or inherited settings", async t => {
  const replies = [listing(), verified(), sse(completed(message("ok")))];
  const sent: Request[] = [];
  const paid = t.mock.fn(() => assert.fail("paid provider invoked"));
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    sent.push(request);
    if (request.headers.get("Authorization") === `Bearer ${process.env.OPENAI_API_KEY}`) return paid();
    return replies.shift() ?? Response.error();
  });
  const f = fixture({ http: undefined });
  assert.equal(f.id, provider);
  await f.discovery.models(list);
  assert.equal((await f.transport.respond(f.turn)).ok, false);
  assert.equal(sent.length, 1);
  assert.equal((await f.discovery.test(selection)).ok, true);
  const extra = { ...f.turn, previous_response_id: "old", metadata: {}, conversation: "x", service_tier: "fast", max_output_tokens: 1, background: true, temperature: 1 };
  assert.equal((await f.transport.respond(extra)).ok, true);
  assert.equal(paid.mock.callCount(), 0);
  assert.equal(sent.length, 3);
  for (const [i, request] of sent.entries()) {
    assert.equal(request.url, `https://api.openai.com/v1/${i ? "responses" : "models"}`);
    assert.equal(request.method, i ? "POST" : "GET");
    assert.equal(request.redirect, "error");
    assert.equal(request.credentials, "omit");
    assert.deepEqual(Object.fromEntries(request.headers), { authorization: "Bearer synthetic-plan-only", ...(i && { "content-type": "application/json" }) });
  }
  assert.deepEqual(await sent[1].json(), { model, input: [{ role: "user", content: "Reply with exactly OUTPOST_OK" }], store: false, stream: true });
  assert.deepEqual(await sent[2].json(), { model, input: [{ role: "user", content: "read" }], instructions: f.turn.instructions, stream: true, store: false,
    include: ["reasoning.encrypted_content"], tools: [{ type: "namespace", name: "outpost", tools: [{ type: "function", name: "read", description: tool.description, parameters: tool.parameters, strict: false }] }] });
});

test("discovery filters, preserves order, caches by epoch and invalidates evidence on changed listing and switch", async () => {
  const f = fixture();
  await f.ready();
  assert.deepEqual(await f.discovery.models(list), { ok: true, value: { registrationRef: ref, models: [other, astra] } });
  assert.equal(f.requests.length, 2);
  const status = await f.status();
  assert.ok(status.enabled && status.connection.signedIn && status.connection.astraVerified);
  assert.deepEqual(status.connection.tested, [selection]);
  f.replies.push(Response.json({ models: [other] }));
  await f.discovery.models({ ...list, refresh: true });
  const missing = await f.status();
  assert.ok(missing.enabled && missing.connection.signedIn && missing.connection.planPermission === "granted");
  assert.equal(missing.connection.astraListed, false);
  assert.equal(missing.connection.astraVerified, false);
  assert.deepEqual(await f.discovery.test(selection), { ok: false, issue: "unsupported" });
  assert.equal(f.requests.length, 3);
  f.state.epoch++;
  await f.ready();
  f.invalidate(ref);
  assert.equal((await f.transport.respond(f.turn)).ok, false);
  assert.equal(f.requests.length, 5);
});

test("listed Astra denied, wrong text or unavailable does not verify; probe never silently retries", async () => {
  const f = fixture();
  f.replies.push(listing(), Response.json({ error: { code: "subscription_sharing_user_not_eligible" } }, { status: 403 }),
    sse(completed(message("OUTPOST_OK!"))), Response.json({ error: { code: "subscription_sharing_user_unavailable" } }, { status: 503 }));
  await f.discovery.models(list);
  for (const issue of ["ineligible", "invalid_response", "unavailable"]) {
    assert.deepEqual(await f.discovery.test(selection), { ok: false, issue });
    const status = await f.status();
    assert.ok(status.enabled && status.connection.signedIn && status.connection.planPermission === "granted" && status.connection.astraListed);
    assert.equal(status.connection.astraVerified, false);
    assert.deepEqual(status.connection.tested, []);
    assert.equal((await f.transport.respond(f.turn)).ok, false);
  }
  assert.equal(f.requests.length, 4);
});

test("interleaved calls commit only at completion; ordered opaque reasoning and paired results replay on the next step", async () => {
  const f = fixture();
  await f.ready();
  const reasoning = { id: "rs_1", type: "reasoning", summary: [], encrypted_content: "opaque" };
  const output = [reasoning, call("a"), call("b")];
  f.replies.push(sse(add("a"), add("b"), args("a", '{"path":'), args("b", call("b").arguments), args("a", '"a"}'), completed(...output)),
    sse(delta("done"), completed(message("done"))));
  const first = await f.transport.respond(f.turn);
  assert.ok(first.ok);
  assert.deepEqual(first.value.output, output);
  assert.deepEqual(first.value.calls.map(c => c.call_id), ["call_a", "call_b"]);
  const history = [...f.turn.input, ...first.value.output.map(item => ({ kind: "output", item } as const))];
  assert.equal((await f.transport.respond({ ...f.turn, input: history })).ok, false);
  const results = first.value.calls.map(c => ({ kind: "function_call_output", call_id: c.call_id, output: "fixture" } as const));
  const next = await f.transport.respond({ ...f.turn, input: [...history, ...results] });
  assert.ok(next.ok && next.value.calls.length === 0 && next.value.text === "done");
  const request = f.requests[3];
  assert.ok(request.method === "POST");
  assert.deepEqual(JSON.parse(request.body).input, [{ role: "user", content: "read" }, ...output, ...results.map(({ kind, ...r }) => ({ type: kind, ...r }))]);
  assert.deepEqual(f.credentials, Array(4).fill(`${provider}:${ref}:synthetic-plan-only`));
});

test("delta then usage limit pauses registration without retry, success or execution", async t => {
  const f = fixture();
  await f.ready();
  const execute = t.mock.fn(() => assert.fail("uncommitted tool executed"));
  f.replies.push(sse(delta("partial"), add("a"), args("a", call("a").arguments), failed("usage_limit_exceeded"), completed(call("a"))));
  const result = await f.transport.respond(f.turn);
  if (result.ok) result.value.calls.forEach(execute);
  assert.equal(execute.mock.callCount(), 0);
  assert.deepEqual(result, { ok: false, error: { shape: "response.failed", code: "subscription_sharing_usage_limit_exceeded", issue: "usage_limit",
    action: "pause_registration", requestId: "req_fixture" } });
  assert.deepEqual(f.paused, [ref]);
  assert.deepEqual(f.partial, ["partial"]);
  assert.deepEqual(f.live, ["partial"]);
  assert.equal(f.requests.length, 3);
});

test("abort, EOF, incomplete, unavailable, damaged SSE, mismatched arguments and invalid schemas discard calls", async () => {
  const f = fixture();
  await f.ready();
  f.replies.push(sse(delta("x")), sse(delta("x"), { type: "response.incomplete" }), sse(delta("x"), failed("usage_unavailable")),
    new Response(`data: ${JSON.stringify(delta("x"))}\n\ndata: {\n\n`), sse(delta("x"), add("a"), args("a", "{}"), completed(message("x"), call("a"))),
    sse(delta("x"), completed(message("x"), { ...call("a"), arguments: "{}" })), sse(delta("x"), completed(message("x"), call("a"))));
  for (const issue of ["interrupted", "interrupted", "unavailable", "invalid_response", "invalid_response", "invalid_response", "cancelled"]) {
    const result = await f.transport.respond({ ...f.turn, onDelta: () => { if (issue === "cancelled") f.controller.abort(); } });
    assert.ok(!result.ok && result.error.issue === issue && result.error.action === "pause_run" && !("value" in result));
  }
  assert.deepEqual(f.partial, Array(7).fill("x"));
  assert.equal(f.requests.length, 9);
});

test("invalidating during a probe prevents late verification", async () => {
  const f = fixture({ http: async (_, request) => {
    if (request.method === "GET") return listing();
    f.invalidate(ref);
    return verified();
  } });
  await f.discovery.models(list);
  assert.deepEqual(await f.discovery.test(selection), { ok: false, issue: "cancelled" });
  assert.equal((await f.transport.respond(f.turn)).ok, false);
});

test("verified runs recheck bearer and preflight, refuse unsupported tools, reject malformed calls", async () => {
  const f = fixture();
  await f.ready();
  f.state.token = "";
  assert.equal((await f.transport.respond(f.turn)).ok, false);
  f.state.token = "synthetic-plan-only";
  f.state.permitted = false;
  assert.equal((await f.transport.respond(f.turn)).ok, false);
  f.state.permitted = true;
  const hosted = { ...tool, type: "file_search" };
  assert.equal((await f.transport.respond({ ...f.turn, tools: [hosted] })).ok, false);
  assert.equal(f.requests.length, 2);
  f.replies.push(sse(add("a"), { type: "response.function_call_arguments.done", item_id: "a", arguments: call("a").arguments },
    args("a", ""), completed(call("a"))), sse(completed(call("a"), { ...call("b"), id: "a" })));
  for (let i = 0; i < 2; i++) {
    const result = await f.transport.respond(f.turn);
    assert.ok(!result.ok && result.error.issue === "invalid_response");
  }
});

test("401 refresh limited to one before streaming; only bounded structured unavailability retries", async () => {
  let rotations = 0;
  const f = fixture({ refresh401: async () => { f.state.token = "rotated"; rotations++; return true; } });
  const reject = () => Response.json({}, { status: 401 });
  const busy = () => Response.json({ error: { code: "subscription_sharing_user_unavailable" } }, { status: 503 });
  f.replies.push(reject(), reject(), busy(), busy(), busy());
  assert.deepEqual(await f.discovery.models(list), { ok: false, issue: "identity" });
  assert.equal(rotations, 1);
  assert.deepEqual(await f.discovery.models(list), { ok: false, issue: "unavailable" });
  assert.deepEqual(f.credentials, [`${provider}:${ref}:synthetic-plan-only`, ...Array(4).fill(`${provider}:${ref}:rotated`)]);
});
