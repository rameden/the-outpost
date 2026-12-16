import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { SignJWT } from "jose";
import { standInKeychain } from "./keychain.js";
import { createPlanAuth } from "../../src/services/chatgpt/auth.service.js";
import { openPlanStores } from "../../src/services/chatgpt/auth-store.service.js";
import type { OAuthHttp } from "../../src/services/chatgpt/auth-oauth.service.js";
import type { PlanAuthorization } from "../../src/services/chatgpt/contracts.js";

export const issuer = "https://auth.openai.com";
export const resource = "https://api.openai.com/v1";
export const scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const wrong = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const signal = () => new AbortController().signal;
export function deferred() {
  let release = () => {};
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}
export function fixture(t: TestContext, attemptMs = 5000) {
  const dir = mkdtempSync(join(tmpdir(), "outpost-auth-"));
  const keyring = standInKeychain();
  const options = {
    claims: {}, invalidSignature: false, scope: scope as string | undefined, expires: 3600, access: "synthetic-access",
    refresh: async () => Response.json({ access_token: "fresh-access", refresh_token: "rotated", expires_in: 3600 }),
    revocation: `${issuer}/revoke`, revokeStatus: 200,
  };
  let authorize = new URL(issuer);
  const forms: Record<string, string>[] = [], revocations: Record<string, string>[] = [];
  const http: OAuthHttp = async (url, init) => {
    assert.equal(init.redirect, "error");
    if (url === `${issuer}/.well-known/openid-configuration`) return Response.json({ issuer, jwks_uri: `${issuer}/keys`, revocation_endpoint: options.revocation });
    if (url === `${issuer}/keys`) return Response.json({ keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "one" }] });
    assert.deepEqual(init.headers, { "Content-Type": "application/x-www-form-urlencoded" });
    const form = Object.fromEntries(new URLSearchParams(String(init.body)));
    if (url === `${issuer}/revoke`) { revocations.push(form); return new Response(null, { status: options.revokeStatus }); }
    assert.equal(url, `${issuer}/api/accounts/oauth/token`);
    forms.push(form);
    if (form.grant_type === "refresh_token") return options.refresh();
    const jwt = await new SignJWT({ sub: "subject", email: "same@example.test", iss: issuer, aud: form.client_id,
      exp: Math.floor(Date.now() / 1000) + 600, nonce: authorize.searchParams.get("nonce"), ...options.claims })
      .setProtectedHeader({ alg: "RS256", kid: "one" }).sign((options.invalidSignature ? wrong : keys).privateKey);
    return Response.json({ id_token: jwt, access_token: options.access, refresh_token: "synthetic-refresh", expires_in: options.expires, scope: options.scope });
  };
  const stores = new Set<ReturnType<typeof openPlanStores>>();
  function worker() {
    const storage = openPlanStores(dir, keyring);
    stores.add(storage);
    const auth = createPlanAuth({ ...storage, http, attemptMs, openBrowser: async url => { authorize = new URL(url); } });
    return { ...storage, ...auth, close() { stores.delete(storage); storage.close(); } };
  }
  let owner = worker();
  t.after(async () => {
    await owner.account.cancel();
    for (const storage of stores) storage.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function start(registrationRef?: string) {
    const result = await owner.account.connect({ registrationRef });
    assert.ok(result.ok && result.value.enabled && result.value.attempt.state === "pending");
    const redirect = authorize.searchParams.get("redirect_uri") ?? "";
    assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    const callback = new URL(redirect);
    callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
    callback.searchParams.set("code", "one+/=&");
    if (!registrationRef) callback.searchParams.set("client_id", "issued");
    return { authorize, callback };
  }
  async function done() {
    for (let i = 0; i < 200; i++) {
      const status = await owner.account.status();
      assert.ok(status.enabled);
      if (status.attempt.state !== "pending") return status;
      await delay(5);
    }
    throw new Error("attempt did not complete");
  }
  async function login(registrationRef?: string, client?: string) {
    const { callback } = await start(registrationRef);
    if (client) callback.searchParams.set("client_id", client);
    assert.equal((await fetch(callback)).status, 200);
    const status = await done();
    assert.deepEqual(status.attempt, { state: "idle" });
    assert.ok(status.connection.signedIn);
    return status.connection.profile.registrationRef;
  }
  return { dir, keyring, options, worker, get owner() { return owner; }, restart() { owner.close(); owner = worker(); },
    forms, revocations, start, done, login };
}
