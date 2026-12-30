// The camp: talk to the Quartermaster, or straight to one adventurer.
// Run: npm run cli          (scheduled jobs run in mission control, or with nothing open after npm run watch:install)

import { displayPath, rl } from "./tools/tools.tool.js";
import { onInterrupt } from "./services/run/terminal.service.js";
import { CREW, CREW_IDS, activePack, findCrew, takesQuests } from "./services/crew/crew.service.js";
import { say, w } from "./services/crew/words.service.js";
import { readMemory, recentSessions } from "./services/memory/memory.service.js";
import { buildRequest } from "./services/run/attachments.service.js";
import { addLink, loadLinks, removeLink } from "./services/projects/links.service.js";
import { resolveTurns } from "./services/run/agent.service.js";
import { listModels, modelFor, resolveModel } from "./providers/models.provider.js";
import { isAutoChoice } from "./services/routing/routing.service.js";
import { adhdRepliesOn, setAdhdReplies, agentSettings, setAgentSettings, budgetUsd, setBudgetUsd, campRuntime, setRuntime, TURNS_MIN, TURNS_MAX, type Effort } from "./services/outposts/settings.service.js";
import { claudeLogin } from "./providers/claude-code.provider.js";
import { ROSTER, specOf } from "./config/roster.js";
import { CAMP, outpostPath } from "./config/paths.js";
import { tightenStateFolder } from "./utils/atomic.js";
import { holdLater } from "./utils/later.js";
import { QM_DEFAULTS } from "./services/run/quartermaster.service.js";
import type { CrewId } from "./services/crew/crew.service.js";
import { runExpedition, runDirect } from "./services/run/quartermaster.service.js";
import { youStopped } from "./services/run/kept.service.js";
import { clearRecordOnExit } from "./services/run/procs.service.js";
import { pendingSkills, reviewPending } from "./services/skills/forge.service.js";
import { formatQuests } from "./stores/questlog.store.js";
import { badgesText } from "./services/crew/crewbadges.service.js";
import { describeJobs } from "./services/jobs/jobs.service.js";
import { weekReport } from "./services/reports/weekly.service.js";
import { studyPullRequests, weeklyStudy } from "./services/projects/prstudy.service.js";
import { builtWalkthrough, placeOfConversation, walkStatus, walkText } from "./services/walkthrough/walkthrough.service.js";
import { isPaused, pause, pausedNote, resume } from "./stores/pause.store.js";
import { continuationPrompt, decide, judgeGoal, roundsFrom, runEndsGoal, type Goal } from "./services/run/goals.service.js";
import { wikiIndex } from "./services/memory/wiki.service.js";
import { attachConsole } from "./services/run/events.service.js";
import { randomUUID } from "node:crypto";
import { threadFor } from "./stores/threads.store.js";
import { linkedRepos, prepareWorkspaces, type WorkspaceChoice } from "./services/projects/repos.service.js";
import { history, fileConversation, getProject } from "./services/projects/conversations.service.js";
import { giveFeedback } from "./services/memory/feedback.service.js";
import { checkpointDiff, undoCheckpoint } from "./services/run/checkpoints.service.js";
import { pausedUntil, pauseMessage } from "./stores/limits.store.js";
import { dispatch, helpText, joinCommands, promptCommand, skillCommands, type Handlers, type JoinedCommand } from "./shared/commands.js";
import { allSkillDirs, skillsInDirs } from "./services/run/skillindex.service.js";
import { getPrompt, listPrompts } from "./services/integrations/mcpcontext.service.js";
import { saveUpload } from "./services/run/attachments.service.js";

// The last expedition or direct chat in this terminal, for /reply, /diff, and /undo.
let lastId: string | undefined;
// The project the next requests are filed under (/project): its folders, notes, and defaults apply.
let inProject: string | undefined;
// Where the next requests work in each linked repo (/worktree): a new worktree, or one you named.
const workIn: Record<string, WorkspaceChoice> = {};
// Set by exit (or /exit, /quit): the prompt loop ends.
let exiting = false;

attachConsole(() => ({ lead: CREW.quartermaster.name, back: w("back"), say }));

// What to type after @ for each crew member: their name now, as one word (@testpilot, @navigator),
// or their id where that wouldn't find them.
// (Not Velocity's crew member, who is the page's: nobody is sent work through them.)
const handles = () => CREW_IDS.filter(takesQuests).map((id) => {
  const h = CREW[id].name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return h && findCrew(h)?.id === id ? h : id;
});
// The mark on the terminal's own lines: the Guild's tent, or whoever leads under another pack.
const sign = () => (activePack().id === "guild" ? "🏕️" : CREW.quartermaster.emoji);

// In the active pack's words (words.service.ts), so it's written when it's asked for, never at import.
// What isn't a /command comes first; the commands are the registry's (commands.ts), grouped.
const help = () => say(`Commands:
  <request>          Send the Quartermaster on {an expedition} (you approve the plan first)
  @${handles().join(" / @")} <task>
                     Talk to one {crew} member directly (aliases work too: @writer, @dev, @research)
  @path/to/file      Attach a project file or folder anywhere in a message (images and PDFs are shown)

`) + helpText("cli", say);

// /model                         list each crew member's model and effort
// /model <name> <model> [effort] change one (applies from their next run)
// /model <name> reset            back to the default in code
async function modelCommand(name?: string, model?: string, effort?: string) {
  const defaults = (id: CrewId) => (id === "quartermaster" ? QM_DEFAULTS : ROSTER[id]);
  if (!name) {
    for (const id of CREW_IDS.filter(takesQuests)) {
      const r = resolveModel({ id, ...defaults(id) });
      const o = agentSettings(id);
      const custom = o.model || o.effort || o.maxTurns ? "  (custom)" : "";
      console.log(`${CREW[id].emoji} ${CREW[id].name.padEnd(14)} ${r.model} · ${r.effort ?? "default"} · ${resolveTurns({ id, ...defaults(id) })} turns${custom}`);
    }
    return;
  }
  const who = findCrew(name);
  if (!who) return console.log(`No ${w("crew")} member named "${name}".`);
  if (model === "reset") {
    setAgentSettings(who.id, { model: null, effort: null, maxTurns: null });
    return console.log(`${who.emoji} ${who.name} is back on the default model and turn limit.`);
  }
  // Auto ("auto", or "auto:economy" / "auto:balanced" / "auto:quality") picks the model and effort for each task.
  if (isAutoChoice(model)) {
    const choice = model === "auto" ? "auto:balanced" : model;
    setAgentSettings(who.id, { model: choice, effort: null });
    return console.log(`${who.emoji} ${who.name} now runs on ${choice}: a model and effort chosen for each task, from their next run.`);
  }
  const { models } = await listModels();
  const m = models.find((x) => x.id === model);
  if (!m) return console.log(`Pick auto, auto:economy, auto:balanced, auto:quality, or one of: ${models.map((x) => x.id).join(", ")}`);
  if (effort && !m.efforts.includes(effort as Effort)) return console.log(`${m.name} supports effort: ${m.efforts.join(", ") || "none"}`);
  setAgentSettings(who.id, { model: m.id, effort: (effort as Effort) ?? null });
  console.log(`${who.emoji} ${who.name} now runs on ${m.id}${effort ? ` · ${effort}` : ""}, from their next run.`);
}

// /budget            show the per-expedition budget
// /budget 2.50       stop each expedition once it has spent $2.50 (all agents together)
// /budget off        no budget
function budgetCommand(arg?: string) {
  if (arg === "off") setBudgetUsd(null);
  else if (arg) {
    const v = Number(arg.replace(/^\$/, ""));
    if (!Number.isFinite(v) || v <= 0) return console.log(`Usage: /budget 2.50 (dollars per ${w("expedition")}), or /budget off`);
    setBudgetUsd(v);
  }
  const b = budgetUsd();
  console.log(b ? `💰 Each ${w("expedition")} stops once it has spent $${b.toFixed(2)} (all agents together).` : `💰 No budget per ${w("expedition")}. Set one with /budget 2.50`);
}

// What runs the crew right now, and whether it's ready.
async function describeRuntime(force = false) {
  if (campRuntime() === "api") return console.log(`   ${w("Crew")} runs on: the API (ANTHROPIC_API_KEY). Switch with /runtime claude-code`);
  const login = await claudeLogin(force);
  console.log(login.ok
    ? `   ${w("Crew")} runs on: your Claude ${login.plan ? login.plan[0].toUpperCase() + login.plan.slice(1) + " " : ""}subscription, through Claude Code. Switch with /runtime api`
    : `   ⚠️  ${login.problem}`);
}

function announcePending() {
  const n = pendingSkills().length;
  if (n) console.log(`\n📥 ${n} skill proposal${n === 1 ? "" : "s"} waiting. Type /review to look.`);
}

// What each /command does in the terminal. The registry (commands.ts) says which these are, what
// they take and what /help says of them; the type makes sure none of them is left without one.
// A required argument that's missing is answered with its usage line before these run.
const CLI: Handlers<"cli"> = {
  help: () => console.log(`\n${help()}`),
  exit: () => { exiting = true; },
  review: () => reviewPending(rl),
  log: () => console.log(`\n📒 ${w("Log")}\n${formatQuests()}`),
  jobs: () => console.log(`\n⏰ ${describeJobs()}`),
  badges: () => console.log(`\n🏅 ${badgesText()}`),
  // /week [last]: the weekly review, counted afresh from the camp's records (no model) and shown.
  week: (arg) => { const { path, text } = weekReport(arg); console.log(`\n${text}\nKept at ${path}`); },
  // /prstudy [weekly | off]: study the project's merged pull requests' review comments now, or every week.
  prstudy: async (arg) => {
    if (!inProject) return console.log("PR study works on a project: /project <name> first.");
    try {
      const a = arg.trim().toLowerCase();
      if (a === "weekly" || a === "off") return console.log(`🏹 ${await weeklyStudy(inProject, a === "weekly")}`);
      if (a) return console.log("Usage: /prstudy [weekly | off]");
      console.log("🏹 Reading the review comments on the merged pull requests…");
      console.log(`🏹 ${(await studyPullRequests(inProject)).says}\nApprove or dismiss them under Memory on the page.`);
    } catch (e: any) { console.log(`Couldn't study the pull requests: ${e.message}`); }
  },
  // /walkthrough [folder]: the branch the last conversation's work is on, explained as stops. Built
  // now when its commit has none kept (a model turn, waited for here), else read back as it is.
  walkthrough: async (arg) => {
    const thread = threadFor(lastId)?.thread;
    if (!thread) return console.log("There's nothing to walk through yet in this session: a walkthrough explains a branch a conversation's work made.");
    try {
      const at = await placeOfConversation(thread, arg.trim().replace(/^links\//, "").replace(/\/$/, "") || undefined);
      const now = await walkStatus(at);
      if (now.state !== "done" && now.state !== "unchecked" || now.behind) console.log(`🧭 Reading ${now.branch} and writing its stops…`);
      console.log(`\n🧭 ${walkText(await builtWalkthrough(at, { thread }))}`);
    } catch (e: any) { console.log(e.message); }
  },
  // /adhd [on | off]: ADHD-style replies (config/replystyle.ts); on its own it switches them over.
  adhd: (arg) => {
    const a = arg.trim().toLowerCase();
    if (a && a !== "on" && a !== "off") return console.log("Usage: /adhd [on | off]");
    setAdhdReplies(a ? a === "on" : !adhdRepliesOn());
    console.log(`ADHD-style replies are ${adhdRepliesOn() ? "on" : "off"}, from the next run.`);
  },
  // /pause [why]: nothing new starts anywhere in this outpost (here, the page, the watcher) until /resume.
  pause: (arg) => console.log(`⏸  ${pausedNote(pause(arg || undefined))} Type /resume to carry on.`),
  resume: () => console.log(resume() ? "▶️  Resumed: jobs, triggers and queued work start again." : "Outpost wasn't paused."),
  // /goal [rounds] <goal>: the request is a goal. The loop is the same one the page runs (goals.service.ts).
  goal: (arg) => {
    const aim = arg.match(/^(?:(\d+)\s+)?([\s\S]+)$/);
    if (!aim) return console.log("Usage: /goal [rounds] <goal>");
    if (isPaused()) return console.log(`⏸  ${pausedNote()} Type /resume to carry on.`);
    return goalLoop(aim[2].trim(), roundsFrom(aim[1]));
  },
  wiki: () => console.log(`\n${wikiIndex()}`),
  // /runtime [claude-code | api]
  runtime: (arg) => {
    if (arg) {
      if (!["claude-code", "api", "subscription"].includes(arg)) return console.log("Usage: /runtime [claude-code | api]");
      if (process.env.CAMP_RUNTIME) return console.log(`CAMP_RUNTIME=${process.env.CAMP_RUNTIME} is set for this session; change it there.`);
      setRuntime(arg === "api" ? "api" : "claude-code");
    }
    return describeRuntime(true);
  },
  // /link /path/to/folder [--edit]
  link: (arg) => {
    const edit = /\s+--edit$/.test(arg);
    try {
      const l = addLink(arg.replace(/\s+--edit$/, ""), edit ? "write" : "read");
      console.log(`📁 Linked ${l.path} as links/${l.name}/ (${l.files} files, ${l.access === "write" ? "can edit" : "read-only"}). Mention @links/${l.name} in a message to attach it.`);
    } catch (e: any) {
      console.log(`Couldn't link it: ${e.message}`);
    }
  },
  links: () => {
    const links = loadLinks();
    console.log(links.length ? links.map((l) => `📁 links/${l.name}/  ${l.path}  (${l.files ?? "?"} files, ${l.access === "write" ? "can edit" : "read-only"})`).join("\n") : "No linked folders. Add one with /link /path/to/folder");
  },
  unlink: (arg) => {
    const name = arg.split(/\s+/)[0];
    console.log(removeLink(name) ? `Unlinked links/${name} (the folder itself is untouched).` : `No linked folder named "${name}".`);
  },
  budget: (arg) => budgetCommand(arg.split(/\s+/)[0] || undefined),
  // /turns <name> <number | reset>
  turns: (arg) => {
    const [name, value] = arg.split(/\s+/);
    if (!value) return console.log(`Usage: /turns ${name} <${TURNS_MIN}–${TURNS_MAX} | reset>`);
    const who = findCrew(name);
    if (!who) return console.log(`No ${w("crew")} member named "${name}".`);
    const defaults = who.id === "quartermaster" ? QM_DEFAULTS : ROSTER[who.id];
    if (value === "reset") setAgentSettings(who.id, { maxTurns: null });
    else {
      const n = Number(value);
      if (!Number.isInteger(n) || n < TURNS_MIN || n > TURNS_MAX) return console.log(`Usage: /turns ${name} <${TURNS_MIN}–${TURNS_MAX}>, or /turns ${name} reset`);
      setAgentSettings(who.id, { maxTurns: n });
    }
    console.log(`${who.emoji} ${who.name} gets ${resolveTurns({ id: who.id, maxTurns: defaults?.maxTurns })} turns per run, from their next run.`);
  },
  model: (arg) => { const [name, model, effort] = arg ? arg.split(/\s+/) : []; return modelCommand(name, model, effort); },
  memory: (arg) => {
    const name = arg.split(/\s+/)[0];
    const who = findCrew(name);
    if (!who) return console.log(`\nNo ${w("crew")} member named "${name}".`);
    const n = recentSessions(who.id, 100_000).length;
    console.log(`\n${CREW[who.id].emoji} ${who.name}: ${n} session${n === 1 ? "" : "s"}\n${readMemory(who.id)}`);
  },
  // /project            list them        /project <name>   work in it        /project off   back to no project
  project: (arg) => {
    const { projects, conversations } = history();
    if (arg.toLowerCase() === "off") inProject = undefined;
    else if (arg) {
      const want = arg.toLowerCase();
      const hit = projects.find((p) => p.name.toLowerCase() === want) ?? projects.find((p) => p.name.toLowerCase().startsWith(want));
      if (!hit) return console.log(`No project named "${arg}". Type /project to list them.`);
      inProject = hit.id === "general" ? undefined : hit.id;
    }
    for (const p of projects) {
      const n = conversations.filter((c) => c.project === p.id).length;
      const here = (inProject ?? "general") === p.id ? "→" : " ";
      console.log(`${here} ${p.name.padEnd(24)} ${String(n).padStart(3)} conversation${n === 1 ? " " : "s"}${p.links?.length ? `  📁 ${p.links.map((l) => `links/${l}`).join(", ")}` : ""}`);
    }
    console.log(inProject ? `Requests are filed under ${getProject(inProject)?.name}: the ${w("crew")} sees its folders, notes, and description. /project off to stop.` : `Requests aren't filed under a project: the ${w("crew")} sees every linked folder. /project <name> to work in one.`);
  },
  worktree: async (arg) => {
    const [link, how, branch] = arg ? arg.split(/\s+/) : [];
    const unread: string[] = [];
    const repos = await linkedRepos((l, why) => unread.push(`Git gave no answer about links/${l.name}: ${why}`));
    for (const line of unread) console.log(line);
    if (link && how) {
      const repo = repos.find((r) => r.link === link);
      if (!repo && unread.some((line) => line.includes(`links/${link}:`))) return;
      if (!repo) return console.log(`links/${link} isn't a linked git repository. Linked repos: ${repos.map((r) => r.link).join(", ") || "none"}.`);
      if (how === "off") delete workIn[link];
      else if (how === "new") workIn[link] = { mode: "new", branch };
      else {
        const hit = repo.worktrees.find((w) => w.path === how || w.branch === how || w.path.endsWith("/" + how));
        if (!hit) return console.log(`No worktree of ${link} matches "${how}". Type /worktree to list them.`);
        workIn[link] = { mode: "existing", path: hit.path };
      }
    }
    if (!repos.length && unread.length) return;
    if (!repos.length) return console.log("No linked git repositories. Link one with /link <path> --edit");
    for (const r of repos) {
      const c = workIn[r.link];
      console.log(`📁 links/${r.link}  (linked checkout on ${r.branch})  →  ${!c ? "working in the linked checkout" : c.mode === "new" ? `a new worktree for each request${c.branch ? ` (branch ${c.branch})` : ""}` : `worktree ${c.path}`}`);
      for (const w of r.worktrees) console.log(`     ${w.branch.padEnd(44)} ${w.path}`);
    }
  },
  // /good [note]   /bad [note]: rate the last answer; a note becomes a standing note.
  good: (arg) => rate("up", arg),
  bad: (arg) => rate("down", arg),
  diff: () => {
    if (!lastId) return console.log("Nothing has run in this session yet.");
    const d = checkpointDiff(lastId);
    console.log(d.files.length ? `\n${d.files.map((f) => `${f.change.padEnd(9)} ${f.path}`).join("\n")}\n\n${d.diff}` : `The last ${w("expedition")}'s file tools didn't change any files.`);
  },
  undo: () => {
    if (!lastId) return console.log("Nothing has run in this session yet.");
    const r = undoCheckpoint(lastId);
    const left = r.skipped.length ? `Left alone: ${r.skipped.join(", ")}` : "";
    console.log(r.restored.length ? `↩️  Put back: ${r.restored.join(", ")}${left ? `\n   ${left}` : ""}` : left ? `Nothing was put back. ${left}` : "Nothing to undo.");
  },
  // /reply <message>: continue the last conversation, with whoever it was with.
  reply: (arg) => {
    const thread = threadFor(lastId);
    if (!thread) return console.log("There's nothing to reply to yet in this session.");
    return send(thread.direct && !/^@\w+\s/.test(arg) ? `@${thread.agent} ${arg}` : arg, lastId);
  },
};

function rate(rating: "up" | "down", note: string) {
  if (!lastId) return console.log("Nothing has run in this session yet.");
  try {
    const f = giveFeedback(lastId, { rating, note: note || undefined, keep: true });
    console.log(`${f.rating === "up" ? "👍" : "👎"} Noted.${f.kept ? ` Your note was added to ${f.kept}.` : " Add a note (/bad be briefer) and it's kept for next time."}`);
  } catch (e: any) {
    console.log(e.message);
  }
}

// The Quartermaster's connectors' prompts, as /server:prompt commands (a line goes to him unless it
// starts with @someone). Asked for again after each line, without waiting: a server's list can change,
// and so can the project (a confidential one leaves remote servers out).
async function joinPrompts() {
  try { joinCommands("connectors", (await listPrompts("quartermaster", inProject)).map(promptCommand)); } catch { /* none, then */ }
}

// The skills on disk, as /<name> commands (shared/commands.ts skillCommands): read again after each
// line, so one added or removed meanwhile is there or gone.
function joinSkills() {
  try {
    joinCommands("skills", skillCommands(skillsInDirs(allSkillDirs()).map((s) => {
      const [, owner, name] = s.dir.split("/");
      return { owner, name, description: s.desc, path: s.path };
    })));
  } catch { /* none, then */ }
}

// One of them typed: filled in by its server and sent to the Quartermaster as an attached file,
// between connectorData's tags (mcpcontext.service.ts).
async function runPrompt(c: JoinedCommand, values: Record<string, string>) {
  try {
    const p = await getPrompt("quartermaster", c.prompt.server, c.prompt.prompt, values, inProject);
    const saved = saveUpload({ name: `${c.prompt.server}-${p.name}-prompt.md`, data: Buffer.from(p.text).toString("base64") });
    return send(`Run the ${c.prompt.server} prompt /${c.name}, attached: @${displayPath(saved.path)}`);
  } catch (e: any) {
    console.log(e?.message ?? e);
  }
}

// A line typed at the prompt: a /command (the registry's, a skill's or a connector's prompt), else a request.
async function handle(input: string) {
  const cmd = input.trim();
  const done = await dispatch(cmd, "cli", CLI, { fill: say, prompt: runPrompt, skill: (_c, request) => send(request) });
  void joinPrompts();
  joinSkills();
  if (done.ran === "refused") return console.log(done.message);
  if (done.ran === "none") return send(cmd);
}

// A request: to one crew member (@name …), else the Quartermaster. replyTo continues that conversation.
async function send(text: string, replyTo?: string) {
  if (isPaused()) return console.log(`⏸  ${pausedNote()} Type /resume to carry on.`);
  const direct = text.match(/^@(\w+)\s+([\s\S]+)$/);
  // (With the model it goes to: a weekly limit on that one alone is worth saying too.)
  const to = direct ? findCrew(direct[1])?.id : "quartermaster";
  const spec = to === "quartermaster" ? { id: to, ...QM_DEFAULTS } : to && specOf(to);
  const model = spec ? modelFor(spec, { project: inProject }) : undefined;
  const paused = pausedUntil(Date.now(), model);
  if (paused && campRuntime() === "claude-code") console.log(`⏸  ${pauseMessage(paused, model)} (Trying anyway.)`);

  // @path/to/file anywhere in the message attaches that file (images and PDFs are shown to the agent).
  if (direct && findCrew(direct[1])) {
    const { content, attached } = buildRequest(direct[2], [], undefined, { agent: findCrew(direct[1])?.id, project: inProject });
    if (attached.length) console.log(`📎 Attached: ${attached.map((a) => a.path ?? a.url).join(", ")}`);
    const id = (lastId = randomUUID());
    const workspaces = await chosenWorkspaces(direct[2], id, replyTo);
    if (workspaces === null) return;
    if (inProject && !replyTo) fileConversation(id, inProject);
    await stoppable((signal) => runDirect(direct[1].toLowerCase(), content, "direct", attached, signal, id, replyTo, { workspaces, ...(inProject ? { project: inProject } : {}) }));
    return announcePending();
  }
  if (direct && !/[./]/.test(direct[1])) {
    console.log(`\nNo ${w("crew")} member named "${direct[1]}". Try @${handles().join(", @")}.`);
    return;
  }

  // Each agent carries its own memory and session history; the wiki and skills are shared.
  const { content, attached } = buildRequest(text, [], undefined, { project: inProject });
  if (attached.length) console.log(`📎 Attached: ${attached.map((a) => a.path ?? a.url).join(", ")}`);
  const id = (lastId = randomUUID());
  const workspaces = await chosenWorkspaces(text, id, replyTo);
  if (workspaces === null) return;
  if (inProject && !replyTo) fileConversation(id, inProject);
  await stoppable((signal) => runExpedition(content, { attached, signal, id, replyTo, workspaces, ...(inProject ? { project: inProject } : {}) }));
  announcePending();
}

// /goal: run the request, then keep the conversation going until the judge says the goal is met,
// the crew needs you, the rounds run out, or you stop it (Ctrl+C) or pause the outpost.
async function goalLoop(text: string, maxRounds: number) {
  let goal: Goal = { thread: "", goal: text, status: "active", rounds: 0, maxRounds, set: new Date().toISOString() };
  let replyTo: string | undefined;
  for (;;) {
    const id = (lastId = randomUUID());
    if (inProject && !replyTo) fileConversation(id, inProject);
    const prev = replyTo;
    const r = await stoppable((signal) => runExpedition(prev ? continuationPrompt(goal) : text, { signal, id, replyTo: prev, ...(prev ? { by: "goal" } : {}), ...(inProject ? { project: inProject } : {}) }));
    replyTo = id;
    const ended = runEndsGoal(r.status) ?? (isPaused() ? pausedNote() : null);
    if (ended) { console.log(`\n🎯 The goal stopped here. ${ended}`); break; }
    const next = decide(goal, await judgeGoal(text, r.text, inProject ? { project: inProject } : {}));
    goal = next.goal;
    if (!next.next) { console.log(`\n🎯 ${goal.status === "done" ? "Goal reached." : goal.status === "blocked" ? "The goal needs you." : "The goal stopped."} ${goal.lastReason ?? ""}`); break; }
    console.log(`\n🎯 Not there yet: ${goal.lastReason ?? ""} Round ${goal.rounds} of ${goal.maxRounds}.`);
  }
  announcePending();
}

// The worktrees this request works in (from /worktree). A reply stays where its conversation was.
// null: a worktree couldn't be set up, and the reason was printed.
async function chosenWorkspaces(task: string, id: string, replyTo?: string) {
  if (replyTo || !Object.keys(workIn).length) return undefined;
  try {
    const ws = await prepareWorkspaces(workIn, task, id);
    for (const w of Object.values(ws)) console.log(`🌿 links/${w.link}: ${w.created ? "new worktree" : "worktree"} ${w.path} (branch ${w.branch})`);
    return ws;
  } catch (e: any) {
    console.log(`Couldn't set up the worktree: ${e.message}`);
    return null;
  }
}

// Run something that the first Ctrl+C stops (instead of quitting the camp).
async function stoppable<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  onInterrupt(() => {
    youStopped(controller.signal); // it is you stopping it, as Stop on the page is (kept.service.ts)
    controller.abort();
    return true;
  });
  try {
    return await run(controller.signal);
  } finally {
    onInterrupt(null);
  }
}

async function main() {
  tightenStateFolder(outpostPath(CAMP)); // camp/ private, once, for an outpost from before it was (atomic.ts)
  clearRecordOnExit();
  console.log(`${sign()}  ${w("ready")}. Type a request for the ${CREW.quartermaster.name}, or /help.`);
  holdLater(); // (an update may move the checkout while this terminal is open)
  await describeRuntime();
  await joinPrompts();
  joinSkills();
  announcePending();
  const firstTask = process.argv.slice(2).join(" ");
  let task = firstTask || (await rl.question(`\n${CREW.quartermaster.emoji} What's the ${w("expedition")}? `));

  while (task.trim() && task.trim() !== "exit" && task.trim() !== "quit") {
    await handle(task);
    if (exiting) break;
    task = await rl.question(`\n${CREW.quartermaster.emoji} Next ${w("expedition")}? (/help, or 'exit') `);
  }
  rl.close();
}

main().catch((e) => {
  console.error(e);
  rl.close();
  process.exit(1);
});
