// Answering a request and reading its body: what every route does, and nothing about the outpost.

import type http from "node:http";

export const MAX_BODY = 1_000_000;
export const MAX_UPLOAD_BODY = 141_000_000; // one file per request: 100 MB once base64-encoded, and the JSON round it

// written: the body is already the text to send (an answer kept to be sent again, utils/once.ts).
export function send(res: http.ServerResponse, status: number, body: unknown, type = "application/json", written = false) {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  res.end(type === "application/json" && !written ? JSON.stringify(body) : String(body));
}

// What a handler throws to turn a request down: the status and the sentence to answer with. The
// listener (src/routes/router.ts) answers it as { error: message }; it isn't a fault, so it isn't put on file.
export class Refusal extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export const refuse = (status: number, message: string) => new Refusal(status, message);

// A rule for what a route's handler throws without saying what to answer: an error the person
// can put right (utils/errors.ts) is a 400, anything else the status given.
export const fixableOr = (otherwise: number) => (e: unknown) => ((e as { fixable?: unknown } | null)?.fixable ? 400 : otherwise);

export async function readJson(req: http.IncomingMessage, limit = MAX_BODY): Promise<any> {
  let size = 0;
  const chunks: Buffer[] = [];
  const tooLarge = () => refuse(413, limit === MAX_BODY ? "Request too large" : "File too large (100 MB max)");
  for await (const chunk of req) {
    size += chunk.length;
    // Past the limit the rest is read and thrown away, so the sender gets the answer saying why:
    // stopping here would cut the connection under it. Far past the limit, it's simply cut.
    if (size > limit * 4) throw tooLarge();
    if (size > limit) { chunks.length = 0; continue; }
    chunks.push(chunk);
  }
  if (size > limit) throw tooLarge();
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw refuse(400, "The request wasn't valid JSON."); }
}

// A request's body as bytes, for a route that takes a file as it is. Over the limit it's refused
// the way readJson refuses: the rest read and thrown away so the sender hears why, unless it's far over.
export async function readBytes(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  let size = 0;
  const chunks: Buffer[] = [];
  const tooLarge = () => refuse(413, `Too large (${Math.round(limit / 1024 / 1024)} MB at most)`);
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit * 2) throw tooLarge();
    if (size > limit) { chunks.length = 0; continue; }
    chunks.push(chunk);
  }
  if (size > limit) throw tooLarge();
  return Buffer.concat(chunks);
}

// The part of a file a Range header asks for, as first and last byte: null when there's no header
// (or one of a kind we don't answer: several ranges, another unit), so the whole file is sent;
// "unsatisfiable" when it asks for bytes the file doesn't have (a 416).
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | null | "unsatisfiable" {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? "").trim());
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) { const n = Number(m[2]); return n > 0 && size > 0 ? { start: Math.max(0, size - n), end: size - 1 } : "unsatisfiable"; }
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start >= size || start > end ? "unsatisfiable" : { start, end };
}
