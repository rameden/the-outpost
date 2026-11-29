// Cases made from real runs, read for a replay. src/services/reports/promote.service.ts writes one under camp/evals/<id>/
// (case.json, and the files as they were before the run); this turns it into what evals/case.ts
// runs, and compares how the replay went with how the run went the first time.
//
// Nothing here loads the camp's own code: evals/case.ts reads the case before it moves to a
// throwaway camp, and the camp's folder is fixed when its code loads. Only types come from src/
// (and the list of built-in crew, which is a plain list).
//
// These cases hold real requests and real file contents, so they live in camp/ (local to this
// machine, never in git) and nothing here writes anywhere else.

import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILT_IN } from "../src/config/builtin.ts";
import type { CapturedCase } from "../src/services/reports/promote.service.ts";
import type { CaseContext, EvalCase } from "./cases.ts";

/** Where the cases are, from the outpost's folder (the same place src/services/reports/promote.service.ts writes them). */
export const CAPTURED = join("camp", "evals");
const CASE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A captured case, ready to run. */
export type Seed = {
  case: CapturedCase;
  run: EvalCase;                                 // what evals/case.ts runs: the request, who it goes to, the checks
  files: Record<string, Buffer>;                 // the working folder's files as they were before the run
  links: Record<string, Record<string, Buffer>>; // each linked folder's, by the folder's name (links/<name>/…)
  earlier: NonNullable<CapturedCase["earlier"]>; // the conversation before the request, when it was a reply
  chat: boolean;                                 // it was a plain chat with a model, not the crew
  model?: string;                                // the model picked for that conversation
  answers: string[];                             // what you answered when the run asked you something, in order
  left: string[];                                // files the run changed that a replay starts without, and why
  problems: string[];                            // why it can't be replayed at all (none: it can)
};

// A file's path inside the case, as its parts: never absolute, never one that climbs out. The
// case was written by promote.ts, which checks the same, but a case.json can be edited by hand.
function partsOf(path: unknown): string[] | null {
  if (typeof path !== "string" || !path || path.includes("\0") || path.includes("\\") || path.startsWith("/") || /^[a-zA-Z]:/.test(path)) return null;
  const parts = path.split("/");
  return parts.some((p) => !p || p === "." || p === "..") ? null : parts;
}

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}…` : text);

// What the judge is asked. A case says what should have happened in one of two ways: in your own
// words when you made it, or (failing that) as the note on your thumbs-down, which says what went
// wrong the first time rather than what right looks like.
export function rubricOf(c: Pick<CapturedCase, "expect" | "expectFrom">): string {
  return c.expectFrom === "rating"
    ? `The user marked an earlier answer to this request as bad, with this note: "${c.expect}". PASS if the work below does what the request asks and does not have that problem. FAIL if the same problem is there, or the request was not done.`
    : `What should have happened, in the user's words: "${c.expect}". PASS if the work below does that. FAIL if it does not.`;
}

// What the judge reads: the request, the answer, what was done, and the files afterwards (the
// ones the original run changed, and the ones this run changed).
const MAX_FILE = 4_000, MAX_EVIDENCE = 60_000;
export function evidenceOf(c: Pick<CapturedCase, "request" | "files">, ctx: Pick<CaseContext, "result" | "tools" | "read" | "changed">): string {
  const paths = [...new Set([...c.files.map((f) => f.path), ...(ctx.changed ?? [])])].filter((p) => partsOf(p));
  const out = [
    `REQUEST:\n${c.request}`,
    `FINAL ANSWER (the run ended "${ctx.result.status}"):\n${ctx.result.text || "(nothing)"}`,
    `WHAT IT DID:\n${ctx.tools.slice(0, 80).map((t) => `${t.who}: ${t.tool} ${clip(String(t.input ?? ""), 160)}`).join("\n") || "(no tools used)"}`,
    "THE FILES AFTERWARDS:",
  ];
  let used = out.join("\n\n").length;
  for (const path of paths) {
    const now = ctx.read(path);
    const before = c.files.find((f) => f.path === path);
    const block = `--- ${path} (${!before ? "new in this run" : before.existed ? "was there before" : "was not there before"})\n${now === null ? "(not there)" : now.includes("\0") ? "(not text)" : clip(now, MAX_FILE)}`;
    if (used + block.length > MAX_EVIDENCE) { out.push(`(and ${paths.length - paths.indexOf(path)} more files, left out for length)`); break; }
    out.push(block);
    used += block.length;
  }
  return out.join("\n\n");
}

/** Read the case in a folder (camp/evals/<id>, by its full path) and get it ready to run.
 * `judged`: add the check that asks a judge whether it did what was expected (it costs a little).
 * `bodies: false`: don't read the files' contents (a case can hold 50 MB): enough to list it. */
export function loadCaptured(dir: string, opts: { judged?: boolean; bodies?: boolean } = {}): Seed {
  let c: CapturedCase;
  try { c = JSON.parse(readFileSync(join(dir, "case.json"), "utf8")); }
  catch (e: any) { throw new Error(`There is no case that can be read at ${dir} (${e.code === "ENOENT" ? "no case.json there" : e.message}).`); }
  if (!c || typeof c.id !== "string" || !CASE_ID.test(c.id) || typeof c.request !== "string" || !c.request.trim()) {
    throw new Error(`The case at ${dir} has no id or no request, so it can't be replayed.`);
  }
  c.files = Array.isArray(c.files) ? c.files : [];
  const files: Seed["files"] = {}, links: Seed["links"] = {};
  const left: string[] = [], problems: string[] = [];
  for (const f of c.files) {
    const parts = partsOf(f?.path);
    if (!parts) { left.push(`${String(f?.path)} (not a path inside the working folder)`); continue; }
    const linked = parts[0] === "links";
    if (linked && parts.length < 3) continue;
    // A linked folder is there even when nothing in it is seeded: the run may have made a file in it.
    if (linked) links[parts[1]] ??= {};
    if (!f.existed) continue; // the run made this one: a replay starts without it, as the run did
    if (!f.saved) { left.push(`${f.path} (${f.why ?? "not saved with the case"})`); continue; }
    // The camp's own records (settings, its logs) are the replay's to write: what it is measured by.
    if (parts[0] === "camp" && parts.length === 2) { left.push(`${f.path} (one of the camp's own records)`); continue; }
    let body: Buffer;
    try {
      const at = join(dir, "files", ...parts);
      if (!lstatSync(at).isFile()) throw new Error("not a file");
      body = opts.bodies === false ? Buffer.alloc(0) : readFileSync(at);
    } catch { left.push(`${f.path} (its copy is missing from the case)`); continue; }
    if (linked) links[parts[1]][parts.slice(2).join("/")] = body;
    else files[f.path] = body;
  }

  const chat = c.agent === "chat";
  const direct = c.direct && !chat && c.agent && c.agent !== "quartermaster" ? c.agent : undefined;
  // A throwaway camp has the crew every camp starts with, and nobody you added since.
  const agent = (BUILT_IN as readonly string[]).includes(direct ?? "") ? (direct as EvalCase["agent"]) : undefined;
  if (direct && !agent) {
    problems.push(`it was run by @${direct}, a crew member you added: a replay's throwaway camp only has the built-in crew (${BUILT_IN.join(", ")})`);
  }
  const expect = typeof c.expect === "string" && c.expect.trim() ? c.expect : undefined;
  const run: EvalCase = {
    id: c.id,
    about: `A real run from ${String(c.requestedAt ?? "").slice(0, 10) || "an unknown day"}, played again`,
    ...(agent ? { agent } : {}),
    request: c.request,
    checks: [
      { name: "finished", required: true, run: (x) => x.result.status === "done" || `it ended "${x.result.status}"` },
      ...(expect && opts.judged ? [{
        name: "does what was expected", required: true,
        run: async (x: CaseContext) => { const v = await x.judge(rubricOf(c), evidenceOf(c, x)); return v.pass || v.reason; },
      }] : []),
    ],
  };
  return {
    case: c, run, files, links, left, problems, chat,
    earlier: Array.isArray(c.earlier) ? c.earlier : [],
    ...(typeof c.pickedModel === "string" && c.pickedModel ? { model: c.pickedModel } : {}),
    answers: (Array.isArray(c.asks) ? c.asks : []).flatMap((a) => (a.kind === "question" && a.answer ? [a.answer] : [])),
  };
}

/** Put a seed's files in a folder, and never through a link that leads out of it: a throwaway
 * camp's node_modules is the app's own, so a file the run once changed in there must not be
 * written back over it. Returns the paths it would not write. */
export function plant(root: string, files: Record<string, Buffer | string>): string[] {
  const base = realpathSync.native(root);
  const refused: string[] = [];
  next: for (const [path, body] of Object.entries(files)) {
    const parts = partsOf(path);
    if (!parts) { refused.push(path); continue; }
    let dir = base;
    for (const part of parts.slice(0, -1)) {
      dir = join(dir, part);
      let real = false;
      try { real = lstatSync(dir).isDirectory(); } // (lstat: a link to a folder is not a folder)
      catch { mkdirSync(dir); continue; }
      if (!real) { refused.push(path); continue next; }
    }
    const at = join(dir, parts[parts.length - 1]);
    try { if (!lstatSync(at).isFile()) { refused.push(path); continue; } } catch { /* not there yet: the usual case */ }
    writeFileSync(at, body);
  }
  return refused;
}

/** The settings a replay's throwaway camp gets: yours, but nothing that lets a shell command out.
 * The request is a real one ("push this", "open the PR"), and it was approved for that day and
 * that folder, so a replay runs nothing that can change anything outside the sandbox without
 * asking, and asking gets a no. Your always-allow list, the hosts you let the sandbox reach, the
 * command reviewer and "every command runs" are left out (commands then run in the sandbox, which
 * reaches no host; where there is no sandbox they are asked about, and refused); your never-run
 * and always-ask rules stay. */
export function replaySettings(settings: any): any {
  const s = { ...(settings ?? {}) };
  delete s.pack;      // the cases and the comparison name the crew by their own names
  delete s.budgetUsd; // a replay has its own cap
  delete s.phone;     // nobody needs their phone to buzz about a replay
  delete s.jiraWrite; // (no Jira is linked in a throwaway camp anyway)
  delete s.selfEdit;  // the app's own code is not a replay's to change
  if (s.shell && typeof s.shell === "object") {
    const sh = { ...s.shell };
    const unasked = sh.god === true || sh.sandbox === true;
    delete sh.god; delete sh.allow; delete sh.exact; delete sh.allowHosts; delete sh.reviewer;
    if (sh.autoApprove !== false) sh.sandbox = unasked;
    s.shell = sh;
  }
  return s;
}

/** Every case under camp/evals/ in this folder, oldest first: the ones that can be read, and why
 * the others can't. (Without the files' contents: evals/case.ts reads the one it runs in full.) */
export function listCaptured(root = CAPTURED): { seeds: Seed[]; unreadable: string[] } {
  let names: string[];
  try { names = readdirSync(root).sort(); } catch { return { seeds: [], unreadable: [] }; }
  const seeds: Seed[] = [], unreadable: string[] = [];
  for (const name of names) {
    if (!CASE_ID.test(name)) continue; // (a results folder, a stray file: not a case)
    try {
      const seed = loadCaptured(join(root, name), { bodies: false });
      if (seed.case.id !== name) throw new Error(`The case in ${join(root, name)} says its id is ${seed.case.id}: the folder was renamed.`);
      seeds.push(seed);
    } catch (e: any) { unreadable.push(e.message); }
  }
  seeds.sort((a, b) => String(a.case.capturedAt).localeCompare(String(b.case.capturedAt)));
  return { seeds, unreadable };
}

// ---- comparing a replay with the run it came from ----

/** How a run went, in the four numbers both sides have. */
export type Figures = { status: string; turns: number; seconds: number; costUsd: number };
/** What evals/case.ts prints for a run (the parts a replay reads). */
export type ReplayResult = {
  status: string; seconds?: number; cost?: number; judgeCost?: number; turns?: number;
  judged?: { pass: boolean; reason: string }[]; changed?: string[];
  reply?: string; answer?: string; models?: string[]; pass?: boolean;
  checks?: { name: string; required: boolean; pass: boolean; detail: string }[];
  declined?: { kind: string; title: string; body: string }[];
};
export type Replayed = Figures & { verdict?: { pass: boolean; reason: string }; changed?: string[] };

/** The replay's numbers out of what the run printed. The judge's cost is not the crew's. */
export function replayed(r: ReplayResult): Replayed {
  const verdict = r.judged?.at(-1);
  return {
    status: r.status, turns: r.turns ?? 0, seconds: r.seconds ?? 0,
    costUsd: Math.max(0, Math.round(((r.cost ?? 0) - (r.judgeCost ?? 0)) * 1e6) / 1e6),
    ...(verdict ? { verdict } : {}), ...(r.changed ? { changed: r.changed } : {}),
  };
}

export type Row = { what: string; original: string; replay: string; change: string };
export type ReplayComparison = {
  rows: Row[];
  status: "same" | "finishes now" | "no longer finishes" | "different";
  turns: number | null;   // how many more turns the replay took (fewer when negative); null when the original's aren't known
  seconds: number | null; // the replay's time against the original's: -0.25 is a quarter less; null when not known
  cost: number | null;    // the same for cost
  expected?: "met" | "not met"; // the judge's verdict, when the case says what should have happened and it was judged
  line: string;           // all of it in a sentence
};

const money = (n: number) => (n <= 0 ? "$0" : n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`);
const pct = (f: number) => `${Math.round(Math.abs(f) * 100)}%`;
// One run each way: a few seconds or a cent either way says nothing.
const NOISE = 0.1;
const ratio = (was: number, now: number, floor: number): number | null => (was > 0 ? (Math.abs(now - was) < floor ? 0 : (now - was) / was) : null);
const moreOrLess = (f: number | null) => (f === null ? "" : Math.abs(f) < NOISE ? "about the same" : `${pct(f)} ${f < 0 ? "less" : "more"}`);

/** A replay against the run it came from: the same four things for both, and the judge's verdict
 * when there is one. Nothing is read or run here. */
export function compareReplay(c: Pick<CapturedCase, "original" | "files"> & Partial<Pick<CapturedCase, "expect" | "rating">>, replay: Replayed): ReplayComparison {
  const was = c.original;
  // An original with no turns and no cost is one the quest log had nothing for: not a free run.
  const known = was.turns > 0 || was.costUsd > 0;
  const status: ReplayComparison["status"] = replay.status === was.status ? "same"
    : replay.status === "done" ? "finishes now" : was.status === "done" ? "no longer finishes" : "different";
  const turns = known ? replay.turns - was.turns : null;
  const seconds = ratio(was.seconds, replay.seconds, 3);
  const cost = known ? ratio(was.costUsd, replay.costUsd, 0.01) : null;
  const rows: Row[] = [
    { what: "status", original: was.status, replay: replay.status, change: status },
    { what: "turns", original: known ? String(was.turns) : "?", replay: String(replay.turns), change: turns === null ? "" : turns === 0 ? "same" : `${Math.abs(turns)} ${turns < 0 ? "fewer" : "more"}` },
    { what: "seconds", original: was.seconds > 0 ? `${was.seconds}s` : "?", replay: `${replay.seconds}s`, change: moreOrLess(seconds) },
    { what: "cost", original: known ? money(was.costUsd) : "?", replay: money(replay.costUsd), change: moreOrLess(cost) },
  ];
  if (replay.changed) {
    const before = c.files.map((f) => f.path);
    const both = replay.changed.filter((p) => before.includes(p)).length;
    rows.push({ what: "files changed", original: String(before.length), replay: String(replay.changed.length),
      change: before.length || replay.changed.length ? (both === before.length && both === replay.changed.length ? "the same ones" : `${both} the same`) : "" });
  }
  const expected = c.expect && replay.verdict ? (replay.verdict.pass ? "met" as const : "not met" as const) : undefined;
  if (c.expect) {
    rows.push({
      what: "as expected", original: c.rating ? `thumbs ${c.rating.rating}` : "not rated",
      replay: expected ?? "not judged", change: replay.verdict ? clip(replay.verdict.reason.replace(/\s+/g, " ").trim(), 120) : "(add --judge to ask)",
    });
  }
  const parts = [
    status === "same" ? `Ended the same way (${was.status})` : status === "finishes now" ? `Finishes now (it ended "${was.status}" before)`
      : status === "no longer finishes" ? `No longer finishes (it ended "${replay.status}")` : `Ended "${replay.status}" (it was "${was.status}" before)`,
    ...(cost !== null && Math.abs(cost) >= NOISE ? [`cost ${pct(cost)} ${cost < 0 ? "less" : "more"}`] : []),
    ...(turns ? [`took ${Math.abs(turns)} ${turns < 0 ? "fewer" : "more"} turn${Math.abs(turns) === 1 ? "" : "s"}`] : []),
  ];
  const judged = expected === "met" ? "; the judge says it does what was expected" : expected === "not met" ? "; the judge says it does not do what was expected" : "";
  return { rows, status, turns, seconds, cost, ...(expected ? { expected } : {}), line: `${parts.join(", ")}${judged}.` };
}

/** The comparison as a short table. */
export function formatReplay(rows: Row[]): string {
  const all = [{ what: "", original: "original", replay: "replay", change: "" }, ...rows];
  const wide = (key: keyof Row) => Math.max(...all.map((r) => r[key].length));
  const [a, b, c] = [wide("what"), wide("original"), wide("replay")];
  return all.map((r) => `  ${r.what.padEnd(a)}  ${r.original.padEnd(b)}  ${r.replay.padEnd(c)}  ${r.change}`.trimEnd()).join("\n");
}

/** What a replay is not: said once, with every result. */
export const NOT_REPRODUCED = "A replay is not the same day again: it starts with an empty memory, sees the web and the date as they are now, has no Jira, GitHub or other outside system, no attachments, only the files the run changed (not the rest of a linked folder), and says no to every approval.";
