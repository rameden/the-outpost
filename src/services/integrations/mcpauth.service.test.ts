// Signing in to a remote MCP server with OAuth: the whole way round through the routes, against
// an authorization server and an MCP server on this machine (tests/fixtures/oauth-server.mjs,
// tests/fixtures/http-mcp-server.mjs). The browser's part is played by following the sign-in
// address by hand and then asking the camp for the address it was sent back to.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";
import { holdPort } from "../../../tests/helpers/port.ts";

enterSandbox("mcpauth");
// (Held, listening, until the server below takes it over: tests/helpers/port.ts.)
const held = await holdPort();
const { port } = held;
process.env.CAMP_PORT = String(port);

const { startHttpMcp } = await import(pathToFileURL(join(REPO, "tests/fixtures/http-mcp-server.mjs")).href);
const { startOAuth } = await import(pathToFileURL(join(REPO, "tests/fixtures/oauth-server.mjs")).href);
// One authorization server that registers clients itself and says who it is on the way back; one
// that does neither, where the client is given in advance. An MCP server behind each.
const open = await startOAuth();
const strict = await startOAuth({ register: false, sendsIss: false, clients: { "outpost-given": "cs_given_7f6e5d4c3b2a1908" } });
const things = await startHttpMcp({ oauth: { issuer: open.issuer, valid: open.valid } });
const vault = await startHttpMcp({ oauth: { issuer: strict.issuer, valid: strict.valid } });
// One whose get_whoami needs the "admin" scope; and an authorization server whose metadata names someone else.
const scoped = await startHttpMcp({ oauth: { issuer: open.issuer, valid: open.valid, granted: open.granted, needs: { get_whoami: "admin" } } });
const forged = await startOAuth({ metaIssuer: "https://login.example.com" });
const forgedMcp = await startHttpMcp({ oauth: { issuer: forged.issuer, valid: forged.valid } });
// One whose token endpoint answers the way Slack's does: a refusal is a 200 that says ok: false.
const SLACKISH_SECRET = "cs_slackish_5e4d3c2b1a096f7e";
const slackish = await startOAuth({ register: false, sendsIss: false, okFalse: true, clients: { "1111.2222": SLACKISH_SECRET } });
const slackishMcp = await startHttpMcp({ oauth: { issuer: slackish.issuer, valid: slackish.valid } });
const API_KEY = "sk_workspace_0a1b2c3d4e5f6071";
writeFileSync("camp/mcp.json", JSON.stringify({
  servers: {
    tracker: { url: things.url, auth: "oauth", headers: { "X-Workspace": API_KEY }, agents: ["scout"] },
    big: { url: things.url, auth: "oauth", agents: ["scribe"] },
    picky: { url: things.url, auth: "oauth", agents: ["nobody"] },
    given: { url: vault.url, oauth: { clientId: "outpost-given", clientSecret: "cs_given_7f6e5d4c3b2a1908", scope: "read notes" }, agents: ["warden"] },
    keyed: { url: things.url, headers: { Authorization: "Bearer not-a-token-of-theirs" }, agents: ["nobody"] },
    scoped: { url: scoped.url, auth: "oauth", oauth: { scope: "read" }, agents: ["artificer"] },
    forged: { url: forgedMcp.url, auth: "oauth", agents: ["nobody"] },
    slackish: { url: slackishMcp.url, oauth: { clientId: "1111.2222", clientSecret: SLACKISH_SECRET }, agents: ["surveyor"] },
  },
}));

const { listener } = await import("../../routes/router.ts");
const { connectorsRoutes } = await import("../../routes/connectors.routes.ts");
const { TOKEN } = await import("../outposts/key.service.ts");
const { mcpToolsFor, connectorStatus, closeConnectors } = await import("./mcp.service.ts");
const { MCP_AUTH_PATH, forgetMcpAuthForTests, refusalsRead, serverFetch, usesOAuth } = await import("./mcpauth.service.ts");
const { readSecret } = await import("../outposts/secrets.service.ts");
const { redact } = await import("../../utils/redact.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");

const server = http.createServer(listener(connectorsRoutes));
await new Promise<void>((ok) => server.listen(held.server, ok));
after(async () => { await closeConnectors(); server.close(); server.closeAllConnections(); rl.close(); for (const s of [open, strict, things, vault, scoped, forged, forgedMcp, slackish, slackishMcp]) await s.close(); });

// Nobody is ever asked anything by a sign-in: every question put to the user is counted.
let asked = 0;
setAsker(async () => { asked++; return "n"; });

const HERE = `http://127.0.0.1:${port}`;
const RELAY = { "x-forwarded-for": "203.0.113.9" };
async function post(path: string, body: object, headers: Record<string, string> = {}) {
  const r = await fetch(`${HERE}${path}`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) as any };
}
// The browser: open the sign-in address, be sent back, and open that. Gives back the address it
// was sent back to and the page the camp answered with (no key: the state is what lets it in).
async function browser(signInUrl: string) {
  const sent = await fetch(signInUrl, { redirect: "manual" });
  const back = sent.headers.get("location");
  assert.ok(back, `the authorization server sent the browser back (${sent.status})`);
  return { back, page: await (await fetch(back)).text() };
}
async function signIn(name: string) {
  const started = await post("/api/mcp/signin", { name, origin: HERE });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  return browser(started.json.url);
}
const statusOf = async (name: string) => (await connectorStatus()).find((c: any) => c.name === name)!;
const names = async (agent: string) => (await mcpToolsFor(agent)).map((t: any) => t.def.name);
const call = async (agent: string, tool: string) => String(await (await mcpToolsFor(agent)).find((t: any) => t.def.name === tool)!.run!({}));
const secret = (name: string) => readSecret(name, { fresh: true });
const tokenAsks = (as: any, grant: string) => as.seen.token.filter((t: any) => t.grant_type === grant).length;

test("which servers sign in with OAuth: the ones that say so, or name a client", () => {
  assert.ok(usesOAuth({ auth: "oauth" }));
  assert.ok(usesOAuth({ oauth: { clientId: "x" } }));
  assert.ok(!usesOAuth({ auth: "none", oauth: { clientId: "x" } }));
  assert.ok(!usesOAuth({}));
});

test("scopes a server lists with commas, as Slack's token answer does, are read as a list", async () => {
  const { authStatus } = await import("./mcpauth.service.ts");
  const { rmSync } = await import("node:fs");
  const commas = { url: "https://commas.example/mcp", auth: "oauth" as const }, spaced = { url: "https://spaced.example/mcp", auth: "oauth" as const };
  const before = existsSync(MCP_AUTH_PATH) ? readFileSync(MCP_AUTH_PATH, "utf8") : null;
  writeFileSync(MCP_AUTH_PATH, JSON.stringify({ servers: {
    commas: { url: commas.url, signedIn: true, scope: "channels:history,search:read.public,,users:read" },
    // (A comma is allowed in a scope's name: with spaces between them, it stays in one.)
    spaced: { url: spaced.url, signedIn: true, scope: "read,all  write" },
  } }));
  try {
    assert.equal(authStatus("commas", commas).scope, "channels:history search:read.public users:read");
    assert.equal(authStatus("spaced", spaced).scope, "read,all write");
  } finally {
    if (before === null) rmSync(MCP_AUTH_PATH); else writeFileSync(MCP_AUTH_PATH, before);
  }
});

test("a run before anyone has signed in: the server waits for a sign-in, its tools are left out, and nothing is asked of anyone", async () => {
  assert.deepEqual(await names("scout"), []);
  const st = await statusOf("tracker");
  assert.deepEqual([st.state, st.auth, st.signedIn, st.tools], ["signin", "oauth", false, []]);
  assert.match(st.error!, /sign in/i);
  assert.equal(asked, 0);
  // Not the authorization server either: no client registered, no token asked for, no page opened.
  assert.deepEqual(open.seen.requests, []);
  // A server that doesn't sign in with OAuth keeps its plain error.
  const keyed = await statusOf("keyed");
  assert.deepEqual([keyed.state, keyed.auth, keyed.signedIn], ["error", "none", undefined]);
  assert.match(keyed.error!, /didn't let the camp in/);
});

test("signing in, the whole way round: registration, PKCE, the resource, the way back, and the server connected", async () => {
  const changes: string[] = [];
  const off = onEvent((e: any) => { if (e.type === "changed") changes.push(e.what); });
  const started = await post("/api/mcp/signin", { name: "tracker", origin: HERE });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  const to = new URL(started.json.url);
  assert.equal(to.origin, open.origin);
  // The client was registered with the exact address the browser comes back to.
  const redirect = `${HERE}/oauth/mcp`;
  assert.deepEqual(open.seen.register.at(-1).redirect_uris, [redirect]);
  assert.equal(open.seen.register.at(-1).token_endpoint_auth_method, "none");
  const q = Object.fromEntries(to.searchParams);
  assert.equal(q.redirect_uri, redirect);
  assert.equal(q.response_type, "code");
  assert.equal(q.code_challenge_method, "S256");
  assert.match(q.code_challenge, /^[\w-]{43}$/);
  assert.equal(q.resource, things.url, "the token is asked for this server alone");
  assert.match(q.state, /^[\w-]{32}$/);

  const { back, page } = await browser(started.json.url);
  assert.match(page, /Signed in to tracker/);
  assert.equal(new URL(back).searchParams.get("iss"), open.issuer);
  // The code was traded with its verifier (the fixture checks it against the challenge), for this server.
  const traded = open.seen.token.at(-1);
  assert.equal(traded.grant_type, "authorization_code");
  assert.ok(traded.code_verifier.length >= 43);
  assert.equal(traded.resource, things.url);
  assert.equal(traded.redirect_uri, redirect);

  // Connected, and the page was told.
  const st = await statusOf("tracker");
  assert.deepEqual([st.state, st.auth, st.signedIn], ["connected", "oauth", true]);
  assert.ok(st.expiresAt! > Date.now());
  assert.ok(changes.includes("connectors"));
  off();
  assert.deepEqual(await names("scout"), ["mcp__tracker__list_things", "mcp__tracker__read_page", "mcp__tracker__get_whoami"]);
  assert.match(await call("scout", "mcp__tracker__list_things"), /alpha/);

  // Where things are kept: the tokens and the client in the secret store, the rest in camp/mcp-auth.json.
  const access = secret("mcp.tracker.access").value!, refresh = secret("mcp.tracker.refresh").value!;
  assert.ok(open.valid.has(access) && open.refresh.has(refresh));
  assert.equal(JSON.parse(secret("mcp.tracker.client").value!).redirect, redirect);
  const file = readFileSync(MCP_AUTH_PATH, "utf8");
  const kept = JSON.parse(file).servers.tracker;
  assert.equal(kept.issuer, open.issuer);
  assert.equal(kept.url, things.url);
  assert.equal(kept.discovery.authorizationServerMetadata.token_endpoint, `${open.issuer}/token`);
  assert.ok(!file.includes(access) && !file.includes(refresh), "no token in the file");
  // And both are told to the redactor.
  assert.ok(!redact(`a ${access} b ${refresh} c`).includes(access));
  assert.ok(!redact(`a ${access} b ${refresh} c`).includes(refresh));
  assert.equal(asked, 0);
});

test("the server's own headers go to the server, never to the authorization server", async () => {
  assert.ok(things.seen.workspace.includes(API_KEY), "the MCP server was sent its header");
  assert.ok(open.seen.requests.length > 3);
  for (const r of open.seen.requests) {
    assert.equal(r.headers["x-workspace"], undefined, `${r.method} ${r.path}`);
    assert.ok(!JSON.stringify(r.headers).includes(API_KEY), `${r.method} ${r.path}`);
  }
  // The rule itself: only the server's origin, and not a sign-in's requests there either.
  const got: Record<string, string | null> = {};
  const base = async (input: any, init?: any) => { got[String(input)] = new Headers(init?.headers).get("x-workspace"); return new Response("ok"); };
  const send = serverFetch(base, "tracker", new URL(things.url), { "X-Workspace": API_KEY });
  await send(things.url, { headers: { accept: "application/json" } });
  await send(`${things.origin}/.well-known/oauth-protected-resource/mcp`);
  await send(`${open.issuer}/token`, { method: "POST" });
  await send(`${open.issuer}/mcp`);
  assert.deepEqual(got, { [things.url]: API_KEY, [`${things.origin}/.well-known/oauth-protected-resource/mcp`]: null, [`${open.issuer}/token`]: null, [`${open.issuer}/mcp`]: null });
});

test("the way back works once: the same address again signs nothing in", async () => {
  const started = await post("/api/mcp/signin", { name: "picky", origin: HERE });
  const { back, page } = await browser(started.json.url);
  assert.match(page, /Signed in to picky/);
  const trades = tokenAsks(open, "authorization_code");
  const again = await (await fetch(back)).text();
  assert.match(again, /Not signed in/);
  assert.match(again, /wasn't started here/);
  assert.equal(tokenAsks(open, "authorization_code"), trades, "the code wasn't offered a second time");
  // A state nobody made, and none at all.
  assert.match(await (await fetch(`${HERE}/oauth/mcp?state=made-up&code=x`)).text(), /Not signed in/);
  assert.match(await (await fetch(`${HERE}/oauth/mcp`)).text(), /Not signed in/);
  await post("/api/mcp/signout", { name: "picky" });
});

test("an answer from the wrong authorization server, or from nobody when this one always says, is refused before the code is used", async () => {
  const trades = tokenAsks(open, "authorization_code");
  open.options.iss = "https://someone-else.example";
  assert.match((await signIn("picky")).page, /different authorization server/);
  open.options.iss = "omit"; // its metadata says it always sends one
  assert.match((await signIn("picky")).page, /didn&#39;t say which|didn't say which/);
  open.options.iss = undefined;
  assert.equal(tokenAsks(open, "authorization_code"), trades);
  const st = await statusOf("picky");
  assert.deepEqual([st.state, st.signedIn], ["signin", false]);
  assert.equal(secret("mcp.picky.refresh").state, "missing");
});

test("a client given in camp/mcp.json is used as it is, with its scopes; a wrong iss is refused even where none is promised", async () => {
  // (This authorization server has no /register: the sign-in only works with the client given.)
  strict.options.iss = "https://someone-else.example";
  assert.match((await signIn("given")).page, /different authorization server/);
  strict.options.iss = undefined; // it promises none and sends none: fine
  const { back, page } = await signIn("given");
  assert.match(page, /Signed in to given/);
  assert.equal(new URL(back).searchParams.get("iss"), null);
  assert.deepEqual(strict.seen.register, []);
  assert.ok(!strict.seen.requests.some((r: any) => r.path === "/register"));
  const asked4 = strict.seen.authorize.at(-1);
  assert.deepEqual([asked4.client_id, asked4.scope, asked4.resource], ["outpost-given", "read notes", vault.url]);
  assert.match(strict.seen.token.at(-1).authorization, /^Basic /, "the client's secret went with the code");
  const st = await statusOf("given");
  assert.deepEqual([st.state, st.signedIn, st.scope], ["connected", true, "read notes"]);
  assert.equal(JSON.parse(readFileSync(MCP_AUTH_PATH, "utf8")).servers.given.scope, "read notes");
  assert.equal(secret("mcp.given.client").state, "missing", "the client stays in camp/mcp.json");
  assert.ok(!redact("x cs_given_7f6e5d4c3b2a1908 y").includes("cs_given_7f6e5d4c3b2a1908"));
});

test("a 401 leads to a refresh: the call goes through on a new token, and the new refresh token is kept", async () => {
  const before = secret("mcp.tracker.refresh").value!;
  const refreshes = tokenAsks(open, "refresh_token");
  open.valid.clear(); // every access token has run out
  assert.match(await call("scout", "mcp__tracker__list_things"), /alpha/);
  assert.equal(tokenAsks(open, "refresh_token"), refreshes + 1);
  assert.equal(open.seen.token.at(-1).resource, things.url);
  const now = secret("mcp.tracker.refresh").value!;
  assert.notEqual(now, before);
  assert.ok(open.refresh.has(now));
  assert.equal((await statusOf("tracker")).state, "connected");
  assert.equal(asked, 0);
});

test("an access token too long for the secret store stays in memory; the sign-in still survives a restart through the refresh token", async () => {
  open.options.accessSize = 3000;
  assert.match((await signIn("big")).page, /Signed in to big/);
  open.options.accessSize = 43;
  assert.equal(secret("mcp.big.access").state, "missing");
  assert.equal(secret("mcp.big.refresh").state, "found");
  assert.match(await call("scribe", "mcp__big__get_whoami"), /You sent Bearer /);
  const long = things.seen.authorization.findLast((a: string) => a?.length > 2900)!;
  assert.ok(!redact(`x ${long.slice(7)} y`).includes(long.slice(7)), "told to the redactor all the same");

  // A restart: connections closed, memory gone. tracker's access token is in the store and is
  // used as it is; big's wasn't, so its refresh token gets another.
  await closeConnectors();
  forgetMcpAuthForTests();
  const refreshes = tokenAsks(open, "refresh_token");
  assert.match(await call("scout", "mcp__tracker__list_things"), /alpha/);
  assert.equal(tokenAsks(open, "refresh_token"), refreshes);
  assert.match(await call("scribe", "mcp__big__list_things"), /alpha/);
  assert.equal(tokenAsks(open, "refresh_token"), refreshes + 1);
  assert.deepEqual([(await statusOf("big")).state, (await statusOf("big")).signedIn], ["connected", true]);
  assert.equal(asked, 0);
});

test("when the refresh fails too, in the middle of a run: the server wants a sign-in, its tools go, and nobody is asked", async () => {
  const tools = await mcpToolsFor("scout");
  const before = open.seen.requests.length;
  open.valid.clear();
  open.refresh.clear(); // the sign-in was taken away at the authorization server
  await assert.rejects(() => tools.find((t: any) => t.def.name === "mcp__tracker__list_things")!.run!({}) as Promise<unknown>, /needs signing in to again/);
  const st = await statusOf("tracker");
  assert.deepEqual([st.state, st.signedIn, st.tools], ["signin", false, []]);
  assert.deepEqual(await names("scout"), []);
  assert.equal(secret("mcp.tracker.refresh").state, "missing");
  assert.equal(secret("mcp.tracker.access").state, "missing");
  assert.equal(asked, 0);
  const since = open.seen.requests.slice(before).map((r: any) => r.path);
  assert.ok(!since.includes("/authorize") && !since.includes("/register"), since.join(" "));
  // Signing in again puts it right, with the client it already registered.
  const registered = open.seen.register.length;
  assert.match((await signIn("tracker")).page, /Signed in to tracker/);
  assert.equal(open.seen.register.length, registered);
  assert.equal((await statusOf("tracker")).state, "connected");
});

test("a 403 insufficient_scope: the server wants a sign-in for more, nobody is asked, and the next sign-in asks for both", async () => {
  const first = await post("/api/mcp/signin", { name: "scoped", origin: HERE });
  assert.equal(new URL(first.json.url).searchParams.get("scope"), "read");
  await browser(first.json.url);
  assert.equal((await statusOf("scoped")).scope, "read");
  // A tool that needs no more works; the one that needs "admin" is refused, and the SDK's retry on a refreshed token can't help.
  assert.match(await call("artificer", "mcp__scoped__list_things"), /alpha/);
  const tools = await mcpToolsFor("artificer");
  await assert.rejects(Promise.resolve(tools.find((t: any) => t.def.name === "mcp__scoped__get_whoami")!.run!({})), /signing in to again to grant it more access/);
  const st = await statusOf("scoped");
  assert.equal(st.state, "signin");
  assert.equal(st.wantsScope, "read admin");
  assert.match(st.error ?? "", /more access than you granted/);
  assert.deepEqual(await names("artificer"), [], "until you sign in again, none of its tools");
  assert.equal(asked, 0);
  // Sign in again: it asks for what was granted and what the server wanted, and then it works.
  const again = await post("/api/mcp/signin", { name: "scoped", origin: HERE });
  assert.equal(new URL(again.json.url).searchParams.get("scope"), "read admin");
  await browser(again.json.url);
  const after = await statusOf("scoped");
  assert.equal(after.state, "connected");
  assert.equal(after.scope, "read admin");
  assert.equal(after.wantsScope, undefined);
  assert.match(await call("artificer", "mcp__scoped__get_whoami"), /You sent Bearer/);
});

test("authorization server metadata that names another issuer than the address it was found at is refused (RFC 8414 3.3)", async () => {
  const r = await post("/api/mcp/signin", { name: "forged", origin: HERE });
  assert.equal(r.status, 502, JSON.stringify(r.json));
  assert.match(r.json.error, /metadata says it's https:\/\/login\.example\.com/);
  assert.equal(forged.seen.authorize.length + forged.seen.register.length, 0, "nothing was registered or sent to sign in");
  // Its own address, with or without the final "/", is the same issuer.
  forged.options.metaIssuer = `${forged.issuer}/`;
  const ok = await post("/api/mcp/signin", { name: "forged", origin: HERE });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});

test("signing out revokes the tokens and deletes everything kept for the server", async () => {
  const refresh = secret("mcp.given.refresh").value!, access = secret("mcp.given.access").value!;
  assert.ok(strict.refresh.has(refresh) && strict.valid.has(access));
  const out = await post("/api/mcp/signout", { name: "given" });
  assert.equal(out.status, 200, JSON.stringify(out.json));
  assert.deepEqual([out.json.state, out.json.signedIn], ["signin", false]);
  assert.deepEqual(strict.seen.revoke.map((r: any) => r.token), [refresh, access]);
  assert.match(strict.seen.revoke[0].authorization, /^Basic /);
  assert.ok(!strict.refresh.has(refresh) && !strict.valid.has(access));
  for (const part of ["refresh", "access", "client"]) assert.equal(secret(`mcp.given.${part}`).state, "missing", part);
  assert.equal(JSON.parse(readFileSync(MCP_AUTH_PATH, "utf8")).servers.given, undefined);
  assert.deepEqual(await names("warden"), []);
  // One the camp registered a client for: that goes too.
  await post("/api/mcp/signout", { name: "tracker" });
  for (const part of ["refresh", "access", "client"]) assert.equal(secret(`mcp.tracker.${part}`).state, "missing", part);
  assert.equal((await post("/api/mcp/signout", { name: "nope" })).status, 404);
});

test("a server whose address changes is signed out: its tokens are for the address they were given at", async () => {
  // (Its sign-in went when the authorization server took them all away: the status check's ping
  // found that out, and says sign in rather than stopped.)
  assert.deepEqual([(await statusOf("big")).state, (await statusOf("big")).signedIn], ["signin", false]);
  assert.match((await signIn("big")).page, /Signed in to big/);
  assert.equal((await statusOf("big")).signedIn, true);
  const config = JSON.parse(readFileSync("camp/mcp.json", "utf8"));
  config.servers.big.url = vault.url;
  writeFileSync("camp/mcp.json", JSON.stringify(config));
  await post("/api/mcp/reconnect", { name: "big" });
  const st = await statusOf("big");
  assert.deepEqual([st.state, st.signedIn], ["signin", false]);
  assert.ok(!vault.seen.authorization.some((a: string) => a && open.valid.has(a.replace(/^Bearer /, ""))), "the old token never went to the new address");
});

test("signing in is for the camp's own machine, and for a server that signs in", async () => {
  const away = await post("/api/mcp/signin", { name: "picky", origin: HERE }, RELAY);
  assert.equal(away.status, 400);
  assert.match(away.json.error, /own machine/);
  const back = await fetch(`${HERE}/oauth/mcp?state=x&code=y`, { headers: RELAY });
  assert.equal(back.status, 403);
  assert.equal((await post("/api/mcp/signin", { name: "nope", origin: HERE })).status, 404);
  const keyed = await post("/api/mcp/signin", { name: "keyed", origin: HERE });
  assert.equal(keyed.status, 400);
  assert.match(keyed.json.error, /"auth": "oauth"/);
  // An origin that isn't this machine's falls back to 127.0.0.1: the browser is only ever sent back here.
  const odd = await post("/api/mcp/signin", { name: "picky", origin: "https://evil.example" });
  assert.equal(new URL(odd.json.url).searchParams.get("redirect_uri"), `${HERE}/oauth/mcp`);
  assert.ok(existsSync(MCP_AUTH_PATH));
});

test("a token endpoint that refuses with a 200 (Slack's { ok: false, error }): the sign-in says what it said, in words", async () => {
  // The secret in camp/mcp.json isn't the client's.
  slackish.options.clients["1111.2222"] = "cs_another_secret_entirely";
  const wrong = (await signIn("slackish")).page;
  assert.match(wrong, /client secret in camp\/mcp\.json isn(&#39;|')t this client(&#39;|')s \(the authorization server said bad_client_secret\)/);
  assert.doesNotMatch(wrong, /invalid_type|access_token|Signed in to/);
  assert.equal(tokenAsks(slackish, "authorization_code"), 1, "asked once: nothing is tried again on a refusal");
  assert.equal((await statusOf("slackish")).signedIn, false);
  // Put right, it signs in: a token answer that says ok: true is a token answer like any other.
  slackish.options.clients["1111.2222"] = SLACKISH_SECRET;
  assert.match((await signIn("slackish")).page, /Signed in to slackish/);
  assert.equal(slackish.seen.token.at(-1).client_secret, SLACKISH_SECRET, "the secret went in the form, as this one asks");
  const st = await statusOf("slackish");
  assert.deepEqual([st.state, st.signedIn], ["connected", true]);
});

test("a refresh it refuses with a 200 is a sign-in that has gone: the tokens are dropped and the server asks to be signed in to", async () => {
  const tools = await mcpToolsFor("surveyor");
  slackish.valid.clear();
  slackish.refresh.clear();
  await assert.rejects(() => tools.find((t: any) => t.def.name === "mcp__slackish__list_things")!.run!({}) as Promise<unknown>, /needs signing in to again/);
  const st = await statusOf("slackish");
  assert.deepEqual([st.state, st.signedIn, st.tools], ["signin", false, []]);
  assert.equal(secret("mcp.slackish.refresh").state, "missing");
  assert.equal(asked, 0);
});

test("only a sign-in's refusal is read that way: a token, another server's answer and a reply that isn't JSON pass as they are", async () => {
  const answer = (body: unknown, type = "application/json") => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, headers: { "content-type": type } });
  const ask = async (base: any, init: RequestInit = { method: "POST" }, signIn?: (url: URL) => boolean) => {
    const res = await refusalsRead(base, signIn)("https://auth.example.com/token", init);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  // A name it has no words for is said as it is; one that isn't a name is made one.
  assert.deepEqual(await ask(answer({ ok: false, error: "ratelimited" })), { status: 400, body: { error: "server_error", error_description: "the authorization server said ratelimited" } });
  assert.deepEqual((await ask(answer({ ok: false, error: "<b>look</b>\nhere " + "x".repeat(200) }))).body.error_description.length < 110, true);
  assert.equal((await ask(answer({ ok: false, error: "token_revoked" }))).body.error, "invalid_grant");
  // What isn't a refusal, or isn't a sign-in's.
  const token = { ok: true, access_token: "xoxp-not-a-real-one", token_type: "Bearer" };
  assert.deepEqual(await ask(answer(token)), { status: 200, body: token });
  assert.deepEqual(await ask(answer({ ok: false, error: "invalid_code" }), { method: "GET" }), { status: 200, body: { ok: false, error: "invalid_code" } });
  assert.deepEqual(await ask(answer({ ok: false, error: "invalid_code" }), { method: "POST" }, () => false), { status: 200, body: { ok: false, error: "invalid_code" } });
  assert.deepEqual(await ask(answer({ ok: false }), { method: "POST" }), { status: 200, body: { ok: false } });
  assert.equal((await ask(answer('{"ok":false,"error":"invalid_code"}', "text/html"))).status, 200);
});
