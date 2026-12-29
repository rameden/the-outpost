// A small OAuth 2.1 authorization server for tests, on a port of this machine: its metadata
// (/.well-known/oauth-authorization-server), dynamic client registration (/register), the page a
// browser is sent to (/authorize, which approves at once and sends the browser back with a code),
// the token endpoint (/token: a code with its PKCE verifier, or a refresh token, which is used
// once and replaced) and /revoke. Started inside the test's own process:
//   const as = await startOAuth();
//   as.issuer, as.valid (the access tokens it honours now: give this Set to startHttpMcp's oauth),
//   as.refresh (the refresh tokens it honours), as.seen, as.options, await as.close()
// options can be changed as a test goes:
//   register: false   no /register, and none in the metadata (a client has to be given in advance)
//   revoke: false     no /revoke
//   sendsIss: false   the metadata doesn't promise an `iss` on the way back
//   iss: "omit" | "<some issuer>"   leave `iss` off the way back, or name someone else
//   accessSize: n     how long an access token is
//   metaIssuer: "<url>"   the issuer its metadata names, when it isn't its own address
//   okFalse: true     /token answers the way Slack's does: a refusal is a 200 with { ok: false, error }
//                     in Slack's own names, a token comes with ok: true, and the secret goes in the form
// as.granted is a Map of each access token to the scopes it was granted (give it to startHttpMcp's oauth too).
//   clients: { id: secret }   clients registered in advance (a secret of "" is a public client)
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";

export async function startOAuth(given = {}) {
  const options = { register: true, revoke: true, sendsIss: true, iss: undefined, accessSize: 43, clients: {}, ...given };
  // Everything it was asked: each request (method, path, headers), and what was sent to each endpoint.
  const seen = { requests: [], register: [], authorize: [], token: [], revoke: [] };
  const clients = new Map(); // client_id → { secret, redirect_uris }
  const codes = new Map();   // code → { client_id, redirect_uri, challenge, scope, resource }
  const refresh = new Map(); // refresh token → { client_id, scope }
  const valid = new Set();
  const granted = new Map(); // access token → its scopes
  const make = (n = 32) => randomBytes(n).toString("base64url");
  const access = (scope) => { const t = make(Math.ceil(options.accessSize * 0.75)).slice(0, options.accessSize); valid.add(t); if (scope) granted.set(t, scope); return t; };
  const json = (res, status, body) => res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
  // /token saying no: as OAuth has it, or (okFalse) as Slack does, under Slack's name for it.
  const refuse = (res, status, error, slack) => (options.okFalse ? json(res, 200, { ok: false, error: slack }) : json(res, status, { error }));
  const token = (res, body) => json(res, 200, options.okFalse ? { ok: true, ...body } : body);
  const clientOf = (id) => clients.get(id) ?? (id in options.clients ? { secret: options.clients[id], redirect_uris: null } : undefined);
  // The client a request to /token or /revoke is from, by Basic or by the form: null when it's wrong.
  const from = (req, form) => {
    const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    const [id, secret] = basic ? Buffer.from(basic, "base64").toString("utf8").split(":").map(decodeURIComponent) : [form.get("client_id"), form.get("client_secret") ?? ""];
    const client = clientOf(id);
    return client && (client.secret ?? "") === (secret ?? "") ? id : null;
  };

  const http = createServer(async (req, res) => {
    try {
      const issuer = `http://127.0.0.1:${http.address().port}`;
      const at = new URL(req.url, issuer);
      seen.requests.push({ method: req.method, path: at.pathname, headers: { ...req.headers } });
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks).toString("utf8");

      if (at.pathname === "/.well-known/oauth-authorization-server") {
        return json(res, 200, {
          issuer: options.metaIssuer ?? issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`,
          ...(options.register ? { registration_endpoint: `${issuer}/register` } : {}),
          ...(options.revoke ? { revocation_endpoint: `${issuer}/revoke` } : {}),
          response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: options.okFalse ? ["client_secret_post"] : ["none", "client_secret_basic", "client_secret_post"],
          authorization_response_iss_parameter_supported: !!options.sendsIss,
        });
      }
      if (at.pathname === "/register" && req.method === "POST" && options.register) {
        const asked = JSON.parse(body);
        seen.register.push(asked);
        const client_id = `client_${make(9)}`;
        clients.set(client_id, { secret: "", redirect_uris: asked.redirect_uris });
        return json(res, 201, { ...asked, client_id, client_id_issued_at: Math.floor(Date.now() / 1000) });
      }
      if (at.pathname === "/authorize" && req.method === "GET") {
        const q = Object.fromEntries(at.searchParams);
        seen.authorize.push(q);
        const client = clientOf(q.client_id);
        if (!client || (client.redirect_uris && !client.redirect_uris.includes(q.redirect_uri))) return json(res, 400, { error: "invalid_client" });
        if (q.response_type !== "code" || q.code_challenge_method !== "S256" || !q.code_challenge) return json(res, 400, { error: "invalid_request" });
        const code = make(18);
        codes.set(code, { client_id: q.client_id, redirect_uri: q.redirect_uri, challenge: q.code_challenge, scope: q.scope, resource: q.resource });
        const back = new URL(q.redirect_uri);
        back.searchParams.set("code", code);
        if (q.state) back.searchParams.set("state", q.state);
        if (options.iss !== "omit" && (options.sendsIss || options.iss)) back.searchParams.set("iss", options.iss ?? issuer);
        return res.writeHead(302, { location: back.href }).end();
      }
      if (at.pathname === "/token" && req.method === "POST") {
        const form = new URLSearchParams(body);
        seen.token.push({ ...Object.fromEntries(form), authorization: req.headers.authorization });
        const id = from(req, form);
        if (!id) return refuse(res, 401, "invalid_client", "bad_client_secret");
        if (form.get("grant_type") === "authorization_code") {
          const c = codes.get(form.get("code"));
          codes.delete(form.get("code")); // once only
          const proved = c && createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") === c.challenge;
          if (!c || !proved || c.client_id !== id || c.redirect_uri !== form.get("redirect_uri")) return refuse(res, 400, "invalid_grant", "invalid_code");
          const again = make();
          refresh.set(again, { client_id: id, scope: c.scope });
          return token(res, { access_token: access(c.scope), token_type: "Bearer", expires_in: 3600, refresh_token: again, ...(c.scope ? { scope: c.scope } : {}) });
        }
        if (form.get("grant_type") === "refresh_token") {
          const r = refresh.get(form.get("refresh_token"));
          if (!r || r.client_id !== id) return refuse(res, 400, "invalid_grant", "invalid_refresh_token");
          refresh.delete(form.get("refresh_token"));
          const again = make();
          refresh.set(again, r);
          return token(res, { access_token: access(r.scope), token_type: "Bearer", expires_in: 3600, refresh_token: again, ...(r.scope ? { scope: r.scope } : {}) });
        }
        return refuse(res, 400, "unsupported_grant_type", "invalid_grant_type");
      }
      if (at.pathname === "/revoke" && req.method === "POST" && options.revoke) {
        const form = new URLSearchParams(body);
        seen.revoke.push({ ...Object.fromEntries(form), authorization: req.headers.authorization });
        if (!from(req, form)) return json(res, 401, { error: "invalid_client" });
        refresh.delete(form.get("token"));
        valid.delete(form.get("token"));
        return res.writeHead(200).end();
      }
      res.writeHead(404).end();
    } catch {
      if (!res.headersSent) res.writeHead(400).end();
    }
  });
  await new Promise((ok, no) => { http.once("error", no); http.listen(0, "127.0.0.1", ok); });
  const issuer = `http://127.0.0.1:${http.address().port}`;
  return {
    issuer, origin: issuer, options, seen, valid, refresh, granted,
    close: () => new Promise((ok) => { http.closeAllConnections?.(); http.close(() => ok()); }),
  };
}
