// Answering a request and reading its body: what every route does, and nothing about the outpost.

import type http from "node:http";

export const MAX_BODY = 1_000_000;
export const MAX_UPLOAD_BODY = 141_000_000; // one file per request: 100 MB once base64-encoded, and the JSON round it

export function send(res: http.ServerResponse, status: number, body: unknown, type = "application/json") {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  res.end(type === "application/json" ? JSON.stringify(body) : String(body));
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
