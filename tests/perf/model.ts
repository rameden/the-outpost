// The stand-in model for the perf run: the Messages API, answering the Quartermaster with one fixed
// reply streamed a few characters at a time at a fixed pace, so every pass streams the same deltas
// at the same rate. Anything else that asks (a title, a summary) gets a word at once.
//
// It's the smoke run's stand-in (tests/smoke/model.ts) cut down to one job: no plan, no tools, a
// reply. The pace is what the perf numbers are per: DELTAS deltas, one every DELTA_MS.

import http from "node:http";
import { whoAsks } from "../helpers/fake-api.ts";
import { listenLocally } from "../helpers/stand-in.ts";

export const DELTA_MS = 25;

// The reply, as markdown the page draws the way it draws a real one: a paragraph, a list, a code block.
export const REPLY = [
  "Here is where things stand on the perf run's fixed task. ",
  "The page opened the conversation, read its earlier runs back from the camp, and drew them; ",
  "this reply is streamed into it a few characters at a time so each delta can be counted.\n\n",
  "What happens next:\n\n",
  "1. The page takes each `text_delta` off its event stream.\n",
  "2. It folds the delta into the run's card in the feed.\n",
  "3. React commits, and the browser lays the card out again.\n\n",
  "```ts\n",
  "// a small block of code, so the highlighter has work to do\n",
  "export function total(xs: number[]): number {\n",
  "  return xs.reduce((sum, x) => sum + x, 0);\n",
  "}\n",
  "```\n\n",
  "That is the whole of it: **one fixed reply**, the same length every pass, ",
  "so a change in what each delta costs shows up as a change in the numbers and nothing else.",
].join("");

// The reply cut into deltas of 6 to 12 characters, the same cut every time.
export function deltasOf(text: string): string[] {
  const out: string[] = [];
  for (let i = 0, n = 0; i < text.length; n++) {
    const size = 6 + ((n * 7) % 7);
    out.push(text.slice(i, i + size));
    i += size;
  }
  return out;
}
export const DELTAS = deltasOf(REPLY);

export type PerfModel = Awaited<ReturnType<typeof startPerfModel>>;

export async function startPerfModel() {
  let n = 0;
  let replies = 0;
  const sockets = new Set<import("node:net").Socket>();
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      if (!req.url?.startsWith("/v1/messages")) { res.writeHead(404, { "content-type": "application/json" }); return res.end("{}"); }
      let body: any = {};
      try { body = JSON.parse(raw); } catch { /* answered as anyone else */ }
      const who = whoAsks(body);
      const id = `msg_perf_${++n}`;
      const usage = { input_tokens: 100, output_tokens: 20 };
      if (!body.stream) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ id, type: "message", role: "assistant", model: "perf", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", stop_sequence: null, usage }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (event: string, data: object) => { if (!res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`); };
      send("message_start", { message: { id, type: "message", role: "assistant", model: "perf", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
      send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      const parts = who === "Quartermaster" ? DELTAS : ["ok"];
      if (who === "Quartermaster") replies++;
      for (const [i, text] of parts.entries()) {
        if (res.destroyed) return;
        if (i > 0 && parts.length > 1) await new Promise((ok) => setTimeout(ok, DELTA_MS));
        send("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
      }
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 400 } });
      send("message_stop", {});
      res.end();
    });
  });
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  const url = await listenLocally(server);
  return {
    url,
    get replies() { return replies; },
    close: () => new Promise<void>((ok) => { for (const s of sockets) s.destroy(); server.close(() => ok()); }),
    env: { CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "perf-key-not-real", ANTHROPIC_BASE_URL: url, OUTPOST_RULE_SAMPLE: "0" },
  };
}
