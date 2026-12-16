// The soak's stand-in model: the tests' stand-in for the Messages API (tests/helpers/fake-api.ts),
// answering the runs that start with nobody watching, and writing down every request it gets.
//
// What it answers: a scheduled job's run gets a short report naming the job; a run a trigger
// started gets a line saying it was handled; anything else (a title, a summary) gets "ok". It
// calls no tools, so the only side effect of a run is the run itself: the request that starts it.
// That's what model-calls.jsonl is for. Each request is written with what it was about (the job,
// or the trigger and its item, and the SOAK-… tokens of the GitHub events in its brief) and
// whether it starts something (the brief is the last thing in it, nothing has been answered
// yet). A job slot or a trigger event that starts two runs shows as two such lines (check.ts).
//
// It can be made to fail for a while (down: every request gets a 500), so a run fails where a
// real model's outage would fail it.

import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi, whoAsks, type Reply } from "../helpers/fake-api.ts";

const blocksOf = (m: any): any[] => (typeof m?.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m?.content) ? m.content : []);
const textOf = (m: any): string => blocksOf(m).map((b) => (b.type === "text" ? String(b.text) : b.type === "tool_result" ? (typeof b.content === "string" ? b.content : JSON.stringify(b.content)) : "")).join("\n");

export type About =
  | { kind: "job"; job: string }
  | { kind: "trigger"; trigger: string; item: string; describe: boolean; tokens: string[] }
  | { kind: "other" };

// What a brief is about, from its words (scheduler.service.ts jobBrief, triggers.service.ts briefFor).
export function aboutBrief(text: string): About {
  const job = /This is the scheduled job "([^"]+)"/.exec(text);
  if (job) return { kind: "job", job: job[1] };
  const trig = /\(Started by the trigger "([^"]+)" for (?:pull request (#\d+) in links\/([\w.-]+)|the GitHub issue (#\d+) in links\/([\w.-]+))/.exec(text);
  if (trig) {
    const item = trig[2] ? `${trig[3]}${trig[2]}` : `${trig[5]}${trig[4]}`;
    return { kind: "trigger", trigger: trig[1], item, describe: /^New commits were pushed to this pull request/m.test(text), tokens: [...new Set(text.match(/SOAK-[ICP]\d+/g) ?? [])] };
  }
  return { kind: "other" };
}

export async function startStandIn(dir: string, o: { log?: (line: string) => void; replyMs?: number } = {}) {
  let down = false;
  const replyMs = o.replyMs ?? 10_000;
  const api = await startFakeApi(async (body) => {
    api.seen.length = 0; // fake-api keeps every request; over days that's the machine's memory, and this file has what's needed
    const who = whoAsks(body);
    const messages: any[] = body.messages ?? [];
    // The brief: the first message from "you" that says what it's about. fresh: nothing after it has been answered yet.
    let at = -1, about: About = { kind: "other" };
    for (const [i, m] of messages.entries()) {
      if (m.role !== "user") continue;
      const a = aboutBrief(textOf(m));
      if (a.kind !== "other") { at = i; about = a; break; }
    }
    const fresh = at >= 0 && !messages.slice(at + 1).some((m) => m.role === "assistant");
    const restored = messages.some((m) => blocksOf(m).some((b) => b.type === "text" && String(b.text).startsWith("[Outpost note: this task broke off")));
    const line = { at: new Date().toISOString(), who, messages: messages.length, about, fresh, restored, ...(down ? { refused: 500 } : {}) };
    appendFileSync(join(dir, "model-calls.jsonl"), JSON.stringify(line) + "\n");
    o.log?.(`model ${who} ${about.kind === "job" ? `job ${about.job}` : about.kind === "trigger" ? `trigger ${about.trigger} ${about.item}` : ""}${fresh ? " (starts)" : ""}${down ? " → 500" : ""}`);
    if (down) return { status: 500 } as Reply;
    if (who === "Quartermaster" || who === "Scribe") {
      // A run takes a while (replyMs), so a reboot can land in the middle of one.
      if (about.kind === "job") return { text: `SOAK-REPORT ${about.job}: ran at ${new Date().toISOString()}.`, delayMs: replyMs };
      if (about.kind === "trigger") return { text: `SOAK-HANDLED ${about.trigger} ${about.item} ${about.tokens.join(" ")}`.trim(), delayMs: replyMs };
    }
    return { text: "ok", whole: !body.stream };
  });
  return {
    url: api.url,
    setDown(on: boolean) { down = on; appendFileSync(join(dir, "model-calls.jsonl"), JSON.stringify({ at: new Date().toISOString(), down: on }) + "\n"); },
    close: () => api.close(),
    // What the outpost's server is told so its crew asks here (as the smoke run's stand-in does).
    env: { CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "soak-key-not-real", ANTHROPIC_BASE_URL: api.url, OUTPOST_RULE_SAMPLE: "0" },
  };
}
export type StandIn = Awaited<ReturnType<typeof startStandIn>>;
