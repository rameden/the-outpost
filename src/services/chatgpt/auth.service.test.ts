import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { SignJWT } from "jose";
import { standInKeychain } from "../../../tests/helpers/keychain.js";
import { createPlanAuth } from "./auth.service.js";
import { openPlanStores } from "./auth-store.service.js";
import type { OAuthHttp } from "./auth-oauth.service.js";
import type { PlanAuthorization } from "./contracts.js";

import { fixture, issuer, resource, scope, signal, deferred } from "../../../tests/helpers/plan-issuer.js";
function lend(auth: PlanAuthorization, ref: string) {
  return auth.withBearer(ref, signal(), async bearer => ({ ok: true, value: bearer.accessToken }));
}

test("exact authorize and code forms, S256; duplicate callback cannot exchange twice; restart reuses registration", async t => {
  const f = fixture(t);
  const { authorize, callback } = await f.start();
  assert.equal(authorize.origin + authorize.pathname, `${issuer}/api/accounts/authorize`);
  const params = Object.fromEntries(authorize.searchParams);
  const { state, nonce, code_challenge, ext_agent_host_id } = params;
  assert.match(ext_agent_host_id, /^urn:uuid:[a-f0-9]{8}-[a-f0-9]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  for (const value of [state, nonce, code_challenge]) assert.match(value, /^[\w-]{43}$/);
  assert.deepEqual(params, { client_id: "dynamic_agent_client", agent_name_hint: "The Outpost", ext_agent_host_id,
    response_type: "code", redirect_uri: callback.origin + callback.pathname, scope, resource, state, nonce, code_challenge, code_challenge_method: "S256" });
  assert.equal((await fetch(callback)).status, 200);
  await assert.rejects(fetch(callback));
  const status = await f.done();
  assert.equal(status.connection.planPermission, "granted");
  assert.equal(f.forms.length, 1);
  const { code_verifier } = f.forms[0];
  assert.equal(createHash("sha256").update(code_verifier).digest("base64url"), code_challenge);
  assert.deepEqual(f.forms[0], { grant_type: "authorization_code", client_id: "issued", code: "one+/=&", code_verifier, redirect_uri: params.redirect_uri, resource });
  const ref = status.profiles[0].registrationRef;
  f.restart();
  assert.deepEqual(await f.done(), status);
  assert.deepEqual(await lend(f.owner.authorization, ref), { ok: true, value: "synthetic-access" });
  const next = await f.start(ref);
  const returning = Object.fromEntries(next.authorize.searchParams);
  assert.equal(returning.client_id, "issued");
  assert.equal(returning.ext_agent_host_id, ext_agent_host_id);
  assert.equal(returning.agent_name_hint, undefined);
  for (const name of ["state", "nonce", "code_challenge"] as const) assert.notEqual(returning[name], params[name]);
  await fetch(next.callback);
  assert.deepEqual((await f.done()).profiles, status.profiles);
  assert.equal((await f.owner.registrations.session(ref))?.epoch, 2);
});

for (const bad of ["state", "duplicate state", "client", "nonce", "audience", "expiry", "issuer", "signature", "subject"]) {
  test(`reject wrong ${bad} without changing the existing session`, async t => {
    const f = fixture(t);
    const ref = await f.login();
    const previous = await f.owner.registrations.session(ref);
    const { callback } = await f.start(ref);
    f.options.access = "unexpected";
    if (bad === "state") { callback.searchParams.set("state", "bad"); callback.searchParams.set("error", "access_denied"); }
    if (bad === "duplicate state") callback.searchParams.append("state", "bad");
    if (bad === "client") callback.searchParams.set("client_id", "other");
    if (bad === "signature") f.options.invalidSignature = true;
    if (bad === "audience") f.options.claims = { aud: "dynamic_agent_client" };
    if (bad === "issuer") f.options.claims = { iss: "https://example.test" };
    if (bad === "expiry") f.options.claims = { exp: 1 };
    if (bad === "subject") f.options.claims = { sub: "other" };
    if (bad === "nonce") f.options.claims = { nonce: "other" };
    await fetch(callback);
    const status = await f.done();
    assert.deepEqual(status.attempt, { state: "failed", issue: "identity" });
    assert.equal(status.profiles.length, 1);
    assert.equal(f.forms.length, ["state", "duplicate state", "client"].includes(bad) ? 1 : 2);
    assert.deepEqual(await f.owner.registrations.session(ref), previous);
    assert.deepEqual(await lend(f.owner.authorization, ref), { ok: true, value: "synthetic-access" });
  });
}

test("first registration requires issued ID, only one pending attempt; cancel and timeout close the listener", async t => {
  const f = fixture(t, 150);
  const first = await f.start();
  first.callback.searchParams.delete("client_id");
  assert.equal((await fetch(first.callback)).status, 400);
  const second = await f.start();
  assert.deepEqual(await f.owner.account.connect({}), { ok: false, issue: "policy" });
  await f.owner.account.cancel();
  await assert.rejects(fetch(second.callback));
  const third = await f.start();
  assert.deepEqual((await f.done()).attempt, { state: "failed", issue: "timeout" });
  await assert.rejects(fetch(third.callback));
  assert.equal(f.forms.length, 0);
});

test("both explicit grants required, including after restart", async t => {
  const f = fixture(t);
  for (const grant of [undefined, "resource.invoke", "chatgpt.tokens.use.direct", "resource.invoke chatgpt.tokens.use.directly"]) {
    f.options.scope = grant;
    const ref = await f.login();
    f.restart();
    assert.equal((await f.done()).connection.planPermission, "disabled");
    const result = await lend(f.owner.authorization, ref);
    assert.ok(!result.ok && result.error.issue === "permission");
  }
});

test("same email, distinct subjects and clients; selection never moves an existing task, pause persists", async t => {
  const f = fixture(t);
  const first = await f.login();
  f.options.access = "second";
  f.options.claims = { sub: "other" };
  const second = await f.login();
  f.options.access = "third";
  const third = await f.login(undefined, "workspace");
  assert.equal(new Set([first, second, third]).size, 3);
  assert.deepEqual(await lend(f.owner.authorization, first), { ok: true, value: "synthetic-access" });
  await f.owner.authorization.pause(first);
  f.restart();
  const paused = await lend(f.owner.authorization, first);
  assert.ok(!paused.ok && paused.error.issue === "usage_limit");
  assert.deepEqual(await lend(f.owner.authorization, second), { ok: true, value: "second" });
  assert.equal(await f.owner.registrations.selected(), third);
});

test("six simultaneous requests through independent stores cause exactly one refresh and preserve epoch", async t => {
  const f = fixture(t);
  f.options.expires = 5;
  const ref = await f.login();
  const workers = Array.from({ length: 6 }, f.worker);
  const results = await Promise.all(workers.map(w => lend(w.authorization, ref)));
  for (const result of results) assert.deepEqual(result, { ok: true, value: "fresh-access" });
  assert.deepEqual(f.forms.slice(1), [{ grant_type: "refresh_token", client_id: "issued", refresh_token: "synthetic-refresh", resource }]);
  f.restart();
  const rotated = await f.owner.tokens.read(ref);
  assert.equal(rotated?.epoch, 1);
  assert.equal(rotated?.refreshToken, "rotated");
});

test("a reduced refresh grant disables dispatch; invalid_grant clears credentials but transient errors don't", async t => {
  const f = fixture(t);
  f.options.expires = 5;
  const ref = await f.login();
  f.options.refresh = async () => Response.json({ error: "temporarily_unavailable" }, { status: 503 });
  assert.equal((await lend(f.owner.authorization, ref)).ok, false);
  assert.equal((await f.owner.tokens.read(ref))?.refreshToken, "synthetic-refresh");
  f.options.refresh = async () => Response.json({ access_token: "narrower", expires_in: 600, scope: "resource.invoke" });
  const result = await lend(f.owner.authorization, ref);
  assert.ok(!result.ok && result.error.issue === "permission");
  assert.equal((await f.done()).connection.planPermission, "disabled");
  await f.login(ref);
  f.options.refresh = async () => Response.json({ error: "invalid_grant" }, { status: 400 });
  assert.equal((await lend(f.owner.authorization, ref)).ok, false);
  assert.equal(await f.owner.tokens.read(ref), null);
  assert.equal((await f.owner.registrations.session(ref))?.state, "signed_out");
});

test("declined consent, a wrong path and a cancelled callback never reach exchange", async t => {
  const f = fixture(t);
  const { callback } = await f.start();
  const wrongPath = new URL(callback);
  wrongPath.pathname = "/other";
  assert.equal((await fetch(wrongPath)).status, 404);
  callback.searchParams.set("error", "access_denied");
  assert.equal((await fetch(callback)).status, 400);
  assert.deepEqual((await f.done()).attempt, { state: "failed", issue: "permission" });
  assert.equal(f.forms.length, 0);
});

test("sign-out wins against an in-flight rotation in another worker", async t => {
  const f = fixture(t);
  f.options.expires = 5;
  const ref = await f.login();
  const started = deferred(), resume = deferred();
  const refresh = f.options.refresh;
  f.options.refresh = async () => { started.release(); await resume.wait; return refresh(); };
  const pending = lend(f.worker().authorization, ref);
  await started.wait;
  const out = f.owner.account.signout({ registrationRef: ref });
  await delay(0);
  assert.equal((await f.owner.registrations.session(ref))?.state, "signed_out");
  resume.release();
  assert.equal((await pending).ok, false);
  assert.ok((await out).ok);
  assert.ok(f.revocations.some(r => r.token === "rotated"));
  f.restart();
  assert.equal(await f.owner.tokens.read(ref), null);
  assert.equal((await lend(f.owner.authorization, ref)).ok, false);
  assert.equal(await f.login(ref), ref);
});

test("sign-out aborts a stream and clears credentials even on unconfirmed revocation", async t => {
  const f = fixture(t);
  const ref = await f.login();
  f.options.revokeStatus = 503;
  const started = deferred();
  const stream = f.owner.authorization.withBearer(ref, signal(), async bearer => {
    started.release();
    await new Promise(resolve => bearer.signal.addEventListener("abort", resolve));
    return { ok: true, value: "must not commit" };
  });
  await started.wait;
  const result = await f.owner.account.signout({ registrationRef: ref });
  assert.ok(result.ok && result.value.enabled && result.value.revocationUnconfirmed);
  assert.equal((await stream).ok, false);
  assert.deepEqual(f.revocations, [{ token: "synthetic-refresh", token_type_hint: "refresh_token", client_id: "issued" }]);
  assert.equal(f.keyring.items.size, 0);
  assert.equal(await f.owner.tokens.read(ref), null);
});

test("unconfirmed revocation warning survives a later confirmed sign-out and clears on the next sign-in", async t => {
  const f = fixture(t);
  const a = await f.login();
  f.options.claims = { sub: "subject-b" };
  const b = await f.login();
  assert.notEqual(a, b);
  f.options.revokeStatus = 503;
  const first = await f.owner.account.signout({ registrationRef: a });
  assert.ok(first.ok && first.value.enabled && first.value.revocationUnconfirmed);
  f.options.revokeStatus = 200;
  const second = await f.owner.account.signout({ registrationRef: b });
  assert.ok(second.ok && second.value.enabled);
  assert.equal(second.value.revocationUnconfirmed, true);
  assert.equal((await f.done()).revocationUnconfirmed, true);
  await f.login();
  assert.equal((await f.done()).revocationUnconfirmed, false);
});

test("locked keyring fails closed, no credentials in status or plaintext disk files, no off-origin revocation", async t => {
  const f = fixture(t);
  f.options.access = "synthetic-access".repeat(400);
  const ref = await f.login();
  assert.doesNotMatch(JSON.stringify(await f.done()), /synthetic-|auth.openai.com|issued/);
  for (const path of readdirSync(f.dir, { recursive: true, withFileTypes: true })) {
    if (path.isFile()) assert.doesNotMatch(readFileSync(join(path.parentPath, path.name)).toString(), /synthetic-/);
  }
  f.keyring.locked = true;
  assert.equal((await lend(f.owner.authorization, ref)).ok, false);
  assert.deepEqual(await f.owner.account.status(), { enabled: false });
  f.keyring.locked = false;
  f.options.revocation = "https://other.test/steal";
  await f.owner.account.signout({ registrationRef: ref });
  assert.equal((await f.done()).revocationUnconfirmed, true);
  assert.equal(f.revocations.length, 0);
});
