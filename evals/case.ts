// Runs ONE eval case in a throwaway camp and prints its result as JSON (the runner calls this
// in a fresh process per case, because the camp folder is fixed when the camp's code loads).
//
// A case is one of the set in cases.ts, by its id; or, with EVAL_CAPTURED set to a folder, a case
// made from a real run (camp/evals/<id>, see src/services/reports/promote.service.ts), which evals/replay.ts plays again.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync, copyFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enterSandbox, REPO } from "../tests/helpers/sandbox.ts";
import type { CaseContext, Moment } from "./cases.ts";
import { measure } from "./measures.ts";
import { evalLspOn } from "./lsp.ts";

const id = process.argv[2];
const { CASES } = await import("./cases.ts");
const { approvesShell, approvedInQuestion } = await import("./approve.ts");
// A case made from a real run is read now, by its folder's full path: after this the camp is the throwaway one.
const captured = process.env.EVAL_CAPTURED
  ? (await import("./captured.ts")).loadCaptured(process.env.EVAL_CAPTURED, { judged: process.env.EVAL_NO_JUDGE !== "1" })
  : null;
const c = captured?.run ?? CASES.find((x) => x.id === id);
if (!c) throw new Error(`No eval case "${id}"`);
if (captured?.problems.length) throw new Error(`This case can't be played again: ${captured.problems.join("; ")}.`);

const sandbox = enterSandbox(captured ? "replay" : `eval-${id}`, { keepRuntime: true });
// Measure the crew as you've configured it, plus any --set overrides from the runner.
// (EVAL_PLAIN=1 leaves your settings out: the tests use it, so they never read a real camp.)
// EVAL_SETTINGS: the settings of the outpost the case came from, when that isn't this checkout's.
const realSettings = process.env.EVAL_SETTINGS || join(REPO, "camp", "settings.json");
if (process.env.EVAL_PLAIN !== "1" && existsSync(realSettings)) {
  copyFileSync(realSettings, "camp/settings.json");
  // ...but under the crew's own names. A theme pack renames them (the Warden becomes the Security
  // Officer, say), and the cases' rules name who did what: "the Warden reviewed it".
  const s = JSON.parse(readFileSync("camp/settings.json", "utf8"));
  if (s.pack !== undefined) { delete s.pack; writeFileSync("camp/settings.json", JSON.stringify(s, null, 2)); }
  // A real request, played again, runs no command outside the sandbox without asking (see replaySettings).
  if (captured) writeFileSync("camp/settings.json", JSON.stringify((await import("./captured.ts")).replaySettings(s), null, 2));
}
const overrides = JSON.parse(process.env.EVAL_SET ?? "{}") as Record<string, { model: string; effort?: string }>;
if (Object.keys(overrides).length) {
  const s = existsSync("camp/settings.json") ? JSON.parse(readFileSync("camp/settings.json", "utf8")) : { agents: {} };
  s.agents = { ...(s.agents ?? {}), ...overrides };
  delete s.budgetUsd; // evals cap themselves below
  writeFileSync("camp/settings.json", JSON.stringify(s, null, 2));
}
const put = (root: string, files: Record<string, string | Buffer>) => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
};
put(".", c.files ?? {});
// A real run's files, as they were before it: put back where they were, but never through a link
// that leads out of the throwaway camp. What couldn't be put back is said in the result.
const notSeeded = captured ? [...captured.left] : [];
if (captured) {
  const { plant } = await import("./captured.ts");
  notSeeded.push(...plant(".", captured.files).map((path) => `${path} (it would be written outside the replay's own folder)`));
}
// Nobody is here to approve plans, so they aren't asked for; a case about the plan itself keeps
// the approval step, and the stand-in for the user below says yes to it.
process.env.CAMP_APPROVE_PLANS = c.plans ? "1" : "0";

const { runExpedition, runDirect, runChat } = await import("../src/services/run/quartermaster.service.ts");
const { setAsker } = await import("../src/services/run/ask.service.ts");
const { onEvent } = await import("../src/services/run/events.service.ts");
const { setBudgetUsd } = await import("../src/services/outposts/settings.service.ts");
const { recentQuests, questCost } = await import("../src/stores/questlog.store.ts");
const { judge } = await import("./judge.ts");
const { rl } = await import("../src/tools/tools.tool.ts");

// A safety cap per case, or the budget the case is about.
setBudgetUsd(c.budgetUsd ?? Number(process.env.EVAL_CASE_BUDGET ?? 2));

// A linked folder of the case's own: a small git repo beside the camp, linked for writing, with
// its checks set. The crew works on it in place, so the rules can look at it afterwards.
// (A real run played again has one for each linked folder it changed files in, holding those files.)
const linkPaths: Record<string, string> = {};
// Where a case's files from beside its folder went (link.outside), for the commands that name {outside}.
let outsideDir = "";
const placed = (command: string) => (outsideDir ? command.replaceAll("{outside}", outsideDir) : command);
const makeLink = async (name: string, files: Record<string, string | Buffer>, verify?: string[], outside?: Record<string, string>) => {
  const { addLink, setLinkVerify } = await import("../src/services/projects/links.service.ts");
  const linkPath = join(realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-eval-link-"))), name);
  mkdirSync(linkPath);
  put(linkPath, files);
  // Beside the folder, in the folder of its own the link was made in, so nothing else is there.
  if (outside) { outsideDir = dirname(linkPath); put(outsideDir, outside); }
  const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=eval", "-c", "user.email=eval@example.invalid", ...args], { cwd: linkPath, stdio: "ignore" });
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "--allow-empty", "-m", "The folder as the case starts");
  const link = addLink(linkPath, "write");
  if (link.name !== name) throw new Error(`The linked folder was named ${link.name}, not ${name}`);
  if (verify?.length) setLinkVerify(link.name, verify.map(placed));
  linkPaths[name] = linkPath;
};
if (c.link) await makeLink(c.link.name, c.link.files, c.link.verify, c.link.outside);
// The language servers' errors after an edit (C3), when the run asks for them and the case's
// folder takes them. A run that asked and can't have them stops here rather than measure without.
const lspOn = !!c.link?.lsp && evalLspOn();
if (lspOn) {
  const { provideLsp, warmLsp } = await import("./lsp.ts");
  const { loadLinks, setLinkLsp } = await import("../src/services/projects/links.service.ts");
  const { lspAllowed, serversFound } = await import("../src/services/code/lsp.service.ts");
  provideLsp(linkPaths[c.link!.name]);
  setLinkLsp(c.link!.name, { on: true });
  const link = loadLinks().find((l) => l.name === c.link!.name)!;
  const allowed = lspAllowed(link);
  if (!allowed.ok) throw new Error(`--lsp on: ${allowed.why}`);
  if (!serversFound(link).typescript) throw new Error("--lsp on: no typescript-language-server for the case's folder");
  await warmLsp(c.link!.name, typeof c.link!.lsp === "string" ? c.link!.lsp : undefined);
}
for (const [name, files] of Object.entries(captured?.links ?? {})) await makeLink(name, files);
const onDisk = (path: string) => {
  const linked = /^links\/([^/]+)(\/.*)?$/.exec(path);
  return linked && linkPaths[linked[1]] ? join(linkPaths[linked[1]], linked[2] ?? "") : path;
};

// A task that was cut off: the conversation has a turn that never ended, and the journal holds
// what that run had already done. The case's request then replies to it.
const BEFORE = "eval-before", NOW = "eval-now";
if (c.resume && c.agent) {
  const { recordTurn } = await import("../src/stores/threads.store.ts");
  const { OpJournal } = await import("../src/services/run/oplog.service.ts");
  recordTurn({ thread: BEFORE, expedition: BEFORE, agent: c.agent, direct: true, task: c.resume.earlier, reply: "", status: "running" });
  const journal = new OpJournal(`${BEFORE}:${c.agent}`, `${BEFORE}:-:${c.agent}:1`);
  journal.begin();
  for (const d of c.resume.done) {
    const op = journal.opId(d.tool, d.input);
    journal.started(op, d.tool);
    journal.done(op, d.tool, d.result);
  }
  if (c.resume.transcript) {
    // The transcript as the run last saved it: the task, then each thing it did with its result.
    const { RunStore } = await import("../src/stores/runstore.store.ts");
    const messages: any[] = [{ role: "user", content: c.resume.earlier }];
    c.resume.done.forEach((d, i) => messages.push(
      { role: "assistant", content: [{ type: "tool_use", id: `toolu_before_${i + 1}`, name: d.tool, input: d.input }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_before_${i + 1}`, content: d.result }] }));
    const store = new RunStore(BEFORE, c.agent, `${BEFORE}:-:${c.agent}:1`);
    store.save({ model: "", turn: c.resume.done.length, messages, authorOf: () => undefined, ops: journal.callCounts() });
    store.abandon();
  }
  journal.abandon();
}

// A real run that was a reply: the conversation before it is put on record, and the request
// replies to its last turn, as it did the first time. (What those earlier runs did is not here:
// only what was asked and answered.)
let replyTo: string | undefined;
if (captured?.earlier.length) {
  const { recordTurn } = await import("../src/stores/threads.store.ts");
  captured.earlier.forEach((t, i) => {
    replyTo = `eval-earlier-${i + 1}`;
    recordTurn({ thread: "eval-earlier-1", expedition: replyTo, agent: t.agent, direct: t.direct, task: t.task, reply: t.reply, status: t.status, ...(t.aside ? { aside: true } : {}) });
  });
}

// Everything that happens, in order: what the loop cases' rules read.
const trail: Moment[] = [];
// Approve only the shell commands this case expects (see approvesShell in approve.ts), and the tool calls whose
// approval card names one of the things it expects (approveTools); answer a question with the
// case's answer, or, when it asks whether a command the case approves may run, with a yes to
// running it (approvedInQuestion); say no to everything else. Every one is noted, and the ones told no go in the
// result, so a run that stopped because something was refused shows what it was.
// (A real run played again approves nothing; a question it asks gets what you answered the first
// time, in the order you answered, and after that is told nobody is here.)
const asked: { kind: string; title: string; answer: string }[] = [];
const declined: { kind: string; title: string; body: string }[] = [];
const answers = [...(captured?.answers ?? [])];
// (The case's own folder is where its commands are meant to run; a real run played again has none.)
const stand = { root: process.cwd(), home: c.link ? `links/${c.link.name}` : undefined, tries: !!c.approveTries };
setAsker(async (q) => {
  const yes = (q.kind === "shell" && await approvesShell(q.body, c.approveShell, stand))
    || (q.kind === "tool" && c.approveTools?.some((part) => q.title.includes(part)));
  const runs = q.kind === "question" && !c.answer && !captured ? await approvedInQuestion(q.body, c.approveShell, stand) : null;
  const told = q.kind !== "question" ? undefined : c.answer ?? (captured ? answers.shift() ?? "Nobody is here to answer: go by your best reading of the request, and say what you assumed." : runs ? `Yes, run \`${runs}\`.` : undefined);
  const answer = told ? told : yes || (q.kind === "plan" && c.plans) ? "y" : "n";
  asked.push({ kind: q.kind, title: q.title, answer });
  if (answer === "n") declined.push({ kind: q.kind, title: q.title.slice(0, 160), body: q.body.trim().slice(0, 400) });
  trail.push({ type: "ask", kind: q.kind, title: q.title, body: q.body, answer });
  return answer;
});

const tools: { who: string; tool: string; input: string }[] = [];
const dispatches: { who: string; at: number }[] = [];
onEvent((e: any) => {
  if (e.type === "tool") { tools.push({ who: e.who, tool: e.tool, input: e.input }); trail.push({ type: "tool", who: e.who, tool: e.tool, input: String(e.input ?? "") }); }
  if (e.type === "dispatch" && e.who !== undefined) {
    if (c.agent === undefined) dispatches.push({ who: e.who, at: Date.now() });
    trail.push({ type: "dispatch", who: e.who, ...(e.questId ? { quest: e.questId } : {}), ...(e.step ? { step: e.step } : {}), ...(e.helperOf ? { helperOf: e.helperOf } : {}) });
  }
  if (e.type === "quest_tree") trail.push({ type: "tree", who: e.who, quest: e.questId, link: e.link, branch: e.branch, state: e.state });
  if (e.type === "return" && e.who !== undefined) trail.push({ type: "return", who: e.who, ...(e.questId ? { quest: e.questId } : {}), status: String(e.status ?? "") });
  if (e.type === "plan" && Array.isArray(e.steps)) trail.push({ type: "plan", steps: e.steps.map((s: any) => ({ n: s.n, text: s.text, ...(s.after?.length ? { after: s.after } : {}) })) });
  if (e.type === "notice" && typeof e.text === "string") trail.push({ type: "notice", who: e.who ?? "", text: e.text });
});

const t0 = Date.now();
let result: { status: string; text: string };
try {
  // A real run played again goes to whoever it went to (a plain chat, one of the crew, or the
  // Quartermaster), on the model picked for that conversation unless the replay names another.
  const model = captured ? process.env.EVAL_MODEL || captured.model : undefined;
  const r = captured
    ? captured.chat ? await runChat(c.request, { id: NOW, replyTo, ...(model ? { model } : {}) })
      : c.agent ? await runDirect(c.agent, c.request, "direct", [], undefined, NOW, replyTo, model ? { model } : {})
      : await runExpedition(c.request, { id: NOW, replyTo, ...(model ? { model } : {}) })
    : c.agent
    ? await runDirect(c.agent, c.request, "direct", [], undefined, NOW, c.resume ? BEFORE : undefined)
    : await runExpedition(c.request, c.review === undefined ? {} : { review: c.review });
  result = { status: r?.status ?? "error", text: r?.text ?? "" };
} catch (e: any) {
  result = { status: "error", text: e.message };
}
const seconds = Math.round((Date.now() - t0) / 1000);

const quests = recentQuests(Number.MAX_SAFE_INTEGER);
const spent = quests.reduce((sum, q) => sum + questCost(q), 0);
let judgeCost = 0;
const judged: { pass: boolean; reason: string }[] = [];
// What a real run played again changed, to set beside what it changed the first time.
let changed: string[] | undefined;
if (captured) {
  try { changed = (await import("../src/services/run/checkpoints.service.ts")).changedFiles(NOW).map((f) => f.path); } catch { changed = []; }
}
const ctx: CaseContext = {
  result, tools, dispatches, asked, trail, spent,
  read: (path) => { try { return readFileSync(onDisk(path), "utf8"); } catch { return null; } },
  ok: (command, cwd) => spawnSync(placed(command), { shell: true, cwd: cwd ? onDisk(cwd) : process.cwd(), stdio: "ignore", timeout: 60_000 }).status === 0,
  judge: async (rubric: string, evidence: string) => {
    const v = await judge(rubric, evidence);
    judgeCost += v.cost;
    judged.push({ pass: v.pass, reason: v.reason });
    return v;
  },
  ...(changed ? { changed } : {}),
};
const checks = [];
for (const check of c.checks) {
  let outcome: boolean | string;
  try { outcome = await check.run(ctx); } catch (e: any) { outcome = `error: ${e.message}`; }
  checks.push({ name: check.name, required: !!check.required, pass: outcome === true, detail: outcome === true ? "" : String(outcome) });
}
const cost = spent + judgeCost;
// Everything sent to and got back from the models the crew ran on (the judge is not counted). `in`
// adds fresh, cache-read and cache-write tokens at full weight, as the baseline always has; the
// three are kept apart too, since cache reads are most of it at a tenth of the price, so tokens in
// and cost can move apart.
const tokens = quests.reduce((t, q) => ({
  in: t.in + (q.usage?.input ?? 0) + (q.usage?.cacheRead ?? 0) + (q.usage?.cacheWrite ?? 0),
  out: t.out + (q.usage?.output ?? 0),
  fresh: t.fresh + (q.usage?.input ?? 0),
  cacheRead: t.cacheRead + (q.usage?.cacheRead ?? 0),
  cacheWrite: t.cacheWrite + (q.usage?.cacheWrite ?? 0),
}), { in: 0, out: 0, fresh: 0, cacheRead: 0, cacheWrite: 0 });
const models = [...new Set(quests.map((q) => `${q.character}: ${q.model.replace(/^claude-/, "")}${q.effort ? ` · ${q.effort}` : ""}`))];

rl.close();
console.log("@@RESULT@@" + JSON.stringify({
  id: c.id, about: c.about, pass: checks.every((x) => x.pass || !x.required), status: result.status,
  seconds, cost, tokens, models, checks, reply: result.text.slice(0, 600), declined,
  // How many turns everyone took between them, and what the judging cost (it is in `cost` too).
  turns: quests.reduce((n, q) => n + (q.turns ?? 0), 0), judgeCost, judged,
  // Tool calls and reads before the first edit, and times the folder's checks sent the work back (evals/measures.ts).
  measures: measure(trail), codemap: process.env.CAMP_CODEMAP === "off" ? "off" : "on", lsp: evalLspOn() ? "on" : "off",
  // A real run played again: all of its answer (kept beside the case, never in the repo), what it
  // changed, what it started without, and the throwaway folder it ran in, to look at afterwards.
  ...(captured ? { answer: result.text, changed, notSeeded, folder: sandbox, links: linkPaths } : {}),
}));
process.exit(0);
