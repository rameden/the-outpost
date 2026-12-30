// A stand-in for the Messages API that streams scripted replies, like the real one does.
// Tests decide each reply from the request (who's asking, what came last).

import http from "node:http";
import { listenLocally } from "./stand-in.ts";

export type Reply = {
  text?: string;
  tools?: { name: string; input: unknown }[];
  stop?: "end_turn" | "tool_use" | "max_tokens" | "refusal" | "pause_turn" | "stop_sequence" | "model_context_window_exceeded" | (string & {}) | null; // null: the reply names no reason
  usage?: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; server_tool_use?: { web_search_requests: number } };
  delayMs?: number; // wait before replying (to test parallel runs and Stop)
  drop?: boolean;   // start the reply, then cut the connection (a stream that breaks part-way)
  blocks?: any[];   // content blocks sent whole, before the text and tools (a "fallback" block, say)
  model?: string;   // the model named as having written the reply (a fallback model)
  iterations?: any[]; // usage.iterations: one entry per attempt
  status?: number;     // answer with this HTTP error instead (529 overloaded, 429 rate limited…)
  message?: string;    // the error's words, with a status (a stand-in's by default)
  retryAfter?: number; // seconds, sent as retry-after with an error
  whole?: boolean;     // answer as one JSON message, not a stream (for a caller that didn't ask for one: the camp's small jobs)
};

export type Seen = { at: number; who: string; body: any; headers: http.IncomingHttpHeaders };

// Helpers for reading a request.
export const whoAsks = (body: any): string => body.system?.[0]?.text?.match(/You are the (\w+)/)?.[1] ?? "?";
// The whole system prompt. It arrives in three blocks: the part that stays the same from run to run
// (identity, how they work, skills), the part that's steady for a crew member and project (the
// outpost, instructions, wiki, rules), then the part that moves (memory, sessions, notes, feedback).
export const systemText = (body: any): string => (Array.isArray(body.system) ? body.system.map((b: any) => b.text).join("\n\n") : String(body.system ?? ""));
export const lastToolResults = (body: any): string => {
  const last = body.messages.at(-1);
  return Array.isArray(last.content) ? last.content.map((c: any) => (typeof c.content === "string" ? c.content : "")).join("\n") : "";
};
export const isFirstTurn = (body: any): boolean => typeof body.messages.at(-1).content === "string" || body.messages.length === 1;

export async function startFakeApi(respond: (body: any) => Reply | Promise<Reply>) {
  const seen: Seen[] = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      if (!req.url?.startsWith("/v1/messages")) {
        res.writeHead(404, { "content-type": "application/json" });
        return res.end("{}"); // e.g. /v1/models: the camp falls back to its built-in model list
      }
      const body = JSON.parse(raw);
      seen.push({ at: Date.now(), who: whoAsks(body), body, headers: req.headers });
      const r = await respond(body);
      if (r.delayMs) await new Promise((ok) => setTimeout(ok, r.delayMs));
      if (res.destroyed) return; // the client gave up (Stop)
      if (r.status) {
        const type = r.status === 529 ? "overloaded_error" : r.status === 429 ? "rate_limit_error" : r.status === 400 ? "invalid_request_error" : r.status === 401 ? "authentication_error" : "api_error";
        res.writeHead(r.status, { "content-type": "application/json", ...(r.retryAfter != null ? { "retry-after": String(r.retryAfter) } : {}) });
        return res.end(JSON.stringify({ type: "error", error: { type, message: r.message ?? `fake ${type}` } }));
      }
      if (r.whole) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ id: `msg_${++n}`, type: "message", role: "assistant", model: r.model ?? "fake", content: [...(r.blocks ?? []), { type: "text", text: r.text ?? "" }],
          stop_reason: r.stop === undefined ? "end_turn" : r.stop, stop_sequence: null, usage: r.usage ?? { input_tokens: 100, output_tokens: 20 } }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (event: string, data: object) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
      const usage: NonNullable<Reply["usage"]> = r.usage ?? { input_tokens: 100, output_tokens: 20 };
      send("message_start", { message: { id: `msg_${++n}`, type: "message", role: "assistant", model: r.model ?? "fake", content: [], stop_reason: null, stop_sequence: null,
        usage: { input_tokens: usage.input_tokens, output_tokens: 1, cache_read_input_tokens: usage.cache_read_input_tokens ?? 0, cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0 } } });
      // (A moment first, so the start of the reply has reached the client: a connection cut before
      // that is retried by the SDK itself, which isn't what this is for.)
      if (r.drop) return void setTimeout(() => res.destroy(), 25);
      let i = 0;
      for (const b of r.blocks ?? []) {
        send("content_block_start", { index: i, content_block: b });
        send("content_block_stop", { index: i++ });
      }
      if (r.text) {
        send("content_block_start", { index: i, content_block: { type: "text", text: "" } });
        send("content_block_delta", { index: i, delta: { type: "text_delta", text: r.text } });
        send("content_block_stop", { index: i++ });
      }
      for (const t of r.tools ?? []) {
        send("content_block_start", { index: i, content_block: { type: "tool_use", id: `tu_${n}_${i}`, name: t.name, input: {} } });
        send("content_block_delta", { index: i, delta: { type: "input_json_delta", partial_json: JSON.stringify(t.input) } });
        send("content_block_stop", { index: i++ });
      }
      const stop = r.stop !== undefined ? r.stop : r.tools?.length ? "tool_use" : "end_turn";
      send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: usage.output_tokens, ...(usage.server_tool_use ? { server_tool_use: usage.server_tool_use } : {}), ...(r.iterations ? { iterations: r.iterations } : {}) } });
      send("message_stop", {});
      res.end();
    });
  });
  const url = await listenLocally(server);
  return {
    url,
    seen,
    close: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}
