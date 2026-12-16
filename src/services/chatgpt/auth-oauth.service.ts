import { createLocalJWKSet, jwtVerify } from "jose";
import type { PlanIssue } from "../../shared/chatgpt-plan.js";
import type { Registration, TokenSet } from "./contracts.js";

export const issuer = "https://auth.openai.com";
export const resource = "https://api.openai.com/v1";
export const scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
export const dynamicClient = "dynamic_agent_client";
export type OAuthHttp = (url: string, init: RequestInit) => Promise<Response>;
export class AuthError extends Error {
  constructor(readonly issue: PlanIssue) { super(issue); }
}
export function permitted(tokens: TokenSet) {
  return ["resource.invoke", "chatgpt.tokens.use.direct"].every(scope => tokens.grantedScopes.includes(scope));
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function opaque(value: unknown): value is string {
  return typeof value === "string" && /^[!-~]+$/.test(value);
}
function credentials(body: Record<string, unknown>, old?: TokenSet): TokenSet {
  const { access_token, expires_in, scope, token_type } = body;
  const refreshToken = body.refresh_token === undefined ? old?.refreshToken : body.refresh_token;
  if (!opaque(access_token) || !opaque(refreshToken) || (token_type !== undefined && String(token_type).toLowerCase() !== "bearer")
    || typeof expires_in !== "number" || expires_in <= 0 || !Number.isSafeInteger(expires_in * 1000 + Date.now())) throw new AuthError("invalid_response");
  // RFC 6749: an omitted refresh scope retains the prior grant. Never substitute requested scopes.
  const grantedScopes = scope === undefined && old ? old.grantedScopes : typeof scope === "string" ? scope.split(" ").filter(Boolean) : [];
  return { epoch: old?.epoch ?? 0, accessToken: access_token, refreshToken, grantedScopes, expiresAtMs: Date.now() + expires_in * 1000 };
}

export function oauth(http: OAuthHttp) {
  async function request(url: string, fields?: Record<string, string>, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(15_000);
    return http(url, {
      redirect: "error", credentials: "omit", cache: "no-store", signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      ...(fields ? { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() } : {}),
    });
  }
  async function json(url: string, fields?: Record<string, string>, signal?: AbortSignal) {
    const response = await request(url, fields, signal);
    const body: unknown = await response.json();
    if (!object(body)) throw new AuthError("invalid_response");
    if (!response.ok || body.error !== undefined) {
      if ((response.status === 400 || response.status === 401) && ["invalid_grant", "invalid_client"].includes(String(body.error))) throw new AuthError("identity");
      throw new AuthError("unavailable");
    }
    return body;
  }
  async function discover(field: "jwks_uri" | "revocation_endpoint", signal?: AbortSignal) {
    const doc = await json(`${issuer}/.well-known/openid-configuration`, undefined, signal);
    const url = doc[field];
    if (doc.issuer !== issuer || typeof url !== "string" || !url.startsWith(`${issuer}/`) || new URL(url).origin !== issuer) throw new AuthError("identity");
    return url;
  }
  async function verify(raw: unknown, clientId: string, nonce: string, signal: AbortSignal) {
    if (!opaque(raw)) throw new AuthError("identity");
    const jwks = await json(await discover("jwks_uri", signal), undefined, signal);
    if (!Array.isArray(jwks.keys) || !jwks.keys.every(object)) throw new AuthError("invalid_response");
    try {
      const { payload } = await jwtVerify(raw, createLocalJWKSet({ keys: jwks.keys }), {
        algorithms: ["RS256", "ES256"], issuer, audience: clientId, requiredClaims: ["exp", "sub", "nonce"],
      });
      if (!opaque(payload.sub) || payload.nonce !== nonce || (payload.azp !== undefined && payload.azp !== clientId)
        || (Array.isArray(payload.aud) && payload.aud.length !== 1)) throw new AuthError("identity");
      const label = typeof payload.email === "string" && /^[^\s@]+@[^\s@]+$/.test(payload.email) ? payload.email.slice(0, 254) : "ChatGPT account";
      return { issuer, subject: payload.sub, clientId, label };
    } catch { throw new AuthError("identity"); }
  }
  const endpoint = `${issuer}/api/accounts/oauth/token`;
  return {
    async exchange(code: string, clientId: string, redirect: string, verifier: string, nonce: string, signal: AbortSignal) {
      const body = await json(endpoint, { grant_type: "authorization_code", client_id: clientId, code,
        code_verifier: verifier, redirect_uri: redirect, resource }, signal);
      if (body.client_id !== undefined && body.client_id !== clientId) throw new AuthError("identity");
      const identity = await verify(body.id_token, clientId, nonce, signal);
      return { identity, tokens: credentials(body) };
    },
    async refresh(registration: Registration, old: TokenSet) {
      const body = await json(endpoint, { grant_type: "refresh_token", client_id: registration.clientId, refresh_token: old.refreshToken, resource });
      if (body.client_id !== undefined && body.client_id !== registration.clientId) throw new AuthError("identity");
      return credentials(body, old);
    },
    async revoke(clientId: string, token: string) {
      try {
        const response = await request(await discover("revocation_endpoint"), { client_id: clientId, token, token_type_hint: "refresh_token" });
        await response.body?.cancel();
        return response.status === 200;
      } catch { return false; }
    },
  };
}
