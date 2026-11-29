// Mission control: a local web dashboard for the camp.
// Run: npm run ui   → open the printed http://localhost:4747/#k=… link
// The page itself is a React app in ui/, built into ui/dist (see src/services/outposts/ui-files.service.ts).
//
// It streams every camp event to the browser, routes approvals (plans, shell commands, new jobs)
// to buttons on the page, and runs scheduled jobs while it's open. (A watcher started with `npm run watch` shares the
// lock in camp/scheduler.lock, so only one of them runs jobs at a time.)
//
// Safety: it listens on 127.0.0.1 only, checks the Host header (blocks DNS rebinding), and
// requires a random token on everything that reads or changes the camp, so other websites can't
// drive it. The token is kept between starts (camp/.token, see campToken) and never appears in a
// link: the page (which holds nothing of the camp, and is served to anyone on this machine)
// trades a one-time sign-in code for it, and keeps it in this browser (see "Signing in" below). The page runs under a Content-Security-Policy that
// allows no inline code: only the scripts and styles this server serves.

import http from "node:http";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { join, normalize, resolve, sep } from "node:path";
import { onEvent, attachConsole, emit, continueSeqFrom, type CampEvent } from "./services/run/events.service.js";
import { setAsker, LIKE, type Question } from "./services/run/ask.service.js";
import { currentExpeditionId, newSteering, steer, type Steering } from "./services/run/context.service.js";
import { checked, linkedRepos, prepareWorkspaces, workspaceStatus, commitWorkspace, openPullRequest, pullRequestFeedback, pushWorkspace, removeWorkspace, switchBranch, tryGit } from "./services/projects/repos.service.js";
import { sandboxAvailable, sandboxKind, SANDBOX_NEEDS } from "./services/run/sandbox.service.js";
import { DEFAULT_ALLOW } from "./services/run/shell.service.js";
import { runExpedition, runDirect, QM_DEFAULTS, quartermasterSpec, runChat, CHAT, heldPlans } from "./services/run/quartermaster.service.js";
import { ROSTER } from "./config/roster.js";
import { resolveTurns } from "./services/run/agent.service.js";
import { DEFAULT_MODEL, listModels, resolveModel } from "./providers/models.provider.js";
import { agentSettings, setAgentSettings, EFFORTS, budgetUsd, setBudgetUsd, campRuntime, setRuntime, parallelLimit, setParallelLimit, PARALLEL_MAX, shellSettings, approvalLevel, setApprovalLevel, setShellLists, loosensApproval, loosensShell, setShellReviewer, setPlainApprovals, questLimit, setQuestLimit, QUESTS_MAX, selfEditAllowed, setSelfEdit, autoTitlesOn, setAutoTitles, fixAttempts, setFixAttempts, FIX_ATTEMPTS_MAX, reviewChangesOn, setReviewChanges, prWatchOn, setPrWatch, phoneSettings, setPhoneSettings, DEFAULT_TURNS, TURNS_MIN, TURNS_MAX, type Effort, termActions, setTermActions, memoryCare, setMemoryCare, smallModel, setSmallModel, autoExcluded, setAutoExcluded, uploadKeepDays, setUploadKeepDays } from "./services/outposts/settings.service.js";
import { pruneUploads, uploadsUsage } from "./services/outposts/uploads.service.js";
import { claudeLogin, refreshPlanUsage } from "./providers/claude-code.provider.js";
import { connectorStatus, closeConnectors, mcpToolsFor } from "./services/integrations/mcp.service.js";
import { CAMP_ROOT, rl } from "./tools/tools.tool.js";
import { CREW, CREW_IDS, findCrew, mentionedCrew, addMember, updateMember, removeMember, ownOf, activePack, setPack, addPack, updatePack, removePack, packsLeftOut, currentName, type CrewId } from "./services/crew/crew.service.js";
import { PACKS, RETIRED } from "./shared/packs.js";
import { say, w as word, withPack } from "./services/crew/words.service.js"; // "word": w is what a piece of queued work is called here
import { readMemory, recentSessions, readSession, writeMemory, listOutputs, workspace, ensureWorkspace } from "./services/memory/memory.service.js";
import { loadJobs, saveJobs, claimJob, nextRunOf, scriptApproved, approveScript, saveJobByHand } from "./services/jobs/jobs.service.js";
import { isPaused, pause, pauseState, resume } from "./stores/pause.store.js";
import { afterRound, clearGoal, continuationPrompt, goalFor, loadGoals, nextRound, resumeGoal, runEndsGoal, setGoal, stopGoal, type Goal } from "./services/run/goals.service.js";
import { briefFor, cleanTrigger, loadTriggers, pollTrigger, pullItems, saveTriggers, setTriggerEnabled, POLL_MS, PR_TASK, type Trigger, type TriggerItem } from "./services/jobs/triggers.service.js";
import { draftPullRequest, updatePullRequest, ticketOf, prStates, needsYou, checkPullRequests, markSeen, startPrWatch, checkPulls, freshPulls, pulls as knownPulls } from "./services/projects/pulls.service.js";
import { briefDays, briefDue, readBrief, writeBrief } from "./services/reports/brief.service.js";
import { dayOf } from "./utils/helpers.js";
import { date, weekRange } from "./shared/dates.js";
import { readRetro, retrosDue, runRetro, type Retro } from "./services/reports/reports.service.js";
import { IDLE_FOR, lastAsked, markNightSeen, nightDue, nightPage, noteAsked, runNight } from "./services/jobs/nightshift.service.js";
import { debriefsDue, readDebrief, runDebrief, workedOn } from "./services/reports/reports.service.js";
import { offers, scoreboard } from "./services/reports/reports.service.js";
import { drive, setDrive } from "./services/outposts/settings.service.js";
import { allQuests, recentQuests, questCost } from "./stores/questlog.store.js";
import { wikiPages, WIKI_DIR, saveWikiPage, removeWikiPage } from "./services/memory/wiki.service.js";
import { pendingDetails, approveSkill, rejectSkill } from "./services/skills/forge.service.js";
import { archivedSkills, curate, curatorTick, lastPass, pinSkill, restoreSkill, standings } from "./services/skills/curator.service.js";
import { reviews as learningReviews } from "./services/memory/learning.service.js";
import { learning, setLearning } from "./services/outposts/settings.service.js";
import { inspectPack, installPack, removeSkill, skillDetail, readSkillFile, saveSkillFile, alwaysFor, setSkillAlways } from "./services/skills/skillpacks.service.js";
import { skillCommands } from "./services/outposts/settings.service.js";
import { dueJobs, runJob, inboxEntries, inboxUnread, markInboxSeen, claimScheduler, schedulerOwner, toInbox } from "./services/jobs/scheduler.service.js";
import { threadStats } from "./services/reports/threadstats.service.js";
import { feedEventsOf, feedSince, keepInFeed, loadFeed, saveToFeed, trimFeed } from "./stores/feed.store.js";
import { accessFrom, addressOf, hostAllowed, isLocal, relayed } from "./services/outposts/access.service.js";
import { hostname, networkInterfaces } from "node:os";
import { writeAtomic } from "./utils/atomic.js";
import { creditState, planLimits, pausedUntil, pauseMessage, resumeNow, limitLabel, usageMeasuredAt } from "./stores/limits.store.js";
import { checkpointDiff, undoCheckpoint } from "./services/run/checkpoints.service.js";
import { allTurns, latestDirect, setPlanAside, threadFor } from "./stores/threads.store.js";
import { chainNote, chainReady, unchain } from "./services/run/chains.service.js";
import { followResume, loadQueue, planRestore, saveQueue, type SavedWork, type SentRequest } from "./stores/queuefile.store.js";
import { ASIDE_BRIEFS, isAsideBrief } from "./config/review.js";
import { projectPayoff } from "./services/reports/reports.service.js";
import { phoneConfig, startPhoneBridge } from "./services/integrations/phone.service.js";
import { buildRequest, imageType, saveUpload, saveZipFolder, searchFiles, UPLOADS_DIR, type Attachment, type RequestContent } from "./services/run/attachments.service.js";
import { loadNotes, saveNote, removeNote, patchNote } from "./stores/notes.store.js";
import { noteName, parseTicket, ticketRequest } from "./services/projects/ticket.service.js";
import { advanceTicket, createTicket, createTickets, draftTickets, getTicket, loadTickets, MAE_KEY, MAE_NOTE, maeTicketMarkdown, removeTicket, updateTicket } from "./services/projects/tickets.service.js";
import { passIdea, suggestIdeas } from "./services/projects/ideas.service.js";
import { loadLinks, addLink, removeLink } from "./services/projects/links.service.js";
import { githubStatus, switchGithub } from "./services/integrations/github.service.js";
import { listening, moveChoices, moveOut, startHandOvers } from "./services/outposts/handover.service.js";
import { history, conversationEvents, addProject, updateProject, renameProject, removeProject, orderProjects, renameConversation, moveConversation, removeConversation, fileConversation, projectOf, getProject, searchConversations, forkConversation, historyVersion, GENERAL } from "./services/projects/conversations.service.js";
import { projectPage, setProjectNotes, setProjectBrief, surveyRequest } from "./services/projects/projects.service.js";
import { titleConversation } from "./services/run/titles.service.js";
import { afterRun, forgetLine, pinLine, memoryOverview, proposals, proposeMerge, proposeTidy, settleProposal } from "./services/memory/keeping.service.js";
import { memoryGraph, memoryWhy } from "./services/memory/memgraph.service.js";
import { logKept, writeAbout } from "./stores/memlog.store.js";
import { anthropicKeyState, setAnthropicKey, approveProvider, connectProvider, disconnectProvider, providersState } from "./providers/providers.provider.js";
import { connectVoice, disconnectVoice, listVoices, setVoice, speak, voiceState } from "./services/integrations/voice.service.js";
import { writeModelGuide } from "./services/routing/modelguide.service.js";
import { isAutoChoice, POLICY } from "./services/routing/routing.service.js";
import { routingReport } from "./services/routing/autoroute.service.js";
import { chroniclePage, chronicleRequest, saveChronicle, weekFacts, weekOf } from "./services/reports/reports.service.js";
import { giveFeedback, feedbackFor, unratedList, unratedRuns } from "./services/memory/feedback.service.js";
import { logError } from "./stores/errlog.store.js";
import { noteFollowup, recordSignal, sendsFindingsBack, signalText } from "./stores/signals.store.js";
import { promoteRun } from "./services/reports/promote.service.js";
import { weekReport } from "./services/reports/weekly.service.js";
import { listTerminals, openTerminal, streamTerminal, writeTerminal, resizeTerminal, closeTerminal, lockTerminal } from "./services/outposts/term.service.js";
import { CALLBACK_PATH as GCAL_CALLBACK, CalendarError, calendarStatus, finishCalendarLink, pickWeekCalendars, redirectFor, startCalendarLink, unlinkCalendar, weekCalendarChoices, weekEvents } from "./services/integrations/gcal.service.js";
import { connectJira, disconnectJira, findIssues, JIRA_KEY, JIRA_NOTE, JiraError, jiraStatus, pulledTickets, readIssue, saveJiraFilter, ticketDetail, writeBack, writeBackSettings, saveWriteBack } from "./services/integrations/jira.service.js";
import { runFinished } from "./services/integrations/jiramoments.service.js";
import { SlackSetupError, saveSlack, slackStatus, startSlackGateway, stopSlackGateway } from "./services/integrations/slack.service.js";
import { gatewayHost } from "./services/integrations/gateway-host.service.js";
import { CAMP_FILES, campFile, explorerRoot, listFolder, previewFile, imageFile, changedFiles, findFiles, fileDiff } from "./services/projects/explorer.service.js";
import { pickFolder } from "./services/projects/picker.service.js";
import { uiPage, uiAsset, uiCsp, uiNotBuilt, splashPage, SPLASH_CSP, ASSET_CACHE, isAppPath } from "./services/outposts/ui-files.service.js";
import { OUTPOST, describeOutpost, renameOutpost, withOutpost } from "./config/outpost.js";
import { chartAddress } from "./services/outposts/hub.service.js";
import { SIGN_IN_LINK_ENV, printsSignInLink } from "./services/outposts/signin-print.service.js";
import { isMae, sh, watcherStatus } from "./services/jobs/watcher.service.js";
import { startReleaseNotes } from "./services/outposts/releases.service.js";

// CAMP_PORT wins; else the port this outpost was given (camp/outpost.json); else 4747.
const PORT = Number(process.env.CAMP_PORT ?? OUTPOST.port);
// The page's key. It's kept in camp/.token (yours alone to read, and off limits to the crew's
// tools) and used again on the next start, so a tab you left open carries on after the camp
// restarts instead of being locked out. Start with CAMP_NEW_TOKEN=1 (or delete the file) for a new one.
const TOKEN_PATH = "camp/.token";
function campToken(): string {
  if (process.env.CAMP_NEW_TOKEN !== "1") {
    try {
      const kept = readFileSync(TOKEN_PATH, "utf8").trim();
      if (/^[0-9a-f]{48}$/.test(kept)) return kept;
    } catch { /* none yet */ }
  }
  const fresh = randomBytes(24).toString("hex");
  try { writeAtomic(TOKEN_PATH, fresh + "\n", { mode: 0o600 }); } catch { /* it still works for this launch */ }
  return fresh;
}
const TOKEN = campToken();

// ---------- Signing in ----------
// The link the camp prints carries a sign-in code, not the key: good once, for one browser. The
// page trades it for the key (POST /api/login) and keeps the key in that browser's own storage
// for this address and port, which no other site or local server can read. So nothing lasting
// ends up in the browser's history, the address bar, or a bookmark, and after the first time
// http://localhost:<port>/ opens by itself. (A cookie would have been simpler, but browsers send
// a cookie to every port on a host: any other local server you opened would be handed it.)
// Who can reach it: this machine only, or (CAMP_LAN=1) your other machines at home too. See access.service.ts.
const ACCESS = accessFrom(process.env, hostname(), networkInterfaces());
const signInCodes = new Map<string, number>(); // code → when it lapses (Infinity: when it's used, or the camp stops)
// lasts: how long the code is good for, in minutes. The ones the camp's own terminal prints keep
// until used; one made from the page, for another device, lapses after ten minutes.
function newSignInCode(lasts = Infinity): string {
  const code = randomBytes(16).toString("hex");
  signInCodes.set(code, lasts === Infinity ? Infinity : Date.now() + lasts * 60_000);
  if (signInCodes.size > 20) signInCodes.delete(signInCodes.keys().next().value!); // the oldest unused ones lapse
  return code;
}
const takeSignInCode = (code: string) => { const until = signInCodes.get(code); signInCodes.delete(code); return until !== undefined && Date.now() < until; };
const linkAt = (origin: string, code: string) => `${origin}#k=${code}`;
const HERE = `http://localhost:${PORT}/`;
// The address to use from another machine (LAN mode): the first name this machine goes by.
const fromElsewhere = () => (ACCESS.names.length ? addressOf(ACCESS.names[0], PORT) : null);
// The code goes in what this prints only for a terminal or the star chart (signin-print.service.ts): in a
// log file it would sit in plain text. The mark is this process's alone, not its children's.
const PRINT_CODES = printsSignInLink();
delete process.env[SIGN_IN_LINK_ENV];
const linkCommand = () => `npm run outpost -- link${isMae(process.cwd()) ? "" : ` ${sh(OUTPOST.name)}`}`;
// One code, good once, as a link for this machine and (in LAN mode) for another.
function newSignInLink(): string {
  const code = newSignInCode();
  return linkAt(HERE, code) + (fromElsewhere() ? `\n   From another machine: ${linkAt(fromElsewhere()!, code)}` : "");
}
const STYLE_NONCE = randomBytes(18).toString("base64url"); // for the terminal pane's style rules (see ui-files.service.ts)
const BOOT_ID = randomBytes(6).toString("hex");
const MAX_BODY = 1_000_000;
const MAX_UPLOAD_BODY = 36_000_000; // one file per request: ~25 MB once base64-encoded
const MAX_PAGE_ERROR_BODY = 32_000;  // the page reporting an error of its own: a message and a stack, nothing more
const PAGE_ERRORS_A_MINUTE = 20;     // more than that in a minute is one fault repeating: the rest are dropped
let pageErrors = { since: 0, count: 0 };
const BUFFER_SIZE = 800;
const TICK_MS = 30_000;
const STREAM_BACKLOG_MAX = 8_000_000;

attachConsole(() => ({ lead: CREW.quartermaster.name, back: word("back"), say })); // the terminal still shows everything

// ---------- Event buffer + live streams ----------
// The feed is saved to camp/feed.jsonl and reloaded here, so it survives a restart.
const buffer: CampEvent[] = loadFeed(BUFFER_SIZE);
continueSeqFrom(buffer.reduce((m, e) => Math.max(m, e.seq), 0));
const streams = new Set<http.ServerResponse>();
onEvent((e) => {
  // Live streaming text goes out as it happens but isn't replayed (the final "text" event is).
  if (e.type !== "text_delta") {
    buffer.push(e);
    if (buffer.length > BUFFER_SIZE) buffer.shift();
  }
  if (keepInFeed(e)) saveToFeed(e);
  const line = `data: ${JSON.stringify(e)}\n\n`;
  for (const res of streams) {
    // A tab that has stopped reading (asleep, or stalled) would otherwise have every event held
    // in memory for it. Past a few megabytes it's dropped: the page reconnects and is replayed the feed.
    if (res.writableLength > STREAM_BACKLOG_MAX) { streams.delete(res); res.destroy(); continue; }
    res.write(line);
  }
});

// ---------- Approvals answered from the browser ----------
// Each remembers its expedition, so stopping one expedition only declines its own questions.
const pendingAsks = new Map<string, { q: Question; resolve: (answer: string) => void; expeditionId?: string }>();
setAsker((q) => new Promise((resolve) => pendingAsks.set(q.id, { q, resolve, expeditionId: currentExpeditionId() })));

// Plans held for later that have been started this time the camp is up (a run records it as it starts,
// and this covers one still waiting in the queue), so a second click doesn't start one twice.
const startedPlans = new Set<string>();

// ---------- Several expeditions at once; past the limit, work waits its turn ----------
// Each piece of work has its own expedition id and stop signal, so its events, approvals, and
// Stop button stay its own. The limit (settings "parallel", default 3) keeps a subscription's
// usage limits (or API spend) from draining all at once.
// steering: what you say to it while it runs (the Steer box on its card) reaches the agents working in it.
// task: the request's opening words, for the page's list of what's running and waiting.
// after: a chained request, held until that run has finished. held: the run it waited on didn't
// finish cleanly (how it ended), so it stays put until you start it anyway or take it off.
// said: a message's words in full, and retext: change them while it waits (null if they can't be).
type Work = { id: string; label: string; run: (signal: AbortSignal, id: string, steering: Steering) => Promise<unknown>; controller?: AbortController; steering: Steering;
  task?: string; after?: string; held?: string; said?: string; retext?: (said: string) => string | null;
  thread?: string; // the conversation it's a turn of, when it's one a goal could be set on (goals.service.ts)
  request?: SentRequest }; // a message sent from the page, as asked: what's kept on disk to start it after a restart
const queue: Work[] = [];
const running = new Map<string, Work>();

// The queue is kept on disk (queuefile.store.ts), with the runs that are going, so a restart loses
// nothing that was waiting. Written on every change: not before what was kept has been brought
// back (restoreQueue), and not once the camp is closing, when what's left is what the next start picks up.
let queueKept = false;
const keptAs = (w: Work): SavedWork => ({ id: w.id, label: w.label, ...(w.task ? { task: w.task } : {}), ...(w.after ? { after: w.after } : {}),
  ...(w.held ? { held: w.held } : {}), ...(w.thread ? { thread: w.thread } : {}), ...(w.request ? { request: w.request } : {}) });
function keepQueue() {
  if (!queueKept) return;
  try { saveQueue({ queued: queue.map(keptAs), running: [...running.values()].map(keptAs) }); }
  catch (e: any) { console.error(`💥 saving the queue: ${e?.message ?? e}`); }
}

// Something failed where nobody is waiting for an answer (a timer, a poll, work off the queue):
// said in the terminal as before, and put on file so it's still there tomorrow (errlog.store.ts).
function failed(what: string, e: any, extra: Record<string, unknown> = {}) {
  console.error(`💥 ${what}: ${e?.message ?? e}`);
  logError("server", e, { what, ...extra });
}

// When each run ended (since this start): a conversation's record keeps when a run began, not
// when it finished, and a follow-up signal says how long after the answer you wrote back.
const endedAt = new Map<string, number>();
function noteEnded(id: string) {
  endedAt.set(id, Date.now());
  if (endedAt.size > 500) endedAt.delete(endedAt.keys().next().value!); // the oldest: long past being followed up
}
// The same for a run from before this start, as near as the quest log says: its last piece of work, and how long that took.
function endOf(id: string): number | undefined {
  const known = endedAt.get(id);
  if (known) return known;
  let end = 0;
  for (const q of allQuests()) if (q.expedition === id) end = Math.max(end, Date.parse(q.time) + (q.seconds || 0) * 1000 || 0);
  return end || undefined;
}
// The run a signal recorded here is about (signals.store.ts): its conversation and project and, where
// its label says, who it was with.
const aboutWork = (w: Work) => ({
  expedition: w.id,
  ...(w.thread ? { thread: w.thread, project: projectOf(w.thread).id } : {}),
  ...(w.label === "expedition" ? { agent: "quartermaster" } : w.label === "chat" ? { agent: CHAT } : w.label.startsWith("@") ? { agent: w.label.slice(1) } : {}),
});

// A ticket (Jira's or Mae's) attached to the message being written: saved as a file in that
// message's uploads, so it's read like any other attachment and stays as it was when attached.
const attachTicket = (key: string, text: string, batch: unknown) =>
  ({ ...saveUpload({ name: `${key}.md`, data: Buffer.from(text).toString("base64"), batch: batch as string | undefined }), key });

function enqueue(work: Omit<Work, "id" | "steering">): Work {
  const w = { ...work, id: randomUUID(), steering: newSteering() };
  queue.push(w);
  drain();
  return w;
}

// While your plan's usage limit is used up, nothing new starts; the queue picks up at the reset.
// The same while everything is paused (camp/PAUSE, pause.store.ts): what's queued, chained or sent
// meanwhile waits here, what's running runs on, and it all starts when you resume.
let resumeTimer: NodeJS.Timeout | null = null;
function drain() {
  const paused = pausedUntil();
  if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = null; }
  if (paused) {
    resumeTimer = setTimeout(drain, Math.min(paused - Date.now() + 1000, 2_000_000_000));
    resumeTimer.unref();
  }
  while (!paused && !isPaused() && running.size < parallelLimit()) {
    const at = queue.findIndex(ready);
    if (at < 0) break;
    const w = queue.splice(at, 1)[0];
    w.controller = new AbortController();
    running.set(w.id, w);
    w.run(w.controller.signal, w.id, w.steering)
      .then((r) => (w.thread ? goalAfter(w, r) : undefined))
      .catch((err: any) => failed(w.label, err, { expedition: w.id }))
      .finally(() => {
        running.delete(w.id);
        noteEnded(w.id);
        emit({ type: "changed", what: "queue" });
        drain();
      });
  }
  keepQueue();
  emit({ type: "changed", what: "queue" });
}

// A chained request waits for the run it follows (chains.service.ts).
const inFlight = (id: string) => running.has(id) || queue.some((q) => q.id === id);
const ready = (w: Work) => chainReady(w, inFlight);

// A message sent from the page, as a piece of work, made from what was asked: so it starts the
// same way whether it was sent just now or brought back from camp/queue.json after a restart.
// built: what it says, as read when it was sent; left out, it's read when it starts.
function sentWork(r: SentRequest, built?: { content: RequestContent; attached: Attachment[] }): Omit<Work, "id" | "steering"> {
  const words = (said: string) => (r.named ? said.match(/^@\w+\s+([\s\S]+)$/)?.[1] ?? "Take a look at what I attached." : said);
  const request = () => (built ??= buildRequest(words(r.text), r.attachments));
  const where = r.where;
  // Worked out when it starts, not now: a chained request follows what its predecessor ended up doing.
  const chained = () => {
    if (!r.after) return { workspaces: r.workspaces, links: where.links, extraSystem: undefined as string | undefined };
    const before = allTurns().find((t) => t.expedition === r.after);
    const named = new Set(loadLinks().map((l) => l.name));
    return {
      workspaces: r.workspaces ?? (r.replyTo ? undefined : before?.workspaces),
      links: [...new Set([...where.links, ...(before?.links ?? []), ...Object.keys(before?.workspaces ?? {})])].filter((l) => named.has(l) && !(where.without ?? []).includes(l)),
      extraSystem: chainNote(before, !!r.inThread && before?.thread === r.inThread),
    };
  };
  // While it waits its turn, what you wrote can be changed (the status stack's Edit). Who it's
  // for and what's attached stay as they were; a goal it set is reworded with it.
  const retext = r.editable ? (said: string) => {
    const to = said.match(/^@(\w+)\s+([\s\S]+)$/);
    if (r.named ? to?.[1].toLowerCase() !== r.named.toLowerCase() : to && findCrew(to[1])) return "It stays with whoever it was for. To send it to someone else, take it off and send a new one.";
    r.text = said;
    built = { content: buildRequest(words(said), r.attachments).content, attached: request().attached };
    const goal = r.goal && goalFor(r.goal.thread);
    if (r.goal && goal?.set === r.goal.set) r.goal = { thread: r.goal.thread, set: setGoal(r.goal.thread, r.named ? said.replace(/^@\w+\s+/, "") : said, goal.maxRounds).set };
    return null;
  } : undefined;
  const task = (r.named ? r.text.match(/^@\w+\s+([\s\S]+)$/)?.[1] ?? r.text : r.text).replace(/\s+/g, " ").slice(0, 90);
  const base = { task, after: r.after, said: r.text, retext, request: r };
  if (r.kind === "chat") return { ...base, label: "chat", run: async (signal, id, steering) => {
    const c = chained();
    const res = await runChat(request().content, { attached: request().attached, signal, id, replyTo: r.replyTo, steering, stillRunning: inFlight, links: c.links, without: where.without, model: where.model, extraSystem: c.extraSystem });
    if (r.isNew) void titleConversation(id, r.text, res.text);
    return res;
  } };
  if (r.kind === "direct") return { ...base, label: `@${r.to}`, run: async (signal, id, steering) => {
    const c = chained();
    const res = await runDirect(r.to!, request().content, "direct", request().attached, signal, id, r.replyTo, { workspaces: c.workspaces, steering, stillRunning: inFlight, ...where, links: c.links, extraSystem: c.extraSystem, aside: !!r.aside });
    if (r.isNew && res) void titleConversation(id, r.text, res.text);
    if (res && !r.aside) void afterRun({ run: id, who: r.to!, project: where.project, task: r.text, reply: res.text });
    if (res && !r.aside) void runFinished(id, res.status).catch(() => { /* the ticket goes without */ });
    return res;
  } };
  return { ...base, label: "expedition", run: async (signal, id, steering) => {
    const c = chained();
    // review: have this run's changes reviewed before it reports, whatever the project and camp are set to.
    const res = await runExpedition(request().content, { attached: request().attached, signal, id, replyTo: r.replyTo, workspaces: c.workspaces, steering, stillRunning: inFlight, ...where, links: c.links, extraSystem: c.extraSystem,
      ...(typeof r.review === "boolean" ? { review: r.review } : {}), ...(r.plan ? { approvedPlan: r.plan } : {}) });
    if (r.isNew) void titleConversation(id, r.text, res.text);
    void afterRun({ run: id, who: "quartermaster", project: where.project, task: r.text, reply: res.text });
    void runFinished(id, res.status).catch(() => { /* the ticket goes without */ });
    return res;
  } };
}

// What was waiting when the camp last went down goes back on the queue, as it was: the same ids,
// the same order, what was attached. What waited behind a run the restart cut off is held until
// that run is resumed (or you start it anyway); the rest carries on by itself (queuefile.store.ts).
function restoreQueue() {
  if (closing) return;
  const saved = loadQueue();
  queueKept = true;
  if (!saved.queued.length && !saved.running.length) return keepQueue();
  const turns = new Map(allTurns().map((t) => [t.expedition, t.status]));
  const began = (id: string) => turns.has(id) || buffer.some((e) => e.type === "expedition_start" && e.id === id);
  const plan = planRestore(saved, { began, endedAs: (id) => turns.get(id) });
  for (const s of plan.queue) {
    const w: Work = { ...sentWork(s.request!), id: s.id, label: s.label, steering: newSteering(), after: s.after, held: s.held, thread: s.thread };
    if (s.task) w.task = s.task;
    if (s.request!.plan) startedPlans.add(s.request!.plan.ask); // a plan already on its way isn't started a second time
    queue.push(w);
  }
  if (plan.queue.length) console.log(`   ${plan.queue.length} waiting request${plan.queue.length === 1 ? " is" : "s are"} back in the queue from before the restart.`);
  for (const d of plan.dropped) if (!d.request) console.log(`   Not brought back after the restart: ${d.task || d.label} (it starts again by its own means, or you can ask for it again).`);
  drain();
}

// Stop one expedition (or, with no id, everything running): cancel its calls and answer the
// approvals it's waiting on with "no". A queued one is simply taken off the queue.
function stopWork(id?: string): string[] {
  const stopped: string[] = [];
  const waiting = id ? queue.findIndex((w) => w.id === id) : -1;
  if (waiting >= 0) {
    const [w] = queue.splice(waiting, 1);
    unchain(queue, w); // what was queued behind it keeps waiting for what it waited for
    stopped.push(w.label);
    // Its goal has nothing left to carry it on: one whose conversation never started goes with
    // it, and any other ends here, to be taken up again when you say.
    if (w.thread && goalFor(w.thread)?.status === "active" && !threadBusy(w.thread)) {
      if (allTurns().some((t) => t.thread === w.thread)) stopGoal(w.thread, runEndsGoal("stopped")!);
      else clearGoal(w.thread);
    }
  }
  for (const w of running.values()) {
    if (id && w.id !== id) continue;
    if (!w.controller || w.controller.signal.aborted) continue;
    w.controller.abort();
    stopped.push(w.label);
    for (const [askId, p] of pendingAsks) {
      if (p.expeditionId !== w.id) continue;
      pendingAsks.delete(askId);
      p.resolve("n");
    }
  }
  if (stopped.length) { keepQueue(); emit({ type: "changed", what: "queue" }); }
  return stopped;
}

function queuedJob(name: string) {
  return [...running.values(), ...queue].some((w) => w.label === `job:${name}`);
}

// Every tick. Each due job is claimed before it's queued (claimJob stamps its last run, which
// moves its next run on), so whatever happens between here and the run starting, the same slot is
// never queued twice: not by the next tick, not by a watcher, not after a crash and restart.
let wasPaused = isPaused();
setInterval(() => {
  try {
    // camp/PAUSE can come and go by hand: the page hears of it, and a pause lifted starts the queue again.
    if (isPaused() !== wasPaused) {
      wasPaused = !wasPaused;
      emit({ type: "changed", what: "pause" });
      if (!wasPaused) afterResume();
    }
    if (!claimScheduler("ui")) return; // `npm run watch` already has the jobs
    for (const due of dueJobs()) {
      if (queuedJob(due.name)) continue;
      const job = claimJob(due.name);
      if (job) enqueue({ label: `job:${job.name}`, run: (signal, id) => runJob(job, signal, id, { claimed: true }) });
    }
  } catch (e: any) {
    failed("scheduled jobs", e); // a timer has nobody to catch for it: one bad tick mustn't end the camp
  }
}, TICK_MS);

// Uploads nothing uses any more are deleted once they're as old as you said (Settings → General),
// a little after start-up and then once a day. Never, unless you set a number of days.
function tidyUploads() {
  const days = uploadKeepDays();
  if (!days) return;
  try {
    const gone = pruneUploads(days);
    if (gone.batches) console.log(`🧹 Cleared ${gone.files} upload${gone.files === 1 ? "" : "s"} nothing uses any more (older than ${days} days).`);
  } catch (e: any) { failed("clearing uploads", e); }
}
setTimeout(tidyUploads, 60_000).unref();
setInterval(tidyUploads, 24 * 3_600_000).unref();

// The feed file is trimmed at start-up; a camp that stays up for weeks checks now and then too.
setInterval(() => { trimFeed(); }, 6 * 3_600_000).unref();

// Conversations moved here from another outpost on this machine are taken in now and on a slow poll (handover.service.ts).
startHandOvers();

// ---------- Triggers: work that starts when an issue or ticket arrives (triggers.service.ts) ----------
// Each new item starts an ordinary expedition, filed under the trigger's project, whose plan
// waits for your OK like any other.
async function startFromTrigger(t: Trigger, item: TriggerItem) {
  const brief = await briefFor(t, item);
  if (t.kind === "github-pr" && item.pr) return startFromPull(t, item, brief);
  const project = projectOf(undefined, t.project);
  let workspaces: Awaited<ReturnType<typeof prepareWorkspaces>> | undefined;
  if (t.worktree) {
    const repos = new Set((await linkedRepos()).filter((r) => r.access === "write").map((r) => r.link));
    const wanted = t.link ? [t.link] : project.links ?? [];
    const chosen = Object.fromEntries(wanted.filter((l) => repos.has(l)).map((l) => [l, { mode: "new" as const, branch: `camp/${t.kind === "jira" ? item.id.toLowerCase() : `issue-${item.id.slice(1)}`}` }]));
    try { if (Object.keys(chosen).length) workspaces = await prepareWorkspaces(chosen, item.title, randomUUID()); }
    catch (e: any) { failed(`trigger ${t.name}`, e); }
  }
  const links = [...new Set([...(t.link ? [t.link] : []), ...Object.keys(workspaces ?? {})])];
  const shown = `${t.kind === "jira" ? item.id : `Issue ${item.id}`}: ${item.title}`;
  const stillRunning = (id: string) => running.has(id) || queue.some((q) => q.id === id);
  const w = enqueue({ label: `trigger:${t.name}`, task: shown.slice(0, 90), run: async (signal, id, steering) => {
    const r = await runExpedition(brief, { signal, id, steering, stillRunning, displayTask: shown, workspaces, project: project.id, links, by: `trigger:${t.name}`,
      ...(item.jira ? { jira: item.jira } : {}) });
    void titleConversation(id, shown, r.text);
    return r;
  } });
  fileConversation(w.id, project.id);
}

// Something new on one of your pull requests (pulls.service.ts). Feedback carries on the conversation
// that did the work, so the crew has what was done and why in front of it; with no such
// conversation it starts one. New commits to describe go to the Scribe, who steps into that
// conversation for the one turn. Either way what happens next waits for you: a plan to approve,
// or the exact new description on a card.
function startFromPull(t: Trigger, item: TriggerItem, brief: string, by = `trigger:${t.name}`) {
  const pr = item.pr!;
  const stillRunning = (id: string) => running.has(id) || queue.some((q) => q.id === id);
  const found = threadFor(pr.continues, stillRunning);
  // The Quartermaster's conversations are carried on; someone else's (a chat with one crew member) is left as it is.
  const thread = found && (pr.describe || !found.direct) && found.agent !== CHAT ? found : null;
  const replyTo = thread ? pr.continues : undefined;
  const project = projectOf(thread?.thread, t.project);
  const links = [...new Set([...(thread?.links ?? []), ...(t.link ? [t.link] : [])])];
  const shown = `Pull request #${pr.number}: ${pr.describe ? "new commits to describe" : "new feedback"} (${item.title})`;
  const w = pr.describe
    ? enqueue({ label: by, task: shown.slice(0, 90), run: async (signal, id, steering) => {
        const r = await runDirect("scribe", brief, "direct", undefined, signal, id, replyTo, { steering, stillRunning, project: project.id, links, by, aside: !!thread && thread.agent !== "scribe" });
        if (!replyTo && r) void titleConversation(id, shown, r.text);
        return r;
      } })
    : enqueue({ label: by, task: shown.slice(0, 90), run: async (signal, id, steering) => {
        const r = await runExpedition(brief, { signal, id, steering, stillRunning, displayTask: shown, replyTo, project: project.id, links, by, ...(thread?.model ? { model: thread.model } : {}) });
        if (!replyTo) void titleConversation(id, shown, r.text);
        return r;
      } });
  if (!replyTo) fileConversation(w.id, project.id);
  return { id: w.id, thread: thread?.thread ?? w.id };
}

// ---------- A goal on a conversation (goals.service.ts) ----------
// When a run in a conversation with a goal ends, the judge is asked and, if there's more to do,
// the next round goes out as a reply in that conversation, through the same queue as a message of
// yours: so the parallel limit, the usage pause, the budget and Stop all apply to it as usual.
const threadBusy = (thread: string, but?: string) => [...running.values(), ...queue].some((x) => x.thread === thread && x.id !== but);
async function goalAfter(w: Work, r: unknown) {
  const result = r as { status?: unknown; text?: unknown } | null | undefined;
  if (!w.thread || !result || typeof result.status !== "string") return;
  await goalCheck(w.thread, { id: w.id, status: result.status, text: typeof result.text === "string" ? result.text : "" });
}
async function goalCheck(thread: string, run: { id: string; status: string; text: string }) {
  if (goalFor(thread)?.status !== "active") return;
  // You (or a chain) already have something on its way in this conversation: how that run ends decides.
  if (threadBusy(thread, run.id)) return;
  const turn = allTurns().find((t) => t.expedition === run.id);
  // A plan you approved to start later is yours to start: no round is sent past it.
  const next = await afterRound(thread, run, { project: projectOf(thread).id, paused: isPaused(), waiting: !!turn?.parked && !turn.parked.aside });
  const goal = goalFor(thread);
  const started = next && !threadBusy(thread, run.id) ? sendGoalRound(next, run.id) : null;
  if (goal?.lastReason && !goal.owed) {
    const text = started ? `Not there yet: ${goal.lastReason} Round ${goal.rounds} of ${goal.maxRounds} is starting.`
      : goal.status === "done" ? `Goal reached. ${goal.lastReason}`
      : goal.status === "blocked" ? `The goal needs you. ${goal.lastReason}`
      : goal.status === "stopped" ? `The goal stopped. ${goal.lastReason}` : "";
    if (text) emit({ type: "notice", who: "Goal", emoji: "🎯", depth: 0, text, expeditionId: started ?? run.id });
  }
}
// One more round: a reply in the conversation, to whoever it's with, saying keep going.
function sendGoalRound(goal: Goal, lastRun: string): string | null {
  const found = threadFor(lastRun, isRunning);
  if (!found) return null;
  const project = projectOf(found.thread).id;
  const brief = continuationPrompt(goal);
  const shown = `🎯 Goal, round ${goal.rounds} of ${goal.maxRounds}: ${goal.goal}`;
  const where = { project, links: found.links ?? [], ...(found.without?.length ? { without: found.without } : {}), ...(found.model ? { model: found.model } : {}) };
  const label = "goal", task = shown.replace(/\s+/g, " ").slice(0, 90);
  const w = found.agent === CHAT
    ? enqueue({ label, task, thread: found.thread, run: (signal, id, steering) =>
        runChat(brief, { signal, id, replyTo: lastRun, steering, stillRunning: isRunning, links: where.links, without: where.without, model: where.model }) })
    : found.direct
    ? enqueue({ label, task, thread: found.thread, run: async (signal, id, steering) => {
        const r = await runDirect(found.agent, brief, "direct", undefined, signal, id, lastRun, { steering, stillRunning: isRunning, ...where, by: "goal" });
        if (r) void afterRun({ run: id, who: found.agent, project, task: goal.goal, reply: r.text });
        if (r) void runFinished(id, r.status).catch(() => { /* the ticket goes without */ });
        return r;
      } })
    : enqueue({ label, task, thread: found.thread, run: async (signal, id, steering) => {
        const r = await runExpedition(brief, { signal, id, replyTo: lastRun, steering, stillRunning: isRunning, displayTask: shown, ...where, by: "goal" });
        void afterRun({ run: id, who: "quartermaster", project, task: goal.goal, reply: r.text });
        void runFinished(id, r.status).catch(() => { /* the ticket goes without */ });
        return r;
      } });
  return w.id;
}
// Start a round yourself: a goal set on a conversation that's standing still, or one taken up again.
function kickGoal(thread: string): boolean {
  if (threadBusy(thread)) return false;
  const last = allTurns().filter((t) => t.thread === thread && !t.aside).pop();
  const goal = last ? nextRound(thread) : null;
  return !!goal && !!sendGoalRound(goal, last!.expedition);
}
// The pause is lifted: the queue starts again, and runs that ended meanwhile get their verdict.
function afterResume() {
  drain();
  for (const g of loadGoals()) {
    if (g.status !== "active" || !g.owed) continue;
    const turn = allTurns().find((t) => t.expedition === g.owed);
    if (turn) void goalCheck(g.thread, { id: turn.expedition, status: turn.status, text: turn.reply }).catch((e) => failed("goal", e));
  }
}

// ---------- What the camp does unasked: the morning brief and the weekly retro ----------
// Both are worked out from the record (brief.service.ts, retro.ts). The brief calls no model; the retro
// makes one small call per project per week, and only proposes: you approve what's kept.
const isRunning = (id: string) => running.has(id) || queue.some((q) => q.id === id);
// A conversation with a run of it going or waiting (one it could be moved away from mid-flight, say).
const busyToMove = (thread: string, runs: string[]) => threadBusy(thread) || runs.some(isRunning);
const waitingOnYou = () => { try { return { memory: proposals().length, skills: pendingDetails().length }; } catch { return { memory: 0, skills: 0 }; } };
let retroing = false;
// A ticket's debrief (debrief.ts): one small call when it's done, which only proposes too.
let debriefing = false;
const debriefFailed = new Map<string, number>(); // one that couldn't be written is tried again in an hour, not every minute
const lessonsLine = (n: number) => (n ? ` ${n} ${n === 1 ? "lesson is" : "lessons are"} waiting for your say in Settings, Memory.` : "");
let nighting = false;
setInterval(() => {
  try {
    if (!isPaused() && briefDue()) void writeBrief({ running: isRunning, waiting: waitingOnYou(), announce: true }).catch((e) => failed("morning brief", e));
    if (!retroing && !pausedUntil() && !isPaused()) {
      const due = retrosDue();
      if (due.length) {
        retroing = true;
        void (async () => { for (const r of due) await runRetro(r.id, r.week).catch((e) => failed("retro", e)); })().finally(() => { retroing = false; });
      }
    }
    if (!debriefing && !pausedUntil() && !isPaused()) {
      const due = debriefsDue().filter((key) => Date.now() - (debriefFailed.get(key) ?? 0) > 3_600_000);
      if (due.length) {
        debriefing = true;
        void (async () => {
          for (const key of due) {
            try {
              const d = await runDebrief(key);
              emit({ type: "notice", who: "Tickets", emoji: "🎫", depth: 0, text: `${key} is debriefed: how the ${word("crew")} did on it is on the ticket.${lessonsLine(d.proposed.length)}` });
            } catch (e: any) { debriefFailed.set(key, Date.now()); failed(`debrief ${key}`, e); }
          }
        })().finally(() => { debriefing = false; });
      }
    }
    // The skills curator (curator.service.ts): a look over the crew's own skills when the camp is idle and
    // the last look is old enough. It archives, never deletes, and says what it moved.
    if (!pausedUntil()) {
      const pass = curatorTick(Date.now(), { busy: running.size > 0 || queue.length > 0 || retroing || debriefing || nighting, asked: lastAsked(), idleFor: IDLE_FOR });
      if (pass?.archived.length) toInbox(`Skills archived (${date(pass.at)})`,
        `Nobody had used ${pass.archived.length === 1 ? "this skill" : "these skills"} in a while, so ${pass.archived.length === 1 ? "it's" : "they're"} in the archive now (skills/_archive). Nothing was deleted: restore from Settings → Skills.\n\n${pass.archived.map((k) => `- ${k}`).join("\n")}`);
    }
    // The night shift (nightshift.service.ts): off unless switched on, and only when nothing else is going on.
    if (!nighting && !isPaused() && nightDue(new Date(), { busy: running.size > 0 || queue.length > 0 || retroing || debriefing })) {
      nighting = true;
      void runNight().catch((e) => failed("night shift", e)).finally(() => { nighting = false; });
    }
  } catch (e: any) {
    failed("brief and retro", e);
  }
}, 60_000).unref();
// Your pull requests are read again every ten minutes while the watch is on (the same switch as prs.ts).
setInterval(() => { if (prWatchOn()) void freshPulls(9 * 60_000).catch(() => { /* next time */ }); }, 10 * 60_000).unref();
setTimeout(() => { if (prWatchOn()) void freshPulls(9 * 60_000).catch(() => {}); }, 25_000).unref();

// What to call you on the entry page: the first name git commits under here, if it has one.
let yourName = "";
void tryGit(process.cwd(), ["config", "user.name"]).then((n) => { yourName = n.trim().split(/\s+/)[0] ?? ""; });

// The entry page: today's brief (or the latest there is), the scoreboard, what the camp could
// take over, and each project's latest retro. project: one project's numbers only.
function homePage(project?: string) {
  const days = briefDays();
  const board = scoreboard({ project });
  const retros: (Retro & { project: string; name: string })[] = [];
  for (const p of history().projects) {
    if (p.id === GENERAL) continue;
    const latest = [board.weeks.at(-1)?.week, board.weeks.at(-2)?.week].flatMap((w) => (w ? [readRetro(p.id, w)] : [])).find(Boolean);
    if (latest) retros.push({ ...latest, project: p.id, name: p.name });
  }
  const known = knownPulls();
  // held: plans approved to start later, waiting for you (read live, not from the morning's brief).
  const held = heldPlans().filter((h) => !project || h.project === project);
  return { name: yourName, today: dayOf(new Date()), brief: days.length ? readBrief(days[0]) : null, days, board, offers: offers(board), retros, drive: drive(), held,
    pulls: { fetched: known.fetched, count: known.pulls.filter((p) => p.state === "OPEN").length, ...(known.error ? { error: known.error } : {}) },
    ...nightPage() }; // night: what the night shift left that you haven't seen; lastNight: a line on the latest one
}
export type HomePage = ReturnType<typeof homePage>;
let polling = false;
async function pollTriggers() {
  if (polling || pausedUntil() || isPaused()) return;
  polling = true;
  try {
    for (const t of loadTriggers().filter((x) => x.enabled)) {
      for (const item of await pollTrigger(t)) await startFromTrigger(t, item).catch((e) => failed(`trigger ${t.name}`, e));
    }
  } finally { polling = false; }
}
setInterval(() => void pollTriggers(), POLL_MS).unref();
setTimeout(() => void pollTriggers(), 15_000).unref();

// ---------- State for the panels ----------
// Spending from the quest log: every API call is logged once (the Quartermaster's own calls,
// and each quest's), so summing entries doesn't double count.
function spending(all: ReturnType<typeof recentQuests>) {
  const now = Date.now();
  const day = new Date(); day.setHours(0, 0, 0, 0);
  let today = 0, week = 0, total = 0;
  const byAgent: Record<string, number> = {}; // today's, by whose calls they were (Orbit's gauge on each planet)
  for (const q of all) {
    const c = questCost(q);
    total += c;
    const t = new Date(q.time).getTime();
    if (t >= day.getTime()) { today += c; if (q.character) { const who = currentName(q.character); byAgent[who] = (byAgent[who] ?? 0) + c; } }
    if (now - t < 7 * 86_400_000) week += c;
  }
  // Learning reviews (learning.service.ts) are logged apart from the runs they looked at, so they're added
  // here: the totals are everything spent, and `reviews` is how much of each was reviews.
  const reviews = { today: 0, week: 0, total: 0, count: 0 };
  for (const r of learningReviews()) {
    const c = r.costUsd, t = new Date(r.time).getTime();
    total += c; reviews.total += c; reviews.count++;
    if (t >= day.getTime()) { today += c; reviews.today += c; const who = CREW[r.agent as CrewId]?.name; if (who) byAgent[who] = (byAgent[who] ?? 0) + c; }
    if (now - t < 7 * 86_400_000) { week += c; reviews.week += c; }
  }
  return { today, week, total, byAgent, reviews };
}

// Skills a crew member can use: its own plus the shared ones.
function skillsFor(id: CrewId) {
  const out: { owner: string; name: string; description: string; always: boolean }[] = []; // always: its instructions are in every one of their prompts
  for (const owner of [id, "shared"]) {
    const dir = join("skills", owner);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const file = join(dir, name, "SKILL.md");
      if (!existsSync(file)) continue;
      const description = readFileSync(file, "utf8").match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";
      out.push({ owner, name, description, always: alwaysFor(owner, name).includes(id) });
    }
  }
  return out;
}

// Every approved skill on disk, by owner (a crew member, or "shared").
function installedSkills() {
  const out: ({ owner: string; name: string; description: string; path: string; commands: string[]; alwaysFor: string[] } & ReturnType<ReturnType<typeof standings>>)[] = [];
  if (!existsSync("skills")) return out;
  const standingOf = standings(); // how much each is used, and where the curator has it (curator.service.ts)
  for (const owner of readdirSync("skills")) {
    const dir = join("skills", owner);
    if (!existsSync(dir) || owner.startsWith(".") || owner.startsWith("_")) continue; // (_pending and _archive aren't installed)
    for (const name of readdirSync(dir)) {
      const file = join(dir, name, "SKILL.md");
      if (!existsSync(file)) continue;
      const description = readFileSync(file, "utf8").match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";
      // commands: what you let this skill run without asking (an imported skill's scripts, or prefixes you gave it).
      out.push({ owner, name, description, path: file, commands: (skillCommands()[`${owner}/${name}`] ?? []).map((c) => c.prefix),
        alwaysFor: alwaysFor(owner, name), // the crew members who follow it always, not just when a task matches
        ...standingOf(owner, name) });
    }
  }
  return out;
}

async function agentDetail(id: CrewId) {
  const c = CREW[id];
  const spec = id === "quartermaster" ? quartermasterSpec() : ROSTER[id];
  const { model, effort } = resolveModel({ id, model: spec.model, effort: spec.effort });
  const runs = recentQuests(Number.MAX_SAFE_INTEGER).filter((q) => currentName(q.character) === c.name).reverse();
  const done = runs.filter((r) => r.status === "done").length;
  const costs = runs.map((r) => questCost(r));
  ensureWorkspace(id);
  const memoryFile = workspace(id).memory;
  const mcp = await mcpToolsFor(id);
  // Runs from before runs were linked to transcripts: find the session that ended during the run.
  const sessions = recentSessions(id, 2000);
  const linked = runs.map((r) => {
    if (r.session) return r;
    const start = new Date(r.time).getTime();
    const match = sessions.find((s) => {
      const end = new Date(s.time).getTime();
      return end >= start && end <= start + (r.seconds + 10) * 1000;
    });
    return match ? { ...r, session: match.file } : r;
  });
  return {
    id, name: c.name, emoji: c.emoji, role: c.role, personality: c.personality, handles: c.handles, notFor: c.notFor, aliases: c.aliases,
    model, effort: effort ?? "default", defaultModel: spec.model ?? DEFAULT_MODEL, defaultEffort: spec.effort ?? "default",
    overridden: !!(agentSettings(id).model || agentSettings(id).effort),
    xp: done * 10,
    stats: {
      runs: runs.length,
      done,
      successRate: runs.length ? Math.round((100 * done) / runs.length) : null,
      cost: costs.reduce((a, b) => a + b, 0),
      avgSeconds: runs.length ? Math.round(runs.reduce((s, r) => s + r.seconds, 0) / runs.length) : null,
      lastActive: runs[0]?.time ?? null,
    },
    runs: linked.slice(0, 100).map((r, i) => ({ ...r, cost: costs[i] })),
    sessions: recentSessions(id, 60),
    memory: existsSync(memoryFile) ? readFileSync(memoryFile, "utf8").replace(/^# .*\n+/, "") : "",
    outputs: listOutputs(id),
    tools: [...spec.tools, ...mcp].map((t) => ("name" in t.def ? t.def.name : "tool")),
    skills: skillsFor(id),
  };
}

// What /api/agent and /api/state send. The page imports these types (ui/src/types/camp.ts), so it is
// checked against what the server really returns.
export type AgentDetail = Awaited<ReturnType<typeof agentDetail>>;

// full: everything. Otherwise the records only Settings shows (every agent's memory, the quest
// log, the wiki, connectors, the inbox, installed skills) are left out: the page asks for those
// when Settings is open, and every other refresh stays light.
export type CampState = Awaited<ReturnType<typeof fullState>>;
// historySeen: the history stamp the page already has. A light refresh leaves history out when
// it's unchanged (it's most of the answer, and the sidebar needn't redraw).
// here: is the browser asking on the camp's own machine? Some settings are changed only there (see onlyHere).
async function state(full = true, historySeen?: string, here = true): Promise<CampState> {
  return fullState(full, historySeen, here);
}
async function fullState(full: boolean, historySeen: string | undefined, here: boolean) {
  const historyNow = historyVersion();
  const sameHistory = !full && historySeen === historyNow;
  const all = recentQuests(Number.MAX_SAFE_INTEGER);
  const none = <T,>(make: () => T): T => (full ? make() : (undefined as T)); // not sent: the page keeps what it had
  const xp: Record<string, number> = {};
  for (const q of all) if (q.status === "done") { const who = currentName(q.character); xp[who] = (xp[who] ?? 0) + 10; }
  return {
    bootId: BOOT_ID,
    here,
    characters: CREW_IDS.map((id) => {
      const c = CREW[id];
      const base = id === "quartermaster" ? QM_DEFAULTS : ROSTER[id];
      const { model, effort } = resolveModel({ id, model: base?.model, effort: base?.effort });
      const override = agentSettings(id);
      return {
        id, name: c.name, emoji: c.emoji, role: c.role, personality: c.personality,
        // A crew member you added: everything the dialog needs to show and edit them.
        custom: !!c.custom, color: c.color ?? null,
        ...(c.custom ? { handles: c.handles, notFor: c.notFor, persona: (ownOf(id) ?? c).persona ?? "", abilities: c.abilities ?? {}, aliases: (ownOf(id) ?? c).aliases,
          // Their own name and icon (what the dialog edits), and their names under theme packs.
          ownName: (ownOf(id) ?? c).name, ownEmoji: (ownOf(id) ?? c).emoji, matchTheme: !!ownOf(id)?.matchTheme, themed: ownOf(id)?.themed ?? {} } : {}),
        model, effort: effort ?? "default",
        maxTurns: resolveTurns({ id, maxTurns: base?.maxTurns }), defaultMaxTurns: base?.maxTurns ?? DEFAULT_TURNS,
        defaultModel: base?.model ?? DEFAULT_MODEL, defaultEffort: base?.effort ?? "default",
        overridden: !!(override.model || override.effort || override.maxTurns),
        helpers: id !== "quartermaster" && override.helpers === true, // may send helpers of its own while it works
      };
    }),
    // The theme pack that's on, and every pack there is: the page needs the others' names for the
    // six too, to know whose an old name in the history is.
    pack: activePack().id,
    packs: PACKS,
    // Packs of yours in camp/packs.json that didn't pass the check, and why (Settings says so), and
    // the names your packs used to give, by crew id: old history is still written with them.
    packsLeftOut: packsLeftOut(),
    packNamesBefore: RETIRED,
    // Other models you've connected (DeepSeek, Gemini, Groq, OpenAI, OpenRouter): which, and how many models each offers. Never a key.
    providers: none(() => providersState()),
    anthropic: anthropicKeyState(),
    // Reading aloud (voice.service.ts): whether ElevenLabs is connected, and which voice and model read. Never the key.
    voice: voiceState(),
    // What's remembered, line by line, and what's waiting for your say (keeping.service.ts).
    memory: none(() => memoryOverview()),
    memoryProposals: none(() => proposals()),
    memories: none(() => CREW_IDS.map((id) => ({ id, name: CREW[id].name, emoji: CREW[id].emoji, memory: readMemory(id), sessions: recentSessions(id, 1000).length }))),
    xp,
    running: [...running.values()].map((w) => ({ id: w.id, label: w.label, task: w.task ?? "" })),
    queued: queue.map((w) => ({ id: w.id, label: w.label, task: w.task ?? "", after: w.after ?? null, held: w.held ?? null, ...(w.retext ? { text: w.said ?? "" } : {}) })),
    parallel: parallelLimit(),
    sandbox: { on: shellSettings().sandbox === true, available: sandboxAvailable(), kind: sandboxKind() },
    // Everything the Settings page shows that isn't already above.
    settings: {
      approval: approvalLevel(),
      allow: shellSettings().allow ?? [],
      exact: shellSettings().exact ?? [],
      deny: shellSettings().deny ?? [],
      allowHosts: shellSettings().allowHosts ?? [],
      askAlways: shellSettings().ask ?? [],
      reviewer: shellSettings().reviewer === true,
      plainApprovals: shellSettings().explain === true,
      defaultAllow: DEFAULT_ALLOW,
      questsAtOnce: questLimit(),
      questsMax: QUESTS_MAX,
      parallelMax: PARALLEL_MAX,
      selfEdit: selfEditAllowed(),
      autoTitles: autoTitlesOn(),
      uploadKeepDays: uploadKeepDays(), // null: uploads are never deleted by themselves
      fixAttempts: fixAttempts(),
      fixAttemptsMax: FIX_ATTEMPTS_MAX,
      reviewChanges: reviewChangesOn(),
      prWatch: prWatchOn(),
      termActions: termActions(),
      memoryCare: memoryCare(),
      learning: learning(), // the learning review and the skills curator (Settings → Skills)
      smallModel: smallModel(),
      autoExclude: autoExcluded(), // models Auto never picks
      jiraWrite: writeBackSettings(),
      phone: { topic: phoneSettings().topic ?? "", server: phoneSettings().server ?? "", approve: phoneSettings().approve ?? null, on: !!phoneConfig() },
      runtimeLocked: process.env.CAMP_RUNTIME ?? null,
      outpost: OUTPOST.name, // this outpost's name ("Outpost Mae"); Settings, General renames it
      outpostDescription: OUTPOST.description ?? "", // what it's for, in the user's words; Settings, General edits it
      chart: chartAddress(process.env.CAMP_CHART), // the star chart that started this outpost, if one did: the header links back to it
      // Where it can be reached from: only here, or (LAN mode) your other machines, at these addresses.
      lan: ACCESS.lan ? ACCESS.names.map((n) => addressOf(n, PORT)) : null,
    },
    installedSkills: none(() => installedSkills()),
    archivedSkills: none(() => archivedSkills()), // skills the curator set aside (skills/_archive): kept, and one click to restore
    curator: none(() => lastPass()),               // its last look: when, and what it moved
    reviews: none(() => learningReviews().slice(-40).reverse()), // the latest learning reviews, for Usage
    limits: campRuntime() === "claude-code" ? planLimits().map((l) => ({ ...l, label: limitLabel(l.type) })) : [],
    credit: campRuntime() === "claude-code" ? creditState() : null, // extra usage: running on credit, and how much is left
    limitsMeasured: usageMeasuredAt() || null, // when the plan's own usage figures were last read
    pausedUntil: pausedUntil(),
    pauseMessage: pausedUntil() ? pauseMessage(pausedUntil()!) : null,
    jobsRunBy: schedulerOwner()?.owner ?? null, // "ui" (here), "watch" (a terminal or background watcher), or nobody yet
    phone: !!phoneConfig(),
    asks: [...pendingAsks.entries()].map(([id, { q }]) => ({ id, ...q })),
    paused: pauseState(), // everything is paused by you (camp/PAUSE): { since?, reason? }, or null
    goals: loadGoals(),
    // next: when it next comes due, worked out here so the page needn't know cron. scriptApproved: false means its script won't run until you approve it.
    jobs: loadJobs().map((j) => ({ ...j, next: j.enabled ? nextRunOf(j)?.toISOString() ?? null : null, ...(j.script ? { scriptApproved: scriptApproved(j) } : {}) })),
    triggers: loadTriggers().map(({ seen, ...t }) => ({ ...t, seen: seen?.length ?? 0 })),
    quests: none(() => all.slice(-80).reverse().map((q) => ({ ...q, cost: questCost(q) }))),
    spend: spending(all),
    budgetUsd: budgetUsd() ?? null,
    connectors: full ? await connectorStatus() : (undefined as unknown as Awaited<ReturnType<typeof connectorStatus>>),
    wiki: none(() => wikiPages()),
    skills: pendingDetails(),
    inboxCount: inboxUnread(), // for the badge in Settings' own menu: what you haven't marked as read
    unrated: unratedRuns(),    // runs from the last two weeks you haven't given a thumb, and the newest of them (feedback.service.ts)
    inbox: none(() => inboxEntries()),
    links: loadLinks(),
    history: sameHistory ? (undefined as unknown as ReturnType<typeof history>) : history(), // your conversations, filed under projects (the sidebar)
    historyVersion: historyNow,
    jira: jiraStatus(),   // whether your Jira account is linked, and as whom (never the token)
    slack: slackStatus(), // whether Slack is on, who may use it, and whether it's connected (never a token)
    gcal: calendarStatus(), // whether your Google Calendar is linked, as whom, and whether the crew may add events (never a token)
    // The pull requests of recent worktrees, as the camp last saw them (prs.ts). attention: there's something new to look at.
    prs: prStates().map((p) => ({ ...p, attention: needsYou(p) })),
    runtime: campRuntime(),
    login: campRuntime() === "claude-code" ? await claudeLogin() : null,
  };
}

// ---------- HTTP plumbing ----------
function send(res: http.ServerResponse, status: number, body: unknown, type = "application/json") {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  res.end(type === "application/json" ? JSON.stringify(body) : String(body));
}

async function readJson(req: http.IncomingMessage, limit = MAX_BODY): Promise<any> {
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

function hostOk(req: http.IncomingMessage) {
  return hostAllowed(req.headers.host, PORT, ACCESS);
}
// Did this request come from the camp's own machine? Asked of the connection; a proxy's headers
// (a Cloudflare Tunnel's, say) can only say no, since the tunnel itself connects from here.
const fromHere = (req: http.IncomingMessage) => isLocal(req.socket.remoteAddress) && !relayed(req.headers);
// Said in the pack's words (words.service.ts), so they're made when they're needed, never at import.
const noSuch = () => `No such ${word("crew")} member`;
// The mark on the terminal's own lines: the Guild's tent, or whoever leads under another pack.
const sign = () => (activePack().id === "guild" ? "🏕️" : CREW.quartermaster.emoji);
const notFromHere = () => `The terminal is a shell on the ${word("camp")}'s own machine, so it only opens in a browser on that machine. Everything else works from here.`;
// What lets the crew do more on this machine (a looser approval level or shell rule, editing the
// camp's own code, the Anthropic key) is changed on this machine only: a key that has left it,
// through a relay or the network, can't be used to widen what it reaches. From anywhere else those
// settings can still be read, and made stricter. what: the change refused; still: what can be done.
const onlyHere = (what: string, still: string) => `${what} only on the ${word("camp")}'s own machine: open Settings in a browser there. ${still}`;

// Is this the camp's key? Compared in constant time, so how long a wrong one takes says nothing
// about how much of it was right.
const KEY = Buffer.from(TOKEN);
function isKey(given: unknown): boolean {
  if (typeof given !== "string") return false;
  const g = Buffer.from(given);
  return g.length === KEY.length && timingSafeEqual(g, KEY);
}
// The key in the address (?t=) is for what a browser fetches by itself and can't put a header on:
// the two event streams and three kinds of image. Nothing else takes it there, so a key in a
// link never changes anything.
const KEY_IN_ADDRESS = new Set(["/events", "/api/term/stream", "/api/tree/raw", "/api/upload", "/api/agent/output"]);

const server = http.createServer(async (req, res) => {
  try {
    if (!hostOk(req)) return send(res, 403, { error: "Bad host" });
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    const authed = isKey(req.headers["x-camp-token"])
      || (req.method === "GET" && KEY_IN_ADDRESS.has(url.pathname) && isKey(url.searchParams.get("t")));

    // The page and its scripts and styles: the same built files for everyone, with nothing of the
    // camp in them, so they need no key. What the page then asks for does.
    // The same page at each of its own addresses (/c/<conversation>, /activity/jobs…: isAppPath).
    if (req.method === "GET" && (url.pathname === "/" || isAppPath(url.pathname))) {
      const page = uiPage(undefined, STYLE_NONCE);
      if (!page) return send(res, 503, uiNotBuilt(word("Hq")), "text/plain; charset=utf-8");
      res.setHeader("content-security-policy", uiCsp(STYLE_NONCE));
      return send(res, 200, page, "text/html; charset=utf-8");
    }
    if (req.method === "GET" && url.pathname.startsWith("/assets/")) {
      const asset = uiAsset(url.pathname, undefined, String(req.headers["accept-encoding"] ?? ""));
      if (!asset) return send(res, 404, { error: "Not found" });
      res.writeHead(200, {
        "content-type": asset.type, "cache-control": ASSET_CACHE, vary: "accept-encoding",
        ...(asset.encoding ? { "content-encoding": asset.encoding } : {}),
        "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
      });
      return res.end(asset.body);
    }
    // A sign-in code for the key: once. { code } → { token }.
    if (req.method === "POST" && url.pathname === "/api/login") {
      const code = String((await readJson(req)).code ?? "");
      if (!takeSignInCode(code)) return send(res, 401, { error: `That sign-in link has been used, has lapsed, or is from an earlier start. Press Enter in the ${word("camp")}'s terminal for a new one, or make one under Settings → General in a browser that's signed in.` });
      return send(res, 200, { token: TOKEN });
    }
    // Google sends the browser back here after you allow Google Calendar (gcal.service.ts). It can't carry
    // the page's key, so what lets it in is the sign-in's own one-time state, which only a page
    // with the key could have started; and only on this machine, where Google sends it.
    if (req.method === "GET" && url.pathname === GCAL_CALLBACK) {
      if (!fromHere(req)) return send(res, 403, `Google Calendar is linked from a browser on the ${word("camp")}'s own machine.`, "text/plain; charset=utf-8");
      let title = "Google Calendar is linked", line = "You can close this tab and go back to Settings → Connectors.";
      try { const st = await finishCalendarLink(url.searchParams); if (st.email) line = `Linked as ${st.email}. ${line}`; }
      catch (e: any) { title = "Google Calendar wasn't linked"; line = e instanceof CalendarError ? e.message : "Something went wrong talking to Google."; }
      const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
      return send(res, 200, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><body style="font:15px system-ui;max-width:32em;margin:15vh auto;padding:0 16px"><h1 style="font-size:20px">${esc(title)}</h1><p>${esc(line)}</p><p><a href="/">Back to the ${esc(word("camp"))}</a></p>`, "text/html; charset=utf-8");
    }

    // The tour (docs/index.html): a static page with nothing of the camp in it, so no token.
    if (req.method === "GET" && url.pathname === "/splash") {
      const page = splashPage(); // with this outpost's name in its title and logo, as the app page has
      if (!page) return send(res, 404, "The tour page (docs/index.html) is missing.", "text/plain; charset=utf-8");
      res.setHeader("content-security-policy", SPLASH_CSP);
      return send(res, 200, withPack(withOutpost(page)), "text/html; charset=utf-8"); // and the pack on, its names and words
    }
    if (!authed) return send(res, 401, { error: "Missing or wrong camp token" });
    // Uploads: how much is kept, and how much of it nothing uses any more (?days= how old that must be).
    if (req.method === "GET" && url.pathname === "/api/uploads/usage") return send(res, 200, { ...uploadsUsage(Number(url.searchParams.get("days")) || undefined), keepDays: uploadKeepDays() });
    // { } → { link, lasts }: a one-time sign-in link for another device, from a browser that's
    // already signed in. For the address that device will use: this machine's name on the
    // network in LAN mode, else the one this request came to.
    if (req.method === "POST" && url.pathname === "/api/login/link") {
      // A proxy's name (Tailscale Serve) is reached over HTTPS, on the standard port.
      const host = String(req.headers.host ?? "").toLowerCase().replace(/:443$/, "");
      const origin = fromElsewhere() ?? (ACCESS.proxied.includes(host) ? `https://${host}/` : `http://${req.headers.host}/`);
      return send(res, 200, { link: linkAt(origin, newSignInCode(10)), minutes: 10 });
    }
    // Is this browser's key still good? (The page asks as it opens.)
    if (req.method === "GET" && url.pathname === "/api/ping") return send(res, 200, { ok: true, bootId: BOOT_ID });

    if (req.method === "GET" && url.pathname === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(`event: hello\ndata: ${JSON.stringify({ bootId: BOOT_ID })}\n\n`);
      // The buffer is the newest events only, so a long run's start can have scrolled out of it. A
      // page that loads then would have nowhere to put that run's events: send the earlier part of
      // every running expedition first (from the feed on disk), then the buffer. Events arrive in
      // order, and a page that's only reconnecting skips the ones it has by number.
      const from = buffer[0]?.seq ?? Infinity;
      const begun = new Set(buffer.flatMap((e) => (e.type === "expedition_start" ? [e.id] : [])));
      const cutOff = [...running.keys()].filter((id) => !begun.has(id));
      if (cutOff.length) {
        try { for (const e of feedEventsOf(cutOff)) if (e.seq < from) res.write(`data: ${JSON.stringify(e)}\n\n`); }
        catch { /* the feed file couldn't be read: the page shows what the buffer has */ }
      }
      for (const e of buffer) res.write(`data: ${JSON.stringify(e)}\n\n`);
      streams.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
      req.on("close", () => {
        clearInterval(ping);
        streams.delete(res);
      });
      return;
    }

    // The last day of the feed, for Orbit to play back.
    if (req.method === "GET" && url.pathname === "/api/feed/day") return send(res, 200, { events: feedSince(Date.now() - 86_400_000) });

    if (req.method === "GET" && url.pathname === "/api/state") { freshenUsage(); return send(res, 200, await state(url.searchParams.get("full") !== "0", url.searchParams.get("history") ?? undefined, fromHere(req))); }

    if (req.method === "GET" && url.pathname === "/api/wiki") {
      const rel = normalize(url.searchParams.get("path") ?? "");
      const abs = resolve(CAMP_ROOT, rel);
      const wikiRoot = resolve(CAMP_ROOT, WIKI_DIR) + sep;
      if (!abs.startsWith(wikiRoot) || !abs.endsWith(".md") || !existsSync(abs)) return send(res, 404, { error: "No such page" });
      return send(res, 200, { path: rel, text: readFileSync(abs, "utf8") });
    }

    // Uploaded images, for thumbnails in the feed and the composer. Images only, from camp/uploads/.
    if (req.method === "GET" && url.pathname === "/api/upload") {
      const abs = resolve(CAMP_ROOT, normalize(url.searchParams.get("path") ?? ""));
      const media = imageType(abs);
      if (!abs.startsWith(resolve(CAMP_ROOT, UPLOADS_DIR) + sep) || !media || !existsSync(abs)) return send(res, 404, { error: "No such image" });
      res.writeHead(200, { "content-type": media, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" });
      return res.end(readFileSync(abs));
    }

    // One crew member's page: identity, model, stats, runs, chat history, memory, outputs, tools, skills.
    if (req.method === "GET" && url.pathname === "/api/agent") {
      const id = String(url.searchParams.get("id")) as CrewId;
      if (!CREW[id]) return send(res, 404, { error: noSuch() });
      return send(res, 200, await agentDetail(id));
    }

    // One run's full transcript.
    if (req.method === "GET" && url.pathname === "/api/agent/session") {
      const id = String(url.searchParams.get("id")) as CrewId;
      const s = CREW[id] ? readSession(id, String(url.searchParams.get("file"))) : null;
      return s ? send(res, 200, s) : send(res, 404, { error: "No such session" });
    }

    // A file from an agent's outputs folder: images as images, text as JSON.
    if (req.method === "GET" && url.pathname === "/api/agent/output") {
      const id = String(url.searchParams.get("id")) as CrewId;
      if (!CREW[id]) return send(res, 404, { error: noSuch() });
      const abs = resolve(CAMP_ROOT, normalize(url.searchParams.get("path") ?? ""));
      if (!abs.startsWith(resolve(CAMP_ROOT, workspace(id).outputs) + sep) || !existsSync(abs)) return send(res, 404, { error: "No such file" });
      const media = imageType(abs);
      if (media) {
        res.writeHead(200, { "content-type": media, "cache-control": "no-store", "x-content-type-options": "nosniff" });
        return res.end(readFileSync(abs));
      }
      const buf = readFileSync(abs);
      if (buf.length > 300_000 || buf.includes(0)) return send(res, 200, { binary: true, size: buf.length });
      return send(res, 200, { text: buf.toString("utf8") });
    }

    // Linked folders that are git repositories, with their worktrees (for the "work in" picker).
    if (req.method === "GET" && url.pathname === "/api/repos") return send(res, 200, { repos: await linkedRepos() });

    // Which GitHub account gh is using (the header's account button).
    if (req.method === "GET" && url.pathname === "/api/github") return send(res, 200, await githubStatus());

    // Where one worktree stands now: uncommitted files and commits since the expedition started.
    if (req.method === "GET" && url.pathname === "/api/repo/status") {
      const q = url.searchParams;
      const w = { link: String(q.get("link")), path: String(q.get("path")), branch: "", base: /^[0-9a-f]{7,64}$/.test(q.get("base") ?? "") ? q.get("base")! : undefined };
      // Only a real worktree of a linked repo is looked at (git never runs in a folder the page merely names).
      try { w.path = await checked(w); } catch { return send(res, 200, { ...w, changed: 0, commits: 0, exists: false, ahead: 0 }); }
      return send(res, 200, await workspaceStatus(w));
    }

    // What an expedition's file tools changed: the files and a unified diff.
    // The terminal pane: your own shell sessions (term.service.ts). No agent has a tool that reaches these.
    // And no other machine does: a shell on this one isn't handed out over the network (access.service.ts).
    if (url.pathname === "/api/term" || url.pathname.startsWith("/api/term/")) {
      if (!fromHere(req)) return send(res, 403, { error: notFromHere() });
    }
    if (req.method === "GET" && url.pathname === "/api/term") return send(res, 200, { terminals: listTerminals() });
    if (req.method === "GET" && url.pathname === "/api/term/stream") {
      if (!streamTerminal(String(url.searchParams.get("id") ?? ""), res, (fn) => req.on("close", fn))) return send(res, 404, { error: "No such terminal" });
      return;
    }

    // The memory as a map (memgraph.service.ts): every line, what it's like and what it's used with. why: one line's recalls, newest first.
    if (req.method === "GET" && url.pathname === "/api/memory/graph") return send(res, 200, memoryGraph());
    if (req.method === "GET" && url.pathname === "/api/memory/why") {
      try { return send(res, 200, { history: memoryWhy(String(url.searchParams.get("where") ?? ""), String(url.searchParams.get("line") ?? "")) }); }
      catch (e: any) { return send(res, /no such memory/i.test(e.message) ? 400 : 500, { error: e.message }); }
    }

    // A project's page: its notes and survey, usage, worktrees, recently changed files, and jobs.
    if (req.method === "GET" && url.pathname === "/api/project") {
      const page = projectPage(String(url.searchParams.get("id") ?? ""));
      if (!page) return send(res, 404, { error: "No such project" });
      const workspaces = (await Promise.all(page.workspaces.map((w) => workspaceStatus(w).catch(() => null)))).filter((w) => w?.exists);
      return send(res, 200, { ...page, workspaces });
    }

    // An installed skill, for editing: its files (?owner=&name=), or one of them as text (&path=).
    if (req.method === "GET" && url.pathname === "/api/skills/files") {
      const q = url.searchParams, owner = String(q.get("owner") ?? ""), name = String(q.get("name") ?? "");
      try { return send(res, 200, q.get("path") ? readSkillFile(owner, name, q.get("path")!) : skillDetail(owner, name)); }
      catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
    }

    // What a project's reviews, second opinions, fix-ups and pull requests came to lately, and what they used.
    // The entry page (?project= for one project's numbers), and one day's brief (?day=).
    if (req.method === "GET" && url.pathname === "/api/home") return send(res, 200, homePage(url.searchParams.get("project") ?? undefined));
    // Your Google Calendar's week, for Home (?from= the week's first day, as the page counts it).
    if (req.method === "GET" && url.pathname === "/api/gcal/week") {
      try { return send(res, 200, await weekEvents({ from: url.searchParams.get("from") ?? undefined })); }
      catch (e: any) { return send(res, e instanceof CalendarError && e.fixable ? 400 : 502, { error: e.message }); }
    }
    // Which calendars the week shows, and the others you could tick (names only, never a token).
    if (req.method === "GET" && url.pathname === "/api/gcal/calendars") {
      try { return send(res, 200, await weekCalendarChoices()); }
      catch (e: any) { return send(res, e instanceof CalendarError && e.fixable ? 400 : 502, { error: e.message }); }
    }
    if (req.method === "GET" && url.pathname === "/api/brief") {
      const b = readBrief(String(url.searchParams.get("day") ?? ""));
      return b ? send(res, 200, b) : send(res, 404, { error: "There's no brief for that day." });
    }
    if (req.method === "GET" && url.pathname === "/api/project/payoff") {
      const p = projectPayoff(String(url.searchParams.get("id") ?? ""));
      return p ? send(res, 200, p) : send(res, 404, { error: "No such project" });
    }

    // A project's weekly chronicles, and whether this week and last have anything to write up.
    if (req.method === "GET" && url.pathname === "/api/project/chronicle") {
      const page = chroniclePage(String(url.searchParams.get("id") ?? ""));
      return page ? send(res, 200, page) : send(res, 404, { error: "No such project" });
    }

    // Conversations that mention the words, in their title, requests, or answers.
    if (req.method === "GET" && url.pathname === "/api/history/search") {
      return send(res, 200, { results: searchConversations(String(url.searchParams.get("q") ?? "")) });
    }

    // Every run still to rate, newest first: the Rate page's waterfall (feedback.service.ts).
    if (req.method === "GET" && url.pathname === "/api/unrated") return send(res, 200, { runs: unratedList() });

    if (req.method === "GET" && url.pathname === "/api/conversation") {
      return send(res, 200, { events: conversationEvents(String(url.searchParams.get("id") ?? ""), feedbackFor) });
    }
    // A conversation's Status tab: cost, time, who did the work, and what fills its latest run's context.
    if (req.method === "GET" && url.pathname === "/api/conversation/stats") return send(res, 200, threadStats(String(url.searchParams.get("id") ?? "")));
    // The other outposts this conversation could move to (names and whether each is running, nothing
    // of what's in them), and why it can't go now, if it can't.
    if (req.method === "GET" && url.pathname === "/api/conversation/outposts") return send(res, 200, await moveChoices(String(url.searchParams.get("id") ?? ""), { busy: busyToMove }));

    if (req.method === "GET" && url.pathname === "/api/checkpoint") {
      return send(res, 200, checkpointDiff(String(url.searchParams.get("id") ?? "")));
    }

    // Models this API key can use, with the effort levels each supports.
    if (req.method === "GET" && url.pathname === "/api/models") return send(res, 200, await listModels());
    // Auto's policy version and how it compares with fixed models on matched tasks (autoroute.service.ts).
    if (req.method === "GET" && url.pathname === "/api/routing") return send(res, 200, { policy: POLICY.version, ...routingReport() });

    // The Files flyout: one folder's contents inside a linked folder (or one of its worktrees), a
    // file to preview, or an image's bytes. link: the linked folder; root: a worktree of it; path:
    // where, from the top of that folder.
    if (req.method === "GET" && url.pathname.startsWith("/api/tree")) {
      const q = url.searchParams;
      try {
        // link "@camp": a file the camp keeps for you (a crew member's output, a wiki page, an upload). Opened, never listed.
        const own = q.get("link") === CAMP_FILES ? campFile(q.get("path") ?? "", CAMP_ROOT) : null;
        if (own && url.pathname !== "/api/tree/file" && url.pathname !== "/api/tree/raw") return send(res, 400, { error: `The ${word("camp")}'s own files can be opened, not listed.` });
        const root = own?.root ?? await explorerRoot(String(q.get("link") ?? ""), q.get("root") || undefined);
        const path = own?.path ?? q.get("path") ?? "";
        if (url.pathname === "/api/tree") return send(res, 200, { ...listFolder(root, path), ...(path ? {} : { changed: await changedFiles(root) }) });
        if (url.pathname === "/api/tree/file") return send(res, 200, previewFile(root, path));
        if (url.pathname === "/api/tree/find") return send(res, 200, { files: await findFiles(root, q.get("q") ?? "") });
        if (url.pathname === "/api/tree/diff") return send(res, 200, await fileDiff(root, path));
        if (url.pathname === "/api/tree/raw") {
          const { media, bytes } = imageFile(root, path);
          res.writeHead(200, { "content-type": media, "cache-control": "no-store", "x-content-type-options": "nosniff" });
          return res.end(bytes);
        }
      } catch (e: any) { return send(res, 400, { error: e.message }); }
    }

    // Jira tickets for the attach menu: the ones you looked at last, or a search (?q=).
    if (req.method === "GET" && url.pathname === "/api/jira/issues") {
      try { return send(res, 200, { issues: await findIssues(url.searchParams.get("q") ?? "") }); }
      catch (e: any) { return send(res, e instanceof JiraError && e.fixable ? 400 : 502, { error: e.message }); }
    }

    // The Jira page: the tickets your filter pulls in (?jql= tries another filter without keeping it), and one ticket in full (?key=).
    if (req.method === "GET" && (url.pathname === "/api/jira/tickets" || url.pathname === "/api/jira/ticket")) {
      try { return send(res, 200, url.pathname === "/api/jira/ticket" ? await ticketDetail(url.searchParams.get("key") ?? "") : await pulledTickets(url.searchParams.get("jql") ?? undefined)); }
      catch (e: any) { return send(res, e instanceof JiraError && e.fixable ? 400 : 502, { error: e.message }); }
    }

    // Your notes (notes.store.ts): all of them. The Notes panel asks when it opens, and when you come back to the window.
    if (req.method === "GET" && url.pathname === "/api/notes") return send(res, 200, { notes: loadNotes() });
    // Does this outpost run its jobs while it's closed (a background watcher, watcher.service.ts)? Looks, changes nothing.
    if (req.method === "GET" && url.pathname === "/api/jobs/background") return send(res, 200, watcherStatus(OUTPOST.name));
    if (req.method === "GET" && url.pathname === "/api/tickets") return send(res, 200, { tickets: loadTickets() });
    // How the crew did on a ticket that's done (?key=): nothing until it's been debriefed (debrief.ts).
    if (req.method === "GET" && url.pathname === "/api/debrief") {
      const key = String(url.searchParams.get("key") ?? "").trim().toUpperCase();
      return send(res, 200, { debrief: readDebrief(key), worked: workedOn(key) });
    }
    // What a new ticket can start from: the plans approved and waiting to start (Ready to start), each with its conversation.
    if (req.method === "GET" && url.pathname === "/api/tickets/plans") {
      const plans = heldPlans().map((h) => ({ id: h.ask, body: h.plan.trim(), time: h.held, conversation: h.conversation, conversationTitle: h.title, ...(h.project !== GENERAL ? { project: h.project } : {}) }));
      return send(res, 200, { plans });
    }

    // Project files for @ autocomplete.
    if (req.method === "GET" && url.pathname === "/api/files") {
      return send(res, 200, { files: searchFiles(url.searchParams.get("q") ?? "") });
    }

    if (req.method !== "POST") return send(res, 404, { error: "Not found" });

    if (url.pathname === "/api/upload") {
      const body = await readJson(req, MAX_UPLOAD_BODY);
      if (typeof body.data !== "string" || typeof body.name !== "string") return send(res, 400, { error: "Missing file" });
      return send(res, 200, saveUpload({ name: body.name, data: body.data, batch: body.batch, relPath: body.relPath }));
    }
    // A folder sent as a .zip ({ name, data, batch }): unpacked into the batch, and attached as a folder.
    if (url.pathname === "/api/upload/zip") {
      const body = await readJson(req, MAX_UPLOAD_BODY);
      if (typeof body.data !== "string" || typeof body.name !== "string") return send(res, 400, { error: "Missing file" });
      try { return send(res, 200, saveZipFolder({ name: body.name, data: body.data, batch: body.batch })); }
      catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
    }

    // A packaged skill ({ name, data }: the .skill file, base64): opened in memory and described.
    // Nothing is written and nothing in it runs; installing is a second step (/api/skills/install).
    if (url.pathname === "/api/skills/inspect") {
      const body = await readJson(req, MAX_UPLOAD_BODY);
      if (typeof body.data !== "string") return send(res, 400, { error: "Missing file" });
      try { return send(res, 200, inspectPack(Buffer.from(body.data, "base64"), String(body.name ?? ""))); }
      catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
    }

    // The page reporting an error of its own ({ message, stack?, source?: "render" | "window" |
    // "promise", view? }): put on file beside the server's (errlog.store.ts). The answer is always
    // empty. A page that's already failing shouldn't be handed another failure to deal with, so a
    // report that's too big, isn't JSON or says nothing is dropped without a word; so is anything
    // past a few a minute, since a page stuck failing reports as fast as it can.
    if (url.pathname === "/api/client-error") {
      const now = Date.now();
      if (now - pageErrors.since > 60_000) pageErrors = { since: now, count: 0 };
      const report = pageErrors.count < PAGE_ERRORS_A_MINUTE ? await readJson(req, MAX_PAGE_ERROR_BODY).catch(() => null) : null;
      if (report && typeof report === "object" && typeof report.message === "string" && report.message.trim()) {
        pageErrors.count++;
        const source = ["render", "window", "promise"].includes(report.source) ? report.source : "window";
        logError(`page:${source}`, { message: report.message, stack: typeof report.stack === "string" ? report.stack : undefined },
          typeof report.view === "string" && report.view.trim() ? { view: report.view.trim().slice(0, 80) } : undefined);
      }
      res.writeHead(204, { "cache-control": "no-store" });
      return void res.end();
    }

    const body = await readJson(req);

    // Make an eval case out of a real run ({ expedition, expect? }): what it was asked, the files
    // as it found them and what you say should have happened, under camp/evals/ (promote.service.ts).
    if (url.pathname === "/api/evals/promote") {
      if (typeof body.expedition !== "string" || !body.expedition.trim()) return send(res, 400, { ok: false, error: "Which run? Send its id as { expedition }." });
      if (body.expect !== undefined && typeof body.expect !== "string") return send(res, 400, { ok: false, error: "What should have happened ({ expect }) has to be text." });
      try { return send(res, 200, { ok: true, ...(await promoteRun(body.expedition.trim(), { expect: body.expect })) }); }
      catch (e: any) { return send(res, 400, { ok: false, error: String(e?.message ?? e) }); }
    }

    // The weekly review, written fresh ({ arg: "" | "last" }): the seven days up to now, or last
    // week Monday to Sunday (weekly.service.ts). It's counted from what's on file and asks no model, so
    // it doesn't wait for anything that's running.
    if (url.pathname === "/api/week") {
      try { return send(res, 200, { ok: true, ...weekReport(typeof body?.arg === "string" ? body.arg : "") }); }
      catch (e: any) { logError("route:/api/week", e); return send(res, 400, { error: String(e?.message ?? e) }); }
    }

    // Install a skill you've looked at ({ id, owner, scripts, commands, replace }), or take one off the disk ({ owner, name }).
    if (url.pathname === "/api/skills/install") {
      try { return send(res, 200, { ok: true, ...installPack(String(body.id ?? ""), body) }); }
      catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
    }
    // Your own wiki pages: add one ({ create: true, section, title, summary, text }), change one ({ path, summary, text }), or take one away ({ path }).
    if (url.pathname === "/api/wiki/save" || url.pathname === "/api/wiki/remove") {
      try { return send(res, 200, url.pathname === "/api/wiki/save" ? { ok: true, page: saveWikiPage(body) } : { ok: removeWikiPage(String(body.path ?? "")) }); }
      catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
    }
    // Save your edit to one file of an installed skill ({ owner, name, path, text, create? }).
    if (url.pathname === "/api/skills/save") {
      try { return send(res, 200, { ok: true, ...saveSkillFile(String(body.owner ?? ""), String(body.name ?? ""), String(body.path ?? ""), body.text, body.create === true) }); }
      catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
    }
    // Who follows a skill always, with its instructions in every prompt ({ owner, name, agents: [...] }).
    if (url.pathname === "/api/skills/always") {
      try { return send(res, 200, { ok: true, alwaysFor: setSkillAlways(String(body.owner ?? ""), String(body.name ?? ""), body.agents) }); }
      catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
    }
    // { days }: delete uploads nothing uses that are at least that old (a day at the least). For good.
    if (url.pathname === "/api/uploads/clear") return send(res, 200, { ok: true, cleared: pruneUploads(Number(body.days) || undefined) });
    // { days: 30 | null }: from now on, delete them by themselves at that age; null stops that.
    if (url.pathname === "/api/uploads/keep") {
      const days = body.days === null ? null : Number(body.days);
      if (days !== null && !(Number.isFinite(days) && days >= 1)) return send(res, 400, { error: "Give a number of days (1 or more), or turn it off." });
      setUploadKeepDays(days);
      return send(res, 200, { ok: true, keepDays: uploadKeepDays() });
    }
    // { heading } or { all: true }: mark inbox entries as read, so they stop counting on the badge.
    if (url.pathname === "/api/inbox/seen") {
      const ok = markInboxSeen({ heading: typeof body.heading === "string" ? body.heading : undefined, all: body.all === true });
      return send(res, ok ? 200 : 404, ok ? { ok, unread: inboxUnread() } : { error: "No such entry in the inbox." });
    }
    // { owner, name, pinned }: a pinned skill is never marked stale or archived.
    if (url.pathname === "/api/skills/pin") {
      const done = pinSkill(String(body.owner ?? ""), String(body.name ?? ""), body.pinned !== false);
      return send(res, done.ok ? 200 : 404, done.ok ? { ok: true } : { error: done.error });
    }
    // { owner, name }: bring an archived skill back to where it was.
    if (url.pathname === "/api/skills/restore") {
      const done = restoreSkill(String(body.owner ?? ""), String(body.name ?? ""));
      return send(res, done.ok ? 200 : 400, done.ok ? { ok: true } : { error: done.error });
    }
    // Have the curator look over the crew's skills now, whatever the interval says.
    if (url.pathname === "/api/skills/curate") {
      try { return send(res, 200, { ok: true, pass: curate() }); }
      catch (e: any) { return send(res, 500, { error: e.message }); }
    }
    // { review, every, curator, staleDays, archiveDays, everyDays }: any of them.
    if (url.pathname === "/api/learning") {
      const c: Parameters<typeof setLearning>[0] = {};
      for (const k of ["review", "every", "curator", "staleDays", "archiveDays", "everyDays"] as const) if (k in body) c[k] = body[k];
      return send(res, 200, { ok: true, learning: setLearning(c) });
    }
    if (url.pathname === "/api/skills/remove") {
      const ok = removeSkill(String(body.owner ?? ""), String(body.name ?? ""));
      return send(res, ok ? 200 : 404, ok ? { ok } : { error: "No such skill." });
    }

    if (url.pathname === "/api/send") {
      noteAsked(); // the night shift waits until you've been quiet a while
      let text = String(body.text ?? "").trim();
      const attachments: Attachment[] = Array.isArray(body.attachments) ? body.attachments.slice(0, 30) : [];
      // { resume: <expedition id> }: pick up a run that was cut off or stopped, from what it had done.
      const resume = typeof body.resume === "string" ? body.resume : undefined;
      // A run that's still going (or waiting its turn) has nothing to pick up: a second run beside it would only get in its way.
      if (resume && (running.has(resume) || queue.some((q) => q.id === resume))) return send(res, 409, { error: "That run is still going, so there's nothing to resume. Reload the page if it isn't showing as running." });
      if (resume) { body.replyTo = resume; text ||= "Pick up where this left off and finish the job. Check what's already done before redoing anything."; }
      // { start: <plan card id> }: start a plan you approved earlier to start later. It carries on
      // the conversation it was planned in, already approved, and goes once.
      let held: { text: string; ask: string } | undefined;
      if (typeof body.start === "string") {
        const planned = allTurns().find((t) => t.parked?.ask === body.start);
        if (!planned?.parked) return send(res, 404, { error: "That plan can't be found any more. Ask for it again." });
        if (planned.parked.aside) return send(res, 410, { error: "That plan was set aside, so it won't start. Start the plan that took its place, or ask for it again." });
        if (startedPlans.has(body.start) || allTurns().some((t) => t.started === body.start)) return send(res, 409, { error: "That plan has already been started." });
        held = planned.parked;
        body.replyTo = planned.expedition;
        text ||= "Start the plan.";
      }
      // { aside: true, brief: "opinion" | "review" }, with "@who" as the text: the standing brief for a second opinion or a review (review.ts).
      const brief: unknown = body.brief;
      if (body.aside === true && isAsideBrief(brief) && /^@\w+$/.test(text)) text = `${text} ${ASIDE_BRIEFS[brief]}`;
      if (!text && attachments.length === 0) return send(res, 400, { error: "Empty request" });
      if (!text) text = "Take a look at what I attached.";
      const direct = text.match(/^@(\w+)\s+([\s\S]+)$/) ?? (attachments.length ? text.match(/^@(\w+)$/) : null);
      let who = direct ? findCrew(direct[1]) : undefined;
      if (direct && !who) return send(res, 400, { error: `No ${word("crew")} member named "${direct[1]}"` });
      const built = buildRequest(direct ? direct[2] ?? "Take a look at what I attached." : text, attachments);
      const attached = built.attached;
      // A follow-up: { replyTo: <expedition id> } continues that conversation with whoever it was
      // with (unless the message names someone else). An agent's chat page sends { chat: true }
      // to carry on its latest direct chat.
      let replyTo = typeof body.replyTo === "string" ? body.replyTo : undefined;
      if (!replyTo && body.chat && who && who.id !== "quartermaster") replyTo = latestDirect(who.id);
      const stillRunning = (id: string) => running.has(id) || queue.some((q) => q.id === id);
      const thread = threadFor(replyTo, stillRunning);
      // In a plain chat (which has no crew), "@scribe" anywhere in the message hands it to them,
      // not only at the start. In a chat that's going, they step in for the turn and read it.
      const inChat = thread ? thread.agent === CHAT : projectOf(undefined, body.project).id === GENERAL;
      const handOff = !direct && inChat ? mentionedCrew(text) : undefined;
      if (handOff) who = handOff;
      // { aside: true }: someone else steps into the conversation for this one turn (a second
      // opinion, a review): it reads the conversation, and the conversation stays who it was with.
      const aside = (body.aside === true || !!handOff) && !!thread && !!who && who.id !== "quartermaster";
      if (!thread || (who && who.id !== thread.agent && !aside)) replyTo = undefined; // addressed to someone else: a fresh start
      // { jira: "APP-123" }: the ticket a new conversation is working on; a reply keeps its conversation's.
      const jira = replyTo ? thread?.jira : (typeof body.jira === "string" && JIRA_KEY.test(body.jira.toUpperCase()) ? body.jira.toUpperCase() : undefined);
      // { ticket: "MAE-3" }: the same for an Outpost ticket (tickets.service.ts). It has to be one that's there.
      const maeKey = typeof body.ticket === "string" ? body.ticket.trim().toUpperCase() : "";
      if (!replyTo && maeKey && !(MAE_KEY.test(maeKey) && getTicket(maeKey))) return send(res, 400, { error: `There's no ticket ${maeKey} any more.` });
      const ticket = replyTo ? thread?.ticket : maeKey || undefined;
      const target = who ?? (replyTo && thread?.direct ? findCrew(thread.agent) : undefined);
      // { workspaces: { <link>: { mode: "new", branch? } | { mode: "existing", path } } }: work in a
      // worktree of that linked repo instead of the linked checkout. A reply without it stays
      // where its conversation was working.
      // { after: <run id> }: a chained request. It waits until that run has finished, then starts
      // (told what that run did, and working where it worked unless you chose somewhere else).
      const after = typeof body.after === "string" && (inFlight(body.after) || allTurns().some((t) => t.expedition === body.after)) ? body.after : undefined;
      if (typeof body.after === "string" && !after) return send(res, 400, { error: "The work this was to follow can't be found any more. Send it without waiting." });
      let workspaces: Awaited<ReturnType<typeof prepareWorkspaces>> | undefined;
      try {
        const chosen = body.workspaces && typeof body.workspaces === "object" ? body.workspaces : undefined;
        if (chosen && Object.keys(chosen).length) workspaces = await prepareWorkspaces(chosen, direct ? direct[2] ?? text : text, randomUUID());
      } catch (e: any) {
        return send(res, 400, { error: e.message });
      }
      // { project: <id> }: a new conversation is filed under that project. The run sees that
      // project's folders, plus any linked folder attached or mentioned here or earlier in the
      // conversation, and no others.
      const project = projectOf(replyTo ? thread?.thread : undefined, body.project);
      const named = new Set(loadLinks().map((l) => l.name));
      const mentioned = [...attached.map((a) => a.path ?? ""), text].flatMap((t) => [...t.matchAll(/(?:^|[\s@("'`])links\/([A-Za-z0-9_-]+)/g)].map((m) => m[1]));
      // { use: [<link>, …] }: folders picked for a new conversation under "Where to work", to be used as
      // they are (their linked checkout). It's how a conversation outside a project is given one.
      // On a reply it brings a folder into the conversation from then on.
      const picked: string[] = Array.isArray(body.use) ? body.use.map(String) : [];
      // { without: [<link>, …] }: folders this conversation goes without. On a new one, folders of its
      // project it's started without; on a reply, folders taken out from this message on (the reply
      // keeps its conversation's others). One that's attached, mentioned or picked here is in after all.
      const asked: string[] = Array.isArray(body.without) ? body.without.map(String) : [];
      const links = [...new Set([...(replyTo ? (thread?.links ?? []).filter((l) => !asked.includes(l)) : []), ...mentioned, ...picked, ...Object.keys(workspaces ?? {})])].filter((l) => named.has(l));
      const without = [...new Set([...(replyTo ? thread?.without ?? [] : []), ...asked])].filter((l) => named.has(l) && !links.includes(l));
      // A project can start every new conversation in its own worktree of each of its repos.
      if (!replyTo && !workspaces && !after && project.settings?.workIn === "worktree" && project.links?.length) {
        try {
          const repos = new Set((await linkedRepos()).filter((r) => r.access === "write").map((r) => r.link));
          const chosen = Object.fromEntries(project.links.filter((l) => repos.has(l) && !without.includes(l)).map((l) => [l, { mode: "new" as const }]));
          if (Object.keys(chosen).length) workspaces = await prepareWorkspaces(chosen, direct ? direct[2] ?? text : text, randomUUID());
        } catch (e: any) {
          return send(res, 400, { error: `Couldn't set up this project's worktree: ${e.message}` });
        }
      }
      // { model }: the model whoever this conversation is with answers on (a Claude model, or
      // "<provider>:<model>"). A reply keeps its conversation's unless it names another; null goes
      // back to their own. Someone stepping in for a turn (a second opinion) uses their own.
      let model: string | undefined = replyTo ? thread?.model : undefined;
      if (body.model === null) model = undefined;
      else if (typeof body.model === "string" && body.model) {
        if (!isAutoChoice(body.model) && !(await listModels()).models.some((m) => m.id === body.model)) return send(res, 400, { error: `Unknown model "${body.model}". Pick another beside the message box.` });
        model = body.model;
      }
      if (aside) model = undefined;
      const where = { project: project.id, links, ...(without.length ? { without } : {}), ...(jira ? { jira } : {}), ...(ticket ? { ticket } : {}), ...(model ? { model } : {}) };
      const isNew = !replyTo;
      // A plain chat: outside any project, a message with no @ goes to a model and nobody else (no
      // Quartermaster, no plan, no quests). A reply in one stays one. Asking for a worktree, or
      // starting from a ticket, is asking for work to be done, so that still goes to the crew.
      const plain = !who && !aside && !jira && !ticket && !workspaces && (replyTo ? thread?.agent === CHAT : project.id === GENERAL);
      // What was asked, kept with the work (and on disk while it waits) so a restart can start it.
      // While it waits it can be reworded: not a plan, a resume or someone stepping in.
      const request: SentRequest = {
        kind: plain ? "chat" : target && target.id !== "quartermaster" ? "direct" : "expedition",
        ...(target && target.id !== "quartermaster" ? { to: target.id } : {}), ...(direct ? { named: direct[1] } : {}),
        text, attachments, ...(replyTo ? { replyTo } : {}), ...(after ? { after } : {}), ...(thread ? { inThread: thread.thread } : {}),
        isNew, where, ...(workspaces ? { workspaces } : {}), ...(typeof body.review === "boolean" ? { review: body.review } : {}),
        ...(held ? { plan: held } : {}), ...(aside ? { aside } : {}), editable: !held && !resume && !aside,
      };
      const w = enqueue(sentWork(request, built));
      if (held) { startedPlans.add(held.ask); emit({ type: "plan_started", ask: held.ask, run: w.id }); }
      // Resuming a run the restart cut off: what was queued behind it waits for this run instead.
      if (resume && followResume(queue, resume, w.id)) drain();
      const position = queue.indexOf(w) + 1; // 0: it started right away
      const conversation = replyTo && thread ? thread.thread : w.id; // a new conversation is named after its first run
      if (isNew) fileConversation(conversation, project.id);
      // On record (signals.store.ts): this message follows a run that has ended, so it says something
      // about that run: how soon you wrote back, whether to correct it, whether to ask again. The
      // run it's about is the one the conversation is with (someone who stepped in for a turn
      // isn't it). Not while the conversation still has work going or waiting (that's a message
      // sent alongside, not an answer to how it went), and not for starting a plan you'd approved.
      if (replyTo && thread && !held) {
        const before = allTurns().filter((t) => t.thread === conversation && t.expedition !== w.id);
        const last = [...before].reverse().find((t) => !t.aside) ?? before[before.length - 1];
        const about = { thread: conversation, project: project.id };
        const going = !!last && (stillRunning(last.expedition) || threadBusy(conversation, w.id));
        if (last && !going) noteFollowup(text, { expedition: last.expedition, task: last.task, agent: last.agent, endedAt: endOf(last.expedition) }, about, { resume: !!resume, aside });
        // (A review's findings sent back are that, whenever they're sent.)
        else if (last && !resume && !aside && sendsFindingsBack(text)) recordSignal("sent_back", { why: "review", previous: last.expedition }, { ...about, expedition: last.expedition, agent: last.agent });
      }
      // { goal: true | { maxRounds } }: this message is a goal for the conversation (goals.service.ts):
      // after each run, a judge decides whether it's met, and the conversation carries on until it is.
      // Reworded while it waits in the queue, the goal is what the message says now (sentWork).
      if (!aside) w.thread = conversation;
      if (body.goal && !aside) {
        const goal = setGoal(conversation, direct ? text.replace(/^@\w+\s+/, "") : text, typeof body.goal === "object" ? body.goal.maxRounds : undefined);
        request.goal = { thread: conversation, set: goal.set };
      }
      keepQueue();
      // Started from a ticket, with write-back on: say so on the ticket (and move it, if you named a status).
      if (isNew && jira) void writeBack("start", jira, { branch: Object.values(workspaces ?? {})[0]?.branch }).then((note) => { if (note) emit({ type: "notice", who: "Jira", emoji: "🔖", depth: 0, text: note, expeditionId: w.id }); });
      // Started from an Outpost ticket: it's in progress now (unless it was already further along).
      if (isNew && ticket && advanceTicket(ticket, "doing")) emit({ type: "changed", what: "tickets" });
      return send(res, 200, { ok: true, id: w.id, position, attached: attached.length, thread: conversation, ...(after ? { after } : {}) });
    }

    // Pick an agent's model and effort. { id, model, effort } sets them; { id, reset: true } goes back to defaults.
    if (url.pathname === "/api/agents") {
      const id = String(body.id) as keyof typeof CREW;
      if (!CREW[id]) return send(res, 404, { error: noSuch() });
      if (body.reset) {
        setAgentSettings(id, { model: null, effort: null, maxTurns: null });
        return send(res, 200, { ok: true });
      }
      // Whether this crew member may send helpers of its own: set on its own, apart from the model.
      if (typeof body.helpers === "boolean" && body.model === undefined) {
        if (id === "quartermaster") return send(res, 400, { error: "The Quartermaster already sends the crew." });
        setAgentSettings(id, { helpers: body.helpers });
        return send(res, 200, { ok: true });
      }
      // Turn limit: a whole number in range, or null/"" for the crew default.
      let maxTurns: number | null | undefined;
      if (body.maxTurns === null || body.maxTurns === "") maxTurns = null;
      else if (body.maxTurns !== undefined) {
        maxTurns = Number(body.maxTurns);
        if (!Number.isInteger(maxTurns) || maxTurns < TURNS_MIN || maxTurns > TURNS_MAX) {
          return send(res, 400, { error: `Max turns must be a whole number from ${TURNS_MIN} to ${TURNS_MAX}` });
        }
      }
      // Auto ("auto:balanced"…) picks the model and effort for each task itself: no effort is kept with it.
      if (isAutoChoice(body.model)) {
        setAgentSettings(id, { model: body.model, effort: null, maxTurns });
        return send(res, 200, { ok: true });
      }
      const { models } = await listModels();
      const model = models.find((m) => m.id === body.model);
      if (!model) return send(res, 400, { error: `Unknown model "${body.model}"` });
      const effort = body.effort ? String(body.effort) as Effort : null;
      if (effort && (!EFFORTS.includes(effort) || !model.efforts.includes(effort))) {
        return send(res, 400, { error: `${model.name} doesn't support effort "${effort}"` });
      }
      setAgentSettings(id, { model: model.id, effort, maxTurns });
      return send(res, 200, { ok: true });
    }

    // Per-expedition budget in dollars ({ usd: 2.5 }); 0 or empty removes it.
    // Switch what runs the crew: { runtime: "claude-code" | "api" }.
    // The Anthropic key: { key } saves one, { import: true } saves the one the camp was started with,
    // { key: null } forgets the saved one. A key is set on the camp's own machine only; from
    // anywhere it can be forgotten. It is never sent back (anthropicKeyState says only whether there is one).
    if (url.pathname === "/api/anthropic/key") {
      if ((body.import === true || body.key !== null) && !fromHere(req)) return send(res, 403, { error: onlyHere("An Anthropic key is set", "From here you can remove the saved one.") });
      try {
        const key = body.import === true ? process.env.ANTHROPIC_API_KEY : body.key;
        return send(res, 200, { ok: true, anthropic: await setAnthropicKey(key) });
      } catch (error) {
        return send(res, 400, { error: error instanceof Error ? error.message : "Couldn't update the Anthropic key." });
      }
    }

    // Reading aloud (voice.service.ts). connect: keep your ElevenLabs key ({ key }) once ElevenLabs has accepted
    // it. disconnect: forget it. voices: what there is to choose from. set: which voice and model read
    // ({ voice, voiceName, model }). speak: one part of a read ({ text }), answered as MP3.
    if (url.pathname.startsWith("/api/voice/")) {
      try {
        if (url.pathname === "/api/voice/connect") return send(res, 200, { ok: true, voice: await connectVoice(body.key) });
        if (url.pathname === "/api/voice/disconnect") return send(res, 200, { ok: true, voice: disconnectVoice() });
        if (url.pathname === "/api/voice/voices") return send(res, 200, await listVoices());
        if (url.pathname === "/api/voice/set") return send(res, 200, { ok: true, voice: setVoice(body) });
        if (url.pathname === "/api/voice/speak") {
          const { audio, cached } = await speak(body.text);
          res.writeHead(200, { "content-type": "audio/mpeg", "content-length": audio.length, "cache-control": "no-store", "x-content-type-options": "nosniff", "x-voice-cached": cached ? "1" : "0" });
          return res.end(audio);
        }
      } catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
      return send(res, 404, { error: "Not found" });
    }

    if (url.pathname === "/api/runtime") {
      if (body.runtime !== "claude-code" && body.runtime !== "api") return send(res, 400, { error: "runtime must be claude-code or api" });
      if (process.env.CAMP_RUNTIME) return send(res, 409, { error: `CAMP_RUNTIME=${process.env.CAMP_RUNTIME} is set for this server; change it there.` });
      setRuntime(body.runtime);
      const login = body.runtime === "claude-code" ? await claudeLogin(true) : null;
      return send(res, 200, { ok: true, runtime: body.runtime, login });
    }

    if (url.pathname === "/api/budget") {
      const v = Number(body.usd);
      if (body.usd !== null && body.usd !== "" && (!Number.isFinite(v) || v < 0)) return send(res, 400, { error: "Budget must be a positive number of dollars" });
      setBudgetUsd(body.usd === null || body.usd === "" ? null : v);
      return send(res, 200, { ok: true, budgetUsd: budgetUsd() ?? null });
    }

    // Link a folder on your disk ({ path, access: "read" | "write" }) instead of uploading it.
    // Your rating of a finished run ({ id, rating: "up" | "down", note?, keep? }); see feedback.service.ts.
    if (url.pathname === "/api/feedback") {
      try {
        const f = giveFeedback(String(body.id ?? ""), { rating: body.rating, note: body.note, keep: body.keep });
        return send(res, 200, { ok: true, rating: f.rating, note: f.note ?? "", kept: f.kept ?? null });
      } catch (e: any) {
        return send(res, 400, { error: e.message });
      }
    }

    // The crew: add, change, or remove a crew member of your own ({ action: "add" | "update" | "remove", ... }).
    if (url.pathname === "/api/crew") {
      try {
        const id = String(body.id ?? "");
        if (body.action === "remove") {
          if ([...running.values(), ...queue].some((w) => w.label === `@${id}`)) return send(res, 409, { error: "They're in the middle of something. Wait for it to finish, or stop it first." });
          if (!removeMember(id)) return send(res, 404, { error: `${noSuch()} (the original ones can't be removed).` });
        } else if (body.action === "update") updateMember(id, body.member ?? {});
        else if (body.action === "add") addMember(body.member ?? {});
        else return send(res, 400, { error: "Unknown action" });
        emit({ type: "changed", what: "crew" });
        return send(res, 200, { ok: true });
      } catch (e: any) {
        return send(res, 400, { error: e.message });
      }
    }

    // History: projects and conversations ({ action, ... }).
    if (url.pathname === "/api/history") {
      const id = String(body.id ?? "");
      // { folders: [{ path, access }] }: link those folders first, and add them to the project's own.
      let links: unknown = body.links;
      const saving = body.action === "project.add" || body.action === "project.update";
      if (saving && Array.isArray(body.folders) && body.folders.length) {
        try {
          const added = body.folders.map((f: any) => addLink(String(f?.path ?? ""), f?.access === "write" ? "write" : "read", CAMP_ROOT).name);
          links = [...(Array.isArray(body.links) ? body.links : []), ...added];
          emit({ type: "changed", what: "links" });
        } catch (e: any) {
          return send(res, 400, { error: e.message });
        }
      }
      const details = { name: body.name, description: body.description, links, pins: body.pins, pinned: body.pinned, settings: body.settings };
      let project: string | undefined;
      const done =
        body.action === "project.add" ? !!(project = addProject(details).id)
        : body.action === "project.update" ? updateProject(id, details)
        : body.action === "project.pin" ? updateProject(id, { pinned: !!body.pinned })
        : body.action === "project.notes" ? (id !== GENERAL && !!getProject(id) ? (setProjectNotes(id, String(body.notes ?? "")), true) : false)
        : body.action === "project.brief" ? (id !== GENERAL && !!getProject(id) ? (setProjectBrief(id, String(body.brief ?? "")), true) : false)
        : body.action === "project.rename" ? renameProject(id, body.name)
        : body.action === "project.remove" ? removeProject(id)
        : body.action === "project.order" ? orderProjects(body.ids)
        : body.action === "conversation.rename" ? (renameConversation(id, body.title), true)
        : body.action === "conversation.move" ? moveConversation(id, String(body.project ?? ""))
        : body.action === "conversation.remove" ? (running.has(id) ? false : (removeConversation(id), true))
        : null;
      if (done === null) return send(res, 400, { error: "Unknown action" });
      return send(res, done ? 200 : 404, done ? { ok: true, history: history(), project } : { error: "That didn't work: it may be gone already, or still running." });
    }

    // Move a conversation to another outpost on this machine, by the id moveChoices gave (handover.service.ts).
    if (url.pathname === "/api/conversation/move-outpost") {
      const id = String(body.id ?? "");
      const runs = new Set(history().conversations.find((c) => c.id === id)?.expeditions ?? []);
      const moved = moveOut(id, body.to, { busy: busyToMove });
      if (!moved.ok) return send(res, 409, { error: moved.error });
      // Its events leave this outpost's live feed too.
      for (let i = buffer.length - 1; i >= 0; i--) {
        const e = buffer[i] as { type: string; id?: string; expeditionId?: string };
        if (runs.has(e.expeditionId ?? (e.type === "expedition_start" || e.type === "expedition_end" ? e.id ?? "" : ""))) buffer.splice(i, 1);
      }
      return send(res, 200, { ok: true, history: history(), to: moved.to.name, running: await listening(moved.to.port) });
    }

    if (url.pathname === "/api/links") {
      try {
        const link = addLink(String(body.path ?? ""), body.access === "write" ? "write" : "read", CAMP_ROOT);
        emit({ type: "changed", what: "links" });
        return send(res, 200, link);
      } catch (e: any) {
        return send(res, 400, { error: e.message });
      }
    }
    // Open the system's folder dialog on this machine and return the chosen path (not linked yet).
    if (url.pathname === "/api/links/pick") {
      // The dialog opens on the camp's machine: no use to someone sitting at another one.
      if (!fromHere(req)) return send(res, 200, { unsupported: `The folder dialog opens on the ${word("camp")}'s own machine, not this one. Paste the folder's full path (as it is on the ${word("camp")}'s machine) instead.` });
      try {
        return send(res, 200, await pickFolder());
      } catch (e: any) {
        return send(res, 500, { error: `The folder dialog didn't open: ${e.message}` });
      }
    }
    // Say something to a running expedition ({ id, text }). The agents working in it see it on their next step.
    if (url.pathname === "/api/steer") {
      const w = running.get(String(body.id));
      const said = String(body.text ?? "").trim();
      if (!w) return send(res, 409, { error: `That ${word("expedition")} isn't running any more. Use Reply to follow up.` });
      if (!said) return send(res, 400, { error: "Nothing to send" });
      steer(w.steering, said.slice(0, 8000));
      recordSignal("steered", { text: signalText(said) }, aboutWork(w)); // on record (signals.store.ts)
      if (sendsFindingsBack(said)) recordSignal("sent_back", { why: "review", how: "steered" }, aboutWork(w)); // the page's Fix on a review's findings, said to a run that's still going
      emit({ type: "steer", id: w.id, text: said.slice(0, 8000), expeditionId: w.id });
      return send(res, 200, { ok: true });
    }

    // Your own git actions on an expedition's worktree. Nothing here is ever triggered by an agent.
    // Your Jira account: link it ({ siteUrl, email, apiToken }: checked with Jira first), or unlink it ({ disconnect: true }).
    if (url.pathname === "/api/jira") {
      try { return send(res, 200, body.disconnect ? disconnectJira() : await connectJira(body)); }
      catch (e: any) { return send(res, e instanceof JiraError && e.fixable ? 400 : 502, { error: e.message }); }
    }
    // Slack (slack.service.ts): { appToken?, botToken?, users?, channel?, project?, on? }, or { disconnect: true }.
    // Turning it on, a new token or someone new on the list: only from this machine.
    if (url.pathname === "/api/slack") {
      try { return send(res, 200, saveSlack(body, { here: fromHere(req) })); }
      catch (e: any) { return send(res, e instanceof SlackSetupError ? e.status : 500, { error: e.message }); }
    }
    // Your Google Calendar: start linking it ({ clientId, clientSecret, write, origin }: gives back
    // Google's sign-in address, which comes back to GET /oauth/google), or unlink it ({ disconnect: true }).
    if (url.pathname === "/api/gcal") {
      try {
        if (body.disconnect) return send(res, 200, await unlinkCalendar());
        if (!fromHere(req)) return send(res, 400, { error: `Google sends you back to the ${word("camp")}'s own machine after you sign in, so link Google Calendar from a browser there.` });
        return send(res, 200, startCalendarLink(body, redirectFor(body.origin, PORT)));
      } catch (e: any) { return send(res, e instanceof CalendarError && e.fixable ? 400 : 502, { error: e.message }); }
    }
    // Pick the calendars Home's week shows ({ ids }, or { ids: null } to follow Google Calendar's ticks again).
    if (url.pathname === "/api/gcal/calendars") {
      try { return send(res, 200, await pickWeekCalendars(body.ids)); }
      catch (e: any) { return send(res, e instanceof CalendarError && e.fixable ? 400 : 502, { error: e.message }); }
    }
    // Which tickets are pulled in ({ jql }; empty goes back to "assigned to me, not done"). Jira runs it first: a filter it rejects isn't kept.
    if (url.pathname === "/api/jira/filter") {
      try { return send(res, 200, await saveJiraFilter(body.jql)); }
      catch (e: any) { return send(res, e instanceof JiraError && e.fixable ? 400 : 502, { error: e.message }); }
    }
    // Attach a ticket to the message being written ({ key, batch? }): saved as a file in this
    // message's uploads, so it's read like any other attachment and stays as it was when attached.
    if (url.pathname === "/api/jira/attach") {
      try {
        const t = await readIssue(String(body.key ?? ""));
        return send(res, 200, { ...attachTicket(t.key, `${JIRA_NOTE}\n\n${t.text}\n`, body.batch), summary: t.summary, url: t.url });
      } catch (e: any) { return send(res, e instanceof JiraError && e.fixable ? 400 : 502, { error: e.message }); }
    }

    // Switch your checkout of a linked repository to a branch, or make a new one ({ link, name, create }).
    if (url.pathname === "/api/repo/branch") {
      try { return send(res, 200, { ok: true, branch: await switchBranch(String(body.link ?? ""), String(body.name ?? ""), body.create === true), repos: await linkedRepos() }); }
      catch (e: any) { return send(res, 400, { error: e.message }); }
    }

    // Whether recent worktrees' pull requests are looked at now and then ({ on }).
    if (url.pathname === "/api/pr-watch") {
      setPrWatch(!!body.on);
      return send(res, 200, { ok: true, prWatch: prWatchOn() });
    }
    // What the camp may write to Jira ({ on, startStatus, reviewStatus, prStatus, doneStatus }): nothing unless on.
    if (url.pathname === "/api/jira/write") return send(res, 200, saveWriteBack(body));

    if (url.pathname === "/api/repo/commit" || url.pathname === "/api/repo/pr" || url.pathname === "/api/repo/pr/draft" || url.pathname === "/api/repo/remove" || url.pathname === "/api/repo/feedback" || url.pathname === "/api/repo/push") {
      const w = { link: String(body.link ?? ""), path: String(body.path ?? "") };
      const expedition = typeof body.expedition === "string" ? body.expedition : undefined;
      try {
        // What reviewers and the checks have said on the branch's pull request: for you to read and send on.
        if (url.pathname === "/api/repo/feedback") { const f = await pullRequestFeedback(w); markSeen(w.path); return send(res, 200, f); }
        if (url.pathname === "/api/repo/commit") return send(res, 200, { ok: true, commit: await commitWorkspace(w, String(body.message ?? "")) });
        // New commits, pushed to where the branch already goes (its pull request).
        if (url.pathname === "/api/repo/push") { const pushed = await pushWorkspace(w); void checkPullRequests().catch(() => {}); return send(res, 200, { ok: true, pushed }); }
        // A title and description drafted from the record, for you to edit ({ expedition, base }).
        if (url.pathname === "/api/repo/pr/draft") return send(res, 200, await draftPullRequest(w, { expedition, base: typeof body.base === "string" ? body.base : undefined }));
        if (url.pathname === "/api/repo/pr") {
          // { update: true }: the branch has a pull request already; change its title and description.
          if (body.update === true) {
            const at = await updatePullRequest(w, String(body.title ?? ""), String(body.body ?? ""));
            void checkPullRequests().catch(() => {});
            return send(res, 200, { ok: true, url: at, updated: true });
          }
          const at = await openPullRequest(w, String(body.title ?? ""), String(body.body ?? ""));
          const jira = await writeBack("pr", ticketOf(w, expedition), { url: at });
          void checkPullRequests().catch(() => {});
          return send(res, 200, { ok: true, url: at, ...(jira ? { jira } : {}) });
        }
        await removeWorkspace(w);
        return send(res, 200, { ok: true });
      } catch (e: any) {
        return send(res, 400, { error: e.message });
      }
    }

    // Choose the GitHub account this outpost works as ({ login }, or {} for the other of two). Kept in
    // this outpost's settings: gh's own active account, and every other outpost, stay as they are.
    if (url.pathname === "/api/github/switch") {
      try {
        return send(res, 200, await switchGithub(typeof body.login === "string" && body.login ? body.login : undefined));
      } catch (e: any) {
        return send(res, 400, { error: e.message });
      }
    }

    // The approval level for shell commands ({ level: "ask" | "safe" | "sandbox" | "god" }); see settings.service.ts.
    if (url.pathname === "/api/approvals") {
      const level = body.level;
      if (level !== "ask" && level !== "safe" && level !== "sandbox" && level !== "god") return send(res, 400, { error: "level must be ask, safe, sandbox or god" });
      if (level === "sandbox" && !sandboxAvailable()) return send(res, 400, { error: SANDBOX_NEEDS });
      // From another machine the level only goes down (ask < safe < sandbox < god).
      if (loosensApproval(level) && !fromHere(req)) return send(res, 403, { error: onlyHere("The approval level is raised", "From here you can lower it.") });
      setApprovalLevel(level);
      return send(res, 200, { ok: true, level: approvalLevel() });
    }

    // Your shell allow-list and "Always allow" commands ({ allow?: string[], exact?: string[] }).
    if (url.pathname === "/api/shell") {
      const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined);
      const lists = { allow: list(body.allow), exact: list(body.exact), deny: list(body.deny), ask: list(body.ask), allowHosts: list(body.allowHosts) };
      // From another machine the rules only get stricter (see loosensShell).
      if (!fromHere(req) && loosensShell(lists)) return send(res, 403, { error: onlyHere("The shell rules are loosened (a line added to the allow-list, the always-allowed commands or the sandbox's hosts, or one changed or taken out of “Never run” or “Always ask”)", "From here you can make them stricter: take lines off the first three, add lines to the last two.") });
      setShellLists(lists);
      return send(res, 200, { ok: true });
    }
    // The approval reviewer ({ on }): the smallest model clears routine commands before you're asked (reviewer.service.ts).
    if (url.pathname === "/api/shell-reviewer") {
      // On, it runs commands you'd otherwise be asked about: a looser rule, so turned on here only.
      if (body.on && shellSettings().reviewer !== true && !fromHere(req)) return send(res, 403, { error: onlyHere("The approval reviewer is turned on", "From here you can turn it off.") });
      setShellReviewer(!!body.on);
      return send(res, 200, { ok: true, on: !!body.on });
    }

    // Approvals in plain words ({ on }): the smallest model says what a command does, on its card (explain.service.ts).
    if (url.pathname === "/api/plain-approvals") {
      setPlainApprovals(!!body.on);
      return send(res, 200, { ok: true, on: !!body.on });
    }

    // How many dispatched quests run at once, camp-wide ({ n: 1–16 }).
    if (url.pathname === "/api/quests-at-once") {
      const n = Number(body.n);
      if (!Number.isInteger(n) || n < 1 || n > QUESTS_MAX) return send(res, 400, { error: `Pick a number from 1 to ${QUESTS_MAX}` });
      setQuestLimit(n);
      return send(res, 200, { ok: true, questsAtOnce: questLimit() });
    }

    if (url.pathname === "/api/term/open") {
      // { folder, sub, title, action, type }: a quick action's new terminal (see openTerminal).
      const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
      try { return send(res, 200, openTerminal({ project: str(body.project), cols: body.cols, rows: body.rows, folder: str(body.folder), sub: str(body.sub), title: str(body.title), action: str(body.action), type: str(body.type), locked: body.locked === true })); }
      catch (e: any) { return send(res, 400, { error: e.message }); }
    }
    // The terminal's quick actions ({ actions: [...] }, at most five): your own commands, kept in camp/settings.json.
    if (url.pathname === "/api/term/actions") {
      try { return send(res, 200, { ok: true, termActions: setTermActions(body.actions) }); }
      catch (e: any) { return send(res, 400, { error: e.message }); }
    }
    if (url.pathname === "/api/term/lock") { const t = lockTerminal(String(body.id), body.on === true); return send(res, t ? 200 : 404, t ?? { error: "That terminal has closed." }); }
    if (url.pathname === "/api/term/input") return send(res, writeTerminal(String(body.id), body.data) ? 200 : 404, { ok: true });
    if (url.pathname === "/api/term/resize") return send(res, resizeTerminal(String(body.id), body.cols, body.rows) ? 200 : 404, { ok: true });
    if (url.pathname === "/api/term/close") return send(res, closeTerminal(String(body.id)) ? 200 : 404, { ok: true });

    // Name new conversations with the smallest model ({ on }).
    // After a quest: how many times it's sent back to fix failing checks ({ fixAttempts }), and
    // whether changes are reviewed before the report ({ review }).
    if (url.pathname === "/api/quest-checks") {
      if (body.fixAttempts !== undefined) {
        const n = Number(body.fixAttempts);
        if (!Number.isFinite(n) || n < 0 || n > FIX_ATTEMPTS_MAX) return send(res, 400, { error: `Fix attempts go from 0 to ${FIX_ATTEMPTS_MAX}.` });
        setFixAttempts(n);
      }
      if (body.review !== undefined) setReviewChanges(!!body.review);
      return send(res, 200, { ok: true, fixAttempts: fixAttempts(), reviewChanges: reviewChangesOn() });
    }

    // The theme pack ({ id }): what the six are called, on the page and in their own prompts.
    if (url.pathname === "/api/pack") {
      setPack(String(body.id ?? ""));
      return send(res, 200, { ok: true, pack: activePack().id });
    }
    // Packs of your own: make, change, or delete one ({ action: "add" | "update" | "remove", id, pack }).
    // They're kept in camp/packs.json. Deleting the one that's on puts the Guild back on.
    if (url.pathname === "/api/packs") {
      try {
        const id = String(body.id ?? "");
        let made = id;
        if (body.action === "remove") {
          if (!removePack(id)) return send(res, 404, { error: `No such pack of yours (the ones the ${word("camp")} comes with can't be deleted).` });
        } else if (body.action === "update") updatePack(id, body.pack ?? {});
        else if (body.action === "add") made = addPack(body.pack ?? {}).id;
        else return send(res, 400, { error: "Unknown action" });
        emit({ type: "changed", what: "crew" });
        return send(res, 200, { ok: true, id: made, pack: activePack().id });
      } catch (e: any) {
        return send(res, 400, { error: e.message });
      }
    }
    // Rename this outpost ({ name }): the header, the page's title, notifications and the packs'
    // places all take the new name. It's kept in camp/outpost.json.
    if (url.pathname === "/api/outpost/name") {
      try { renameOutpost(body.name); }
      catch (e) { return send(res, 400, { error: e instanceof Error ? e.message : String(e) }); }
      emit({ type: "changed", what: "settings" });
      return send(res, 200, { ok: true, name: OUTPOST.name });
    }
    // Say what this outpost is for ({ description }; empty takes it away). The crew reads it in
    // every prompt and the star chart shows it. Kept in camp/outpost.json.
    if (url.pathname === "/api/outpost/description") {
      describeOutpost(body.description);
      emit({ type: "changed", what: "settings" });
      return send(res, 200, { ok: true, description: OUTPOST.description ?? "" });
    }
    if (url.pathname === "/api/auto-titles") {
      setAutoTitles(!!body.on);
      return send(res, 200, { ok: true, autoTitles: autoTitlesOn() });
    }

    // Survey a project's folders ({ id }): the Scout reads through them and saves a brief to the project.
    if (url.pathname === "/api/project/survey") {
      const p = getProject(String(body.id ?? ""));
      if (!p || !p.links?.length) return send(res, 400, { error: "Give the project a folder first: there's nothing to survey." });
      const request = surveyRequest(p);
      const w = enqueue({ label: "@scout", run: (signal, id, steering) => runDirect("scout", request, "direct", undefined, signal, id, undefined, { steering, project: p.id, links: [] }) });
      fileConversation(w.id, p.id);
      renameConversation(w.id, `Survey of ${p.name}`);
      return send(res, 200, { ok: true, id: w.id, thread: w.id, position: queue.indexOf(w) + 1 });
    }

    // Write a week's chronicle for a project ({ id, week? }): the camp gathers the week's record,
    // the Scribe writes it up from that alone, and the result is kept with the project.
    if (url.pathname === "/api/project/chronicle") {
      const p = getProject(String(body.id ?? ""));
      if (!p) return send(res, 404, { error: "No such project" });
      let week: string, facts: string, conversations: number;
      try { ({ week, facts, conversations } = weekFacts(p, typeof body.week === "string" && body.week ? body.week : weekOf())); }
      catch (e: any) { return send(res, 400, { error: e.message }); }
      if (!conversations) return send(res, 400, { error: `Nothing happened in ${p.name} in the week of ${weekRange(week)}, so there's nothing to write up.` });
      const w = enqueue({ label: "@scribe", task: `Chronicle of ${p.name}`, run: async (signal, id, steering) => {
        const r = await runDirect("scribe", chronicleRequest(p, week, facts), "direct", undefined, signal, id, undefined, { steering, project: p.id, links: [] });
        if (r?.status === "done" && r.text.trim()) saveChronicle(p.id, week, r.text);
        return r;
      } });
      fileConversation(w.id, p.id);
      renameConversation(w.id, `Chronicle: ${weekRange(week)}`);
      return send(res, 200, { ok: true, id: w.id, thread: w.id, position: queue.indexOf(w) + 1, week });
    }

    // Let agents edit the camp's own source ({ on }).
    if (url.pathname === "/api/self-edit") {
      if (body.on && !selfEditAllowed() && !fromHere(req)) return send(res, 403, { error: onlyHere(`The ${word("crew")} is let into the ${word("camp")}'s own code`, "From here you can turn that off.") });
      setSelfEdit(!!body.on);
      return send(res, 200, { ok: true, selfEdit: selfEditAllowed() });
    }

    // Phone approvals through ntfy ({ topic, server, approve: [...] }); an empty topic turns it off.
    if (url.pathname === "/api/phone") {
      const topic = String(body.topic ?? "").trim();
      const server = String(body.server ?? "").trim();
      if (topic && !/^[A-Za-z0-9_-]{12,64}$/.test(topic)) return send(res, 400, { error: "The topic must be 12–64 letters, digits, - or _ (make it long and random: anyone who knows it can answer)." });
      if (server && !/^https?:\/\//.test(server)) return send(res, 400, { error: "The server must start with https:// (or http://)" });
      const kinds = ["plan", "job", "question", "shell", "tool"];
      const approve = Array.isArray(body.approve) ? body.approve.map(String).filter((k: string) => kinds.includes(k)) : undefined;
      setPhoneSettings(topic ? { topic, ...(server ? { server } : {}), ...(approve ? { approve } : {}) } : {});
      return send(res, 200, { ok: true, on: !!phoneConfig() });
    }

    if (url.pathname === "/api/links/remove") {
      const ok = removeLink(String(body.name));
      if (ok) emit({ type: "changed", what: "links" });
      return send(res, ok ? 200 : 404, { ok });
    }

    // Keep a note ({ action: "save", id, title, text, from? }: new, or a change to one that's there), delete one ({ action: "remove", id }),
    // or say a suggestion of the camp's is yours to keep ({ action: "keep", id }).
    if (url.pathname === "/api/notes") {
      try {
        if (body.action === "save") return send(res, 200, { ok: true, note: saveNote(body) });
        if (body.action === "remove") {
          // A suggestion you never kept: its title is remembered, so it isn't suggested again (ideas.service.ts).
          const going = loadNotes().find((n) => n.id === String(body.id ?? ""));
          if (going) passIdea(going);
          return send(res, 200, { ok: removeNote(String(body.id ?? "")) });
        }
        if (body.action === "keep") {
          const note = patchNote(String(body.id ?? ""), (n) => (n.idea ? { ...n, idea: { ...n.idea, kept: true } } : n));
          return send(res, note ? 200 : 404, note ? { ok: true, note } : { error: "That note isn't there any more." });
        }
        return send(res, 400, { error: "Unknown action" });
      } catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
    }

    // Outpost tickets (tickets.service.ts). { action: "create", title, criteria, description, status?, labels?, priority?, project?, from? },
    // { action: "createMany", tickets: [...], project?, from? } (drafts you chose to keep, filed together),
    // { action: "update", key, ...fields }, { action: "remove", key }.
    if (url.pathname === "/api/tickets") {
      try {
        const done = (status: number, out: object) => { emit({ type: "changed", what: "tickets" }); return send(res, status, { ...out, tickets: loadTickets() }); };
        if (body.action === "create") return done(200, { ok: true, ticket: createTicket(body) });
        if (body.action === "createMany") {
          const list = Array.isArray(body.tickets) ? body.tickets.slice(0, 20) : [];
          if (!list.length) return send(res, 400, { error: "Choose at least one ticket to file." });
          return done(200, { ok: true, made: createTickets(list.map((t: any) => ({ ...t, project: body.project, from: body.from }))) });
        }
        const key = String(body.key ?? "").trim().toUpperCase();
        if (body.action === "update") {
          const t = updateTicket(key, body);
          return t ? done(200, { ok: true, ticket: t }) : send(res, 404, { error: "That ticket isn't there any more." });
        }
        if (body.action === "remove") return done(200, { ok: removeTicket(key) });
        return send(res, 400, { error: "Unknown action" });
      } catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
    }
    // Draft tickets from a note or a plan ({ text, kind: "note" | "plan", title?, project? }): the
    // smallest model splits it into pieces of work. Nothing is filed: the page shows them to choose from.
    if (url.pathname === "/api/tickets/draft") {
      const p = getProject(String(body.project ?? ""));
      try {
        const drafts = await draftTickets(String(body.text ?? ""), { kind: body.kind === "plan" ? "plan" : "note", title: typeof body.title === "string" ? body.title : undefined, one: body.one === true,
          ...(p && p.id !== "general" ? { project: p.id, projectName: p.name } : {}) });
        return send(res, 200, { ok: true, drafts });
      } catch (e: any) { return send(res, e.fixable ? 400 : 502, { error: e.message }); }
    }
    // Attach an Outpost ticket to the message being written ({ key, batch? }), as it stands now.
    if (url.pathname === "/api/tickets/attach") {
      const t = getTicket(String(body.key ?? ""));
      if (!t) return send(res, 404, { error: "That ticket isn't there any more." });
      const projectName = t.project ? getProject(t.project)?.name : undefined;
      return send(res, 200, { ...attachTicket(t.key, `${MAE_NOTE}\n\n${maeTicketMarkdown(t, projectName)}`, body.batch), summary: t.title });
    }

    // Write a note up as a ticket ({ id, project? }): the Scout reads the project's code and writes
    // it, as a conversation you can open, and the ticket is kept on the note (ticket.service.ts).
    if (url.pathname === "/api/notes/ticket") {
      const note = loadNotes().find((n) => n.id === String(body.id ?? ""));
      if (!note) return send(res, 404, { error: "That note isn't there any more." });
      if (!note.title.trim() && !note.text.trim()) return send(res, 400, { error: "Write something in the note first: there's nothing to write up." });
      const found = getProject(String(body.project ?? note.idea?.project ?? ""));
      const p = found && found.id !== "general" ? found : undefined;
      const name = noteName(note);
      const w = enqueue({ label: "@scout", task: `Ticket: ${name}`, run: async (signal, id, steering) => {
        let ticket: ReturnType<typeof parseTicket> = null;
        try {
          const r = await runDirect("scout", ticketRequest(note, p), "direct", undefined, signal, id, undefined, { steering, ...(p ? { project: p.id } : {}), links: [] });
          if (r?.status === "done") ticket = parseTicket(r.text);
          return r;
        } finally {
          // Kept on the note; if its words changed while this was being written, the ticket is already older than it.
          patchNote(note.id, (n) => {
            const { writing: _done, ...rest } = n;
            return ticket ? { ...rest, ticket: { ...ticket, written: new Date().toISOString(), conversation: id, ...(n.title !== note.title || n.text !== note.text ? { stale: true } : {}) } } : rest;
          });
          emit({ type: "changed", what: "notes" });
        }
      } });
      patchNote(note.id, (n) => ({ ...n, writing: { run: w.id, started: new Date().toISOString() } }));
      if (p) fileConversation(w.id, p.id);
      renameConversation(w.id, `Ticket: ${name}`);
      return send(res, 200, { ok: true, id: w.id, thread: w.id, position: queue.indexOf(w) + 1, notes: loadNotes() });
    }

    // Ideas for a project ({ project, replace? }): the camp asks the smallest model what the project's
    // record points at, and what comes back goes into your notes as suggestions (ideas.service.ts).
    if (url.pathname === "/api/ideas") {
      const p = getProject(String(body.project ?? ""));
      if (!p || p.id === "general") return send(res, 400, { error: "Ideas are suggested for a project: open one first." });
      try {
        const r = await suggestIdeas(p, { replace: body.replace === true });
        return send(res, 200, { ok: true, added: r.added.length, cleared: r.cleared, notes: loadNotes() });
      } catch (e: any) { return send(res, 502, { error: `Ideas couldn't be suggested: ${e.message}` }); }
    }


    // Other models (providers.provider.ts). connect: keep a provider's key ({ id, key }), once the provider
    // has accepted it. disconnect: forget it ({ id }). small: which model does the camp's own small
    // jobs ({ model }: a Claude model, "<provider>:<model>", "auto", or null for the default).
    if (url.pathname.startsWith("/api/providers/")) {
      try {
        // guide: write the wiki's models guide now (it's also rewritten whenever what's connected changes).
        if (url.pathname === "/api/providers/guide") return send(res, 200, { ok: true, path: await writeModelGuide() });
        if (url.pathname === "/api/providers/connect") {
          const provider = await connectProvider(String(body.id ?? ""), body.key);
          void writeModelGuide().catch(() => {});
          return send(res, 200, { ok: true, provider });
        }
        if (url.pathname === "/api/providers/disconnect") {
          const id = String(body.id ?? "");
          const gone = disconnectProvider(id);
          if (gone && smallModel()?.startsWith(`${id}:`)) setSmallModel(null); // its small-jobs model went with it
          if (gone) void writeModelGuide().catch(() => {});
          return send(res, 200, { ok: gone });
        }
        // approve: say a provider may be sent confidential projects' work ({ id, on }).
        if (url.pathname === "/api/providers/approve") {
          const ok = approveProvider(String(body.id ?? ""), body.on === true);
          if (ok) void writeModelGuide().catch(() => {});
          return send(res, 200, { ok });
        }
        if (url.pathname === "/api/providers/small") {
          // "auto": Auto picks for each small job (small.provider.ts). It has one setting there: the cheapest model that's up to it.
          const model = body.model ? (isAutoChoice(String(body.model)) ? "auto" : String(body.model)) : null;
          if (model && model !== "auto" && !(await listModels()).models.some((m) => m.id === model)) return send(res, 400, { error: `Unknown model "${model}"` });
          setSmallModel(model);
          emit({ type: "changed", what: "settings" });
          return send(res, 200, { ok: true, smallModel: smallModel() });
        }
        if (url.pathname === "/api/providers/auto-exclude") {
          // on: true lets Auto pick the model again; false takes it out of Auto's choices (routing.service.ts).
          const model = String(body.model ?? "");
          if (!model) return send(res, 400, { error: "No model given" });
          setAutoExcluded(model, body.on === true);
          emit({ type: "changed", what: "settings" });
          return send(res, 200, { ok: true, autoExclude: autoExcluded() });
        }
      } catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
    }

    // Looking after memory (keeping.service.ts). about: your own edit of the note the whole crew shares.
    // forget: take one line out. tidy: draft a merged version, to approve. proposal: your answer to
    // one that's waiting ({ id, action: "approve" | "dismiss", text? }). care: the two switches.
    if (url.pathname.startsWith("/api/memory/")) {
      try {
        if (url.pathname === "/api/memory/about") {
          if (typeof body.text !== "string" || body.text.length > 20_000) return send(res, 400, { error: "That's too long for a note about you." });
          writeAbout(body.text);
          logKept("about", "Edited by you.", "you");
          emit({ type: "changed", what: "memory" });
          return send(res, 200, { ok: true });
        }
        if (url.pathname === "/api/memory/forget") return send(res, 200, { ok: forgetLine(String(body.where ?? ""), String(body.line ?? "")) });
        // { where, line, on }: keep this line in every prompt (or stop keeping it there).
        if (url.pathname === "/api/memory/pin") return send(res, 200, { ok: pinLine(String(body.where ?? ""), String(body.line ?? ""), body.on !== false) });
        if (url.pathname === "/api/memory/tidy") return send(res, 200, { ok: true, proposal: await proposeTidy(String(body.where ?? "")) });
        // { where, a, b }: draft one line in place of two of the same place, to approve.
        if (url.pathname === "/api/memory/merge") return send(res, 200, { ok: true, proposal: await proposeMerge(String(body.where ?? ""), String(body.a ?? ""), String(body.b ?? "")) });
        if (url.pathname === "/api/memory/proposal") return send(res, 200, settleProposal(String(body.id ?? ""), body.action === "approve" ? "approve" : "dismiss", typeof body.text === "string" ? body.text : undefined));
        if (url.pathname === "/api/memory/care") { setMemoryCare({ tidy: body.tidy, suggest: body.suggest }); return send(res, 200, { ok: true, memoryCare: memoryCare() }); }
      } catch (e: any) { return send(res, e.fixable || /no such memory/i.test(e.message) ? 400 : 500, { error: e.message }); }
    }

    // Edit a crew member's memory by hand ({ id, text }).
    if (url.pathname === "/api/agent/memory") {
      const id = String(body.id) as CrewId;
      if (!CREW[id]) return send(res, 404, { error: noSuch() });
      if (typeof body.text !== "string" || body.text.length > 50_000) return send(res, 400, { error: "Memory must be text under 50,000 characters" });
      writeMemory(id, body.text);
      return send(res, 200, { ok: true });
    }

    // Put back every file an expedition's file tools changed ({ id }).
    if (url.pathname === "/api/checkpoint/undo") {
      const id = String(body.id ?? "");
      if (running.has(id)) return send(res, 409, { error: `That ${word("expedition")} is still running. Stop it first.` });
      const r = undoCheckpoint(id);
      // On record (signals.store.ts), when it's a run there's a record of: you put back what it changed.
      const undone = allTurns().find((t) => t.expedition === id);
      if (undone) recordSignal("undone", { restored: r.restored.length, skipped: r.skipped.length }, { expedition: id, thread: undone.thread, agent: undone.agent, project: projectOf(undone.thread).id });
      emit({ type: "changed", what: "checkpoints" });
      return send(res, 200, { ok: true, ...r });
    }

    // Read your plan's usage figures now (it sends no message, so it uses none of your plan).
    if (url.pathname === "/api/limits/refresh") {
      if (campRuntime() !== "claude-code") return send(res, 400, { error: `Plan limits only apply when the ${word("crew")} runs on your Claude subscription.` });
      const ok = await refreshPlanUsage(true);
      return send(res, ok ? 200 : 502, ok ? { ok: true } : { error: "Claude Code didn't report your plan's usage. Check that you're signed in (claude /login), then try again." });
    }

    // Fork a conversation from one of its runs ({ id, rewind }): a copy up to that run, to carry on
    // from there. With rewind, what every later run changed is put back first.
    if (url.pathname === "/api/fork") {
      // Going back puts back what every later run in the conversation changed: those are the runs undone.
      const record = body.rewind ? allTurns() : [];
      const picked = record.find((t) => t.expedition === String(body.id ?? ""));
      const itsTurns = picked ? record.filter((t) => t.thread === picked.thread) : [];
      const later = picked ? itsTurns.slice(itsTurns.indexOf(picked) + 1) : [];
      const r = forkConversation(String(body.id ?? ""), { rewind: !!body.rewind, running: (e) => running.has(e) });
      if ("error" in r) return send(res, 409, r);
      for (const t of later) recordSignal("undone", { how: "went back", to: picked!.expedition }, { expedition: t.expedition, thread: t.thread, agent: t.agent, project: projectOf(t.thread).id }); // on record (signals.store.ts)
      if (body.rewind) emit({ type: "changed", what: "checkpoints" });
      return send(res, 200, { ok: true, ...r });
    }

    // Pause everything, or resume (pause.store.ts). { on: true, reason? } stops anything new from
    // starting; what's running carries on. { on: false } lifts it, and the queue starts again.
    if (url.pathname === "/api/pause") {
      if (body.on) { pause(typeof body.reason === "string" ? body.reason : undefined); wasPaused = true; }
      else { resume(); wasPaused = false; afterResume(); }
      emit({ type: "changed", what: "queue" });
      return send(res, 200, { ok: true, paused: pauseState() });
    }

    // A conversation's goal (goals.service.ts). { thread, action: "set", goal, maxRounds? } sets one and,
    // if nothing is running there, starts the first round; "resume" takes an ended one up again
    // with a fresh count; "clear" removes it (a round already running finishes, and no more follow).
    if (url.pathname === "/api/goal") {
      const thread = String(body.thread ?? "");
      if (body.action === "clear") { clearGoal(thread); return send(res, 200, { ok: true, goal: null }); }
      if (!allTurns().some((t) => t.thread === thread)) return send(res, 404, { error: "That conversation can't be found." });
      if (body.action === "set") {
        const goal = typeof body.goal === "string" ? body.goal.trim() : "";
        if (!goal) return send(res, 400, { error: "Say what the goal is." });
        setGoal(thread, goal, body.maxRounds);
        kickGoal(thread);
      } else if (body.action === "resume") {
        if (!resumeGoal(thread, body.maxRounds)) return send(res, 404, { error: "This conversation has no goal to resume." });
        kickGoal(thread);
      } else return send(res, 400, { error: "Unknown action" });
      return send(res, 200, { ok: true, goal: goalFor(thread) });
    }

    // "Try anyway": start queued work even though the plan's limit was reported as used up.
    if (url.pathname === "/api/limits/resume") {
      resumeNow();
      drain();
      return send(res, 200, { ok: true });
    }

    // A chained request that's held (what it waited on didn't finish cleanly), or still waiting:
    // start it without waiting any longer ({ id }).
    if (url.pathname === "/api/queue/release") {
      const w = queue.find((q) => q.id === String(body.id));
      if (!w) return send(res, 404, { error: "That one isn't waiting any more." });
      delete w.after; delete w.held;
      drain();
      return send(res, 200, { ok: true });
    }

    // Change what a queued message says before it starts ({ id, text }): the status stack's Edit.
    if (url.pathname === "/api/queue/edit") {
      const w = queue.find((q) => q.id === String(body.id));
      const said = String(body.text ?? "").trim().slice(0, 100_000);
      if (!w) return send(res, 404, { error: "That one has already started, or was taken off." });
      if (!w.retext) return send(res, 409, { error: "This one can't be changed. Take it off and send a new one." });
      if (!said) return send(res, 400, { error: "Nothing to send. To drop it, take it off." });
      const refused = w.retext(said);
      if (refused) return send(res, 400, { error: refused });
      w.said = said;
      w.task = said.replace(/^@\w+\s+/, "").replace(/\s+/g, " ").slice(0, 90);
      keepQueue();
      emit({ type: "changed", what: "queue" });
      return send(res, 200, { ok: true });
    }

    if (url.pathname === "/api/stop") {
      // On record (signals.store.ts): each run you stopped while it was going, and how far in it was.
      // (One taken off the queue before it started isn't a run that was stopped.)
      const going = [...running.values()].filter((w) => (!body.id || w.id === String(body.id)) && w.controller && !w.controller.signal.aborted);
      const stopped = stopWork(body.id ? String(body.id) : undefined);
      for (const w of going) {
        const began = Date.parse(allTurns().find((t) => t.expedition === w.id)?.time ?? "");
        recordSignal("stopped", { label: w.label, ...(Number.isFinite(began) ? { secondsIn: Math.max(0, Math.round((Date.now() - began) / 1000)) } : {}), ...(body.id ? {} : { all: true }) }, aboutWork(w));
      }
      return send(res, stopped.length ? 200 : 409, stopped.length ? { ok: true, stopped } : { error: "Nothing is running" });
    }

    // How many expeditions run at once ({ parallel: 1–8 }).
    if (url.pathname === "/api/parallel") {
      const n = Number(body.parallel);
      if (!Number.isInteger(n) || n < 1 || n > PARALLEL_MAX) return send(res, 400, { error: `Pick a number from 1 to ${PARALLEL_MAX}` });
      setParallelLimit(n);
      drain(); // a higher limit starts queued work now
      return send(res, 200, { ok: true, parallel: parallelLimit() });
    }

    if (url.pathname === "/api/answer") {
      const pending = pendingAsks.get(String(body.id));
      if (!pending) return send(res, 404, { error: "That question was already answered" });
      // A pattern is a new line on the allow-list, and from another machine the rules only get stricter.
      if (!fromHere(req) && String(body.answer ?? "").trim().toLowerCase().startsWith(LIKE)) return send(res, 403, { error: onlyHere("A pattern is added to the allow-list", "From here you can run the command this once, or decline it.") });
      pendingAsks.delete(String(body.id));
      noteAsked();
      pending.resolve(String(body.answer ?? ""));
      return send(res, 200, { ok: true });
    }

    // { ask: <plan card id> }: take a plan you approved to start later off Ready to start, unstarted.
    if (url.pathname === "/api/plans/aside") {
      const ask = String(body.ask ?? "");
      if (startedPlans.has(ask)) return send(res, 409, { error: "That plan has already been started." });
      if (!setPlanAside(ask)) return send(res, 404, { error: "That plan isn't waiting to start any more." });
      emit({ type: "plan_aside", ask });
      return send(res, 200, { ok: true });
    }

    if (url.pathname === "/api/skills") {
      const { owner, name, action } = body;
      const ok = action === "approve" ? approveSkill(owner, name) : action === "reject" ? rejectSkill(owner, name) : false;
      return send(res, ok ? 200 : 404, { ok });
    }

    // Write today's brief now (it replaces this morning's; nothing is announced).
    if (url.pathname === "/api/brief") return send(res, 200, await writeBrief({ running: isRunning, waiting: waitingOnYou() }));
    // What the camp does unasked ({ brief, briefAt, retro }).
    if (url.pathname === "/api/drive") { setDrive(body); return send(res, 200, { ok: true, drive: drive() }); }
    // Hold a project's retro for a week now ({ id, week? }).
    if (url.pathname === "/api/retro") {
      try { return send(res, 200, await runRetro(String(body.id ?? ""), typeof body.week === "string" ? body.week : undefined)); }
      catch (e: any) { return send(res, 400, { error: e.message }); }
    }
    // Debrief a ticket now ({ key }): again, if it has been already.
    if (url.pathname === "/api/debrief") {
      try { return send(res, 200, { debrief: await runDebrief(String(body.key ?? "").trim().toUpperCase()) }); }
      catch (e: any) { return send(res, 400, { error: e.message }); }
    }
    // The night shift, now (nightshift.service.ts): it drafts and reports, and changes nothing itself.
    if (url.pathname === "/api/night") {
      try { return send(res, 200, { ok: true, night: await runNight(), ...nightPage() }); }
      catch (e: any) { return send(res, 400, { error: e.message }); }
    }
    // You've read the "While you were away" card.
    if (url.pathname === "/api/night/seen") return send(res, 200, { ok: true, seen: markNightSeen() });
    // Bring one of your pull requests' feedback to the crew ({ url }): what the pull-request
    // trigger does by itself, as one click from the brief. Triggers watching that repository are
    // told it's been dealt with, so the same comments don't start work twice.
    if (url.pathname === "/api/pulls/address") {
      noteAsked();
      const read = await checkPulls();
      const p = read.pulls.find((x) => x.url === body.url);
      if (!p) return send(res, 404, { error: read.error ?? `That pull request isn't one the ${word("camp")} knows of any more.` });
      const item = pullItems([p], false)[0];
      if (!item) return send(res, 400, { error: "Nothing is waiting on that pull request right now." });
      const watching = loadTriggers().find((t) => t.kind === "github-pr" && t.link === p.link);
      const t: Trigger = watching ?? { name: "brief", kind: "github-pr", task: PR_TASK, enabled: true, created: new Date().toISOString(), link: p.link };
      const unseen = (x: Trigger) => x.kind === "github-pr" && x.link === p.link && !x.seen?.includes(item.id);
      if (loadTriggers().some(unseen)) saveTriggers(loadTriggers().map((x) => (unseen(x) ? { ...x, seen: [...(x.seen ?? []), item.id] } : x)));
      return send(res, 200, { ok: true, ...startFromPull(t, item, await briefFor(t, item), "brief") });
    }

    // Triggers ({ action: "add", trigger } | { action: "enable" | "disable" | "delete" | "check", name }).
    if (url.pathname === "/api/triggers") {
      const action = String(body.action ?? "");
      if (action === "add") {
        const t = cleanTrigger(body.trigger);
        if ("error" in t) return send(res, 400, t);
        const list = loadTriggers();
        if (list.some((x) => x.name === t.name)) return send(res, 409, { error: `There's already a trigger named ${t.name}.` });
        saveTriggers([...list, t]);
        void pollTriggers(); // its first look: notes what's already there
        return send(res, 200, { ok: true });
      }
      const name = String(body.name ?? "");
      if (!loadTriggers().some((t) => t.name === name)) return send(res, 404, { error: `No trigger named ${name}.` });
      if (action === "enable" || action === "disable") setTriggerEnabled(name, action === "enable");
      else if (action === "delete") saveTriggers(loadTriggers().filter((t) => t.name !== name));
      else if (action === "check") await pollTriggers();
      else return send(res, 400, { error: "Unknown action." });
      return send(res, 200, { ok: true });
    }

    if (url.pathname === "/api/jobs") {
      const { name, action } = body;
      // { action: "save", job: { name, schedule, timezone?, task, script?, noAgent?, skipExit?, contextFrom?, watch? } }:
      // a new job, or an edit of one. It's you saving it, so its script is approved as saved.
      if (action === "save") {
        const saved = saveJobByHand({ ...(body.job && typeof body.job === "object" ? body.job : {}), ...(typeof name === "string" ? { name } : {}) });
        return "error" in saved ? send(res, 400, saved) : send(res, 200, { ok: true });
      }
      const jobs = loadJobs();
      const job = jobs.find((j) => j.name === name);
      if (!job) return send(res, 404, { error: `No job named "${name}"` });
      if (action === "enable" || action === "disable") {
        saveJobs(jobs.map((j) => (j.name === name ? { ...j, enabled: action === "enable" } : j)));
      } else if (action === "delete") {
        saveJobs(jobs.filter((j) => j.name !== name));
        approveScript(name);
      } else if (action === "approve") {
        // The script was put in (or changed) outside mission control: this is you saying it may run as it now reads.
        approveScript(name, job.script);
        emit({ type: "changed", what: "jobs" });
      } else if (action === "run") {
        if (isPaused()) return send(res, 409, { error: "Outpost is paused: resume it to run a job." });
        if (!queuedJob(name)) enqueue({ label: `job:${name}`, run: (signal, id) => runJob(job, signal, id, { asked: true }) });
      } else {
        return send(res, 400, { error: "Unknown action" });
      }
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: "Not found" });
  } catch (err: any) {
    // A handler that threw without saying what to answer is a fault of the camp's, not of the
    // request: put on file, named by its route (the path only: a query can carry the key).
    const status = Number.isInteger(err?.status) ? err.status : 500;
    if (status >= 500) logError(`route:${String(req.url ?? "").split(/[?#]/)[0].slice(0, 60)}`, err, { method: req.method });
    if (res.headersSent) return void res.end(); // it failed part-way through an answer: nothing more to say
    return send(res, status, { error: err?.message ?? String(err) });
  }
});

// ---------- Staying up, and going down cleanly ----------
// The camp runs for days with work in flight, so one stray error (a socket that reset, a bug in
// a timer) is logged and the camp carries on, instead of every running expedition dying with it.
// Each is also put on file (errlog.store.ts): the terminal it was printed in is long gone by the time anyone asks.
process.on("uncaughtException", (err) => { console.error(`💥 Unexpected error (the ${word("camp")} keeps running):`, err); logError("server", err, { what: "uncaught exception" }); });
process.on("unhandledRejection", (err) => { console.error(`💥 Unhandled rejection (the ${word("camp")} keeps running):`, err); logError("server", err, { what: "unhandled rejection" }); });

// However the camp ends (Ctrl+C, a closed terminal window, `kill`), the work it started ends with
// it: stopping each run also ends the commands it spawned, which run in their own process groups
// and would otherwise be left behind. This part has to be immediate: nothing is waited for on exit.
process.on("exit", () => {
  for (const w of running.values()) { try { w.controller?.abort(); } catch { /* already stopped */ } }
  void closeConnectors();
});
let closing = false;
function shutDown(signal: string) {
  if (closing) process.exit(1); // asked twice: go now
  closing = true;
  keepQueue(); queueKept = false; // what's waiting, and what was running, as the next start finds it
  const stopped = stopWork();
  if (stopped.length || queue.length) console.log(`\n${sign()}  ${word("closing")} (${signal}): stopped ${stopped.length} running, ${queue.length} waiting. ${queue.length ? "What's waiting goes back in the queue when you start again. " : ""}Reply "resume" in a conversation to pick its work back up.`);
  queue.length = 0;
  stopSlackGateway();
  for (const res of streams) res.end();
  server.close();
  // A moment for stopped commands to end and the connectors to close, then out (the exit hooks do the rest).
  void closeConnectors().catch(() => {}).finally(() => setTimeout(() => process.exit(0), 300));
  setTimeout(() => process.exit(0), 3000).unref();
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => shutDown(sig));

// Approvals from your phone (off unless camp/settings.json has a "phone" topic; see phone.service.ts).
startPhoneBridge((askId, answer) => {
  const pending = pendingAsks.get(askId);
  if (!pending) return false;
  pendingAsks.delete(askId);
  pending.resolve(answer);
  return true;
});

startPrWatch();
startReleaseNotes(); // release notes from the merged pull requests, every 48 hours (releases.service.ts); the star chart shows them

// On the subscription: read the plan's usage as the camp starts, and again whenever the page asks
// for its state and the figures are more than five minutes old (it costs nothing; see refreshPlanUsage).
const USAGE_STALE = 5 * 60_000;
const freshenUsage = () => { if (campRuntime() === "claude-code" && Date.now() - usageMeasuredAt() > USAGE_STALE) void refreshPlanUsage(); };
server.on("error", (err: NodeJS.ErrnoException) => {
  console.error(err.code === "EADDRINUSE"
    ? `💥 Port ${PORT} is taken: another ${word("camp")} may be running. Stop it, or set OUTPOST_PORT to a free port.`
    : `💥 ${word("Hq")} couldn't start: ${err.message}`);
  process.exit(1);
});
server.listen(PORT, ACCESS.listen, () => {
  freshenUsage();
  // What was waiting before a restart (queuefile.store.ts): only once this is the camp that's up, so a
  // second start that finds the port taken never runs it beside the first.
  try { restoreQueue(); } catch (e: any) { console.error(`💥 bringing back the queue: ${e?.message ?? e}`); }
  if (PRINT_CODES) {
    console.log(`${sign()}  Outpost ${OUTPOST.name} is up: ${newSignInLink()}`);
    console.log(`   That link signs one browser in, once. After that, the plain address opens by itself there.`);
  } else {
    console.log(`${sign()}  Outpost ${OUTPOST.name} is up: ${HERE}${fromElsewhere() ? `\n   From another machine: ${fromElsewhere()}` : ""}`);
    console.log(`   A browser that has signed in here before opens it by itself. For another, make a sign-in link with: ${linkCommand()}`);
  }
  if (ACCESS.lan) {
    console.log(`   ⚠️  LAN mode: other machines on this network can reach it${fromElsewhere() ? ` (${ACCESS.names.map((n) => addressOf(n, PORT)).join(", ")})` : ", but this machine has no network address just now"}.`);
    console.log(`      It's plain HTTP: for a home network you trust, never a port forwarded to the internet. The terminal pane only opens on this machine.`);
  }
  console.log(`   ${PRINT_CODES ? "Press Enter here for another sign-in link. " : ""}Scheduled jobs run while this is open. Ctrl+C to ${word("close")}.`);
  void announceRuntime();
  // Slack, if it's on (Settings → Connectors): its requests come in here like the page's.
  startSlackGateway(gatewayHost({ base: `http://${ACCESS.listen === "0.0.0.0" ? "127.0.0.1" : ACCESS.listen}:${PORT}`, token: TOKEN, busy: (t) => threadBusy(t) }));
});

// Enter in the camp's terminal: a sign-in link for another browser (or after clearing this one's storage).
rl.on("line", () => console.log(PRINT_CODES ? `   Sign in with: ${newSignInLink()}` : `   Make a sign-in link with: ${linkCommand()}`));

// Say up front what the crew runs on, and warn if the subscription login isn't usable.
async function announceRuntime() {
  if (campRuntime() === "api") return console.log(`   ${word("Crew")} runs on: the API (ANTHROPIC_API_KEY).`);
  const login = await claudeLogin();
  console.log(login.ok
    ? `   ${word("Crew")} runs on: your Claude ${login.plan ? login.plan[0].toUpperCase() + login.plan.slice(1) + " " : ""}subscription, through Claude Code${login.version ? ` ${login.version}` : ""}.`
    : `   ⚠️  ${login.problem}`);
}
