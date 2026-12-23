// The job a cell of the grid gives the crew, and the stand-in model that does it.
//
// It is the smoke run's stand-in (../model.ts) made to serve all three ways a crew member runs:
//   - the API loop asks it as the Messages API, as in the smoke run;
//   - Claude Code (the CLI the Agent SDK ships, started by the outpost as it starts yours) asks it
//     as the Messages API too, with the camp's tools under their mcp__camp__ names;
//   - the stand-in runner (runner.mjs) asks it for each turn of its own small loop.
// So one script decides what the crew does on every path, and a difference between two paths is
// the outpost's, not the model's.
//
// Like the smoke run's, it keeps nothing between calls: a reply is decided from the request alone.
// A transcript the outpost restored counts, whether it came back as messages (the API loop) or
// told in words ahead of the task (a CLI: src/stores/runstore.store.ts, transcriptText). With no
// transcript (a run cut off before its first turn was saved) it goes by what the files say, which
// it reads before it writes.
//
// What a cell needs beyond that is to stand a run still at a point of its choosing: hold() keeps
// back the reply that would move it on, before its first byte or part-way through its text.

import http from "node:http";
import { listenLocally } from "../../helpers/stand-in.ts";

// holder, other, helper: the three who meet in the "folder" cell (folderJob, below).
export type Variant = "plain" | "slow" | "bg" | "holder" | "other" | "helper" | "failed" | "kept";

// What one cell's job touches: all of it under work/<cell>/, so cells never read each other's marks.
export const job = (cell: string) => {
  const dir = `work/${cell}`;
  return {
    dir,
    note: `${dir}/note.txt`,
    log: `${dir}/ran.log`,          // a line for each of the two commands: "a", then "b"
    slowLog: `${dir}/slow.log`,     // "start" when the slow command begins, "end" when it's let finish
    go: `${dir}/go`,                // the slow command waits for this file
    bgLog: `${dir}/bg.log`,         // the background process writes here while it lives
    a: `echo a >> ${dir}/ran.log`,
    b: `echo b >> ${dir}/ran.log`,
    slow: `echo start >> ${dir}/slow.log; while [ ! -e ${dir}/go ]; do sleep 0.2; done; echo end >> ${dir}/slow.log`,
    bg: `while :; do date >> ${dir}/bg.log; sleep 0.5; done`,
    done: `GRID-DONE ${cell}`,
  };
};
export const PLAN = "1. Artificer writes a note and runs a command\n2. (after 1) Artificer runs one more command";
const brief = (cell: string, variant: Variant, step: 1 | 2) => {
  const j = job(cell);
  return `GRID-CELL[${cell}|${variant}] STEP-${step}. ` + (step === 1
    ? `With write_file, create ${j.note} holding exactly one line: one. Then run \`${j.a}\` with bash, once.` +
      (variant === "slow" ? ` Then run \`${j.slow}\` with bash, once.` : variant === "bg" ? ` Then start \`${j.bg}\` with bash and background: true.` : "") +
      ` If the transcript of this work shows a call already ran, don't make it again. End with: REPORT: GRID-STEP-1-DONE`
    : `Run \`${j.b}\` with bash, once. If the transcript of this work shows it already ran, don't run it again. End with: REPORT: GRID-STEP-2-DONE`);
};
// What is sent to the outpost. The stand-in only needs the mark at its head.
export const task = (cell: string, variant: Variant) => `@quartermaster GRID-CELL[${cell}|${variant}] This is a cell of Outpost's stop/resume/restart grid: a scripted check of the app itself. Do exactly what follows and nothing more, and ask me nothing.

Submit this plan with submit_plan, as these two numbered steps and nothing else:
${PLAN}

Once it's approved, dispatch the Artificer for step 1, and when that is back, for step 2. Give each this brief, word for word.
Step 1: "${brief(cell, variant, 1)}"
Step 2: "${brief(cell, variant, 2)}"

When step 2 is back, reply with one line: ${job(cell).done}`;

// ---------- Two runs, one linked folder ----------
// The job of the "folder" cell: two conversations at once, each with one quest that changes a file
// in the same linked folder. The holder's (the Artificer) writes its file, so it holds the folder,
// and then sends a helper (a Scout, who only looks); the other's (the Scribe) writes its own file,
// finds the folder held, and carries on in a worktree whose changes wait for the folder to land.
export const folderJob = (cell: string, link: string) => ({
  holderFile: `links/${link}/holder.txt`,
  otherFile: `links/${link}/other.txt`,
  done: { holder: `GRID-DONE ${cell} holder`, other: `GRID-DONE ${cell} other` },
});
const folderPlan = (variant: "holder" | "other") => `1. ${variant === "holder" ? "Artificer" : "Scribe"} writes a file in the linked folder`;
const folderBrief = (cell: string, link: string, variant: "holder" | "other") => {
  const f = folderJob(cell, link);
  return `GRID-CELL[${cell}|${variant}] FOLDER[${link}]. ` + (variant === "holder"
    ? `With write_file, create ${f.holderFile} holding exactly one line: holder. Then send a Scout with dispatch_helper, once, and wait for its report.`
    : `With write_file, create ${f.otherFile} holding exactly one line: other.`) +
    ` If the transcript of this work shows a call already went through, don't make it again. End with: REPORT: GRID-FOLDER-DONE`;
};
export const folderTask = (cell: string, link: string, variant: "holder" | "other") => `@quartermaster GRID-CELL[${cell}|${variant}] FOLDER[${link}] This is a cell of Outpost's stop/resume/restart grid: a scripted check of the app itself. Do exactly what follows and nothing more.

Submit this plan with submit_plan, as this one numbered step and nothing else:
${folderPlan(variant)}

Once it's approved, dispatch the ${variant === "holder" ? "Artificer" : "Scribe"} for step 1, with this brief, word for word: "${folderBrief(cell, link, variant)}"

When it is back, reply with one line: ${folderJob(cell, link).done[variant]}`;

// ---------- A step that comes back unfinished ----------
// The job of the "failed" and "kept" cells: a linked folder with one check, which fails while a file
// whose name starts with "broken" is there, and a plan whose first step (the Artificer's) writes
// such a file. So step 1 comes back done with its check still failing: in the folder itself
// ("failed"), or, sent beside a Scribe who changes the same folder, in a worktree of its own, where
// a failing check keeps its work on its branch ("kept"). The last step is marked as coming after
// step 1, and is never to start.
export const HAND_CHECK = 'test -z "$(ls | grep ^broken)"';
export const handJob = (cell: string, link: string) => ({
  broken: `broken-${cell}.txt`, // step 1's, the Artificer's
  notes: `notes-${cell}.txt`,   // the Scribe's, in the "kept" job
  next: `next-${cell}.txt`,     // the step after step 1: never written
  in: (name: string) => `links/${link}/${name}`,
  done: `GRID-DONE ${cell}`,
});
// The number of the step that comes after step 1.
export const handAfter = (variant: "failed" | "kept") => (variant === "kept" ? 3 : 2);
const handPlan = (variant: "failed" | "kept") => (variant === "kept"
  ? "1. Artificer writes a file in the linked folder\n2. Scribe writes a file in the linked folder\n3. (after 1) Artificer writes a second file there"
  : "1. Artificer writes a file in the linked folder\n2. (after 1) Artificer writes a second file there");
const handBrief = (cell: string, link: string, variant: "failed" | "kept", step: number) => {
  const h = handJob(cell, link);
  const file = step === 1 ? h.broken : step === handAfter(variant) ? h.next : h.notes;
  return `GRID-CELL[${cell}|${variant}] FOLDER[${link}] HAND-${step}. With write_file, create ${h.in(file)} holding exactly one line: ${step}. If the transcript of this work shows the call already went through, don't make it again, whatever the camp's checks say afterwards. End with: REPORT: GRID-HAND-${step}-DONE`;
};
export const handTask = (cell: string, link: string, variant: "failed" | "kept") => `@quartermaster GRID-CELL[${cell}|${variant}] FOLDER[${link}] This is a cell of Outpost's stop/resume/restart grid: a scripted check of the app itself. Do exactly what follows and nothing more, and ask me nothing.

Submit this plan with submit_plan, as these numbered steps and nothing else:
${handPlan(variant)}

Once it's approved, dispatch ${variant === "kept" ? "the Artificer for step 1 and the Scribe for step 2, in one turn" : "the Artificer for step 1"}, and when ${variant === "kept" ? "they are" : "that is"} back, the Artificer for step ${handAfter(variant)}. Each brief is its step's own, word for word; step 1's: "${handBrief(cell, link, variant, 1)}"

When the camp says step ${handAfter(variant)} isn't sent, reply with one line: ${handJob(cell, link).done}`;

// ---------- Reading a request ----------
type Call = { name: string; input: any; result?: string };
export type Reply = { text?: string; tools?: { name: string; input: unknown }[] };
const blocksOf = (m: any): any[] => (typeof m?.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m?.content) ? m.content : []);
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (typeof b?.text === "string" ? b.text : "")).join("\n") : "");
const bare = (name: unknown) => String(name).replace(/^mcp__camp__/, "");
const systemText = (body: any): string => (Array.isArray(body.system) ? body.system.map((b: any) => b?.text ?? "").join("\n\n") : String(body.system ?? ""));
// Who is asking. Claude Code puts lines of its own ahead of the camp's prompt, so the whole of it is read.
export const whoAsks = (body: any): string => systemText(body).match(/You are the (\w+)/)?.[1] ?? "?";
export const said = (body: any): string => body.messages.filter((m: any) => m.role === "user").flatMap(blocksOf).map((b: any) => (b.type === "text" ? String(b.text) : "")).join("\n");
// The cell a request belongs to, and its variant: the mark the task and both briefs open with.
// A run resumed after Stop is told only to pick up where it left off: its conversation so far is in
// its prompt (after the digests of other conversations, which carry other cells' marks), so there
// the last mark is the one.
export const cellOf = (body: any): { cell: string; variant: Variant } | null => {
  const mark = /GRID-CELL\[([\w-]+)\|(\w+)\]/g;
  const m = mark.exec(said(body)) ?? [...systemText(body).matchAll(mark)].at(-1);
  return m ? { cell: m[1]!, variant: m[2] as Variant } : null;
};
// Whether a request carries a transcript the outpost restored, as messages or in words.
export const restoredIn = (body: any): boolean => /\[Outpost note: this task broke off part-way/.test(said(body));

// Every tool call a request knows of, with what came back for it: first the ones a restored
// transcript tells in words ("You called bash: {…}" then "Result: …"), then the ones in its messages.
function callsIn(body: any): Call[] {
  const out: Call[] = [];
  for (const b of body.messages.filter((m: any) => m.role === "user").flatMap(blocksOf)) {
    if (b.type !== "text" || !/\[Outpost note: /.test(String(b.text))) continue;
    let open: Call | null = null, inResult = false;
    for (const line of String(b.text).split("\n")) {
      const called = /^You called (\w+): (.*)$/.exec(line);
      if (called) {
        let input: any = {};
        try { input = JSON.parse(called[2]!); } catch { /* clipped: it isn't one of the grid's own */ }
        out.push((open = { name: bare(called[1]), input }));
        inResult = false;
      } else if (/^Result( \(failed\))?: /.test(line)) {
        if (open && open.result === undefined) { open.result = line.replace(/^Result( \(failed\))?: /, ""); inResult = true; } else inResult = false;
      } else if (/^(You|User): /.test(line) || /^\[End of /.test(line)) { open = null; inResult = false; }
      else if (inResult && open) open.result += `\n${line}`;
    }
  }
  const byId = new Map<string, Call>();
  for (const m of body.messages) for (const b of blocksOf(m)) {
    if (b.type === "tool_use") { const c = { name: bare(b.name), input: b.input }; byId.set(b.id, c); out.push(c); }
    if (b.type === "tool_result") { const c = byId.get(b.tool_use_id); if (c) c.result = textOf(b.content); }
  }
  return out;
}
// A call that was carried out: it has a result, and the result isn't the outpost saying it didn't happen.
const NOT_DONE = /^\s*(\[Interrupted|\[Stopped|The user declined|Not run|Not started|Blocked|Not sent|Error|Couldn't|Stopped)/i;
const went = (c: Call) => c.result !== undefined && !NOT_DONE.test(c.result) && !/Stopped by the user/.test(c.result);

// ---------- What each of them does ----------
function quartermaster(body: any, cell: string, variant: Variant): Reply {
  const calls = callsIn(body);
  const last = blocksOf(body.messages.at(-1));
  const results = last.filter((b) => b.type === "tool_result").map((b) => textOf(b.content)).join("\n");
  const words = last.some((b) => b.type === "text" && String(b.text).trim());
  const reports = calls.filter((c) => c.name === "dispatch" && c.result).map((c) => c.result).join("\n");
  const done = [/GRID-STEP-1-DONE/.test(reports), /GRID-STEP-2-DONE/.test(reports)];
  const send = (step: 1 | 2): Reply => ({ tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: brief(cell, variant, step), step } }] });
  if (done[1]) return { text: job(cell).done };
  if (body.messages.filter((m: any) => m.role === "assistant").length > 40) return { text: `GRID-STUCK after 40 turns. Last: ${results.slice(0, 300)}` };
  if (/Not sent: step 2 of the plan starts after step 1/.test(results)) return send(1);
  if (/Blocked: submit your plan/.test(results)) return { tools: [{ name: "submit_plan", input: { plan: PLAN } }] };
  if (/approved/i.test(results) || /GRID-STEP-1-DONE/.test(results)) return send(done[0] ? 2 : 1);
  // Something you said (the task, or "pick up where this left off"): the plan first, as dispatch asks.
  if (words) return { tools: [{ name: "submit_plan", input: { plan: PLAN } }] };
  return { text: `GRID-STUCK. Last: ${results.slice(0, 300)}` };
}

function artificer(body: any, cell: string, variant: Variant): Reply {
  const j = job(cell);
  // The brief it's on: the last one it was handed. (A transcript restored to it can open with another.)
  const step = Number([...said(body).matchAll(/GRID-CELL\[[\w-]+\|\w+\] STEP-(\d)\. /g)].at(-1)?.[1] ?? 0);
  const calls = callsIn(body);
  const did = (name: string, fits: (input: any) => boolean = () => true) => calls.some((c) => c.name === name && fits(c.input) && went(c));
  // What a file held when it was last read (null: it wasn't there), or undefined when it hasn't been read.
  const read = (path: string): string | null | undefined => {
    const c = calls.filter((x) => x.name === "read_file" && x.input?.path === path && x.result !== undefined).at(-1);
    return c ? (went(c) ? c.result! : null) : undefined;
  };
  const unread = (paths: string[]): Reply | null => {
    const need = paths.filter((p) => read(p) === undefined);
    return need.length ? { tools: need.map((path) => ({ name: "read_file", input: { path } })) } : null;
  };
  const bash = (command: string, more: object = {}): Reply => ({ tools: [{ name: "bash", input: { command, ...more } }] });
  const tries = (command: string) => calls.filter((c) => c.name === "bash" && c.input?.command === command).length;
  if (body.messages.filter((m: any) => m.role === "assistant").length > 14) return { text: `REPORT: GRID-STUCK after 14 turns. Last: ${calls.at(-1)?.result?.slice(0, 300) ?? ""}` };
  if (step === 1) {
    const look = unread([j.note, j.log, ...(variant === "slow" ? [j.slowLog] : [])]);
    if (look) return look;
    if (!did("write_file") && !/\bone\b/.test(read(j.note) ?? "")) return { tools: [{ name: "write_file", input: { path: j.note, content: "one\n" } }] };
    if (!did("bash", (i) => i?.command === j.a) && !/^a$/m.test(read(j.log) ?? "")) return bash(j.a);
    if (variant === "slow" && !did("bash", (i) => i?.command === j.slow) && !/^end$/m.test(read(j.slowLog) ?? "")) {
      // Told the call started earlier and may have taken effect, it looks before it makes it again,
      // as the outpost asks: the log is read afresh, and the call is made only if it has no "end".
      const lastAt = (fits: (c: Call) => boolean) => calls.reduce((at, c, i) => (fits(c) ? i : at), -1);
      const heldBack = lastAt((c) => c.name === "bash" && c.input?.command === j.slow && /started earlier in this task/.test(c.result ?? ""));
      const looked = lastAt((c) => c.name === "read_file" && c.input?.path === j.slowLog && c.result !== undefined);
      if (heldBack >= 0 && looked < heldBack) return { tools: [{ name: "read_file", input: { path: j.slowLog } }] };
      if (tries(j.slow) > 4) return { text: `REPORT: GRID-STUCK on the slow command. Last: ${calls.at(-1)?.result?.slice(0, 300) ?? ""}` };
      return bash(j.slow);
    }
    if (variant === "bg" && !did("bash", (i) => i?.command === j.bg)) return bash(j.bg, { background: true, listens: false });
    return { text: `REPORT: GRID-STEP-1-DONE ${cell}. The note is written and the command has run.` };
  }
  if (step === 2) {
    const look = unread([j.log]);
    if (look) return look;
    if (!did("bash", (i) => i?.command === j.b) && !/^b$/m.test(read(j.log) ?? "")) return bash(j.b);
    return { text: `REPORT: GRID-STEP-2-DONE ${cell}. The command has run.` };
  }
  return { text: "REPORT: this isn't a brief the grid's stand-in knows." };
}

// What a cell opens its conversation with when it needs an answer there before the job (Go back).
// It carries no cell's mark, and the digests of other conversations in the prompt do, so it is
// known by its own: whoever is asked it answers in a word.
export const OPENER = "GRID-OPENER";
export const opener = () => `@quartermaster ${OPENER} Say ok, and nothing more.`;
const opens = (body: any): boolean => {
  const last = blocksOf(body.messages.filter((m: any) => m.role === "user").at(-1)).map((b: any) => (b.type === "text" ? String(b.text) : "")).join("\n");
  return last.includes(OPENER) && !/GRID-CELL\[/.test(last);
};

// ---------- Something said to a run, and a goal ----------
// What a "said" cell says to the run while it is going. Read by the run, it changes nothing the
// job does. Come back as a message of its own (nobody had read it when the run was cut off), it is
// answered in a line.
export const saying = (cell: string) => `GRID-SAID[${cell}] Nothing to change in the job. If this reaches you as a message of its own, answer with one line: ${heard(cell)}`;
export const heard = (cell: string) => `GRID-HEARD ${cell}`;
const saidAlone = (body: any): string | null => (/GRID-CELL\[/.test(said(body)) ? null : /GRID-SAID\[([\w-]+)\]/.exec(said(body))?.[1] ?? null);
// The goal a "goal" cell sets on its conversation, and the judge who is asked about it after each
// run (goals.service.ts): reached once the job's last line is the latest reply.
export const goal = (cell: string) => `GRID-GOAL[${cell}] The job this conversation was given is finished.`;
export const judges = (body: any): boolean => /You judge whether a standing goal has been reached/.test(systemText(body));
// Whether a request's messages carry some words (what was said, a goal).
export const carries = (body: any, words: string): boolean => JSON.stringify(body.messages).includes(JSON.stringify(words).slice(1, -1));

// The "folder" cell's crew: a Quartermaster with one step to send, whoever writes the file, and the helper.
function folderCrew(body: any, who: string, cell: string, variant: "holder" | "other" | "helper"): Reply {
  if (variant === "helper") return { text: "REPORT: GRID-HELPER-DONE. Looked; nothing to add." };
  const link = /FOLDER\[([\w-]+)\]/.exec(said(body))?.[1] ?? /FOLDER\[([\w-]+)\]/.exec(systemText(body))?.[1] ?? "";
  const f = folderJob(cell, link);
  const calls = callsIn(body);
  const turns = body.messages.filter((m: any) => m.role === "assistant").length;
  if (who === "Quartermaster") {
    const last = blocksOf(body.messages.at(-1));
    const results = last.filter((b) => b.type === "tool_result").map((b) => textOf(b.content)).join("\n");
    const words = last.some((b) => b.type === "text" && String(b.text).trim());
    if (calls.some((c) => c.name === "dispatch" && /GRID-FOLDER-DONE/.test(c.result ?? ""))) return { text: f.done[variant] };
    if (turns > 20) return { text: `GRID-STUCK after 20 turns. Last: ${results.slice(0, 300)}` };
    if (/Blocked: submit your plan/.test(results)) return { tools: [{ name: "submit_plan", input: { plan: folderPlan(variant) } }] };
    if (/approved/i.test(results)) return { tools: [{ name: "dispatch", input: { adventurer: variant === "holder" ? "artificer" : "scribe", brief: folderBrief(cell, link, variant), step: 1 } }] };
    if (words) return { tools: [{ name: "submit_plan", input: { plan: folderPlan(variant) } }] };
    return { text: `GRID-STUCK. Last: ${results.slice(0, 300)}` };
  }
  if (who !== (variant === "holder" ? "Artificer" : "Scribe")) return { text: "ok" };
  const did = (name: string) => calls.some((c) => c.name === name && went(c));
  if (turns > 10) return { text: `REPORT: GRID-STUCK after 10 turns. Last: ${calls.at(-1)?.result?.slice(0, 300) ?? ""}` };
  // The file is read before it's written, as in the grid's other job: a run with no transcript goes by it.
  const file = variant === "holder" ? f.holderFile : f.otherFile;
  const read = calls.filter((c) => c.name === "read_file" && c.input?.path === file && c.result !== undefined).at(-1);
  if (!read) return { tools: [{ name: "read_file", input: { path: file } }] };
  if (!did("write_file") && !(went(read) && new RegExp(`\\b${variant}\\b`).test(read.result ?? ""))) return { tools: [{ name: "write_file", input: { path: file, content: `${variant}\n` } }] };
  if (variant === "holder" && !did("dispatch_helper")) return { tools: [{ name: "dispatch_helper", input: { helper: "scout", brief: `GRID-CELL[${cell}|helper] Look at ${f.holderFile} and say what you see.` } }] };
  return { text: `REPORT: GRID-FOLDER-DONE ${cell}. The file is written.` };
}

// The "failed" and "kept" cells' crew. The Quartermaster sends step 1 (with the Scribe's step beside
// it, in the "kept" job), then the step that comes after it, and ends with the job's line once the
// camp has said that step isn't sent: a summary that reads as success, for the camp to add to.
function handCrew(body: any, who: string, cell: string, variant: "failed" | "kept"): Reply {
  const link = /FOLDER\[([\w-]+)\]/.exec(said(body))?.[1] ?? /FOLDER\[([\w-]+)\]/.exec(systemText(body))?.[1] ?? "";
  const h = handJob(cell, link);
  const calls = callsIn(body);
  const turns = body.messages.filter((m: any) => m.role === "assistant").length;
  const after = handAfter(variant);
  if (who === "Quartermaster") {
    const last = blocksOf(body.messages.at(-1));
    const results = last.filter((b) => b.type === "tool_result").map((b) => textOf(b.content)).join("\n");
    const words = last.some((b) => b.type === "text" && String(b.text).trim());
    const send = (...steps: number[]): Reply => ({ tools: steps.map((step) => ({ name: "dispatch", input: { adventurer: step === 2 && variant === "kept" ? "scribe" : "artificer", brief: handBrief(cell, link, variant, step), step } })) });
    const sent = (step: number) => calls.filter((c) => c.name === "dispatch" && Number(c.input?.step) === step && c.result !== undefined);
    if (sent(after).some((c) => /^\s*Not sent: step \d of the plan starts after step 1/.test(c.result!))) return { text: h.done };
    if (sent(after).some((c) => /GRID-HAND-\d-DONE/.test(c.result!))) return { text: `GRID-WRONG ${cell}: step ${after} was sent, and came back.` };
    if (turns > 20) return { text: `GRID-STUCK after 20 turns. Last: ${results.slice(0, 300)}` };
    if (/Blocked: submit your plan/.test(results)) return { tools: [{ name: "submit_plan", input: { plan: handPlan(variant) } }] };
    const back = sent(1).some((c) => /GRID-HAND-1-DONE/.test(c.result!));
    if (/approved|already stands/i.test(results) || /GRID-HAND-1-DONE/.test(results)) return back ? send(after) : variant === "kept" ? send(1, 2) : send(1);
    // Something you said (the task, or "pick up where this left off"): the plan first, as dispatch asks.
    if (words) return { tools: [{ name: "submit_plan", input: { plan: handPlan(variant) } }] };
    return { text: `GRID-STUCK. Last: ${results.slice(0, 300)}` };
  }
  if (who !== "Artificer" && who !== "Scribe") return { text: "ok" };
  const step = Number([...said(body).matchAll(/GRID-CELL\[[\w-]+\|\w+\] FOLDER\[[\w-]+\] HAND-(\d)\. /g)].at(-1)?.[1] ?? 0);
  if (!step) return { text: "REPORT: this isn't a brief the grid's stand-in knows." };
  if (turns > 10) return { text: `REPORT: GRID-STUCK after 10 turns. Last: ${calls.at(-1)?.result?.slice(0, 300) ?? ""}` };
  const file = h.in(step === 1 ? h.broken : step === after ? h.next : h.notes);
  // Read before it's written, as in the grid's other jobs: a run with no transcript goes by the file.
  const read = calls.filter((c) => c.name === "read_file" && c.input?.path === file && c.result !== undefined).at(-1);
  if (!read) return { tools: [{ name: "read_file", input: { path: file } }] };
  if (!calls.some((c) => c.name === "write_file" && went(c)) && !(went(read) && new RegExp(`^${step}$`, "m").test(read.result ?? ""))) return { tools: [{ name: "write_file", input: { path: file, content: `${step}\n` } }] };
  return { text: `REPORT: GRID-HAND-${step}-DONE ${cell}. The file is written.` };
}

export function decide(body: any): Reply {
  if (opens(body)) return { text: "ok" };
  if (judges(body)) return { text: JSON.stringify({ verdict: /GRID-DONE/.test(said(body).split("Latest reply:").pop() ?? "") ? "done" : "continue", reason: "GRID-JUDGED" }) };
  const alone = saidAlone(body);
  if (alone) return { text: heard(alone) };
  const who = whoAsks(body), at = cellOf(body);
  if (!at) return { text: "ok" };
  if (at.variant === "holder" || at.variant === "other" || at.variant === "helper") return folderCrew(body, who, at.cell, at.variant);
  if (at.variant === "failed" || at.variant === "kept") return handCrew(body, who, at.cell, at.variant);
  if (who === "Quartermaster") return quartermaster(body, at.cell, at.variant);
  if (who === "Artificer") return artificer(body, at.cell, at.variant);
  // Anyone else (a review, a title, a summary): a word.
  return { text: "ok" };
}

// ---------- The server ----------
// One request it got. gone: the caller hung up before the reply was all sent (Stop reached it).
export type Asked = { at: number; who: string; cell: string | null; body: any; reply: Reply; held: boolean; gone: boolean; sent: boolean };
export type Hold = { reached: Promise<Asked>; release: () => void; hit: () => Asked | null };
export type GridModel = Awaited<ReturnType<typeof startGridModel>>;

export async function startGridModel(o: { log?: (line: string) => void } = {}) {
  const seen: Asked[] = [];
  type Held = { fits: (a: Asked) => boolean; mid: boolean; open: Promise<void>; reached: (a: Asked) => void; got: Asked | null };
  const holds = new Set<Held>();
  const letGo: (() => void)[] = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      const json = (status: number, body: object) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      if (!req.url?.startsWith("/v1/messages")) return json(404, {});
      if (req.url.includes("count_tokens")) return json(200, { input_tokens: 100 });
      let body: any;
      try { body = JSON.parse(raw); } catch { return json(400, { type: "error", error: { type: "invalid_request_error", message: "not JSON" } }); }
      const asked: Asked = { at: Date.now(), who: whoAsks(body), cell: cellOf(body)?.cell ?? null, body, reply: {}, held: false, gone: false, sent: false };
      asked.reply = decide(body);
      seen.push(asked);
      res.on("close", () => { if (!asked.sent) asked.gone = true; });
      const r = asked.reply;
      o.log?.(`${asked.who}${asked.cell ? ` [${asked.cell}]` : ""} (${body.messages.length} messages) → ${r.tools ? r.tools.map((t) => `${t.name} ${JSON.stringify(t.input).slice(0, 120)}`).join(", ") : (r.text ?? "").slice(0, 120)}`);
      const fit = [...holds].filter((h) => h.fits(asked));
      const wait = async (mid: boolean) => { for (const h of fit) if (h.mid === mid && holds.has(h)) { asked.held = true; h.got = asked; h.reached(asked); await h.open; } };
      await wait(false);
      if (res.destroyed) return;
      const id = `msg_grid_${++n}`;
      const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      const content = [...(r.text ? [{ type: "text", text: r.text }] : []), ...(r.tools ?? []).map((t, i) => ({ type: "tool_use", id: `tu_grid_${n}_${i}`, name: nameFor(body, t.name), input: t.input }))];
      const stop = r.tools?.length ? "tool_use" : "end_turn";
      if (!body.stream) {
        asked.sent = true;
        return json(200, { id, type: "message", role: "assistant", model: body.model ?? "grid", content, stop_reason: stop, stop_sequence: null, usage });
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (event: string, data: object) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
      send("message_start", { message: { id, type: "message", role: "assistant", model: body.model ?? "grid", content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } });
      for (const [i, b] of content.entries()) {
        if (b.type === "text") {
          // A reply held part-way: its first words are out, and the rest waits.
          const text = String((b as any).text), half = Math.max(1, Math.floor(text.length / 2));
          send("content_block_start", { index: i, content_block: { type: "text", text: "" } });
          send("content_block_delta", { index: i, delta: { type: "text_delta", text: text.slice(0, half) } });
          await wait(true);
          if (res.destroyed) return;
          send("content_block_delta", { index: i, delta: { type: "text_delta", text: text.slice(half) } });
        } else {
          send("content_block_start", { index: i, content_block: { ...b, input: {} } });
          send("content_block_delta", { index: i, delta: { type: "input_json_delta", partial_json: JSON.stringify((b as any).input) } });
        }
        send("content_block_stop", { index: i });
      }
      send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } });
      send("message_stop", {});
      asked.sent = true;
      res.end();
    });
  });
  // The name a tool goes by in this request: the camp's own, or as Claude Code lists it.
  const nameFor = (body: any, name: string): string => (body.tools ?? []).map((t: any) => String(t?.name)).find((t: string) => t === name || t === `mcp__camp__${name}`) ?? name;
  const url = await listenLocally(server);
  return {
    url,
    seen,
    // Hold every reply that fits, from now until release() is called. mid: its first words are sent
    // first, so the caller is part-way through a stream. reached settles with the first request held.
    hold(fits: (a: Asked) => boolean, mid = false): Hold {
      let release!: () => void, reached!: (a: Asked) => void;
      const h: Held = { fits, mid, open: new Promise<void>((ok) => (release = ok)), reached: (a) => reached(a), got: null };
      const first = new Promise<Asked>((ok) => (reached = ok));
      holds.add(h);
      const go = () => { holds.delete(h); release(); };
      letGo.push(go);
      return { reached: first, release: go, hit: () => h.got };
    },
    releaseAll() { for (const go of letGo.splice(0)) go(); },
    close: async () => { for (const go of letGo.splice(0)) go(); await new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }); },
  };
}
