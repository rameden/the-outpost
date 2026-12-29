// Signing in to a remote MCP server with OAuth 2.1 (mcp.service.ts connects; this is how the camp
// gets, keeps and gives up the tokens). A remote server in camp/mcp.json says so with
// "auth": "oauth", and may name a client registered with its authorization server in advance:
//   "oauth": { "clientId": "…", "clientSecret": "…", "scope": "read write" }
// With no client named, the camp registers one itself (dynamic client registration), with the
// exact address the browser is sent back to.
//
// The steps are the SDK's (client/auth.js: discovery, registration, PKCE S256, the `resource`
// parameter, refresh). What's here is where things are kept, and the rules around them:
//  - The refresh token and a registered client go in this outpost's secret store
//    (mcp.<server>.refresh, mcp.<server>.client). The access token is kept in memory, and in the
//    store as well (mcp.<server>.access) only when it fits there. What isn't secret (the
//    authorization server, what discovery found, the scopes granted, when the token runs out) is
//    in camp/mcp-auth.json, which the crew's tools can't read. Every token and client secret is
//    told to the redactor.
//  - Tokens are for the address they were signed in at. Change a server's "url" and the camp is
//    signed out of it: the old tokens are never sent to the new address.
//  - Signing in is started by you, on the camp's own machine (POST /api/mcp/signin), and finished
//    when the browser comes back to GET /oauth/mcp with the one-time `state` this camp made. The
//    PKCE verifier and that state live in memory, for ten minutes. The `iss` the browser brings
//    back is checked here (RFC 9207; the SDK doesn't): a wrong one is always refused, and a
//    missing one when the authorization server says it sends it.
//  - A run never opens a browser and never registers a client. When a server answers 401, the
//    refresh token is tried, if there is one; when that fails the server needs signing in to
//    (SignInNeeded), and mcp.service.ts leaves its tools out.
//  - A server that answers 403 insufficient_scope wants more than was granted. The SDK tries
//    again with a refreshed token, which can't widen what was granted, so the fetch notes the
//    scopes it asked for (Kept.wanted: those and the ones granted already), the server's status
//    becomes `signin`, and the next Sign in asks for all of them. Nobody is asked during a run.
//  - The authorization server's metadata has to name, as its `issuer`, the address it was looked
//    up at (RFC 8414 section 3.3; the SDK doesn't check): metadata that names anyone else is refused.
//  - Sign-in requests (discovery, registration, tokens, revocation) go through the server's
//    guarded fetch (mcpfetch.service.ts), so they can't be pointed at a private address either.
//    The authorization server is often another site: the server's own "headers" (an API key) are
//    sent to the server's origin only, and never on a sign-in request (serverFetch).
//  - An authorization server may refuse a token request with a 200 (Slack's does: { ok: false,
//    error }), which the SDK takes for a token answer with no token in it. Such an answer is
//    handed on as the refusal OAuth has it be (refusalsRead), so what was said is what you read.

import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { auth, UnauthorizedError, type OAuthClientProvider, type OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { campFile } from "../../config/paths.js";
import { changingFile, writeJsonAtomic } from "../../utils/atomic.js";
import { registerSecret } from "../../utils/redact.js";
import { stripInvisible } from "../../utils/injection.js";
import { deleteSecret, readSecret, setSecret } from "../outposts/secrets.service.js";
import { redirectFor } from "../outposts/here.service.js";
import { guardedFetch, remoteAddress } from "./mcpfetch.service.js";

export const MCP_AUTH_PATH = campFile("mcp-auth.json");
const MCP_PATH = campFile("mcp.json");
// Where an authorization server sends the browser back to.
export const CALLBACK_PATH = "/oauth/mcp";
const PENDING_MS = 10 * 60_000; // how long a sign-in may take, from the button to the way back
const PENDING_MAX = 20;
const REVOKE_MS = 5_000;

export type OAuthConfig = { clientId?: string; clientSecret?: string; scope?: string };
// What this file reads of a remote server's entry in camp/mcp.json.
export type AuthConfig = { url: string; auth?: "oauth" | "none"; oauth?: OAuthConfig };
// Does this server sign in with OAuth? When it says so, or names a client and doesn't say otherwise.
export const usesOAuth = (cfg: Pick<AuthConfig, "auth" | "oauth">): boolean =>
  cfg.auth === "oauth" || (cfg.auth === undefined && !!cfg.oauth && typeof cfg.oauth === "object");

// Something about a sign-in that didn't work, in words for the person signing in.
export class McpAuthError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
// A server that wants signing in to (again): its status is `signin`, and its tools are left out.
export class SignInNeeded extends Error {
  constructor(message = "It needs you to sign in: press Sign in on its card in Settings → Connectors.") { super(message); }
}
// Did a connection or a call fail because the server no longer lets the camp in?
export const needsSignIn = (e: unknown): boolean =>
  e instanceof SignInNeeded || e instanceof UnauthorizedError || (e as { code?: unknown } | null)?.code === 401;

// ---------- What's kept ----------
// camp/mcp-auth.json, by server name. Nothing here is a secret.
type Kept = {
  url: string;                      // the address it was signed in at: the tokens are for that address alone
  issuer?: string;                  // the authorization server, as discovery reached it
  discovery?: OAuthDiscoveryState;  // what discovery found (the endpoints, the resource)
  scope?: string;                   // the scopes granted
  wanted?: string;                  // the scopes the server said it needs (403 insufficient_scope), with those granted: what the next sign-in asks for
  expiresAt?: number;               // when the access token runs out (ms)
  signedIn?: boolean;
  signedInAt?: number;
};
function readAll(): Record<string, Kept> {
  try {
    const servers = JSON.parse(readFileSync(MCP_AUTH_PATH, "utf8"))?.servers;
    return servers && typeof servers === "object" && !Array.isArray(servers) ? servers : {};
  } catch { return {}; }
}
const writeAll = (servers: Record<string, Kept>) => writeJsonAtomic(MCP_AUTH_PATH, { servers }, { mode: 0o600 });
const own = <T>(all: Record<string, T>, name: string): T | undefined => (Object.hasOwn(all, name) ? all[name] : undefined);
// What's kept for a server at this address; what was kept for another address doesn't count.
function kept(name: string, url: string): Kept | undefined {
  const k = own(readAll(), name);
  return k && typeof k === "object" && k.url === url ? k : undefined;
}
function keep(name: string, url: string, change: Partial<Kept>) {
  return changingFile(MCP_AUTH_PATH, () => {
    const all = readAll(), was = own(all, name);
    const same = was && typeof was === "object" && was.url === url;
    if (was && !same) forgetSecrets(name); // signed in at another address: none of that carries over
    const next: Kept = { ...(same ? was : {}), ...change, url };
    for (const key of Object.keys(next) as (keyof Kept)[]) if (next[key] === undefined) delete next[key];
    writeAll({ ...all, [name]: next });
  });
}

// The names a server's secrets go by. A name that isn't already plain gets a few characters of
// its hash, so "My Server" and "my-server" don't share a token.
function slug(name: string): string {
  const plain = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return plain === name ? plain : `${plain || "server"}-${createHash("sha256").update(name).digest("hex").slice(0, 8)}`;
}
type Part = "refresh" | "client" | "access";
const secretName = (name: string, part: Part) => `mcp.${slug(name)}.${part}`;

// What's in memory, by server name: the access token, and whatever the store couldn't keep.
type Held = Partial<Record<Part, string>>;
const held = new Map<string, Held>();
const holding = (name: string): Held => held.get(name) ?? (held.set(name, {}), held.get(name)!);

// Keep a secret: in the store when it takes it, and in memory when it doesn't (or `memory` says
// to hold it there as well). Gives back whether the store has it.
function put(name: string, part: Part, value: string, memory = false): boolean {
  registerSecret(value, "secret");
  const stored = setSecret(secretName(name, part), value).ok;
  if (!stored) deleteSecret(secretName(name, part)); // not an older one left behind in its place
  if (stored && !memory) delete holding(name)[part];
  else holding(name)[part] = value;
  return stored;
}
function take(name: string, part: Part, fresh = false): string | undefined {
  // The store first for what can change under us (another process of this camp refreshing the
  // token); memory first for the access token, which is only ever this process's own.
  const mine = held.get(name)?.[part];
  if (part === "access" && mine) return mine;
  const value = readSecret(secretName(name, part), { fresh }).value ?? mine;
  if (value) registerSecret(value, "secret");
  return value;
}
function drop(name: string, part: Part) {
  deleteSecret(secretName(name, part));
  const h = held.get(name);
  if (h) delete h[part];
}
function forgetSecrets(name: string) {
  for (const part of ["refresh", "access", "client"] as const) drop(name, part);
}

// A client the camp registered for itself, as it's written in the store.
type StoredClient = { client_id: string; client_secret?: string; client_secret_expires_at?: number; token_endpoint_auth_method?: string; issuer?: string; redirect?: string };
function storedClient(name: string): StoredClient | undefined {
  try {
    const c = JSON.parse(take(name, "client") ?? "null");
    if (!c || typeof c.client_id !== "string") return undefined;
    if (c.client_secret_expires_at && c.client_secret_expires_at * 1000 < Date.now()) return undefined;
    if (typeof c.client_secret === "string") registerSecret(c.client_secret, "secret");
    return c;
  } catch { return undefined; }
}
// The client named in camp/mcp.json, if one is.
function givenClient(cfg: AuthConfig): { client_id: string; client_secret?: string } | undefined {
  const id = cfg.oauth?.clientId;
  if (typeof id !== "string" || !id.trim()) return undefined;
  const secret = typeof cfg.oauth?.clientSecret === "string" && cfg.oauth.clientSecret ? cfg.oauth.clientSecret : undefined;
  if (secret) registerSecret(secret, "secret");
  return { client_id: id.trim(), ...(secret ? { client_secret: secret } : {}) };
}
const scopeOf = (cfg: AuthConfig): string | undefined => (typeof cfg.oauth?.scope === "string" && cfg.oauth.scope.trim() ? cfg.oauth.scope.trim() : undefined);
// Scopes, each once, in the order first met ("read", "read write" → "read write"). A list with
// commas and no spaces is read as one too: Slack's token answer names its scopes that way.
const listed = (list: string | undefined): string[] => { const l = (list ?? "").trim(); return l.split(/\s/.test(l) ? /\s+/ : /,+/); };
function scopes(...lists: (string | undefined)[]): string | undefined {
  const all = [...new Set(lists.flatMap(listed).filter(Boolean))];
  return all.length ? all.join(" ") : undefined;
}

// ---------- The provider the SDK works through ----------
// run: a connection made for the crew, where nothing may be asked of anyone. start: you pressed
// Sign in. finish: the browser came back.
type Mode = "run" | "start" | "finish";
const said = (text: unknown, most = 200) => stripInvisible(String(text ?? "")).replace(/\s+/g, " ").trim().slice(0, most);

// An address a sign-in may use: https, or http on this machine only.
function signInAddress(what: string, where: unknown): URL {
  const at = remoteAddress(where);
  if ("problem" in at) throw new McpAuthError(`Its sign-in can't be used: ${what} (${said(where, 120)}) has to be an https address.`, 502);
  return at.url;
}
const ENDPOINTS = ["authorization_endpoint", "token_endpoint", "registration_endpoint", "revocation_endpoint"] as const;

class SignIn implements OAuthClientProvider {
  verifier?: string;        // start: what the SDK made; finish: what was remembered
  authorizationUrl?: URL;   // start: where to send the browser
  requested?: string;       // the scopes asked for
  private used?: string;    // the refresh token last handed to the SDK
  constructor(readonly name: string, readonly cfg: AuthConfig, readonly url: string, readonly mode: Mode, readonly redirect: string, private readonly oneTime = "") {}

  get redirectUrl() { return this.redirect; }
  get clientMetadata(): OAuthClientMetadata {
    const scope = scopeOf(this.cfg);
    return {
      client_name: "Outpost", redirect_uris: [this.redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
      token_endpoint_auth_method: "none", ...(scope ? { scope } : {}),
    };
  }
  state() { return this.oneTime; }

  // The client named in camp/mcp.json first; else the one the camp registered, as long as it was
  // registered for the address the browser comes back to now.
  clientInformation(): OAuthClientInformationMixed | undefined {
    const given = givenClient(this.cfg);
    if (given) return given;
    const c = storedClient(this.name);
    if (c && (this.mode === "run" || c.redirect === this.redirect)) {
      return { client_id: c.client_id, ...(c.client_secret ? { client_secret: c.client_secret } : {}), ...(c.token_endpoint_auth_method ? { token_endpoint_auth_method: c.token_endpoint_auth_method } : {}), ...(c.issuer ? { issuer: c.issuer } : {}) } as OAuthClientInformationMixed;
    }
    if (this.mode !== "start") throw new UnauthorizedError("no client to sign in with"); // (only you pressing Sign in registers one)
    return undefined;
  }
  saveClientInformation(info: OAuthClientInformationMixed) {
    if (this.mode === "run" || givenClient(this.cfg)) return; // (the one in camp/mcp.json stays where it is)
    const full = info as StoredClient;
    const client: StoredClient = {
      client_id: full.client_id, client_secret: full.client_secret, client_secret_expires_at: full.client_secret_expires_at,
      token_endpoint_auth_method: full.token_endpoint_auth_method, issuer: full.issuer, redirect: this.redirect,
    };
    if (client.client_secret) registerSecret(client.client_secret, "secret");
    put(this.name, "client", JSON.stringify(client));
  }

  tokens(): OAuthTokens | undefined {
    const k = kept(this.name, this.url);
    if (!k?.signedIn) return undefined;
    const access = take(this.name, "access"), refresh = take(this.name, "refresh");
    if (!access && !refresh) return undefined;
    this.used = refresh;
    // (No access token, after a restart that couldn't keep one: the server answers 401 and the refresh token gets another.)
    return { access_token: access ?? "", token_type: "Bearer", ...(refresh ? { refresh_token: refresh } : {}), ...(k.scope ? { scope: k.scope } : {}), ...(k.issuer ? { issuer: k.issuer } : {}) } as OAuthTokens;
  }
  saveTokens(tokens: OAuthTokens) {
    const was = kept(this.name, this.url);
    // The access token: always in memory; in the store too when it fits (a long JWT doesn't).
    put(this.name, "access", tokens.access_token, true);
    if (tokens.refresh_token) put(this.name, "refresh", tokens.refresh_token);
    const issuer = (tokens as { issuer?: string }).issuer ?? was?.discovery?.authorizationServerUrl ?? was?.issuer;
    keep(this.name, this.url, {
      // (A new sign-in asked for what was wanted; if it was granted less, the server says so again.)
      ...(this.mode === "finish" ? { wanted: undefined } : {}),
      issuer, signedIn: true, signedInAt: this.mode === "finish" || !was?.signedInAt ? Date.now() : was.signedInAt,
      // (A token answer that names no scopes granted what was asked for.)
      scope: scopes(tokens.scope) ?? (this.mode === "finish" ? this.requested : was?.scope),
      expiresAt: typeof tokens.expires_in === "number" ? Date.now() + tokens.expires_in * 1000 : undefined,
    });
  }

  saveCodeVerifier(verifier: string) { if (this.mode === "start") this.verifier = verifier; }
  codeVerifier(): string {
    if (!this.verifier) throw new UnauthorizedError("no sign-in under way");
    return this.verifier;
  }
  // Nothing here opens a browser. start: the address is handed to the page that asked. run: it's
  // dropped, the SDK reports the server as unauthorised, and its status becomes `signin`.
  redirectToAuthorization(to: URL) {
    if (this.mode !== "start") return;
    this.authorizationUrl = signInAddress("where it sends you to sign in", to.href);
    this.requested = to.searchParams.get("scope") ?? undefined;
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    // A run with no refresh token has nothing to try: stop before anything is asked of anyone.
    if (this.mode === "run" && !(kept(this.name, this.url)?.signedIn && take(this.name, "refresh"))) throw new UnauthorizedError("not signed in");
    // Pressing Sign in looks again, in case the server's sign-in has moved.
    return this.mode === "start" ? undefined : kept(this.name, this.url)?.discovery;
  }
  saveDiscoveryState(state: OAuthDiscoveryState) {
    signInAddress("its authorization server", state.authorizationServerUrl);
    const meta = state.authorizationServerMetadata as Record<string, unknown> | undefined;
    // RFC 8414 section 3.3: the metadata names the address it was looked up at as its issuer.
    // Metadata that names another was put there by someone else (or for someone else).
    if (meta && !sameIssuer(meta.issuer, state.authorizationServerUrl)) {
      throw new McpAuthError(`Its authorization server's metadata says it's ${said(meta.issuer, 120) || "nobody"}, not ${said(state.authorizationServerUrl, 120)}, where it was looked up, so it wasn't used.`, 502);
    }
    for (const key of ENDPOINTS) if (meta?.[key] !== undefined) signInAddress(key, meta[key]);
    keep(this.name, this.url, { discovery: state, issuer: state.authorizationServerUrl });
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "tokens" || scope === "all") {
      // Another process of this camp (a job, the terminal) may have refreshed the token since it
      // was read here, which makes the one this process used stale, not the sign-in: keep what's there now.
      const now = take(this.name, "refresh", true);
      if (scope === "tokens" && now && this.used && now !== this.used) { const h = held.get(this.name); if (h) delete h.access; return; }
      drop(this.name, "refresh");
      drop(this.name, "access");
      if (kept(this.name, this.url)) keep(this.name, this.url, { signedIn: false, expiresAt: undefined });
    }
    if (scope === "client" || scope === "all") drop(this.name, "client");
    if ((scope === "discovery" || scope === "all") && kept(this.name, this.url)) keep(this.name, this.url, { discovery: undefined });
    if (scope === "verifier" || scope === "all") this.verifier = undefined;
  }
}

// Two authorization server addresses that are the same one: as parsed, with or without a final "/"
// (the SDK writes the one it looked up with a "/", and metadata usually names it without).
function sameIssuer(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const norm = (x: string) => { try { return new URL(x).href.replace(/\/$/, ""); } catch { return x.replace(/\/$/, ""); } };
  return norm(a) === norm(b);
}

// ---------- A refusal that comes as a 200 ----------
// OAuth has a refused token request answered 400 with { error }. Slack's token endpoint, like the
// rest of its Web API, answers 200 with { ok: false, error: "invalid_code" }; the SDK reads any 200
// as a token answer and reports what's missing from it, which says nothing of why. Here such an
// answer to one of a sign-in's requests becomes the 400 it stands for, under the error's own name
// and in words where the name is one of these.
// A sign-in that has gone (GONE) is OAuth's invalid_grant, so the SDK drops the tokens and the
// server asks to be signed in to again, as with any other. Everything else is handed on as an
// error the SDK only reports: it tries nothing again, and lets go of nothing kept.
const GONE = new Set(["invalid_refresh_token", "token_revoked", "token_expired"]);
const REFUSALS: Record<string, string> = {
  bad_client_secret: "the client secret in camp/mcp.json isn't this client's",
  invalid_client_id: "the client id in camp/mcp.json isn't one it knows",
  bad_redirect_uri: "the address the browser came back to isn't one this client is allowed (its redirect URLs)",
  invalid_code: "the code had run out, or was used already",
  invalid_code_verifier: "the code wasn't for this sign-in",
  invalid_refresh_token: "the sign-in has run out",
  token_revoked: "the sign-in was taken away",
  token_expired: "the sign-in has run out",
};
export function refusalsRead(base: FetchLike, signIn: (url: URL) => boolean = () => true): FetchLike {
  return async (input, init) => {
    const res = await base(input, init);
    if (res.status !== 200 || String(init?.method ?? "GET").toUpperCase() !== "POST") return res;
    if (!/\bjson\b/i.test(res.headers.get("content-type") ?? "")) return res;
    let url: URL;
    try { url = new URL(String(input)); } catch { return res; }
    if (!signIn(url)) return res;
    const body = await res.clone().json().catch(() => null) as { ok?: unknown; error?: unknown; access_token?: unknown } | null;
    if (!body || typeof body !== "object" || body.ok !== false || typeof body.error !== "string" || body.access_token !== undefined) return res;
    const name = said(body.error, 60).replace(/[^\w.-]+/g, "_") || "unknown";
    const words = REFUSALS[name];
    return new Response(JSON.stringify({
      error: GONE.has(name) ? "invalid_grant" : "server_error",
      error_description: words ? `${words} (the authorization server said ${name})` : `the authorization server said ${name}`,
    }), { status: 400, headers: { "content-type": "application/json" } });
  };
}

// ---------- For a connection (mcp.service.ts) ----------
// Is this one of the requests a sign-in makes (discovery, registration, tokens, revocation)?
function signInRequest(name: string, home: string, url: URL): boolean {
  if (url.pathname.includes("/.well-known/")) return true;
  const k = kept(name, home);
  const meta = k?.discovery?.authorizationServerMetadata as Record<string, unknown> | undefined;
  const same = (where: unknown) => { try { const u = new URL(String(where)); return u.origin === url.origin && u.pathname === url.pathname; } catch { return false; } };
  if (ENDPOINTS.some((key) => meta?.[key] !== undefined && same(meta[key]))) return true;
  // (An authorization server with no metadata is asked at these, by the SDK.)
  return !meta && ["/authorize", "/token", "/register"].includes(url.pathname);
}

// What a remote server that signs in with OAuth is connected with: the SDK's provider, and the
// fetch its transport uses. `headers` (the server's own, from camp/mcp.json) go on requests to
// the server's origin that aren't a sign-in's, under whatever the transport set itself (the
// token it was given wins over a header written by hand).
export function authFor(name: string, cfg: AuthConfig, home: URL): { provider: OAuthClientProvider; fetch: (headers: Record<string, string>) => FetchLike } {
  const provider = new SignIn(name, cfg, home.href, "run", redirectFor(undefined, CALLBACK_PATH));
  const base = refusalsRead(guardedFetch(home), (url) => signInRequest(name, home.href, url));
  return { provider, fetch: (headers) => scopeWatch(serverFetch(base, name, home, headers), name, home) };
}

// The scope a 403's WWW-Authenticate asks for, when its error is insufficient_scope ("" when it
// names none); null when that isn't what it says.
export function insufficientScope(header: string | null): string | null {
  if (!header || !/\berror\s*=\s*"?insufficient_scope"?/i.test(header)) return null;
  return header.match(/\bscope\s*=\s*"([^"]*)"/i)?.[1] ?? header.match(/\bscope\s*=\s*([^\s,]+)/i)?.[1] ?? "";
}
// The server's own answers, watched for one saying it needs more than was granted.
function scopeWatch(base: FetchLike, name: string, home: URL): FetchLike {
  return async (input, init) => {
    const res = await base(input, init);
    if (res.status === 403) {
      const url = new URL(String(input));
      const asked = url.origin === home.origin && !signInRequest(name, home.href, url) ? insufficientScope(res.headers.get("www-authenticate")) : null;
      if (asked !== null) wantScope(name, home.href, asked);
    }
    return res;
  };
}
// Note that the server wants `asked` as well as what was granted (and anything it wanted before).
function wantScope(name: string, url: string, asked: string) {
  const k = kept(name, url);
  if (!k?.signedIn) return;
  const cfg = entry(name);
  keep(name, url, { wanted: scopes(k.scope, k.wanted, asked) ?? scopes(cfg ? scopeOf(cfg) : undefined) ?? "" });
}
// Has the server said it needs more than was granted, since you last signed in?
export const wantsMoreScope = (name: string, url: string): boolean => typeof kept(name, url)?.wanted === "string";
export function serverFetch(base: FetchLike, name: string, home: URL, headers: Record<string, string>): FetchLike {
  return (input, init) => {
    const url = new URL(String(input));
    if (!Object.keys(headers).length || url.origin !== home.origin || signInRequest(name, home.href, url)) return base(input, init);
    const all = new Headers(headers);
    new Headers(init?.headers).forEach((value, key) => all.set(key, value));
    return base(input, { ...init, headers: all });
  };
}

// For a server's card: how it signs in, and whether the camp is signed in to it.
export function authStatus(name: string, cfg: AuthConfig): { auth: "oauth" | "none"; signedIn?: boolean; expiresAt?: number; scope?: string; wantsScope?: string } {
  if (!usesOAuth(cfg)) return { auth: "none" };
  const at = remoteAddress(cfg.url);
  const k = "url" in at ? kept(name, at.url.href) : undefined;
  return {
    auth: "oauth", signedIn: !!k?.signedIn, ...(k?.signedIn && k.expiresAt ? { expiresAt: k.expiresAt } : {}), ...(k?.signedIn && k.scope ? { scope: scopes(k.scope) ?? k.scope } : {}),
    ...(typeof k?.wanted === "string" ? { wantsScope: scopes(scopeOf(cfg), k.wanted) ?? "" } : {}),
  };
}

// ---------- Signing in, by hand ----------
// A server's entry in camp/mcp.json, read as it is now.
function entry(name: string): AuthConfig | undefined {
  try {
    const servers = JSON.parse(readFileSync(MCP_PATH, "utf8"))?.servers;
    const cfg = servers && typeof servers === "object" ? own(servers as Record<string, AuthConfig>, name) : undefined;
    return cfg && typeof cfg === "object" && typeof cfg.url === "string" ? cfg : undefined;
  } catch { return undefined; }
}
function oauthServer(name: string): { cfg: AuthConfig; home: URL } {
  const cfg = entry(name);
  if (!cfg) throw new McpAuthError(`There's no remote MCP server called "${said(name, 80)}" in camp/mcp.json.`, 404);
  if (!usesOAuth(cfg)) throw new McpAuthError(`"${said(name, 80)}" isn't set to sign in. Add "auth": "oauth" to its entry in camp/mcp.json.`);
  const at = remoteAddress(cfg.url);
  if ("problem" in at) throw new McpAuthError(`It can't be reached: ${at.problem}.`);
  return { cfg, home: at.url };
}

type Pending = { name: string; url: string; redirect: string; verifier: string; requested?: string; at: number };
const pending = new Map<string, Pending>();
function prune(now = Date.now()) {
  for (const [state, p] of pending) if (now - p.at > PENDING_MS) pending.delete(state);
  while (pending.size >= PENDING_MAX) pending.delete(pending.keys().next().value!);
}
// What the SDK or the other side said went wrong, for the person signing in.
const because = (e: unknown) => (e instanceof McpAuthError ? e : new McpAuthError(`The sign-in didn't go through: ${said((e as Error)?.message ?? e)}`, 502));

// Start signing in to a server: gives back the address to open in a browser on this machine.
// `redirect` is where that browser is sent back to (redirectFor(origin, CALLBACK_PATH)). Whatever
// the camp was signed in with is let go first, so this always ends with you at the server's own page.
export async function startSignIn(name: string, redirect: string): Promise<{ url: string }> {
  const { cfg, home } = oauthServer(name);
  // What camp/mcp.json asks for, and what the server said it needs on top of what was granted.
  const scope = scopes(scopeOf(cfg), kept(name, home.href)?.wanted);
  prune();
  for (const [state, p] of pending) if (p.name === name) pending.delete(state); // one sign-in to a server at a time
  drop(name, "refresh");
  drop(name, "access");
  if (kept(name, home.href)) keep(name, home.href, { signedIn: false, expiresAt: undefined });
  const state = randomBytes(24).toString("base64url");
  const provider = new SignIn(name, cfg, home.href, "start", redirect, state);
  try {
    await auth(provider, { serverUrl: home, scope, fetchFn: guardedFetch(home) });
  } catch (e) { throw because(e); }
  if (!provider.authorizationUrl || !provider.verifier) throw new McpAuthError("The server gave no address to sign in at.", 502);
  pending.set(state, { name, url: home.href, redirect, verifier: provider.verifier, requested: provider.requested, at: Date.now() });
  return { url: provider.authorizationUrl.href };
}

// The browser came back ({ state, code, iss? } or { state, error }): check it's the answer to a
// sign-in this camp started, from the authorization server it was started with, and trade the
// code for tokens. Gives back the server's name, for the caller to reconnect.
export async function finishSignIn(params: URLSearchParams): Promise<{ name: string }> {
  prune();
  const state = params.get("state") ?? "";
  const p = pending.get(state);
  if (!p) throw new McpAuthError("That sign-in wasn't started here, or it took too long. Start again from Settings → Connectors.");
  pending.delete(state); // once only, whatever happens next
  const cfg = entry(p.name);
  const at = cfg && usesOAuth(cfg) ? remoteAddress(cfg.url) : undefined;
  if (!cfg || !at || "problem" in at || at.url.href !== p.url) throw new McpAuthError("That server's entry in camp/mcp.json changed while you were signing in. Start again from Settings → Connectors.");
  const k = kept(p.name, p.url);
  const meta = k?.discovery?.authorizationServerMetadata as { issuer?: string; authorization_response_iss_parameter_supported?: boolean } | undefined;
  // RFC 9207: the answer says who it's from. One that names anyone but the authorization server
  // this sign-in went to is refused; so is one that names nobody when that server says it always does.
  const expected = meta?.issuer ?? k?.issuer, iss = params.get("iss");
  if (iss !== null && iss !== expected) throw new McpAuthError("The answer came from a different authorization server than the one this sign-in went to, so it wasn't used.");
  if (iss === null && meta?.authorization_response_iss_parameter_supported === true) throw new McpAuthError("The answer didn't say which authorization server it came from, and this one always does, so it wasn't used.");
  const error = params.get("error");
  if (error) throw new McpAuthError(error === "access_denied" ? "You didn't allow it, so nothing was signed in." : `The authorization server said: ${said(params.get("error_description") || error)}`);
  const code = params.get("code");
  if (!code) throw new McpAuthError("The answer had no code in it.");
  const provider = new SignIn(p.name, cfg, p.url, "finish", p.redirect);
  provider.verifier = p.verifier;
  provider.requested = p.requested;
  let result: string;
  try {
    result = await auth(provider, { serverUrl: at.url, authorizationCode: code, fetchFn: refusalsRead(guardedFetch(at.url)) });
  } catch (e) { throw because(e); }
  if (result !== "AUTHORIZED") throw new McpAuthError("The authorization server didn't give a token for that code.", 502);
  return { name: p.name };
}

// Sign out of a server: the tokens are revoked where the authorization server has somewhere to
// do that (as well as can be: it not answering doesn't keep you signed in here), and everything
// kept for the server is deleted, the client the camp registered included.
export async function signOut(name: string): Promise<void> {
  const k = own(readAll(), name);
  for (const [state, p] of pending) if (p.name === name) pending.delete(state);
  if (k && typeof k === "object" && typeof k.url === "string") await revoke(name, k).catch(() => { /* signed out here all the same */ });
  forgetSecrets(name);
  held.delete(name);
  changingFile(MCP_AUTH_PATH, () => {
    const all = readAll();
    if (Object.hasOwn(all, name)) { delete all[name]; writeAll(all); }
  });
}
async function revoke(name: string, k: Kept) {
  const where = (k.discovery?.authorizationServerMetadata as { revocation_endpoint?: string } | undefined)?.revocation_endpoint;
  const cfg = entry(name);
  const client = (cfg && givenClient(cfg)) ?? storedClient(name);
  if (!where || !client) return;
  const home = new URL(k.url);
  const to = signInAddress("revocation_endpoint", where);
  const send = guardedFetch(home);
  for (const [part, hint] of [["refresh", "refresh_token"], ["access", "access_token"]] as const) {
    const token = take(name, part);
    if (!token) continue;
    const body = new URLSearchParams({ token, token_type_hint: hint });
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (client.client_secret) headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(client.client_id)}:${encodeURIComponent(client.client_secret)}`).toString("base64")}`;
    else body.set("client_id", client.client_id);
    try {
      const res = await send(to, { method: "POST", headers, body, signal: AbortSignal.timeout(REVOKE_MS) });
      await res.body?.cancel();
    } catch { /* it didn't answer: the tokens are deleted here regardless */ }
  }
}

// As after a restart: what's in memory is gone, what's kept stays. For tests.
export function forgetMcpAuthForTests() { held.clear(); pending.clear(); }
