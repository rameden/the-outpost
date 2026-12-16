import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import { holdPort } from "../../tests/helpers/port.ts";
import { stubSettings } from "../../tests/helpers/chatgpt-plan.ts";
import type { PlanSelection, PlanStatus } from "../shared/chatgpt-plan.ts";

enterSandbox("chatgpt-routes");
const held = await holdPort();
process.env.CAMP_PORT = String(held.port);
const { listener } = await import("./router.ts");
const { chatgptRoutes } = await import("./chatgpt.routes.ts");
const { TOKEN } = await import("../services/outposts/key.service.ts");
const registrationRef = "profile-1";
const selection: PlanSelection = { registrationRef, provider: "chatgpt_plan", model: "gpt-6.3-astra" };
const profile = { registrationRef, label: "Test account", subject: "private-subject" };
const signedIn = {
  enabled: true, profiles: [profile], attempt: { state: "idle" }, revocationUnconfirmed: false,
  connection: { signedIn: true, profile, planPermission: "granted", astraListed: true, astraVerified: true, usage: "open", tested: [selection] },
} as const satisfies PlanStatus;
const calls: unknown[] = [];
let enabled = true;
let owner = true;
let unconfirmed = false;
let leftover: unknown[] = [registrationRef];
const ok = (body: unknown) => { calls.push(body); return { ok: true, value: signedIn } as const; };
const settings = stubSettings({
  status: async () => ({ ...signedIn, accessToken: "private-token" }),
  connect: async body => ok(body), cancel: async () => ok("cancel"), select: async body => ok(body),
  signout: async body => { calls.push(body); return { ok: true, value: { ...signedIn, revocationUnconfirmed: unconfirmed } }; },
  models: async body => {
    calls.push(body);
    return { ok: true, value: { registrationRef, models: [{ slug: selection.model, display_name: "Astra", visibility: "list", private: true }] } };
  },
  test: async body => {
    if (body.model === "broken") throw new Error("private-callback");
    return ok(body);
  },
});
let conflict = false;
const { PlanStoreConflict } = await import("../services/chatgpt/auth-store.service.ts");
const routes = chatgptRoutes(() => {
  if (conflict) throw new PlanStoreConflict("/home/me/new-store", "/home/me/old-store");
  return settings;
}, {
  enabled: () => enabled, isOwner: () => owner,
  usageLog: async () => [{ ...selection, runId: "r1", parentId: "r0", latencyMs: 20, terminal: "paused", prompt: "private-prompt",
    usage: { input_tokens: 4, output_tokens: 2, tool: "private-tool" }, errorCode: "subscription_sharing_usage_limit_exceeded", usd: 99 }],
  // Extra fields stand for account data a sign-out lease must never see.
  signOut: async () => ({ registrationRefs: leftover as string[], revocationUnconfirmed: false, label: "private-label", subject: "private-subject" }),
});
const server = http.createServer(listener(routes));
await new Promise<void>(resolve => server.listen(held.server, resolve));
after(() => { server.close(); server.closeAllConnections(); });
beforeEach(() => { owner = enabled = true; unconfirmed = conflict = false; leftover = [registrationRef]; calls.length = 0; });
async function call(path: string, body?: unknown, headers: Record<string, string> = {}, expected = 200): Promise<unknown> {
  const res = await fetch(`http://127.0.0.1:${held.port}/api/chatgpt-plan/${path}`, {
    method: body === undefined ? "GET" : "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, expected, path);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const text = await res.text();
  assert.doesNotMatch(text, /private|accessToken|subject|usd/);
  return JSON.parse(text);
}

test("all eight routes require the key, local origin and separate owner approval", async () => {
  assert.equal(routes.length, 8);
  assert.ok(routes.every(r => r.localOnly && !r.public && !r.keyInAddress));
  await call("status", undefined, { "x-camp-token": "" }, 401);
  await call("test", selection, { "x-forwarded-for": "203.0.113.9" }, 403);
  owner = false;
  await call("usage-log", undefined, {}, 403);
  await call("connect", {}, {}, 403);
  assert.deepEqual(calls, []);
});
test("disabled hides the profile, blocks calls and permits only explicit cleanup", async () => {
  enabled = false;
  const cleanup = (registrationRefs: string[], revocationUnconfirmed = false) => ({ enabled: false, signOut: { registrationRefs, revocationUnconfirmed } });
  assert.deepEqual(await call("status"), cleanup([registrationRef]));
  assert.deepEqual(await call("test", selection), { ok: false, issue: "disabled" });
  leftover = [];
  assert.deepEqual(await call("signout", { registrationRef }), { ok: true, value: cleanup([]) });
  assert.deepEqual(calls, [{ registrationRef }]);
  // An unconfirmed revocation in the sign-out's own answer survives the cleanup projection.
  unconfirmed = true;
  assert.deepEqual(await call("signout", { registrationRef }), { ok: true, value: cleanup([], true) });
  leftover = ["not a ref"];
  await call("status", undefined, {}, 503);
  owner = false;
  await call("status", undefined, {}, 403);
});
test("two store folders: only that refusal's message is passed on, as 409", async () => {
  conflict = true;
  const reply = await call("status", undefined, {}, 409) as { error: string };
  assert.match(reply.error, /\/home\/me\/new-store .*\/home\/me\/old-store .*rename/s);
  enabled = false;
  await call("signout", { registrationRef }, {}, 409);
  owner = false;
  await call("status", undefined, {}, 403);
});
test("only exact bodies are accepted, no policy overrides or metered slug", async () => {
  const bad: [string, unknown][] = [["cancel", []], ["cancel", { url: "x" }], ["connect", { registrationRef: "" }],
    ["select", {}], ["signout", { registrationRef: null }], ["models", { registrationRef, refresh: 1 }],
    ["test", { ...selection, provider: "openai" }], ["test", { ...selection, model: "openai:astra" }],
    ["test", { ...selection, allowPaidFallback: true }], ["status?code=no", undefined]];
  for (const [path, body] of bad) await call(path, body, {}, 400);
  assert.deepEqual(calls, []);
});
test("forwards each exact selection once and projects only wire fields", async () => {
  const status = await call("status");
  for (const [path, body] of [["connect", {}], ["connect", { registrationRef }], ["cancel", {}], ["select", { registrationRef }],
    ["test", selection], ["signout", { registrationRef }]] as const) assert.deepEqual(await call(path, body), { ok: true, value: status });
  assert.deepEqual(await call("models", { registrationRef, refresh: true }), { ok: true, value: { registrationRef,
    models: [{ slug: selection.model, display_name: "Astra", visibility: "list" }] } });
  assert.deepEqual(calls, [{}, { registrationRef }, "cancel", { registrationRef }, selection, { registrationRef }, { registrationRef, refresh: true }]);
});
test("does not forward thrown service diagnostics", async () => {
  await call("test", { ...selection, model: "broken" }, {}, 503);
});
test("usage log excludes prompts, tool contents and dollar amounts", async () => {
  assert.deepEqual(await call("usage-log"), { ok: true, value: [{ ...selection, runId: "r1", parentId: "r0", latencyMs: 20,
    usage: { input_tokens: 4, output_tokens: 2 }, terminal: "paused", errorCode: "subscription_sharing_usage_limit_exceeded" }] });
});
