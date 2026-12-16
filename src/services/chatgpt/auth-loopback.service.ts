import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { AuthError, dynamicClient, issuer, resource, scopes } from "./auth-oauth.service.js";

export async function systemBrowser(url: string) {
  const child = spawn(process.platform === "darwin" ? "/usr/bin/open" : "/usr/bin/xdg-open", [url], { stdio: "ignore" });
  const [code] = await once(child, "exit");
  if (code !== 0) throw new AuthError("unavailable");
}

const random = () => randomBytes(32).toString("base64url");
interface Callback {
  code: string;
  clientId: string;
  redirect: string;
  verifier: string;
  nonce: string;
}

// Only the local system browser receives the URL. Even a rejected callback consumes the attempt.
export async function listen(hostId: string, returning: string | undefined, signal: AbortSignal, expires: number,
  open: (url: string) => Promise<void>, complete: (callback: Callback) => Promise<void>, fail: (error: unknown) => void) {
  const state = random(), nonce = random(), verifier = random();
  let used = false;
  const server = createServer();
  const close = () => { server.close(); server.closeAllConnections(); };
  signal.throwIfAborted();
  server.listen({ host: "127.0.0.1", port: 0, signal });
  try {
    await once(server, "listening", { signal });
    const address = server.address();
    if (!address || typeof address === "string") throw new AuthError("unavailable");
    const host = `127.0.0.1:${address.port}`;
    const redirect = `http://${host}/auth/callback`;
    server.on("error", fail);
    signal.addEventListener("abort", close, { once: true });
    server.on("request", (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Connection", "close");
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      const raw = req.url ?? "";
      if (used || req.method !== "GET" || req.headers.host !== host || raw.split("?")[0] !== "/auth/callback" || raw.includes("#")) {
        res.writeHead(404).end();
        return;
      }
      used = true;
      server.close();
      res.once("finish", close);
      try {
        const params = new URL(raw, redirect).searchParams;
        if (signal.aborted || Date.now() >= expires) throw new AuthError("timeout");
        if (params.getAll("state").length !== 1 || params.get("state") !== state) throw new AuthError("identity");
        if (params.has("error")) throw new AuthError("permission");
        const code = params.get("code"), clientId = params.get("client_id") ?? returning;
        if (params.getAll("client_id").length > 1 || !clientId || !/^[!-~]+$/.test(clientId) || clientId === dynamicClient
          || (returning && returning !== clientId) || params.getAll("code").length !== 1 || !code?.trim()) throw new AuthError("identity");
        res.writeHead(200).end("Return to The Outpost to check your connection.");
        void complete({ code, clientId, redirect, verifier, nonce }).catch(fail);
      } catch (error) {
        res.writeHead(400).end("Sign-in failed. Return to The Outpost.");
        fail(error);
      }
    });
    const params = new URLSearchParams({ client_id: returning ?? dynamicClient, ...(!returning && { agent_name_hint: "The Outpost" }),
      ext_agent_host_id: hostId, response_type: "code", redirect_uri: redirect, scope: scopes, resource, state, nonce,
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") });
    await open(`${issuer}/api/accounts/authorize?${params}`);
  } catch (error) { close(); throw error; }
}
