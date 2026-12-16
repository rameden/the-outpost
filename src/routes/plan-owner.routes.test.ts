import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, renameSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { standInKeychain } from "../../tests/helpers/keychain.ts";
import { holdPort } from "../../tests/helpers/port.ts";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

const sandbox = enterSandbox("plan-owner");
const held = await holdPort();
process.env.CAMP_PORT = String(held.port);
delete process.env.CAMP_LAN;
delete process.env.CAMP_PROXY_NAMES;
const { listener } = await import("./router.ts");
const { createPlanRoutes } = await import("./plan-owner.routes.ts");
const { TOKEN } = await import("../services/outposts/key.service.ts");
const { openPlanStores, planStorePaths } = await import("../services/chatgpt/auth-store.service.ts");
const { ACCESS } = await import("../services/outposts/here.service.ts");
const { createPlanAuth } = await import("../services/chatgpt/auth.service.ts");
const { issuer } = await import("../services/chatgpt/auth-oauth.service.ts");
const { planRuntime } = await import("../services/chatgpt/runtime.service.ts");
const { rl } = await import("../tools/tools.tool.ts");
const server = http.createServer();
await new Promise<void>(resolve => server.listen(held.server, resolve));
after(() => { server.close(); server.closeAllConnections(); rl.close(); });

// Keep real routes, runtime and SQLite stores. Only the desktop, keychain and issuer are stand-ins.
function mount(t: TestContext, confirm = async () => {}, revokeStatus = 200) {
  const home = mkdtempSync(join(sandbox, "home-"));
  process.env.HOME = home;
  process.env.CAMP_CHATGPT_PLAN = "1";
  delete process.env.SSH_CONNECTION;
  const prompts: string[] = [], revoked: string[] = [];
  const keyring = standInKeychain();
  const open = () => openPlanStores(undefined, keyring);
  const { planRoutes, closePlan } = createPlanRoutes(async message => {
    prompts.push(message);
    await confirm();
  }, eligible => {
    const stores = open();
    const auth = createPlanAuth({ ...stores, http: async (url, init) => {
      if (url === `${issuer}/.well-known/openid-configuration`) return Response.json({ issuer, revocation_endpoint: `${issuer}/revoke` });
      assert.equal(url, `${issuer}/revoke`);
      revoked.push(String(init.body));
      return new Response(null, { status: revokeStatus });
    } });
    return planRuntime(eligible, stores, auth);
  });
  const handle = listener(planRoutes);
  server.on("request", handle);
  t.after(async () => { server.off("request", handle); await closePlan(); });
  return { home, prompts, revoked, keyring, open };
}

// A connected profile with synthetic tokens, written straight into a store.
async function signedIn(stores: ReturnType<typeof openPlanStores>, subject = "subject") {
  const { registrationRef } = await stores.registrations.register({ issuer, subject, clientId: "issued", label: "Private" });
  const prior = await stores.registrations.session(registrationRef);
  assert.ok(prior);
  const connected = await stores.registrations.transition(prior, "connected");
  assert.ok(connected);
  await stores.tokens.replace(registrationRef, { epoch: connected.epoch, accessToken: "synthetic-access", refreshToken: "synthetic-refresh",
    grantedScopes: [], expiresAtMs: Date.now() + 60000 });
  stores.close();
  return registrationRef;
}
const cleanup = (registrationRefs: string[], revocationUnconfirmed = false) => ({ enabled: false, signOut: { registrationRefs, revocationUnconfirmed } });

const challenge = { code: "abc123ef" };
const profile = { registrationRef: "profile-1" };
// Node fetch can rewrite Host; send these headers verbatim, including an absent Sec-Fetch-Site.
function call(path: string, body?: object, headers: http.OutgoingHttpHeaders = {}, expected = 200): Promise<unknown> {
  const fields: http.OutgoingHttpHeaders = { "x-camp-token": TOKEN, "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers };
  if (fields["sec-fetch-site"] === undefined) delete fields["sec-fetch-site"];
  return new Promise<string>((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port: held.port, path: `/api/chatgpt-plan/${path}`,
      method: body ? "POST" : "GET", headers: fields, timeout: 5000 }, res => {
      let text = "";
      res.setEncoding("utf8").on("data", chunk => { text += chunk; });
      res.on("end", () => res.statusCode === expected ? resolve(text) : reject(new Error(`${path}: expected ${expected}, got ${res.statusCode}`)));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error(`${path} timed out`)));
    req.on("error", reject);
    req.end(JSON.stringify(body));
  }).then(text => JSON.parse(text));
}
async function unlock() {
  const reply = await call("unlock", challenge);
  assert.ok(reply && typeof reply === "object" && "lease" in reply && typeof reply.lease === "string");
  assert.match(reply.lease, /^[a-f0-9]{64}$/);
  return { "x-plan-owner": reply.lease };
}

const indirect: http.OutgoingHttpHeaders[] = [
  { "x-forwarded-for": "203.0.113.9" }, { host: `wrong.test:${held.port}` },
  { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": undefined },
  { "user-agent": "Mozilla/5.0 Electron/42.0" },
];
test("unlock and lease use both require a direct, same-origin local browser, not Electron", async t => {
  const f = mount(t);
  const owner = await unlock();
  for (const headers of indirect) {
    await call("unlock", challenge, headers, 403);
    await call("status", undefined, { ...owner, ...headers }, 403);
  }
  assert.equal(f.prompts.length, 1);
  assert.deepEqual(await call("runs", undefined, owner), []);
});

test("the plan gate rejects a non-loopback Host even when the router accepts it", async t => {
  const f = mount(t);
  const owner = await unlock();
  ACCESS.names.push("outpost.test");
  t.after(() => { ACCESS.names.pop(); });
  const host = `outpost.test:${held.port}`;
  assert.deepEqual(await call("unlock", challenge, { host }, 403), {
    error: "Unlock the plan at the local desktop in Settings → Models.",
  });
  assert.deepEqual(await call("status", undefined, { ...owner, host }, 403), {
    error: "Only the local owner can manage this plan.",
  });
  assert.equal(f.prompts.length, 1);
});

test("only eight lowercase hex digits and no extra fields can open a prompt", async t => {
  const f = mount(t);
  for (const code of [12345678, "", "abc123e", "abc123efa", "ABC123EF", "abc123eg", "abc123ef\n"]) {
    await call("unlock", { code }, {}, 403);
  }
  await call("unlock", { ...challenge, extra: true }, {}, 403);
  await call("unlock", {}, {}, 403);
  assert.deepEqual(f.prompts, []);
});

test("a pending prompt locks out another tab and a denial releases the lock", { timeout: 10000 }, async t => {
  const { deferred } = await import("../../tests/helpers/plan-issuer.ts");
  const started = deferred(), answer = deferred();
  let first = true;
  const f = mount(t, async () => {
    if (!first) return;
    first = false;
    started.release();
    await answer.wait;
    throw new Error("Denied");
  });
  const pending = call("unlock", challenge, {}, 403);
  await started.wait;
  try {
    await call("unlock", { code: "aaaaaaaa" }, {}, 403);
    assert.equal(f.prompts.length, 1);
    assert.match(f.prompts[0], /abc123ef/);
  } finally { answer.release(); await pending; }
  await unlock();
  assert.equal(f.prompts.length, 2);
});

test("missing, incorrect, superseded and expired leases cannot manage or spend", async t => {
  mount(t);
  const now = Date.now();
  const clock = t.mock.method(Date, "now", () => now);
  const old = await unlock(), owner = await unlock();
  for (const headers of [{}, { "x-plan-owner": "wrong" }, old]) {
    await call("signout", profile, headers, 403);
    await call("runs", undefined, headers, 403);
  }
  clock.mock.mockImplementation(() => now + 1800000 - 1);
  assert.deepEqual(await call("runs", undefined, owner), []);
  clock.mock.mockImplementation(() => now + 1800000);
  await call("signout", profile, owner, 403);
  await call("run", {}, owner, 403);
});

test("flag off without a store cannot prompt or create a store, even with an earlier lease", async t => {
  const f = mount(t);
  const owner = await unlock();
  delete process.env.CAMP_CHATGPT_PLAN;
  await call("unlock", challenge, {}, 403);
  await call("signout", profile, owner, 403);
  assert.equal(f.prompts.length, 1);
  assert.deepEqual(readdirSync(f.home), []);
});

for (const [reason, legacy] of [["flag off", false], ["flag off", true], ["SSH deployment", false]] as const) {
  test(`${reason}, ${legacy ? "legacy" : "new root"} only: a direct owner can clear and revoke, nothing else`, async t => {
    const f = mount(t);
    const paths = planStorePaths(f.home);
    const registrationRef = await signedIn(legacy ? openPlanStores(paths.legacy, f.keyring) : f.open());
    if (reason === "flag off") delete process.env.CAMP_CHATGPT_PLAN;
    else process.env.SSH_CONNECTION = "ssh";
    const owner = await unlock();
    assert.match(f.prompts[0], /sign out/);
    // Probing at unlock must not create or migrate anything before sign-out.
    assert.equal(existsSync(paths.root), !legacy);
    assert.equal(existsSync(paths.legacy), legacy);
    for (const headers of indirect) {
      await call("unlock", challenge, headers, 403);
      await call("signout", { registrationRef }, { ...owner, ...headers }, 403);
    }
    await call("signout", { registrationRef }, {}, 403);
    // Status names only what sign-out needs, and reading it migrates and unseals nothing.
    assert.deepEqual(await call("status", undefined, owner), cleanup([registrationRef]));
    assert.equal(existsSync(paths.legacy), legacy);
    assert.deepEqual(await call("connect", {}, owner), { ok: false, issue: "disabled" });
    assert.deepEqual(await call("select", { registrationRef }, owner), { ok: false, issue: "disabled" });
    assert.deepEqual(await call("models", { registrationRef, refresh: false }, owner), { ok: false, issue: "disabled" });
    await call("runs", undefined, owner, 403);
    await call("run", {}, owner, 403);
    assert.equal(f.keyring.items.size, 1);
    assert.deepEqual(f.revoked, []);
    assert.deepEqual(await call("signout", { registrationRef }, owner), { ok: true, value: cleanup([]) });
    assert.deepEqual(await call("status", undefined, owner), cleanup([]));
    assert.equal(existsSync(paths.root), true);
    assert.equal(existsSync(paths.legacy), false);
    const cleared = f.open();
    t.after(() => cleared.close());
    assert.equal((await cleared.registrations.session(registrationRef))?.state, "signed_out");
    assert.equal(await cleared.tokens.read(registrationRef), null);
    assert.equal(f.keyring.items.size, 0);
    assert.deepEqual(f.revoked, ["client_id=issued&token=synthetic-refresh&token_type_hint=refresh_token"]);
    // A cleanup approval cannot silently become spending approval when the deployment changes.
    process.env.CAMP_CHATGPT_PLAN = "1";
    delete process.env.SSH_CONNECTION;
    await call("runs", undefined, owner, 403);
    assert.deepEqual(await call("runs", undefined, await unlock()), []);
  });
}

test("flag off: a sign-out that can't confirm revocation still clears, and keeps the warning in its reply and in status", async t => {
  const f = mount(t, undefined, 500);
  const refs = [await signedIn(f.open(), "first"), await signedIn(f.open(), "second")];
  delete process.env.CAMP_CHATGPT_PLAN;
  const owner = await unlock();
  assert.deepEqual(await call("status", undefined, owner), cleanup(refs));
  assert.deepEqual(await call("signout", { registrationRef: refs[0] }, owner), { ok: true, value: cleanup([refs[1]], true) });
  assert.deepEqual(await call("status", undefined, owner), cleanup([refs[1]], true));
  assert.equal(f.revoked.length, 1);
  assert.equal(f.keyring.items.size, 1);
  await call("runs", undefined, owner, 403);
});

test("two plan stores: status names both folders and what to do, for either lease, and Retry works once one is set aside", async t => {
  const f = mount(t);
  const paths = planStorePaths(f.home);
  // This version's store first (as the first upgrade left it), then the one an older Outpost made.
  const kept = await signedIn(f.open(), "newer");
  await signedIn(openPlanStores(paths.legacy, f.keyring), "older");
  const conflict = (reply: unknown) => {
    assert.ok(reply && typeof reply === "object" && "error" in reply && typeof reply.error === "string");
    for (const text of [paths.root, paths.legacy, "rename", "Retry", "ChatGPT account settings"]) assert.ok(reply.error.includes(text), text);
  };
  delete process.env.CAMP_CHATGPT_PLAN;
  conflict(await call("status", undefined, await unlock(), 409));
  process.env.CAMP_CHATGPT_PLAN = "1";
  const owner = await unlock();
  conflict(await call("status", undefined, owner, 409));
  assert.ok(existsSync(paths.root) && existsSync(paths.legacy));
  // Nothing was merged or moved; following the advice is enough.
  renameSync(paths.legacy, `${paths.legacy}.old`);
  const status = await call("status", undefined, owner);
  assert.ok(status && typeof status === "object" && "enabled" in status && status.enabled === true);
  assert.ok("profiles" in status && Array.isArray(status.profiles) && status.profiles.length === 1 && status.profiles[0].registrationRef === kept);
});
