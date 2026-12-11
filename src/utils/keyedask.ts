// Asking a server on this machine with a key both ends hold, without the key ever going to the
// port. Whatever answers on the port may not be the server: a process that took the port while the
// server was down, or (macOS) one that bound 127.0.0.1 in front of a server listening on every
// address, which the system lets it do, and which can then pass each request on to the real one.
// So the asker sends a proof, an HMAC under the key of this one request (method, path, Host, when,
// a nonce and its body), and the server answers sealed (AES-GCM, under a key made from the shared
// key and that nonce), status and all. Whatever sits on the port sees a proof it can't use for
// anything but this request, once, and an answer it can't read or forge. Asking first whether the
// listener knows the key and then sending the key wouldn't do: a listener that passes requests on
// would pass that question on too, and be sent the key.
//
// The asker gets either the answer the key's holder gave or an AskError: nothing answered, or what
// answered can't show it holds the key (a server from before asks like this, one with another key,
// or something else on the port). Either way nothing more is sent.

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";

const VERSION = "k1";
// How old a proof may be when it arrives. Both ends read the same clock.
export const PROOF_WINDOW_MS = 30_000;

const sha256 = (data: string) => createHash("sha256").update(data).digest("hex");
const macOf = (key: string, parts: string[]) => createHmac("sha256", key).update(parts.join("\n")).digest("hex");
const sealKeyOf = (key: string, nonce: string) => createHmac("sha256", key).update(`seal\n${nonce}`).digest();

export type Asked = { method: string; path: string; host: string; body?: string };

const signed = (a: Asked, at: number, nonce: string) =>
  [VERSION, a.method.toUpperCase(), a.path, a.host.toLowerCase(), String(at), nonce, sha256(a.body ?? "")];

// The proof for one request, for its header, and the key its answer comes sealed under.
export function proofFor(key: string, asked: Asked, at = Date.now(), nonce = randomBytes(16).toString("hex")): { proof: string; sealKey: Buffer } {
  return { proof: `${VERSION}.${at}.${nonce}.${macOf(key, signed(asked, at, nonce))}`, sealKey: sealKeyOf(key, nonce) };
}

// The server's side: checks a proof against its key, takes each nonce once, and gives back the key to
// seal the answer under, or null. `since`: when the server started, so a proof from before it (one
// passed on later, across a restart) is turned away along with the nonces it no longer remembers.
export function proofChecker(key: () => string, since = Date.now(), now = () => Date.now()) {
  const seen = new Map<string, number>(); // nonce → when it was made
  return (header: unknown, asked: Asked): Buffer | null => {
    const m = typeof header === "string" ? header.match(/^k1\.(\d{13})\.([0-9a-f]{32})\.([0-9a-f]{64})$/) : null;
    if (!m) return null;
    const at = Number(m[1]), nonce = m[2], t = now();
    if (at < since || at > t + 5_000 || t - at > PROOF_WINDOW_MS) return null;
    const want = Buffer.from(macOf(key(), signed(asked, at, nonce)), "hex");
    if (!timingSafeEqual(want, Buffer.from(m[3], "hex"))) return null;
    for (const [n, made] of seen) if (t - made > PROOF_WINDOW_MS + 5_000) seen.delete(n);
    if (seen.has(nonce)) return null;
    seen.set(nonce, at);
    return sealKeyOf(key(), nonce);
  };
}

// An answer sealed for the asker, and opened by it: null when it wasn't sealed under that key.
export function seal(sealKey: Buffer, status: number, body: unknown): { sealed: string } {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", sealKey, iv);
  const text = Buffer.concat([c.update(JSON.stringify({ status, body }), "utf8"), c.final()]);
  return { sealed: Buffer.concat([iv, c.getAuthTag(), text]).toString("base64url") };
}
export function unseal(sealKey: Buffer, raw: unknown): { status: number; body: unknown } | null {
  const sealed = (raw as { sealed?: unknown } | null)?.sealed;
  if (typeof sealed !== "string") return null;
  try {
    const all = Buffer.from(sealed, "base64url");
    const d = createDecipheriv("aes-256-gcm", sealKey, all.subarray(0, 12));
    d.setAuthTag(all.subarray(12, 28));
    const opened = JSON.parse(Buffer.concat([d.update(all.subarray(28)), d.final()]).toString("utf8"));
    return typeof opened?.status === "number" ? { status: opened.status, body: opened.body } : null;
  } catch { return null; }
}

export class AskError extends Error {
  // down: nothing answered in time. unproven: something answered, but not sealed under the key.
  constructor(readonly why: "down" | "unproven", message: string) { super(message); }
}

export type Ask = {
  port: number;
  key: string;
  header: string;               // the header the proof goes in (the server's own name for it)
  path: string;
  method?: "GET" | "POST";
  body?: unknown;               // sent as JSON
  host?: string;                // the Host header: localhost:<port> unless said
  timeoutMs?: number;
};

// Ask the server on this machine's 127.0.0.1:<port>, proving the key; the answer it sealed.
export function askWithKey(a: Ask): Promise<{ status: number; body: unknown }> {
  const method = a.method ?? (a.body === undefined ? "GET" : "POST");
  const host = a.host ?? `localhost:${a.port}`;
  const body = a.body === undefined ? "" : JSON.stringify(a.body);
  const { proof, sealKey } = proofFor(a.key, { method, path: a.path, host, body });
  return new Promise((done, fail) => {
    const req = http.request({
      host: "127.0.0.1", port: a.port, method, path: a.path,
      headers: { host, [a.header]: proof, ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}) },
    }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (d) => { text += d; if (text.length > 1_000_000) res.destroy(); });
      res.on("end", () => {
        let raw: unknown = null;
        try { raw = JSON.parse(text); } catch { /* not ours */ }
        const opened = unseal(sealKey, raw);
        if (opened) done(opened);
        else fail(new AskError("unproven", `answered ${res.statusCode} without showing it holds the key`));
      });
      res.on("error", () => fail(new AskError("down", "the answer was cut off")));
    });
    req.setTimeout(a.timeoutMs ?? 10_000, () => req.destroy(new Error("timed out")));
    req.on("error", () => fail(new AskError("down", `nothing answered on port ${a.port}`)));
    req.end(body);
  });
}
