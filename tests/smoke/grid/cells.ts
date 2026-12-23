// The cells of the stop / resume / restart grid, and what walks one.
//
// A cell is one way a crew member runs (paths.ts), one point a run can be at, and one thing done
// to it there. Every cell gives the crew the same small job (model.ts) in a conversation of its
// own, brings the run to its point, does the thing, lets the run finish, and checks what should
// hold whatever the path, the point and the thing done:
//   - the run ends or goes on as the outpost says it does (its events, its state, the record on disk);
//   - each command ran exactly once, and the note was written once;
//   - a step that finished before a Stop or a restart isn't sent out again, and after Stop and
//     Resume the plan you approved isn't put to you a second time;
//   - no card goes up for a run after it ended, and none is left over;
//   - nothing is left running: the command that was under way, the background process, the CLI;
//   - what is on disk can be read, and is what the page was sent.
//
// The points:
//   plan      the Quartermaster is writing its plan (its first reply is held; nothing has been done)
//   approval  the Artificer's first shell command waits on its card
//   tool      a shell command is running (it waits for a file the cell makes when it wants it to end)
//   stream    the Artificer's reply is part-way through arriving (its first words are out)
//   bg        the Artificer has a background process going, and its next reply is on the way
//   between   step 1 is back and the Quartermaster hasn't sent step 2 yet
//   folder    two runs at once, one slot: the run's quest holds a linked folder and waits for the
//             helper it sent, and another run's quest, done in a worktree of that folder, waits for
//             the folder to land in. A job of its own (walkFolderCell, at the foot), on the API loop,
//             with Stop then Resume done to the run that holds the folder.
//   check     the run has ended and its goal is being checked: the judge's answer is held. A job of
//             its own (walkGoalCheckCell, at the foot), on the API loop, with the outpost killed there.
//   failed    step 1 is back with the folder's check still failing, its work in the folder itself, and
//             the Quartermaster hasn't sent the step that comes after it. A job of its own
//             (walkHandOnCell, at the foot), with the outpost restarted there.
//   kept      the same, with step 1 done in a worktree of its own (a Scribe changes the folder beside
//             it), so the failing check keeps its work on its branch. Restarted there, or stopped and
//             resumed. Not on the runner: the grid's stand-in for one makes a turn's calls one after
//             another, so two quests never want the folder at once and no worktree is cut. What is
//             checked after the point (the board on disk, the pick-up, git asked, the step after
//             held) is the Quartermaster's own, whatever runs the crew.
// The things done:
//   stop       Stop, then Resume: the run you stopped keeps its transcripts, its journal and its
//              plan, as one a restart cut off does, and Resume carries on from them
//   twice      Stop, then Resume pressed twice: the second is refused while the first is going and
//              after it, so one run carries the work on. One cell: the refusal is the server's, whatever
//              runs the crew.
//   restart    the outpost stopped from the chart and launched again, and the run picked up by itself
//              (and a Resume on the old card refused, since something has it already)
//   kill       the outpost's process killed outright (as a crash, or a machine that lost power, would
//              end it), launched again from the chart, and the run picked up by itself
//   reconnect  the page's event stream dropped, the run moving on meanwhile, and the stream brought back
//   crash      the Quartermaster's CLI killed with the Artificer's quest out, so the run fails under
//              them both, and a plain reply carries it on: a run that failed isn't one you stopped.
//              Only where there is a CLI to die and a quest out (inGrid): Claude Code and the
//              runner, mid tool call.
//   goback     "kill", in a conversation that had an answer before the run; then, the work done, you
//              change a file and add one where the crew's commands are recorded, and Go back to that
//              first answer. What the runs' file tools wrote is put back, and what you did since is
//              left as it is: the run the outpost was killed under never recorded how it left that
//              folder, so nothing there is put back, and Go back says so (checkpoints.service.ts).
//              Only on the API loop, mid tool call (inGrid).
//   said       something is said to the run (Steer), and the outpost goes down. Mid tool call,
//              nobody has read it (the Quartermaster waits on the Artificer), and the outpost is
//              killed outright: it is in the queue's file with the run, and comes back as a reply
//              that waits behind the run picked up, then starts, and is read there, once. Between
//              crew members it was said as the run began and the Quartermaster has read it; the
//              outpost is restarted: it is in the transcript the picked-up run carries on from,
//              and nothing is sent a second time. On every path: who reads what you say, and when,
//              is each one's own.
//   goal       a goal is set on the conversation, and the outpost is restarted (mid tool call) or
//              killed (while the goal is being checked). The goal is still there, still active and
//              still that conversation's; no round of it starts by itself; the run is picked up,
//              and when it ends the judge is asked, once. Only on the API loop: the goal is the
//              queue's, whatever runs the crew.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { carries, folderJob, folderTask, goal as goalOf, handAfter, handJob, handTask, HAND_CHECK, heard, job, judges, opener as opening, said as wordsTo, saying, task, type Asked, type GridModel, type Hold, type Variant } from "./model.ts";
import { PATH_NAMES, type PathId, type PathSetup } from "./paths.ts";
import { SmokeFailure, listening, type Ask, type Seen, type Throwaway } from "../throwaway.ts";

export type Point = "plan" | "approval" | "tool" | "stream" | "bg" | "between" | "folder" | "check" | "failed" | "kept";
export type Action = "stop" | "twice" | "restart" | "kill" | "reconnect" | "crash" | "goback" | "said" | "goal";
export const POINTS: Point[] = ["plan", "approval", "tool", "stream", "bg", "between", "folder", "check", "failed", "kept"];
export const ACTIONS: Action[] = ["stop", "twice", "restart", "kill", "reconnect", "crash", "goback", "said", "goal"];
export const POINT_NAMES: Record<Point, string> = { plan: "planning", approval: "waiting on an approval", tool: "mid tool call", stream: "mid stream", bg: "background process going", between: "between crew members", folder: "another run at its folder", check: "its goal being checked", failed: "a step's checks failing", kept: "a step kept on a branch" };
export const ACTION_NAMES: Record<Action, string> = { stop: "Stop, then Resume", twice: "Resume pressed twice", restart: "restart, picked up", kill: "killed outright, picked up", reconnect: "connection dropped and back", crash: "CLI killed, a reply carries on", goback: "killed outright, picked up, then Go back past it", said: "something said to it, then the outpost down and up", goal: "a goal set, then the outpost down and up" };
// The cells there are: every point and thing done on every path, but a CLI dying only where one
// runs, Resume twice only once, two runs at one folder only once, and Go back once (what it checks
// is the checkpoint's, the same on every path). Something said: mid tool call (unread) and between
// crew members (read), on every path. A goal: on the API loop, mid tool call and while it's checked.
// A step back with its checks failing: restarted, on every path. A step kept on its branch:
// restarted, and stopped and resumed, where two quests go out at once (not the stand-in runner).
export const inGrid = (path: PathId, point: Point, action: Action) =>
  point === "folder" ? path === "api" && action === "stop"
  : point === "failed" ? action === "restart"
  : point === "kept" ? path !== "acp" && (action === "restart" || action === "stop")
  : point === "check" || action === "goal" ? path === "api" && action === "goal" && (point === "check" || point === "tool")
  : action === "said" ? point === "tool" || point === "between"
  : action === "crash" ? path !== "api" && point === "tool" : action === "twice" ? path === "api" && point === "between" : action === "goback" ? path === "api" && point === "tool" : true;

export type Cell = { path: PathId; point: Point; action: Action; id: string };
export const cellId = (path: PathId, point: Point, action: Action) => `${path === "claude-code" ? "cc" : path}-${point}-${action}`;
export type CellOutcome = { cell: Cell; ok: boolean; ms: number; checks: number; failed?: string; known: string[]; notes: string[] };

// What the product is known to get wrong, by the id of the finding that says how
// (notes/hardening/run-loop/grid.md). A check made with known() is still made every time: where it
// fails, the cell says so and is counted as a known failure, not a new one; where it holds, the
// cell passes. So a fix shows as the mark no longer being hit, and the mark can go.
// (Empty since F1 and F3 were fixed; F2 before them.)
export const KNOWN: Record<string, string> = {};

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const show = (v: unknown) => { const t = typeof v === "string" ? v : JSON.stringify(v); return t.length > 700 ? t.slice(0, 700) + "…" : t; };
// The processes whose command line names something (a cell's folder: its commands all do).
const running = (marker: string): number[] => {
  try { return execFileSync("pgrep", ["-f", marker], { encoding: "utf8" }).split("\n").map(Number).filter((n) => n > 0 && n !== process.pid); } catch { return []; }
};

export type Walk = { t: Throwaway; model: GridModel; path: PathSetup; say?: (line: string) => void };

export async function walkCell(w: Walk, asked: Cell): Promise<CellOutcome> {
  if (asked.point === "folder") return walkFolderCell(w, asked);
  if (asked.point === "check") return walkGoalCheckCell(w, asked);
  if (asked.point === "failed" || asked.point === "kept") return walkHandOnCell(w, asked);
  const { t, model, path } = w;
  // Go back is the "kill" cell with an answer before it and the going back after it: walked as that.
  const goBack = asked.action === "goback";
  // Something said, and a goal, are a "kill" or a "restart" cell with that put in before the
  // outpost goes down and looked for after it: walked as those. unread: said where nobody reads
  // it before the outpost is killed. read: said as the run begins, and read well before the restart.
  const unread = asked.action === "said" && asked.point === "tool", read = asked.action === "said" && !unread;
  const goal = asked.action === "goal";
  const cell: Cell = goBack || unread ? { ...asked, action: "kill" } : read || goal ? { ...asked, action: "restart" } : asked;
  const out: CellOutcome = { cell: asked, ok: true, ms: 0, checks: 0, known: [], notes: [] };
  const began = Date.now();
  const j = job(cell.id);
  const variant: Variant = cell.point === "tool" ? "slow" : cell.point === "bg" ? "bg" : "plain";
  const check = (what: string, ok: unknown, found?: unknown) => { out.checks++; if (!ok) throw new SmokeFailure(`${what}${found === undefined ? "" : `\n      found: ${show(found)}`}`); };
  const note = (line: string) => { out.notes.push(line); };
  // A check the product is known to fail (KNOWN): made, reported, and not what fails the cell.
  const known = (finding: keyof typeof KNOWN, what: string, ok: unknown, found?: unknown) => { out.checks++; if (!ok && !out.known.some((k) => k.startsWith(`${finding}:`))) out.known.push(`${finding}: ${what}${found === undefined ? "" : ` (found: ${show(found)})`}`); return !!ok; };
  const events = t.outpost.events;
  const mark = () => events.length;
  const since = (at: number, fits: (e: Seen) => boolean) => events.slice(at).filter(fits);
  const of = (run: string) => (e: Seen) => e.expeditionId === run || ((e.type === "expedition_start" || e.type === "expedition_end") && e.id === run);
  const ended = (run: string) => events.find((e) => e.type === "expedition_end" && e.id === run);
  const answered = (id: unknown) => events.some((e) => e.type === "answered" && e.id === id);
  const waiting = (run: string) => events.filter((e) => e.type === "ask" && e.expeditionId === run && !answered(e.id)) as unknown as (Ask & Seen)[];
  const yes = async (ask: Ask) => {
    const a = await t.outpost.post("/api/answer", { id: ask.id, answer: "y" });
    if (a.status !== 200 && !answered(ask.id)) check(`the ${ask.kind} card takes a yes`, false, a);
    await t.event(`the answer to ${ask.id} on the event stream`, (x) => x.type === "answered" && x.id === ask.id);
  };
  // Answers the run's cards with a yes, as you would, until `there` says it has got where it's going.
  // leave: a card that isn't answered (the point is to be waiting on it).
  const drive = async <T>(run: string, to: string, there: () => T | undefined | null | false, leave: (a: Ask) => boolean = () => false): Promise<T> => {
    let asked = 0;
    return t.until(to, async () => {
      for (const a of waiting(run)) {
        if (leave(a)) continue;
        if (++asked > 12) check(`${to}: the run doesn't keep asking`, false, a);
        await yes(a);
      }
      const got = there();
      if (got) return got;
      const end = ended(run);
      if (end) check(`${to}: the run gets there before it ends`, false, { status: end.status, text: end.text });
      return null;
    }, 45_000);
  };
  const finish = async (run: string) => {
    const end = await drive(run, `the run ${run} to finish`, () => ended(run));
    check("the run ended as done", end.status === "done", { status: end.status, text: end.text });
    check("with the reply the job asks for", String(end.text).includes(j.done), end.text);
  };
  const touch = (rel: string) => { const file = join(t.outpost.dir, rel); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, ""); };
  const lines = (rel: string) => (t.outpost.read(rel) ?? "").split("\n").filter(Boolean);
  // Go back: your own files, in the folder every command of the Artificer's is recorded for (its outputs).
  const YOURS = "camp/agents/artificer/outputs";
  const yours = { old: `${YOURS}/yours-${asked.id}.txt`, added: `${YOURS}/added-${asked.id}.txt` };
  const goneSoon = async (what: string, left: () => unknown[], ms = 8_000) => {
    await t.until(what, () => left().length === 0, ms).catch(() => check(what, false, left()));
    out.checks++;
  };

  // A second Resume of a run something is carrying on already (or has).
  const refused = async (when: string, run: string) => {
    const r = await t.outpost.post("/api/send", { resume: run });
    check(`a Resume of the same run is refused ${when}, saying why`, r.status === 409 && /already (been )?picked up/.test(String(r.body?.error)), r);
  };

  let hold: Hold | null = null;
  try {
    // ---------- To the point ----------
    const inCell = (a: Asked) => a.cell === cell.id;
    const reports = (a: Asked) => a.who === "Artificer" && /^REPORT: GRID-STEP-1-DONE/.test(a.reply.text ?? "");
    hold = cell.point === "plan" ? model.hold((a) => inCell(a) && a.who === "Quartermaster" && a.reply.tools?.[0]?.name === "submit_plan")
      : cell.point === "between" ? model.hold((a) => inCell(a) && a.who === "Quartermaster" && a.reply.tools?.[0]?.name === "dispatch" && (a.reply.tools[0].input as any).step === 2)
      : cell.point === "stream" ? model.hold((a) => inCell(a) && reports(a), true)
      : cell.point === "bg" ? model.hold((a) => inCell(a) && reports(a))
      : null;
    const at0 = mark();
    // Go back needs an answer to go back to (the stand-in gives one in a word), and a file of
    // yours that was there before the job began, where the Artificer's commands are recorded.
    let opener: string | null = null;
    if (goBack) {
      mkdirSync(join(t.outpost.dir, YOURS), { recursive: true });
      writeFileSync(join(t.outpost.dir, yours.old), "as it was before the run\n");
      const o = await t.outpost.post("/api/send", { text: opening() });
      check("the opening message is taken", o.status === 200 && typeof o.body?.id === "string", o);
      opener = o.body.id as string;
      const end = await t.event("the opening run's end", (e) => e.type === "expedition_end" && e.id === opener, at0);
      check("the opening run ended as done", end.status === "done", { status: end.status, text: end.text });
    }
    const sent = await t.outpost.post("/api/send", { text: task(cell.id, variant), ...(opener ? { replyTo: opener } : {}) });
    check("the task is taken", sent.status === 200 && typeof sent.body?.id === "string", sent);
    const first: string = sent.body.id;
    const start = await t.event("the run's start on the event stream", (e) => e.type === "expedition_start" && e.id === first, at0);
    const thread = String(start.thread ?? first);
    const runs = [first];
    const words = saying(cell.id);
    const told = (a: Asked) => carries(a.body, words);
    const say = async (when: string) => {
      const r = await t.outpost.post("/api/steer", { id: first, text: words });
      check(`what's said to the run ${when} is taken, for the run to read`, r.status === 200 && !r.body?.carried, r);
    };
    const kept = () => { try { return JSON.parse(t.outpost.read("camp/queue.json") ?? "{}") as { running?: { id: string; unread?: string[] }[]; queued?: { id: string }[] }; } catch { return {}; } };
    const goalNow = () => { try { return (JSON.parse(t.outpost.read("camp/goals.json") ?? "[]") as { thread: string; goal: string; status: string; lastReason?: string }[]).find((g) => g.thread === thread); } catch { return undefined; } };
    const judged = () => model.seen.filter((a) => judges(a.body) && carries(a.body, goalOf(cell.id)));
    if (read) await say("as it begins");
    if (goal) {
      const g = await t.outpost.post("/api/goal", { thread, action: "set", goal: goalOf(cell.id) });
      check("the goal is set on the run's conversation, and is active", g.status === 200 && g.body?.goal?.status === "active", g);
    }

    const aCard = (a: Ask) => a.kind === "shell" && String(a.body).includes(j.a);
    if (cell.point === "approval") await drive(first, "the first command's card", () => waiting(first).find(aCard), aCard);
    else if (cell.point === "tool") await drive(first, "the slow command to be running", () => lines(j.slowLog).includes("start"));
    else await drive(first, `the reply held at "${POINT_NAMES[cell.point]}"`, () => hold!.hit());
    const held = hold?.hit() ?? null;
    if (cell.point === "stream") await t.event("the first words of the held reply on the event stream", (e) => e.type === "text_delta" && e.expeditionId === first, at0, 10_000);
    if (cell.point === "bg") {
      check("the background process is running", running(j.bgLog).length > 0);
      const listed = (await t.outpost.get("/api/term/procs")).body?.procs ?? [];
      check("and the outpost lists it as running", listed.some((p: any) => String(p.command).includes(j.bgLog) && p.state !== "exited"), listed);
    }
    // The crew ran the way this path says: who asked the model, and how, is the proof.
    const asked = model.seen.filter((a) => a.cell === cell.id && (a.who === "Quartermaster" || a.who === "Artificer"));
    const camps = (a: Asked) => (a.body.tools ?? []).some((x: any) => String(x?.name).startsWith("mcp__camp__"));
    check(`the crew is running on ${PATH_NAMES[cell.path]}`, asked.length > 0 && asked.every((a) => (cell.path === "acp" ? a.body.model === "grid-runner" : cell.path === "claude-code" ? camps(a) : a.body.model !== "grid-runner" && !camps(a))),
      asked.map((a) => `${a.who} ${a.body.model} ${camps(a) ? "mcp" : "own"}`));
    if (cell.point === "tool") check("the command is running", running(j.go).length > 0);
    if (cell.path !== "api") check("a CLI started for the run is running", path.alive().length > 0);
    // What had been done when the run got here.
    const aRan = lines(j.log).includes("a");
    check("the first command has run by now, once, or hasn't been let", cell.point === "plan" || cell.point === "approval" ? !aRan : lines(j.log).join() === "a", lines(j.log));
    const stepOneBack = cell.point === "between";
    // Nothing the run was doing at its point is still going: the command, the process, the reply being waited for, the CLI.
    const nothingLeft = async (after: string) => {
      if (cell.point === "tool") await goneSoon(`the command that was running is gone ${after}`, () => running(j.go));
      if (cell.point === "bg") await goneSoon(`the background process is gone ${after}`, () => running(j.bgLog));
      if (held) await t.until(`the reply being waited for to be hung up on ${after}`, () => held.gone, 8_000).catch(() => check(`the model request that was under way is dropped ${after}`, false, { who: held.who, sent: held.sent }));
      await goneSoon(`no CLI started for the run is left ${after}`, () => path.alive());
      // Let go now, whatever was held would move a run that was still going: the reply, the command.
      hold?.release();
      if (cell.point === "tool") {
        touch(j.go);
        await wait(700);
        check(`the command didn't carry on ${after}`, !lines(j.slowLog).includes("end"), lines(j.slowLog));
      }
    };

    // Something said, where it stands as the outpost goes down.
    let inFile = false;
    if (unread) {
      await say("while the Artificer's command runs");
      // Nobody reads it there: the Quartermaster waits on the Artificer, who waits on the command.
      // (Waited for, so the outpost isn't killed before the message could be on disk. Whether it was
      // is checked after what matters: that it comes back, and is read once.)
      inFile = await t.until("the queue's file to have it with the run, as not read", () => kept().running?.find((r) => r.id === first)?.unread?.join() === words, 5_000).then(() => true, () => false);
      check("nobody has been told it yet", !model.seen.some(told), model.seen.filter(told).map((a) => a.who));
    }
    if (read) {
      check("the Quartermaster has read what was said", model.seen.some((a) => a.cell === cell.id && a.who === "Quartermaster" && told(a)), model.seen.filter((a) => a.cell === cell.id).map((a) => `${a.who} ${told(a)}`));
      await t.until("the queue's file to have nothing unread with the run", () => { const r = kept().running?.find((x) => x.id === first); return !!r && !r.unread?.length; }, 5_000)
        .catch(() => check("what was read isn't kept as unread in the queue's file", false, kept().running));
      out.checks++;
    }

    // ---------- The thing done ----------
    let last = first;
    let at = mark();
    // What the run that carried on (after Resume, or picked up after a restart) must not have done
    // again, going by what the cut-off run left: its transcripts, its journal and its plan.
    const carriedOn = (after: string) => {
      if (aRan) check(`a command that had run before ${after} isn't asked for again`, since(at, (e) => e.type === "ask" && e.kind === "shell" && String(e.body).includes(j.a)).length === 0);
      if (stepOneBack) {
        check(`a step that finished before ${after} isn't sent out again`, since(at, (e) => e.type === "dispatch" && e.step === 1).length === 0, since(at, (e) => e.type === "dispatch"));
        const list = since(at, (e) => e.type === "plan").at(-1);
        check("the plan's list has step 1 as done already", Array.isArray(list?.done) && (list!.done as number[]).includes(1), list);
      }
      const heldBack = since(at, (e) => e.type === "notice" && /had started before this task was picked up again/.test(String(e.text)));
      // The command was under way when the run was cut off: its journal says started, with no outcome.
      if (cell.point === "tool") check("the cut-off command is held back until the crew has been told it may have taken effect", heldBack.length > 0, since(at, (e) => e.type === "notice").map((e) => e.text));
    };
    if (cell.action === "stop" || cell.action === "twice") {
      const a = await t.outpost.post("/api/stop", { id: first });
      check("the stop is taken, for that one run", a.status === 200 && a.body?.stopped?.length === 1, a);
      const end = await t.event("the run's end on the event stream", (e) => e.type === "expedition_end" && e.id === first, at);
      check("it ended as stopped", end.status === "stopped", { status: end.status, text: end.text });
      const state = await t.outpost.state();
      check("nothing is running", state.running.length === 0, state.running);
      check("no card is left for a stopped run", state.asks.length === 0, state.asks);
      await nothingLeft("after Stop");
      await t.until("the conversation on disk to have it as stopped", () => turnOf(t, first)?.status === "stopped", 5_000);
      check("the first command ran no more than it had", lines(j.log).join() === (aRan ? "a" : ""), lines(j.log));
      const quiet = mark();
      await wait(300);
      check("the stopped run does nothing more", since(quiet, (e) => of(first)(e) && ["ask", "tool", "dispatch", "text", "file", "process"].includes(e.type) && !(e.type === "process" && e.state === "exited")).length === 0,
        since(quiet, of(first)).map((e) => e.type));
      check("stopping it again is refused", (await t.outpost.post("/api/stop", { id: first })).status === 409);
      // What it leaves to carry on from: the plan, once there was one, and the journal with the run still open.
      const kept = t.outpost.list("camp/runs");
      if (cell.point !== "plan") check("the stopped run's plan is kept", kept.some((f) => f.endsWith("_plan-board.json")), kept);
      check("the stopped run is marked as stopped by you", kept.some((f) => f.endsWith("_carried-on.json") && /"stopped":\s*true/.test(t.outpost.read(`camp/runs/${f}`) ?? "")), kept);

      at = mark();
      // Pressed twice: the resumed run is held on its way, so the second press finds it going.
      if (cell.action === "twice") hold = model.hold((a) => inCell(a) && a.who === "Quartermaster" && a.reply.tools?.[0]?.name === "dispatch" && (a.reply.tools[0].input as any).step === 2);
      const r = await t.outpost.post("/api/send", { resume: first });
      check("Resume is taken, as a run of its own", r.status === 200 && typeof r.body?.id === "string" && r.body.id !== first, r);
      last = r.body.id;
      runs.push(last);
      const again = await t.event("the resumed run's start", (e) => e.type === "expedition_start" && e.id === last, at);
      check("in the same conversation", String(again.thread) === thread, again.thread);
      if (cell.action === "twice") {
        await drive(last, "the resumed run held on its way", () => hold!.hit());
        await t.event("the stopped run's card told that it was carried on", (e) => e.type === "carried_on" && e.id === first && e.by === last, at);
        await refused("while the first is going", first);
        const now = await t.outpost.state();
        check("one run is going, and none is waiting", now.running.length === 1 && now.queued.length === 0, { running: now.running, queued: now.queued });
        hold!.release();
      }
      await finish(last);
      if (cell.action === "twice") {
        await refused("once the first has finished", first);
        check("one run was started, not two", since(at, (e) => e.type === "expedition_start").length === 1, since(at, (e) => e.type === "expedition_start"));
      }
      // The plan you approved before the Stop stands: Resume doesn't put it to you again. (Stopped
      // while the plan was being written, there was none yet, so the resumed run's is its first.)
      const plans = since(at, (e) => e.type === "ask" && e.kind === "plan");
      check(cell.point === "plan" ? "the plan is put to you once, by the resumed run" : "the plan approved before the Stop isn't put to you again", plans.length === (cell.point === "plan" ? 1 : 0), plans.map((e) => e.body));
      carriedOn("the Stop");
      // Its card was answered by the Stop before the command ran, so the journal has it as not run:
      // the resumed run asks for it afresh, and isn't told to go looking for what it might have done.
      if (cell.point === "approval") check("a command Stop kept from running isn't held back as one that may have run",
        since(at, (e) => e.type === "notice" && /had started before this task was picked up again/.test(String(e.text))).length === 0, since(at, (e) => e.type === "notice").map((e) => e.text));
    } else if (cell.action === "crash") {
      // The Quartermaster's CLI was started first; the Artificer's, for the quest, after it.
      const clis = path.alive();
      check("the Quartermaster's CLI and the Artificer's are both running", clis.length === 2, clis);
      process.kill(clis[0]!, "SIGKILL");
      const end = await t.event("the run's end on the event stream", (e) => e.type === "expedition_end" && e.id === first, at);
      check("it ended as failed, not as stopped", end.status === "error", { status: end.status, text: end.text });
      await nothingLeft("after the CLI died");
      await t.until("the conversation on disk to have it as failed", () => turnOf(t, first)?.status === "error", 5_000);
      check("the first command ran no more than it had", lines(j.log).join() === "a", lines(j.log));
      // The quest ended with the call that sent it, which nobody stopped: nothing on record says you did.
      const kept = t.outpost.list("camp/runs");
      check("the failed run's plan is kept", kept.some((f) => f.endsWith("_plan-board.json")), kept);
      check("the failed run isn't marked as stopped by you", !kept.some((f) => f.endsWith("_carried-on.json") && /"stopped":\s*true/.test(t.outpost.read(`camp/runs/${f}`) ?? "")), kept);
      const journals = t.outpost.list("camp/ops").filter((f) => f.startsWith(thread) && f.endsWith(".jsonl"));
      check("and no journal of it says so either", journals.length > 0 && !journals.some((f) => /"run_stopped"/.test(t.outpost.read(`camp/ops/${f}`) ?? "")), journals);

      at = mark();
      const r = await t.outpost.post("/api/send", { text: "Carry on from where that left off.", replyTo: first });
      check("a plain reply is taken, as a run of its own", r.status === 200 && typeof r.body?.id === "string" && r.body.id !== first, r);
      last = r.body.id;
      runs.push(last);
      const again = await t.event("the reply's run starting", (e) => e.type === "expedition_start" && e.id === last, at);
      check("in the same conversation", String(again.thread) === thread, again.thread);
      await finish(last);
      const plans = since(at, (e) => e.type === "ask" && e.kind === "plan");
      // A reply isn't a Resume: the plan stands as it was, and what it says to do is yours to approve again (pickUp, expedition.service.ts).
      check("the plan that stood is put to you once more, by the reply's run", plans.length === 1, plans.map((e) => e.body));
      carriedOn("the CLI died");
    } else if (cell.action === "restart" || cell.action === "kill") {
      const pid = t.outpost.pid();
      let left: number[] = [];
      if (cell.action === "restart") {
        const stopped = await t.outpost.stop();
        check("the chart stopped the outpost", stopped.status === 200, stopped);
        check("its port is closed", !(await listening(t.outpost.port)));
        check("its process is gone", pid !== null && t.outpost.pid() === null, pid);
        await nothingLeft("once the outpost is down");
        // The outpost closing under the run isn't you stopping it: the goal stands.
        if (goal) check("the goal is still active with the outpost down, and still this conversation's", goalNow()?.status === "active" && goalNow()?.goal === goalOf(cell.id), goalNow());
      } else {
        // Killed outright: nothing of its own shut-down runs. What it had started is on its own
        // until the next start (which sweeps the background processes the last one left).
        check("the outpost's process is there to kill", pid !== null, pid);
        // The stand-in runner plays a CLI busy on a reply: its stdin closing with the outpost doesn't
        // end it (runner.mjs), so only the outpost's own leash can.
        const keepOnEnd = path.env.GRID_RUNNER_PIDS ? `${path.env.GRID_RUNNER_PIDS}.keep-on-end` : null;
        if (keepOnEnd) writeFileSync(keepOnEnd, "");
        t.outpost.drop();
        process.kill(pid!, "SIGKILL");
        await t.until("its port to close", async () => !(await listening(t.outpost.port)), 5_000);
        // A CLI goes when its outpost does, waiting on the model or not (each is on a leash: utils/leash.ts).
        const cliLeft = await t.until("the CLI to go", () => path.alive().length === 0, 4_000).then(() => false, () => true);
        if (keepOnEnd) rmSync(keepOnEnd, { force: true });
        check("no CLI started for the run is left once the outpost is killed", !cliLeft, path.alive());
        const before = model.seen.length;
        hold?.release();
        if (held) await t.until("the reply being waited for to be hung up on once the outpost is killed", () => held.gone, 8_000).catch(() => check("the model request that was under way is dropped once the outpost is killed", false, { who: held.who }));
        if (cell.point === "tool") {
          // Nothing of the outpost is left to stop it until it starts again (on Linux a sandboxed one
          // goes with it: bubblewrap's --die-with-parent).
          await wait(1_500);
          left = running(j.go);
          if (left.length) note("the command that was running when the outpost was killed was still running 1.5s later, as expected until the next start");
        }
      }
      check("the first command ran no more than it had", lines(j.log).join() === (aRan ? "a" : ""), lines(j.log));

      at = mark();
      const up = await t.outpost.launch();
      check("the chart launched it again", up.status === 200, up);
      t.notePid(t.outpost.pid());
      if (cell.action === "kill") {
        if (cell.point === "bg") {
          await goneSoon("the background process the killed outpost left is stopped by the next start", () => running(j.bgLog), 12_000);
          // Stopped, so nothing is said to be left, and the record has let go of it (one that couldn't be told apart or wouldn't stop stays on both).
          const onRecord = () => { try { return (JSON.parse(readFileSync(join(t.outpost.dir, "camp", "procs.json"), "utf8")).procs as { command: string }[]).filter((k) => k.command.includes(j.bgLog)); } catch { return ["the record couldn't be read"]; } };
          const listed = async () => (await t.outpost.get("/api/term/procs")).body?.left;
          await t.until("the record to have let go of the process", async () => !onRecord().length && (await listed())?.length === 0, 8_000)
            .catch(async () => check("the stopped process is off the record, with nothing listed as left running", false, { onRecord: onRecord(), left: await listed() }));
        }
        if (cell.point === "tool") {
          // The very processes it left (the crew may already be making the command again, which
          // matches the same marker), stopped by the start before the run is picked up; then let the
          // one made again finish.
          const alive = () => left.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } });
          await goneSoon("the command the killed outpost left running is stopped by the next start", alive);
          check("and never got to finish", !lines(j.slowLog).includes("end"), lines(j.slowLog));
          touch(j.go);
        }
      }
      const picked = await t.until("the run picked up after the restart", async () => (await t.outpost.state()).running.find((r) => r.id !== first));
      last = picked.id;
      runs.push(last);
      const state = await t.outpost.state();
      check("picked up once", state.running.length === 1, state.running);
      check("with no card asking whether to", (state.cutOff ?? []).length === 0, state.cutOff);
      await refused("once the restart has had it picked up", first);
      await t.event("a note on the run that it was picked up after the restart", (e) => e.type === "notice" && e.expeditionId === last && /^Picked up after the restart/.test(String(e.text)), at);
      const how = (await t.event("the cut-off run's end, as the outpost recorded it", (e) => e.type === "expedition_end" && e.id === first, at)).status;
      check("the run it went down under is on record as ended, not left running", how === "interrupted" || how === "stopped", how);
      if (cell.action === "kill") check("a killed outpost's run is on record as interrupted", how === "interrupted", how);
      const fromHere = model.seen.length;
      if (unread) check("what was said waits behind the run that was picked up", state.queued.length === 1, state.queued);
      if (goal) check("no round of the goal was started beside the run that was picked up", state.queued.length === 0 && since(at, (e) => e.type === "expedition_start").length === 1, { queued: state.queued, started: since(at, (e) => e.type === "expedition_start").map((e) => e.id) });
      await finish(last);
      carriedOn("the restart");
      if (unread) {
        // The reply it became: started once the picked-up run had ended, in the same conversation.
        const began = await t.event("what was said starting as a reply, once the picked-up run has ended", (e) => e.type === "expedition_start" && e.id !== last && String(e.thread) === thread, at);
        const reply = String(began.id);
        check("it starts after the run it waited behind has ended", events.indexOf(began) > events.findIndex((e) => e.type === "expedition_end" && e.id === last), { began: events.indexOf(began) });
        const end = await drive(reply, "the reply to finish", () => ended(reply));
        check("the reply ended as done, with the answer to what was said", end.status === "done" && String(end.text).includes(heard(cell.id)), { status: end.status, text: end.text });
        runs.push(reply);
        // Read once: only the reply's run was told it, never the cut-off run or the one that picked it up.
        const toldIt = model.seen.filter(told);
        check("only the reply's run was told what was said", toldIt.length > 0 && toldIt.every((a) => !/GRID-CELL\[/.test(wordsTo(a.body))), toldIt.map((a) => `${a.who} ${a.cell}`));
        await wait(400);
        check("and it started once", since(at, (e) => e.type === "expedition_start").length === 2, since(at, (e) => e.type === "expedition_start").map((e) => e.id));
        check("it was in the queue's file with the run, as not read, when the outpost was killed", inFile);
      }
      if (read) {
        // It went into the transcript before the restart, and that transcript was kept: nothing is sent again.
        await wait(400);
        check("what was read before the restart isn't sent again as a reply", since(at, (e) => e.type === "expedition_start").length === 1 && (await t.outpost.state()).queued.length === 0, since(at, (e) => e.type === "expedition_start").map((e) => e.id));
        // (On every path: a CLI that picks a run up is told its transcript as it stood, and what was said is in that.)
        check("the run that picked it up has it in the transcript it carried on from", model.seen.slice(fromHere).some((a) => a.who === "Quartermaster" && told(a)), model.seen.slice(fromHere).map((a) => `${a.who} ${told(a)}`));
      }
      if (goal) {
        await t.until("the goal to be checked once the picked-up run has ended, and found reached", () => goalNow()?.status === "done", 10_000).catch(() => check("the goal is checked once the picked-up run has ended", false, goalNow()));
        out.checks++;
        check("the judge was asked once, after that run", judged().length === 1 && model.seen.indexOf(judged()[0]!) >= fromHere, judged().length);
        await wait(400);
        check("and no round of the goal was started", since(at, (e) => e.type === "expedition_start").length === 1, since(at, (e) => e.type === "expedition_start").map((e) => e.id));
      }
    } else {
      const page = new Set(events.map((e) => `${e.seq}|${e.time}|${e.type}`));
      t.outpost.drop();
      hold?.release();
      if (cell.point === "tool") touch(j.go);
      // The run moves on with nobody watching (at a card there is nothing for it to do but wait).
      if (cell.point !== "approval") {
        await t.until("the run to move on while the page is away", () => feedOf(t, [first]).some((e) => !page.has(`${e.seq}|${e.time}|${e.type}`)), 15_000);
        await wait(300);
      }
      const back = await t.outpost.reconnect();
      check("the event stream opens again", back.status === 200, back);
      check("and says the run is still going", (back.body.running ?? []).includes(first) || !!ended(first), back.body);
      check("nothing was missed past what the outpost replays", !back.body.missed, back.body);
      const missed = feedOf(t, [first]).filter((e) => !page.has(`${e.seq}|${e.time}|${e.type}`));
      await t.until("the page to be sent what happened while it was away", () => missed.every((m) => events.some((e) => e.seq === m.seq && e.type === m.type)), 5_000)
        .catch(() => check("the page is sent everything that happened while it was away", false, missed.filter((m) => !events.some((e) => e.seq === m.seq && e.type === m.type)).map((m) => `${m.seq} ${m.type}`)));
      const state = await t.outpost.state();
      for (const q of state.asks) check("a card waiting now was sent to the page that came back", events.some((e) => e.type === "ask" && e.id === q.id), q);
      if (cell.point === "approval") check("the card it was waiting on is still waiting", state.asks.some(aCard), state.asks);
      await finish(first);
    }

    // ---------- What holds at the end of every cell ----------
    check("each command ran exactly once", lines(j.log).join() === "a,b", lines(j.log));
    check("the note is as it was written", t.outpost.read(j.note) === "one\n", t.outpost.read(j.note));
    if (variant === "slow") check("the slow command finished once", lines(j.slowLog).filter((l) => l === "end").length === 1, lines(j.slowLog));
    if (variant === "slow" && cell.action !== "reconnect") check("and was started again only because it was cut off", lines(j.slowLog).join() === "start,start,end", lines(j.slowLog));
    await goneSoon("no command of the cell is left running", () => running(`${j.dir}/`));
    await goneSoon("no CLI started for a run is left", () => path.alive());
    const state = await t.until("the state to settle", async () => { const st = await t.outpost.state(); return st.running.length === 0 ? st : null; });
    check("nothing is running, waiting, asked or cut off", state.queued.length === 0 && state.asks.length === 0 && (state.cutOff ?? []).length === 0, { queued: state.queued, asks: state.asks, cutOff: state.cutOff });
    // No card for a run after it ended, and none left unanswered.
    for (const run of runs) {
      const end = events.findIndex((e) => e.type === "expedition_end" && e.id === run);
      const late = events.filter((e, i) => e.type === "ask" && e.expeditionId === run && i > end);
      check("no card went up for a run after it ended", late.length === 0, late);
      check("no card of the run is left unanswered", waiting(run).length === 0, waiting(run));
    }
    // The record on disk: the conversation, the saved transcripts, the queue, the journals, the feed.
    await t.until("the conversation on disk to have the last run as done", () => turnOf(t, last)?.status === "done", 5_000);
    const statuses = runs.map((r) => turnOf(t, r)?.status);
    const want = cell.action === "stop" || cell.action === "twice" ? ["stopped", "done"] : cell.action === "crash" ? ["error", "done"] : cell.action === "reconnect" ? ["done"] : ["interrupted|stopped", "done", ...(unread ? ["done"] : [])];
    check("the conversation on disk holds each run as it ended", statuses.length === want.length && statuses.every((s, i) => want[i]!.split("|").includes(String(s))), statuses);
    if (cell.action === "restart" || cell.action === "kill") {
      // A run left "running" on record couldn't be rated, forked or gone back past (F1).
      const rate = await t.outpost.post("/api/feedback", { id: first, rating: "up" });
      check("the cut-off run, picked up and finished since, can be rated", rate.status === 200, rate.body);
    }
    check("and its last reply is the one the page was sent", String(turnOf(t, last)?.reply ?? "").includes(j.done), turnOf(t, last)?.reply);
    await t.until("the saved transcripts to be cleared away", () => t.outpost.list("camp/runs").filter((f) => f.endsWith(".json")).length === 0, 10_000)
      .catch(() => check("no saved transcript is left for a run that finished", false, t.outpost.list("camp/runs")));
    const queue = JSON.parse(t.outpost.read("camp/queue.json") ?? '{"queued":[],"running":[]}');
    check("nothing is left in the queue on disk", queue.queued.length === 0 && queue.running.length === 0, queue);
    for (const f of t.outpost.list("camp/ops").filter((n) => n.endsWith(".jsonl"))) {
      const raw = (t.outpost.read(`camp/ops/${f}`) ?? "").split("\n").filter(Boolean);
      const torn = raw.filter((l) => { try { JSON.parse(l); return false; } catch { return true; } });
      check(`the journal ${f} can be read`, torn.length === 0, torn);
    }
    // The feed on disk against what the page was sent, for this cell's runs (a streamed word and a
    // "something changed" nudge aren't kept on disk, by design).
    const key = (e: { seq: number; time?: unknown; type: string }) => `${e.seq}|${e.time}|${e.type}`;
    await wait(150);
    const disk = feedOf(t, runs);
    const shown = events.filter((e) => runs.some((r) => of(r)(e)) && e.type !== "text_delta" && e.type !== "changed");
    const onDisk = new Set(disk.map(key)), onPage = new Set(shown.map(key));
    check("everything in the feed on disk was sent to the page", disk.every((e) => onPage.has(key(e))), disk.filter((e) => !onPage.has(key(e))).map((e) => `${e.seq} ${e.type}`));
    const unsaved = shown.filter((e) => !onDisk.has(key(e)));
    if (cell.action === "restart" || cell.action === "kill") { if (unsaved.length) note(`${unsaved.length} event${unsaved.length === 1 ? "" : "s"} the page was sent before the outpost went down ${unsaved.length === 1 ? "isn't" : "aren't"} in the feed on disk (${[...new Set(unsaved.map((e) => e.type))].join(", ")})`); }
    else check("everything the page was sent is in the feed on disk", unsaved.length === 0, unsaved.map((e) => `${e.seq} ${e.type}`));

    // ---------- Go back past the run the outpost was killed under ----------
    if (goBack && opener) {
      // The killed run never got to its end, where a run records how it left what its commands
      // could change, and nothing can say so for it afterwards.
      const record = JSON.parse(t.outpost.read(`camp/checkpoints/${first}/manifest.json`) ?? "{}");
      check("the killed run has a snapshot of where its commands are recorded", (record.snapshots ?? []).length > 0, record);
      check("which nothing sealed after the fact", (record.snapshots ?? []).every((x: any) => x.after === undefined), record.snapshots);
      // The work is done. You carry on in that folder, then go back to the first answer.
      writeFileSync(join(t.outpost.dir, yours.old), "your work after the runs\n");
      writeFileSync(join(t.outpost.dir, yours.added), "a file you added after the runs\n");
      const back = await t.outpost.post("/api/fork", { id: opener, rewind: true });
      check("Go back is taken", back.status === 200 && typeof back.body?.thread === "string", back);
      check("the note the killed run wrote is put back", (back.body.restored ?? []).some((p: string) => p.endsWith(j.note)) && t.outpost.read(j.note) === null, { restored: back.body.restored, note: t.outpost.read(j.note) });
      check("a file of yours that the runs never touched is as you left it", t.outpost.read(yours.old) === "your work after the runs\n", t.outpost.read(yours.old));
      check("a file you added since is still there", t.outpost.read(yours.added) === "a file you added after the runs\n", t.outpost.read(yours.added));
      const leftAlone: string[] = back.body.skipped ?? [];
      check("and Go back says that folder was left alone, for want of a record of how the killed run left it", leftAlone.length === 1 && leftAlone[0]!.includes(YOURS) && /no record of how the run left it/.test(leftAlone[0]!), leftAlone);
    }
  } catch (e) {
    out.ok = false;
    out.failed = e instanceof SmokeFailure ? e.message : e instanceof Error ? e.stack ?? e.message : String(e);
  } finally {
    // Whatever happened, the next cell starts from an outpost with nothing going.
    hold?.release();
    await tidy(w, j.dir, j.go).catch((e) => note(`tidying up after the cell failed: ${e?.message ?? e}`));
    if (goal) await clearGoals(t).catch(() => null);
  }
  out.ms = Date.now() - began;
  return out;
}

// ---------- A goal being checked when the outpost is killed (the "check" point) ----------
// The run has ended by itself and the judge is being asked whether the goal is reached: his
// answer is held, and the outpost is killed outright. Nothing of the run is left to pick up, so
// nothing would ask again; the next start does (settleGoals, queue.service.ts): the run that ended
// and was never judged is judged then, once, and no round is started that the judge didn't ask for.
async function walkGoalCheckCell(w: Walk, cell: Cell): Promise<CellOutcome> {
  const { t, model } = w;
  const out: CellOutcome = { cell, ok: true, ms: 0, checks: 0, known: [], notes: [] };
  const began = Date.now();
  const j = job(cell.id);
  const check = (what: string, ok: unknown, found?: unknown) => { out.checks++; if (!ok) throw new SmokeFailure(`${what}${found === undefined ? "" : `\n      found: ${show(found)}`}`); };
  const events = t.outpost.events;
  const ended = (run: string) => events.find((e) => e.type === "expedition_end" && e.id === run);
  const answered = (id: unknown) => events.some((e) => e.type === "answered" && e.id === id);
  const lines = (rel: string) => (t.outpost.read(rel) ?? "").split("\n").filter(Boolean);
  const asks = () => model.seen.filter((a) => judges(a.body) && carries(a.body, goalOf(cell.id)));
  let hold: Hold | null = null;
  try {
    hold = model.hold((a) => judges(a.body) && carries(a.body, goalOf(cell.id)));
    const at0 = events.length;
    const sent = await t.outpost.post("/api/send", { text: task(cell.id, "plain") });
    check("the task is taken", sent.status === 200 && typeof sent.body?.id === "string", sent);
    const first: string = sent.body.id;
    const start = await t.event("the run's start on the event stream", (e) => e.type === "expedition_start" && e.id === first, at0);
    const thread = String(start.thread ?? first);
    const goalNow = () => { try { return (JSON.parse(t.outpost.read("camp/goals.json") ?? "[]") as { thread: string; goal: string; status: string; lastReason?: string }[]).find((g) => g.thread === thread); } catch { return undefined; } };
    const g = await t.outpost.post("/api/goal", { thread, action: "set", goal: goalOf(cell.id) });
    check("the goal is set on the run's conversation, and is active", g.status === 200 && g.body?.goal?.status === "active", g);

    // ---------- To the point ----------
    let asked = 0;
    const end = await t.until("the run to finish", async () => {
      for (const a of events.filter((e) => e.type === "ask" && e.expeditionId === first && !answered(e.id)) as unknown as (Ask & Seen)[]) {
        if (++asked > 12) check("the run doesn't keep asking", false, a);
        const yes = await t.outpost.post("/api/answer", { id: a.id, answer: "y" });
        if (yes.status !== 200 && !answered(a.id)) check(`the ${a.kind} card takes a yes`, false, yes);
        await t.event(`the answer to ${a.id} on the event stream`, (x) => x.type === "answered" && x.id === a.id);
      }
      return ended(first);
    }, 45_000);
    check("the run ended as done", end.status === "done" && String(end.text).includes(j.done), { status: end.status, text: end.text });
    await t.until("the judge to be asked about the goal", () => hold!.hit(), 10_000);
    const held = hold.hit()!;
    await t.until("the conversation on disk to have the run as done", () => turnOf(t, first)?.status === "done", 5_000);
    check("the goal is active while its judge is asked", goalNow()?.status === "active", goalNow());

    // ---------- The thing done: the outpost killed outright, and started again ----------
    const pid = t.outpost.pid();
    check("the outpost's process is there to kill", pid !== null, pid);
    t.outpost.drop();
    process.kill(pid!, "SIGKILL");
    await t.until("its port to close", async () => !(await listening(t.outpost.port)), 5_000);
    hold.release();
    await t.until("the judge's answer to be hung up on once the outpost is killed", () => held.gone || held.sent, 8_000);
    check("the goal is still active with the outpost down, and still this conversation's", goalNow()?.status === "active" && goalNow()?.goal === goalOf(cell.id), goalNow());
    const before = asks().length;
    const at = events.length;
    const up = await t.outpost.launch();
    check("the chart launched it again", up.status === 200, up);
    t.notePid(t.outpost.pid());
    await t.until("the goal to be checked by the start, and found reached", () => goalNow()?.status === "done", 15_000).catch(() => check("the run that ended and was never judged is judged at the next start", false, goalNow()));
    out.checks++;
    check("the judge was asked once more, and no more than that", asks().length === before + 1, { before, now: asks().length });
    check("with the judge's reason kept on the goal", goalNow()?.lastReason === "GRID-JUDGED", goalNow());
    await wait(500);
    const started = events.slice(at).filter((e) => e.type === "expedition_start");
    check("no run was started: nothing was cut off, and the judge asked for no round", started.length === 0, started.map((e) => e.id));

    // ---------- What holds at the end ----------
    check("each command ran exactly once", lines(j.log).join() === "a,b", lines(j.log));
    check("the note is as it was written", t.outpost.read(j.note) === "one\n", t.outpost.read(j.note));
    const state = await t.outpost.state();
    check("nothing is running, waiting, asked or cut off", state.running.length === 0 && state.queued.length === 0 && state.asks.length === 0 && (state.cutOff ?? []).length === 0, { running: state.running, queued: state.queued, asks: state.asks, cutOff: state.cutOff });
    check("the conversation on disk holds the run as done", turnOf(t, first)?.status === "done", turnOf(t, first)?.status);
  } catch (e) {
    out.ok = false;
    out.failed = e instanceof SmokeFailure ? e.message : e instanceof Error ? e.stack ?? e.message : String(e);
  } finally {
    hold?.release();
    const note = (line: string) => { out.notes.push(line); };
    await tidy(w, j.dir, j.go).catch((e) => note(`tidying up after the cell failed: ${e?.message ?? e}`));
    await clearGoals(t).catch(() => null);
  }
  out.ms = Date.now() - began;
  return out;
}

// ---------- Two runs, one linked folder (the "folder" point) ----------
// With one quest at a time, a quest that holds a linked folder sends a helper, which lends its slot
// away, and another run's quest takes that slot, changes the same folder from a worktree, and waits
// for the folder to land in. Each then needs what the other has: the helper needs a slot, and the
// landing needs the folder. The landing gives its slot back first (questslots.service.ts), so the
// helper runs; a quest that kept its slot while it waited would lock both runs for good, and every
// other conversation's quests with them.
// The point is the helper asking the model while the other quest waits for the folder. The thing
// done is Stop, then Resume, to the run that holds the folder: the other run lands and ends by
// itself, and the resumed run finishes without writing its file again.
async function walkFolderCell(w: Walk, cell: Cell): Promise<CellOutcome> {
  const { t, model } = w;
  const out: CellOutcome = { cell, ok: true, ms: 0, checks: 0, known: [], notes: [] };
  const began = Date.now();
  const check = (what: string, ok: unknown, found?: unknown) => { out.checks++; if (!ok) throw new SmokeFailure(`${what}${found === undefined ? "" : `\n      found: ${show(found)}`}`); };
  const events = t.outpost.events;
  const ended = (run: string) => events.find((e) => e.type === "expedition_end" && e.id === run);
  const answered = (id: unknown) => events.some((e) => e.type === "answered" && e.id === id);
  const noticed = (at: number, words: RegExp) => events.slice(at).filter((e) => e.type === "notice" && words.test(String(e.text)));
  // Every card of these runs gets a yes, as you would give it, until `there` says the cell is where it's going.
  const drive = async <T>(runs: string[], to: string, there: () => T | undefined | null | false, ms = 45_000): Promise<T> => {
    let asked = 0;
    return t.until(to, async () => {
      for (const a of events.filter((e) => e.type === "ask" && runs.includes(String(e.expeditionId)) && !answered(e.id)) as unknown as (Ask & Seen)[]) {
        if (++asked > 12) check(`${to}: the runs don't keep asking`, false, a);
        const yes = await t.outpost.post("/api/answer", { id: a.id, answer: "y" });
        if (yes.status !== 200 && !answered(a.id)) check(`the ${a.kind} card takes a yes`, false, yes);
        await t.event(`the answer to ${a.id} on the event stream`, (x) => x.type === "answered" && x.id === a.id);
      }
      return there();
    }, ms);
  };
  const repo = join(t.tmp, "folders", `${cell.id}-${Math.random().toString(36).slice(2, 6)}`);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const fileIn = (name: string): string | null => { try { return readFileSync(join(repo, name), "utf8"); } catch { return null; } };
  let link = "";
  const holds: Hold[] = [];
  try {
    // ---------- A folder to share, one slot, and helpers on ----------
    mkdirSync(repo, { recursive: true });
    git("init", "-q", "-b", "main");
    git("config", "user.email", "grid@example.com");
    git("config", "user.name", "Grid");
    writeFileSync(join(repo, "app.txt"), "v1\n");
    git("add", "-A");
    git("commit", "-qm", "first");
    const linked = await t.outpost.post("/api/links", { path: repo, access: "write" });
    check("the folder is linked for writing", linked.status === 200 && typeof linked.body?.name === "string", linked);
    link = linked.body.name;
    const f = folderJob(cell.id, link);
    check("helpers are turned on for the Artificer", (await t.outpost.post("/api/agents", { id: "artificer", helpers: true })).status === 200);
    check("one quest runs at a time", (await t.outpost.post("/api/quests-at-once", { n: 1 })).status === 200);

    // ---------- To the point ----------
    const mine = (a: Asked) => a.cell === cell.id;
    const sendsHelper = model.hold((a) => mine(a) && a.who === "Artificer" && a.reply.tools?.[0]?.name === "dispatch_helper");
    const helperAsks = model.hold((a) => mine(a) && a.who === "Scout");
    holds.push(sendsHelper, helperAsks);
    const at0 = events.length;
    const sent = await t.outpost.post("/api/send", { text: folderTask(cell.id, link, "holder"), use: [link] });
    check("the first task is taken", sent.status === 200 && typeof sent.body?.id === "string", sent);
    const first: string = sent.body.id;
    await drive([first], "the first run's quest to have written its file and be about to send its helper", () => sendsHelper.hit() ?? (ended(first) && check("the first run gets there before it ends", false, ended(first))));
    check("its file is in the folder itself, which it holds from then on", fileIn("holder.txt") === "holder\n", fileIn("holder.txt"));
    const other = await t.outpost.post("/api/send", { text: folderTask(cell.id, link, "other"), use: [link] });
    check("the second task is taken while the first runs", other.status === 200 && typeof other.body?.id === "string" && !other.body.queued, other);
    const second: string = other.body.id;
    await drive([first, second], "the second run's quest to be in line for the one slot", () => noticed(at0, /is waiting for a free slot/).length > 0 || (ended(second) && check("the second run gets there before it ends", false, ended(second))));
    // The helper goes: the slot its sender lends goes to the quest ahead of it in line, the other run's.
    sendsHelper.release();
    await drive([first, second], "the other quest to be done in its worktree, and waiting for the folder with no slot, so that the helper gets one and asks the model",
      () => helperAsks.hit() ?? ((ended(first) || ended(second)) && check("neither run ends before the helper has run", false, { first: ended(first), second: ended(second) })));
    const trees = (state?: string) => events.filter((e) => e.type === "quest_tree" && e.expeditionId === second && (!state || e.state === state));
    check("the other quest moved into a worktree of the folder rather than wait for it", trees("working").length === 1 && noticed(at0, /carries on in a worktree of its own/).length === 1, events.filter((e) => e.type === "quest_tree"));
    check("its change hasn't landed: the first run's quest still holds the folder", trees("merged").length === 0 && fileIn("other.txt") === null, fileIn("other.txt"));
    check("and both runs are going", (await t.outpost.state()).running.length === 2);

    // ---------- The thing done: Stop the run that holds the folder, then Resume ----------
    let at = events.length;
    const stop = await t.outpost.post("/api/stop", { id: first });
    check("the stop is taken, for that one run", stop.status === 200 && stop.body?.stopped?.length === 1, stop);
    const end = await t.event("the first run's end on the event stream", (e) => e.type === "expedition_end" && e.id === first, at);
    check("it ended as stopped", end.status === "stopped", { status: end.status, text: end.text });
    const held = helperAsks.hit()!;
    await t.until("the helper's model request to be hung up on after Stop", () => held.gone, 8_000).catch(() => check("the helper's model request is dropped after Stop", false, { who: held.who, sent: held.sent }));
    out.checks++;
    // The folder is free, so the other run's change lands, and that run ends by itself.
    const otherEnd = await drive([second], "the second run to finish by itself once the folder is free", () => ended(second));
    check("the second run ended as done", otherEnd.status === "done" && String(otherEnd.text).includes(f.done.other), { status: otherEnd.status, text: otherEnd.text });
    check("its change landed in the folder", trees("merged").length === 1 && fileIn("other.txt") === "other\n", { trees: trees().map((e) => e.state), file: fileIn("other.txt") });
    helperAsks.release();

    at = events.length;
    const resumed = await t.outpost.post("/api/send", { resume: first });
    check("Resume is taken, as a run of its own", resumed.status === 200 && typeof resumed.body?.id === "string" && resumed.body.id !== first, resumed);
    const last: string = resumed.body.id;
    const lastEnd = await drive([last], "the resumed run to finish", () => ended(last));
    check("the resumed run ended as done", lastEnd.status === "done" && String(lastEnd.text).includes(f.done.holder), { status: lastEnd.status, text: lastEnd.text });
    check("the plan approved before the Stop isn't put to you again", events.slice(at).filter((e) => e.type === "ask" && e.kind === "plan" && e.expeditionId === last).length === 0);
    const wrote = model.seen.filter((a) => mine(a) && a.who === "Artificer" && a.reply.tools?.some((x) => x.name === "write_file"));
    check("the file written before the Stop isn't written again", wrote.length === 1, wrote.length);
    check("the helper is sent again, and reports this time", events.slice(at).filter((e) => e.type === "dispatch" && e.who === "Scout").length === 1, events.slice(at).filter((e) => e.type === "dispatch"));

    // ---------- What holds at the end ----------
    check("both files are in the folder, as they were written", fileIn("holder.txt") === "holder\n" && fileIn("other.txt") === "other\n", [fileIn("holder.txt"), fileIn("other.txt")]);
    check("the worktree is gone", git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length === 1, git("worktree", "list"));
    check("and no branch of a quest is left", git("branch", "--list", "outpost/*") === "", git("branch", "--list", "outpost/*"));
    const state = await t.until("the state to settle", async () => { const st = await t.outpost.state(); return st.running.length === 0 ? st : null; });
    check("nothing is running, waiting, asked or cut off", state.queued.length === 0 && state.asks.length === 0 && (state.cutOff ?? []).length === 0, { queued: state.queued, asks: state.asks, cutOff: state.cutOff });
    await t.until("the conversations on disk to have each run as it ended", () => turnOf(t, last)?.status === "done" && turnOf(t, second)?.status === "done", 5_000);
    check("the conversations on disk hold each run as it ended", [first, second, last].map((r) => turnOf(t, r)?.status).join() === "stopped,done,done", [first, second, last].map((r) => turnOf(t, r)?.status));
    // The slot is free again: a quest sent now starts at once, with nobody left in line ahead of it.
    const quiet = events.length;
    const third = await t.outpost.post("/api/send", { text: folderTask(cell.id, link, "other"), use: [link] });
    check("a third task is taken", third.status === 200 && typeof third.body?.id === "string", third);
    const thirdEnd = await drive([third.body.id], "a run sent afterwards to finish", () => ended(third.body.id));
    check("a run sent afterwards finishes", thirdEnd.status === "done", { status: thirdEnd.status, text: thirdEnd.text });
    check("and its quest didn't wait for a slot or for the folder", noticed(quiet, /is waiting for/).length === 0, noticed(quiet, /is waiting for/).map((e) => e.text));
  } catch (e) {
    out.ok = false;
    out.failed = e instanceof SmokeFailure ? e.message : e instanceof Error ? e.stack ?? e.message : String(e);
  } finally {
    // Whatever happened, the next cell starts from an outpost with nothing going, set as it was.
    for (const h of holds) h.release();
    const note = (line: string) => { out.notes.push(line); };
    await tidy(w, job(cell.id).dir, job(cell.id).go).catch((e) => note(`tidying up after the cell failed: ${e?.message ?? e}`));
    await t.outpost.post("/api/quests-at-once", { n: 4 }).catch(() => null);
    await t.outpost.post("/api/agents", { id: "artificer", helpers: false }).catch(() => null);
    if (link) await t.outpost.post("/api/links/remove", { name: link }).catch(() => null);
  }
  out.ms = Date.now() - began;
  return out;
}

// ---------- A step that came back unfinished (the "failed" and "kept" points) ----------
// Step 1 comes back "done" from its crew member with the folder's check still failing: its work in
// the folder itself ("failed"), or kept on its own branch, because it was done in a worktree beside
// another quest ("kept"). It is not a finished step, and where its work is has to outlast the
// outpost going down or a Stop: the board on disk says so, the run that carries on asks git, the
// step marked as coming after it doesn't start, step 1 isn't done a second time, and the summary
// has the camp's own words under it, whatever the Quartermaster wrote.
async function walkHandOnCell(w: Walk, cell: Cell): Promise<CellOutcome> {
  const { t, model, path } = w;
  const out: CellOutcome = { cell, ok: true, ms: 0, checks: 0, known: [], notes: [] };
  const began = Date.now();
  const check = (what: string, ok: unknown, found?: unknown) => { out.checks++; if (!ok) throw new SmokeFailure(`${what}${found === undefined ? "" : `\n      found: ${show(found)}`}`); };
  const variant = cell.point as "failed" | "kept";
  const after = handAfter(variant);
  const events = t.outpost.events;
  const ended = (run: string) => events.find((e) => e.type === "expedition_end" && e.id === run);
  const answered = (id: unknown) => events.some((e) => e.type === "answered" && e.id === id);
  const drive = async <T>(run: string, to: string, there: () => T | undefined | null | false): Promise<T> => {
    let asked = 0;
    return t.until(to, async () => {
      for (const a of events.filter((e) => e.type === "ask" && e.expeditionId === run && !answered(e.id)) as unknown as (Ask & Seen)[]) {
        if (++asked > 12) check(`${to}: the run doesn't keep asking`, false, a);
        const yes = await t.outpost.post("/api/answer", { id: a.id, answer: "y" });
        if (yes.status !== 200 && !answered(a.id)) check(`the ${a.kind} card takes a yes`, false, yes);
        await t.event(`the answer to ${a.id} on the event stream`, (x) => x.type === "answered" && x.id === a.id);
      }
      const got = there();
      if (got) return got;
      const end = ended(run);
      if (end) check(`${to}: the run gets there before it ends`, false, { status: end.status, text: end.text });
      return null;
    }, 60_000);
  };
  const repo = join(t.tmp, "folders", `${cell.id}-${Math.random().toString(36).slice(2, 6)}`);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const fileIn = (name: string): string | null => { try { return readFileSync(join(repo, name), "utf8"); } catch { return null; } };
  const branches = () => git("branch", "--list", "outpost/*", "--format=%(refname:short)").split("\n").filter(Boolean);
  let link = "";
  let hold: Hold | null = null;
  try {
    // ---------- A folder with one check ----------
    mkdirSync(repo, { recursive: true });
    git("init", "-q", "-b", "main");
    git("config", "user.email", "grid@example.com");
    git("config", "user.name", "Grid");
    writeFileSync(join(repo, "app.txt"), "v1\n");
    git("add", "-A");
    git("commit", "-qm", "first");
    const linked = await t.outpost.post("/api/links", { path: repo, access: "write" });
    check("the folder is linked for writing", linked.status === 200 && typeof linked.body?.name === "string", linked);
    link = linked.body.name;
    const h = handJob(cell.id, link);
    const checks = await t.outpost.post("/api/links/verify", { name: link, commands: [HAND_CHECK] });
    check("the folder is given its check", checks.status === 200, checks);

    // ---------- To the point ----------
    const mine = (a: Asked) => a.cell === cell.id;
    const sendsAfter = (a: Asked) => mine(a) && a.who === "Quartermaster" && a.reply.tools?.[0]?.name === "dispatch" && (a.reply.tools[0].input as any).step === after;
    hold = model.hold(sendsAfter);
    const at0 = events.length;
    const sent = await t.outpost.post("/api/send", { text: handTask(cell.id, link, variant), use: [link] });
    check("the task is taken", sent.status === 200 && typeof sent.body?.id === "string", sent);
    const first: string = sent.body.id;
    const start = await t.event("the run's start on the event stream", (e) => e.type === "expedition_start" && e.id === first, at0);
    const thread = String(start.thread ?? first);
    const held = await drive(first, `the Quartermaster about to send step ${after}, with step 1 back`, () => hold!.hit());
    const asked = model.seen.filter((a) => mine(a) && (a.who === "Quartermaster" || a.who === "Artificer"));
    const camps = (a: Asked) => (a.body.tools ?? []).some((x: any) => String(x?.name).startsWith("mcp__camp__"));
    check(`the crew is running on ${PATH_NAMES[cell.path]}`, asked.length > 0 && asked.every((a) => (cell.path === "acp" ? a.body.model === "grid-runner" : cell.path === "claude-code" ? camps(a) : a.body.model !== "grid-runner" && !camps(a))),
      asked.map((a) => `${a.who} ${a.body.model} ${camps(a) ? "mcp" : "own"}`));
    const since = (at: number, fits: (e: Seen) => boolean) => events.slice(at).filter(fits);
    const back = since(at0, (e) => e.type === "return" && e.expeditionId === first && e.who === "Artificer").at(-1);
    check("step 1 came back from the Artificer, and is marked as not finished", typeof back?.unfinished === "string" && back.unfinished.length > 0, back);
    const board = () => { try { return JSON.parse(t.outpost.read(`camp/runs/${thread}_plan-board.json`) ?? "null") as { done?: { n: number }[]; unfinished?: { n: number; why: string; work?: { places?: { at: string; branch?: string; tip?: string }[]; checks?: Record<string, { mark: string }[]> } }[] } | null; } catch { return null; } };
    const onDisk = await t.until("the plan on disk to have step 1 as back and not finished", () => { const b = board(); return b?.unfinished?.some((u) => u.n === 1) ? b : null; }, 5_000)
      .catch(() => check("the plan on disk has step 1 as back and not finished", false, board()));
    out.checks++;
    const left = onDisk!.unfinished!.find((u) => u.n === 1)!;
    check("and not among its finished steps", !onDisk!.done?.some((d) => d.n === 1), onDisk!.done);
    check("with the check that failed", Object.values(left.work?.checks ?? {}).flat().some((c) => c.mark === "✗"), left.work);
    const listAt = (at: number) => since(at, (e) => e.type === "plan").at(-1) as (Seen & { done?: number[]; unfinished?: { n: number }[] }) | undefined;
    // (The page's list goes by the quest that came back, marked above, until a run that carries on sends the list again.)
    let branch = "";
    if (variant === "failed") {
      check("its work is in the folder itself, and on record as there", fileIn(h.broken) === "1\n" && left.work?.places?.[0]?.at === "folder", { file: fileIn(h.broken), work: left.work });
      check("no branch of a quest was made", branches().length === 0, branches());
    } else {
      const trees = since(at0, (e) => e.type === "quest_tree" && e.expeditionId === first && e.state !== "working").map((e) => `${e.who} ${e.state}`).sort();
      check("the Artificer's worktree was kept, and the Scribe's merged", trees.join() === "Artificer kept,Scribe merged", trees);
      const place = left.work?.places?.[0];
      check("its work is on record as kept on a branch, at a commit", place?.at === "branch" && !!place.branch && !!place.tip, left.work);
      branch = place!.branch!;
      check("the branch on record is the one in the repository, at that commit", branches().join() === branch && git("rev-parse", branch) === place!.tip, { branches: branches(), place });
      check("the folder has the Scribe's file and not the Artificer's", fileIn(h.notes) === "2\n" && fileIn(h.broken) === null, [fileIn(h.notes), fileIn(h.broken)]);
      check("the Scribe's step is among the finished ones on disk", !!onDisk!.done?.some((d) => d.n === 2), onDisk!.done);
    }

    // ---------- The thing done ----------
    let at = events.length;
    let last = first;
    if (cell.action === "stop") {
      const stop = await t.outpost.post("/api/stop", { id: first });
      check("the stop is taken, for that one run", stop.status === 200 && stop.body?.stopped?.length === 1, stop);
      const end = await t.event("the run's end on the event stream", (e) => e.type === "expedition_end" && e.id === first, at);
      check("it ended as stopped", end.status === "stopped", { status: end.status, text: end.text });
      await t.until("the reply being waited for to be hung up on after Stop", () => held.gone, 8_000).catch(() => check("the model request that was under way is dropped after Stop", false, { who: held.who, sent: held.sent }));
      out.checks++;
      hold.release();
      check("the stopped run's plan is kept, with step 1 still not finished", !!board()?.unfinished?.some((u) => u.n === 1), board());
      at = events.length;
      const r = await t.outpost.post("/api/send", { resume: first });
      check("Resume is taken, as a run of its own", r.status === 200 && typeof r.body?.id === "string" && r.body.id !== first, r);
      last = r.body.id;
    } else {
      const pid = t.outpost.pid();
      const stopped = await t.outpost.stop();
      check("the chart stopped the outpost", stopped.status === 200, stopped);
      check("its port is closed, and its process gone", !(await listening(t.outpost.port)) && pid !== null && t.outpost.pid() === null, pid);
      await t.until("the reply being waited for to be hung up on once the outpost is down", () => held.gone, 8_000).catch(() => check("the model request that was under way is dropped once the outpost is down", false, { who: held.who, sent: held.sent }));
      out.checks++;
      await t.until("no CLI started for the run to be left once the outpost is down", () => path.alive().length === 0, 8_000).catch(() => check("no CLI started for the run is left once the outpost is down", false, path.alive()));
      out.checks++;
      hold.release();
      check("the plan is on disk with the outpost down, step 1 still not finished", !!board()?.unfinished?.some((u) => u.n === 1) && !board()?.done?.some((d) => d.n === 1), board());
      at = events.length;
      const up = await t.outpost.launch();
      check("the chart launched it again", up.status === 200, up);
      t.notePid(t.outpost.pid());
      const picked = await t.until("the run picked up after the restart", async () => (await t.outpost.state()).running.find((r) => r.id !== first));
      last = picked.id;
      check("picked up once", (await t.outpost.state()).running.length === 1);
    }
    const fromHere = model.seen.length;
    const end = await drive(last, "the run that carried on to finish", () => ended(last));

    // ---------- What the run that carried on was told, and what it says ----------
    check("the run that carried on ended", end.status === "done", { status: end.status, text: end.text });
    const text = String(end.text);
    check("with the Quartermaster's own last line", text.includes(h.done), text);
    check("and under it the camp's own words: not every step is finished", /## Not finished\n/.test(text) && /- Step 1 \(Artificer\) is not finished: /.test(text), text);
    check(`which name step ${after} as never started`, new RegExp(`- Step ${after} wasn't started: it comes after step 1\\.`).test(text), text);
    if (variant === "failed") check("and say its checks still fail", /- Step 1 \(Artificer\) is not finished: its checks still fail/.test(text), text);
    else check("and name the branch its work is kept on", new RegExp(`- Step 1 \\(Artificer\\) is not finished: [^\\n]*kept on the branch ${branch.replace("/", "\\/")}`).test(text), text);
    const told = model.seen.slice(fromHere).filter((a) => mine(a) && a.who === "Quartermaster");
    const refusal = `Not sent: step ${after} of the plan starts after step 1 (came back without finishing: `;
    check(`the Quartermaster asked for step ${after}, and was told it isn't sent and why`, told.some((a) => carries(a.body, refusal + (variant === "failed" ? "its checks still fail" : "what it changed in"))), told.map((a) => show(a.body.messages.at(-1))));
    if (variant === "kept") check("naming the branch", told.some((a) => carries(a.body, `it is kept on the branch ${branch}`)));
    check(`step ${after} never started`, !model.seen.some((a) => mine(a) && a.who === "Artificer" && wordsTo(a.body).includes(`HAND-${after}. `)) && fileIn(h.next) === null, fileIn(h.next));
    const wrote = model.seen.filter((a) => mine(a) && a.who === "Artificer" && a.reply.tools?.some((x) => x.name === "write_file"));
    check("step 1 wasn't done a second time", wrote.length === 1 && since(at, (e) => e.type === "dispatch" && e.step === 1).length === 0, { wrote: wrote.length, sent: since(at, (e) => e.type === "dispatch") });
    check("the plan's list still has step 1 as not finished", !listAt(at)?.done?.includes(1) && !!listAt(at)?.unfinished?.some((u) => u.n === 1), listAt(at));
    if (cell.action === "stop") check("the plan approved before the Stop isn't put to you again", since(at, (e) => e.type === "ask" && e.kind === "plan" && e.expeditionId === last).length === 0);
    if (variant === "kept") {
      check("the branch is still there, at the commit on record", branches().join() === branch && git("rev-parse", branch) === left.work!.places![0]!.tip, branches());
      check("and the folder still doesn't have its work", fileIn(h.broken) === null && fileIn(h.notes) === "2\n", [fileIn(h.broken), fileIn(h.notes)]);
      check("its worktree is gone", git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length === 1, git("worktree", "list"));
    } else check("its work is in the folder as it was written", fileIn(h.broken) === "1\n", fileIn(h.broken));
    const state = await t.until("the state to settle", async () => { const st = await t.outpost.state(); return st.running.length === 0 ? st : null; });
    check("nothing is running, waiting, asked or cut off", state.queued.length === 0 && state.asks.length === 0 && (state.cutOff ?? []).length === 0, { queued: state.queued, asks: state.asks, cutOff: state.cutOff });
    const turn = await t.until("the conversation on disk to have the run as it ended", () => { const x = turnOf(t, last) as { status: string; unfinished?: string[] } | undefined; return x?.status === "done" ? x : null; }, 5_000);
    check("the conversation on disk has what isn't finished with the run's reply", Array.isArray(turn.unfinished) && turn.unfinished.some((l) => /^Step 1 \(Artificer\) is not finished/.test(l)), turn.unfinished);
  } catch (e) {
    out.ok = false;
    out.failed = e instanceof SmokeFailure ? e.message : e instanceof Error ? e.stack ?? e.message : String(e);
  } finally {
    hold?.release();
    const note = (line: string) => { out.notes.push(line); };
    await tidy(w, job(cell.id).dir, job(cell.id).go).catch((e) => note(`tidying up after the cell failed: ${e?.message ?? e}`));
    if (link) await t.outpost.post("/api/links/remove", { name: link }).catch(() => null);
  }
  out.ms = Date.now() - began;
  return out;
}

const turnOf = (t: Throwaway, run: string) => (t.outpost.lines("camp/threads.jsonl") as { expedition: string; status: string; reply?: string }[]).filter((x) => x.expedition === run).at(-1);
// The events the outpost's feed on disk holds for these runs.
const feedOf = (t: Throwaway, runs: string[]) => (t.outpost.lines("camp/feed.jsonl") as Seen[])
  .filter((e) => runs.includes(String(e.expeditionId)) || ((e.type === "expedition_start" || e.type === "expedition_end") && runs.includes(String(e.id))));

// A cell's goal is taken off its conversation, so none is left to be looked at by a later start.
async function clearGoals(t: Throwaway) {
  let goals: { thread: string }[] = [];
  try { goals = JSON.parse(t.outpost.read("camp/goals.json") ?? "[]"); } catch { /* nothing to clear */ }
  for (const g of goals) await t.outpost.post("/api/goal", { thread: g.thread, action: "clear" });
}

// After a cell, passed or not: holds let go, the outpost up, nothing running in it, none of the cell's commands left.
async function tidy(w: Walk, dir: string, go: string) {
  const { t, model } = w;
  model.releaseAll();
  try { mkdirSync(join(t.outpost.dir, dir), { recursive: true }); writeFileSync(join(t.outpost.dir, go), ""); } catch { /* the folder is gone with the outpost */ }
  if (!(await listening(t.outpost.port))) {
    const up = await t.outpost.launch();
    if (up.status !== 200) throw new SmokeFailure(`the outpost couldn't be launched again: ${show(up)}`);
    t.notePid(t.outpost.pid());
  }
  const state = await t.outpost.state().catch(() => null);
  if (state && (state.running.length || state.queued.length || (state.cutOff ?? []).length)) {
    for (const q of state.queued) await t.outpost.post("/api/stop", { id: q.id });
    await t.outpost.post("/api/stop", {});
    await t.until("everything to stop", async () => (await t.outpost.state()).running.length === 0, 15_000);
  }
  for (const pid of running(`${dir}/`)) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
}
