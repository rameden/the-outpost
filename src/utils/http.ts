// Answering a request and reading its body: what every route does, and nothing about the outpost.

import type http from "node:http";

export const MAX_BODY = 1_000_000;
export const MAX_UPLOAD_BODY = 36_000_000; // one file per request: ~25 MB once base64-encoded

export function send(res: http.ServerResponse, status: number, body: unknown, type = "application/json") {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  res.end(type === "application/json" ? JSON.stringify(body) : String(body));
}

export async function readJson(req: http.IncomingMessage, limit = MAX_BODY): Promise<any> {
  let size = 0;
  const chunks: Buffer[] = [];
  const tooLarge = () => Object.assign(new Error(limit === MAX_BODY ? "Request too large" : "File too large (25 MB max)"), { status: 413 });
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
  catch { throw Object.assign(new Error("The request wasn't valid JSON."), { status: 400 }); }
}
