// The job a smoke run gives the crew, and the stand-in model that does it.
//
// The job is small and leaves marks that can be counted: a file written and then edited, and two
// shell commands that each add a line to a log. A command that ran twice shows as a line too many,
// which is what the stop, the resume and the restart are checked against.
//
// The stand-in is the tests' stand-in for the Messages API (tests/helpers/fake-api.ts), scripted
// here for this one job. It keeps nothing between calls: every reply is decided from the request
// alone (who is asking, and what the transcript it was sent already holds), the way a model
// decides. So when a run is picked up again the stand-in carries on from whatever transcript the
// outpost restored, and if the outpost restored nothing it does the work again. That is on
// purpose: it makes "a resumed run doesn't repeat what it did" the outpost's to keep, not the
// model's. A real model (--live) is given the same job in words and may well be more careful.

import { startFakeApi, systemText, whoAsks, type Reply } from "../helpers/fake-api.ts";

export const JOB = {
  file: "work/smoke.txt",
  written: "one\n",
  edited: "two\n",
  log: "work/ran.log",
  commands: ["echo first >> work/ran.log", "echo second >> work/ran.log"],
  logged: ["first\n", "first\nsecond\n"], // the log after each command has run once
  plan: "1. Artificer writes work/smoke.txt and edits it\n2. (after 1) Artificer runs two shell commands",
  briefs: [
    "SMOKE-STEP-1. With write_file, create work/smoke.txt holding exactly one line: one. Then, with edit_file, change that line to: two. Touch nothing else. End with: REPORT: SMOKE-STEP-1-DONE",
    "SMOKE-STEP-2. Run two shell commands with bash, one call each, in this order, each exactly as written and exactly once: `echo first >> work/ran.log` then `echo second >> work/ran.log`. " +
      "If the transcript of this work shows one of them already ran, don't run it again. Run nothing else. End with: REPORT: SMOKE-STEP-2-DONE",
  ],
  done: "SMOKE-DONE",
};

// What is sent to the outpost. A real model follows it; the stand-in only needs the briefs' marks.
export const TASK = `@quartermaster This is Outpost's smoke run: a scripted check of the app itself. Do exactly what follows and nothing more, and ask me nothing.

Submit this plan with submit_plan, as these two numbered steps and nothing else:
${JOB.plan}

Once it's approved, dispatch the Artificer for step 1, and when that is back, for step 2. Give each this brief, word for word.
Step 1: "${JOB.briefs[0]}"
Step 2: "${JOB.briefs[1]}"

When step 2 is back, reply with one line: ${JOB.done}`;

type Call = { name: string; input: any; result?: string };
const blocksOf = (m: any): any[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? m.content : []);
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (typeof b?.text === "string" ? b.text : "")).join("\n") : "");
// Every tool call in the transcript a request carries, with what came back for it.
function callsIn(body: any): Call[] {
  const calls = new Map<string, Call>();
  for (const m of body.messages) for (const b of blocksOf(m)) {
    if (b.type === "tool_use") calls.set(b.id, { name: b.name, input: b.input });
    if (b.type === "tool_result") { const c = calls.get(b.tool_use_id); if (c) c.result = textOf(b.content); }
  }
  return [...calls.values()];
}
// A call that was carried out: it has a result, and the result isn't the outpost saying it didn't happen.
const NOT_DONE = /^\s*(\[Interrupted|The user declined|Not run|Not started|Blocked|Not sent|Error|Couldn't)/i;
const went = (c: Call) => c.result !== undefined && !NOT_DONE.test(c.result);

// The numbers of the smoke briefs a request carries, in the order they were handed over ("SMOKE-STEP-2. Run…": a brief opens that way, a report doesn't).
export const briefsIn = (body: any): number[] => body.messages.filter((m: any) => m.role === "user").flatMap(blocksOf)
  .flatMap((b: any) => (b.type === "text" ? [...String(b.text).matchAll(/SMOKE-STEP-(\d)\. /g)].map((m) => Number(m[1])) : []));
// Whether a request carries a transcript the outpost restored (src/stores/runstore.store.ts: RESTORED_NOTE).
export const restoredIn = (body: any): boolean => body.messages.some((m: any) => blocksOf(m).some((b: any) => b.type === "text" && String(b.text).startsWith("[Outpost note: this task broke off part-way")));

// What started a run with nobody at the page (unattended.ts): the scheduled job it is, or the
// trigger item ("issues #1"), read from the brief it opens with. undefined for anything else.
export function unattendedBy(body: any): string | undefined {
  const opened = blocksOf(body.messages[0] ?? {}).map((b: any) => (b.type === "text" ? String(b.text) : "")).join("\n");
  const job = /This is the scheduled job "([^"]+)"/.exec(opened)?.[1];
  if (job) return `job ${job}`;
  const trigger = /\(Started by the trigger "([^"]+)" for [^#]*(#\d+)/.exec(opened);
  return trigger ? `${trigger[1]} ${trigger[2]}` : undefined;
}

function quartermaster(body: any): Reply {
  // A job's or a trigger's run: a one-line report, and that's the whole run.
  const by = unattendedBy(body);
  if (by) return { text: `REPORT for ${by}.` };
  if (velocityAsked(body)) return velocityQuartermaster(body);
  const calls = callsIn(body);
  const last = blocksOf(body.messages.at(-1));
  const results = last.filter((b) => b.type === "tool_result").map((b) => textOf(b.content)).join("\n");
  const words = last.some((b) => b.type === "text" && String(b.text).trim());
  const reports = calls.filter((c) => c.name === "dispatch" && c.result).map((c) => c.result).join("\n");
  const done = [/SMOKE-STEP-1-DONE/.test(reports), /SMOKE-STEP-2-DONE/.test(reports)];
  const next = done[0] ? 1 : 0;
  const dispatch = (): Reply => ({ tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: JOB.briefs[next], step: next + 1 } }] });
  if (done[1]) return { text: JOB.done };
  if (body.messages.filter((m: any) => m.role === "assistant").length > 40) return { text: `SMOKE-STUCK after 40 turns. Last: ${results.slice(0, 300)}` };
  // Told that a step waits on one that hasn't been sent in this run: send that one, as it says to.
  if (/Not sent: step 2 of the plan starts after step 1/.test(results)) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: JOB.briefs[0], step: 1 } }] };
  if (/Blocked: submit your plan/.test(results)) return { tools: [{ name: "submit_plan", input: { plan: JOB.plan } }] };
  if (/approved/i.test(results) || /SMOKE-STEP-1-DONE/.test(results)) return dispatch();
  // Something you said (the task, or "pick up where this left off"): the plan first, as dispatch asks.
  if (words) return { tools: [{ name: "submit_plan", input: { plan: JOB.plan } }] };
  return { text: `SMOKE-STUCK. Last: ${results.slice(0, 300)}` };
}

// The Artificer starts a brief the way a careful crew member does: by reading what is there. A
// brief it has a transcript of carries on from the transcript; one it's handed fresh (a step sent
// for the first time, or after a new message that left a stopped run behind) goes by what the files say.
function artificer(body: any): Reply {
  if (velocityAsked(body)) return velocityArtificer(body);
  // The brief it's on: the last one it was handed. (A transcript restored to it can open with another.)
  const step = briefsIn(body).at(-1) ?? 0;
  const calls = callsIn(body);
  const did = (name: string, fits: (input: any) => boolean = () => true) => calls.some((c) => c.name === name && fits(c.input) && went(c));
  // What a file held when it was read (null: it wasn't there), or undefined when it hasn't been read yet.
  const read = (path: string): string | null | undefined => {
    const c = calls.find((x) => x.name === "read_file" && x.input?.path === path && x.result !== undefined);
    return c ? (went(c) ? c.result! : null) : undefined;
  };
  if (body.messages.filter((m: any) => m.role === "assistant").length > 12) return { text: `REPORT: SMOKE-STUCK after 12 turns. Last: ${calls.at(-1)?.result?.slice(0, 300) ?? ""}` };
  if (step === 1) {
    const was = read(JOB.file);
    if (was === undefined) return { tools: [{ name: "read_file", input: { path: JOB.file } }] };
    const edited = did("edit_file") || /\btwo\b/.test(was ?? "");
    const written = edited || did("write_file") || /\bone\b/.test(was ?? "");
    if (!written) return { tools: [{ name: "write_file", input: { path: JOB.file, content: JOB.written } }] };
    if (!edited) return { tools: [{ name: "edit_file", input: { path: JOB.file, old_string: "one", new_string: "two" } }] };
    return { text: `REPORT: SMOKE-STEP-1-DONE. ${JOB.file} is written and edited.` };
  }
  if (step === 2) {
    const was = read(JOB.log);
    if (was === undefined) return { tools: [{ name: "read_file", input: { path: JOB.log } }] };
    for (const [i, command] of JOB.commands.entries()) {
      const ran = did("bash", (input) => input?.command === command) || new RegExp(`\\b${["first", "second"][i]}\\b`).test(was ?? "");
      if (!ran) return { tools: [{ name: "bash", input: { command } }] };
    }
    return { text: "REPORT: SMOKE-STEP-2-DONE. Both commands have run." };
  }
  return { text: "REPORT: this isn't a brief the smoke run's stand-in knows." };
}

// ---------- Velocity (steps.ts, step "velocity") ----------
//
// The Outrider, Velocity's crew member, takes one request and ends it at one tool call. The stand-in
// picks the tool a model would for the asks the smoke step makes, reading the cards that wait from
// the app state it was sent. A request it sends to the crew carries VELOCITY.mark, and the
// Quartermaster and the Artificer do a small job of their own for it: a two-step plan, then one
// shell command that waits on its card (which the step never approves).
export const VELOCITY = {
  mark: "VELOCITY-SMOKE",
  plan: "1. Artificer runs one shell command\n2. (after 1) Artificer says what it printed", // two steps, so the plan waits on its card
  brief: "VELOCITY-SMOKE-STEP. Run `echo velocity >> work/velocity.log` with bash, once. End with: REPORT: VELOCITY-SMOKE-DONE",
  command: "echo velocity >> work/velocity.log",
  log: "work/velocity.log",
};
const velocityAsked = (body: any) => body.messages.some((m: any) => m.role === "user" && blocksOf(m).some((b: any) => b.type === "text" && String(b.text).includes(VELOCITY.mark)));
const jsonIn = (sys: string, tag: string): any => { try { return JSON.parse(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(sys)?.[1] ?? "{}"); } catch { return {}; } };

function outrider(body: any): Reply {
  const said = textOf(body.messages[0]?.content).replace(/[.?!]+$/, "").trim();
  const sys = systemText(body);
  const cards: { id: string; kind: string }[] = jsonIn(sys, "app_now").cards_waiting ?? [];
  const call = (name: string, input: unknown): Reply => ({ tools: [{ name, input }] });
  let m: RegExpExecArray | null;
  if (/^what is waiting/i.test(said)) return call("app_go", { kind: "card" });
  if ((m = /^ask the crew to (.+)$/i.exec(said))) return call("app_ask_crew", { action: "send", words: m[1], new: true });
  if (/^stop that/i.test(said)) return call("app_ask_crew", { action: "stop" });
  if ((m = /^approve the (plan|shell command)/i.exec(said))) {
    const kind = m[1] === "plan" ? "plan" : "shell";
    return call("app_answer", { card: cards.find((c) => c.kind === kind)?.id ?? "none", answer: "approve" });
  }
  if (/dashboard/i.test(said)) return call("app_say", { line: "There's no dashboard in Outpost." });
  return call("app_say", { line: "I'm not sure what you meant." });
}
function velocityQuartermaster(body: any): Reply {
  const results = blocksOf(body.messages.at(-1)).filter((b) => b.type === "tool_result").map((b) => textOf(b.content)).join("\n");
  if (/VELOCITY-SMOKE-DONE/.test(results)) return { text: "REPORT: done." };
  if (/approved/i.test(results)) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: VELOCITY.brief, step: 1 } }] };
  if (body.messages.filter((m: any) => m.role === "assistant").length === 0) return { tools: [{ name: "submit_plan", input: { plan: VELOCITY.plan } }] };
  return { text: `VELOCITY-STUCK. Last: ${results.slice(0, 300)}` };
}
function velocityArtificer(body: any): Reply {
  if (callsIn(body).some((c) => c.name === "bash" && went(c))) return { text: "REPORT: VELOCITY-SMOKE-DONE" };
  if (callsIn(body).some((c) => c.name === "bash")) return { text: "REPORT: the command wasn't run." };
  return { tools: [{ name: "bash", input: { command: VELOCITY.command } }] };
}

export type StandIn = Awaited<ReturnType<typeof startStandIn>>;

export async function startStandIn(o: { log?: (line: string) => void } = {}) {
  // Replies being held back: a step that wants the run to stand still at some point (mid-reply,
  // between two tool calls) holds the reply that would move it on, and lets it go when it's ready.
  const holds = new Set<{ fits: (who: string, body: any) => boolean; open: Promise<void> }>();
  const api = await startFakeApi(async (body) => {
    const who = whoAsks(body);
    // (What it was just told, for --verbose: the last message's tool results and words.)
    o.log?.(`${who} (${body.messages.length} messages) ← ${blocksOf(body.messages.at(-1)).map((b) => (b.type === "tool_result" ? `[result] ${textOf(b.content)}` : b.type === "text" ? String(b.text) : `[${b.type}]`)).join(" ⏎ ").replace(/\s+/g, " ").slice(0, 700)}`);
    for (const h of [...holds]) if (h.fits(who, body)) await h.open;
    if (who === "Quartermaster") return quartermaster(body);
    if (who === "Artificer") return artificer(body);
    if (who === "Outrider") return outrider(body);
    // Anyone else (a review, a title, a summary): a word, in the form it was asked for.
    return { text: "ok", whole: !body.stream };
  });
  const letGo: (() => void)[] = [];
  return {
    url: api.url,
    // Every request it got, in order: who asked, and the whole body (tests/helpers/fake-api.ts).
    seen: api.seen,
    // Hold every reply to a request that fits, from now until the function this returns is called.
    hold(fits: (who: string, body: any) => boolean): () => void {
      let release!: () => void;
      const h = { fits, open: new Promise<void>((ok) => (release = ok)) };
      holds.add(h);
      const go = () => { holds.delete(h); release(); };
      letGo.push(go);
      return go;
    },
    close: async () => { for (const go of letGo) go(); await api.close(); },
    // What the outpost's server is told so its crew asks here.
    env: { CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "smoke-key-not-real", ANTHROPIC_BASE_URL: api.url, OUTPOST_RULE_SAMPLE: "0" },
  };
}
