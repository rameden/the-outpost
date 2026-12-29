// What mission control's panels are sent: the whole state of the camp (GET /api/state) and one
// crew member in detail (GET /api/agent). The page imports these types (ui/src/types/camp.ts).
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { hostname } from "node:os";
import { meaningStatus } from "../memory/meaning.service.js";
import { badgesShown, memberBadges } from "../crew/crewbadges.service.js";
import { jiraCrewWrite, agentSettings, budgetUsd, campRuntime, parallelLimit, PARALLEL_MAX, shellSettings, approvalLevel, questLimit, QUESTS_MAX, selfEditAllowed, autoTitlesOn, adhdRepliesOn, fixAttempts, FIX_ATTEMPTS_MAX, reviewChangesOn, reviewOtherProviderOn, reviewProviders, runnerSettings, prWatchOn, pickUpMode, phoneSettings, DEFAULT_TURNS, termActions, memoryCare, smallModel, modelPrices, autoExcluded, uploadKeepDays, learning, skillCommands, standupSettings, settingsTrouble, memoryAuto, SETTINGS_PATH } from "./settings.service.js";
import { chartAddress } from "./hub.service.js";
import { questTally } from "./questtally.service.js";
import { OUTPOST } from "../../config/outpost.js";
import { specOf } from "../../config/roster.js";
import { velocityState } from "../run/velocity.service.js";
import { PACKS, RETIRED } from "../../shared/packs.js";
import { RUNNER_NAMES } from "../../shared/runners.js";
import { openAsks } from "../run/ask.service.js";
import { cutOffWaiting, queuedWork, runningWork } from "../run/queue.service.js";
import { BOOT_ID } from "../run/livefeed.service.js";
import { QM_DEFAULTS, quartermasterSpec } from "../run/quartermaster.service.js";
import { resolveTurns } from "../run/agent.service.js";
import { sandboxAvailable, sandboxKind } from "../run/sandbox.service.js";
import { DEFAULT_ALLOW } from "../run/shell.service.js";
import { canon } from "../../utils/platform.js";
import { loadGoals } from "../run/goals.service.js";
import { CREW, CREW_IDS, ownOf, activePack, crewLeftOut, packsLeftOut, currentName, takesQuests, type CrewId } from "../crew/crew.service.js";
import { readMemory, recentSessions, listOutputs, workspace, ensureWorkspace } from "../memory/memory.service.js";
import { autoState, fixDates, memoryOverview, migratePins, proposals, type AutoState } from "../memory/keeping.service.js";
import { reviews as learningReviews } from "../memory/learning.service.js";
import { unratedRuns } from "../memory/feedback.service.js";
import { wikiPages } from "../memory/wiki.service.js";
import { pendingDetails } from "../skills/forge.service.js";
import { archivedSkills, lastPass, standings } from "../skills/curator.service.js";
import { alwaysFor } from "../skills/skillpacks.service.js";
import { jobProblem, loadJobs, nextRunOf, scriptApproved } from "../jobs/jobs.service.js";
import { inboxEntries, inboxUnread, schedulerOwner } from "../jobs/scheduler.service.js";
import { loadTriggers } from "../jobs/triggers.service.js";
import { peopleOf } from "../integrations/ticketpeople.service.js";
import { GENERAL, history, historyVersion } from "../projects/conversations.service.js";
import { loadLinks } from "../projects/links.service.js";
import { campHooks, repoHooksOf } from "../run/hooks.service.js";
import { claudeHooksOf } from "../run/claudehooks.service.js";
import { serversFound } from "../code/lsp.service.js";
import { lastCaughtUp } from "../jobs/nightcatchup.service.js";
import { prStates, needsYou } from "../projects/pulls.service.js";
import { connectorStatus, mcpToolsFor } from "../integrations/mcp.service.js";
import { phoneConfig, phoneStatus } from "../integrations/phone.service.js";
import { planStoreExists } from "../chatgpt/auth-store.service.js";
import { voiceState } from "../integrations/voice.service.js";
import { jiraStatus, writeBackSettings } from "../integrations/jira.service.js";
import { linearStatus, linearWriteSettings } from "../integrations/linear.service.js";
import { figmaStatus } from "../integrations/figma.service.js";
import { slackStatus } from "../integrations/slack.service.js";
import { calendarStatus } from "../integrations/gcal.service.js";
import { DEFAULT_MODEL, offeredDefault, resolveModel } from "../../providers/models.provider.js";
import { claudeLogin } from "../../providers/claude-code.provider.js";
import { anthropicKeyState, providersState } from "../../providers/providers.provider.js";
import { runnerHidden } from "../../providers/acp.provider.js";
import { allQuests, isSmall, recentQuests, questCost, spendOf, type QuestEntry } from "../../stores/questlog.store.js";
import { creditState, planLimits, pausedUntil, pauseMessage, limitLabel, usageMeasuredAt } from "../../stores/limits.store.js";
import { pauseState } from "../../stores/pause.store.js";
import { isMissing, noteUnread, unreadFiles, UnreadableFile } from "../../utils/atomic.js";

// ---------- State for the panels ----------
// One part of the state. A file it's made from that can't be read leaves that part empty, and the
// file is named in `unreadable`: the page still gets the rest, and can say what's wrong, where a throw
// would leave it with nothing at all. Only that: any other error is a bug, and still fails the request.
const saidUnread = new Set<string>(); // the terminal hears of each once
function part<T>(make: () => T, empty: T): T {
  try { return make(); } catch (err) {
    const { code, path } = err as NodeJS.ErrnoException;
    if (!(err instanceof UnreadableFile) && !(typeof code === "string" && typeof path === "string")) throw err;
    if (path && !isMissing(err)) { // (gone since it was listed: nothing's wrong)
      noteUnread(path, err);
      const key = `${process.cwd()}|${path}`;
      if (!saidUnread.has(key)) { saidUnread.add(key); console.error(`⚠️  ${(err as Error).message}`); }
    }
    return empty;
  }
}
// The files that can't be read now, by name, for the header and Settings to say. The settings file has
// a line of its own (settingsTrouble), which says what's in force meanwhile.
const unreadable = () => unreadFiles().filter((f) => f.path !== SETTINGS_PATH);

// What "Always allow" kept on approval cards, by the folder each was approved for (approvalFolder in
// tools.tool.ts), with that folder as the page says it: null for this outpost's own (the page has the
// word for it), a linked folder by its name, or the path of one that isn't linked any more (where
// nothing runs, so it's only there to remove).
function allowedIn(): { folder: string; where: string | null; allow: string[]; exact: string[] }[] {
  const folders = shellSettings().folders;
  if (!folders || typeof folders !== "object") return [];
  const lines = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const here = canon(process.cwd()), links = loadLinks();
  return Object.entries(folders).map(([folder, kept]) => {
    const link = links.find((l) => canon(l.path) === folder);
    return { folder, where: folder === here ? null : link ? `links/${link.name}` : folder, allow: lines(kept?.allow), exact: lines(kept?.exact) };
  }).filter((f) => f.allow.length || f.exact.length);
}

// Spending from the quest log: every API call is logged once (the Quartermaster's own calls,
// and each quest's), so summing entries doesn't double count (questtally.service.ts does the summing).
function spending(quests: ReturnType<typeof questTally>) {
  const now = Date.now();
  const day = new Date(); day.setHours(0, 0, 0, 0);
  let { today, week, total } = quests;
  const byAgent = { ...quests.byAgent };
  // Learning reviews (learning.service.ts) are logged apart from the runs they looked at, so they're added
  // here: the totals are everything spent, and `reviews` is how much of each was reviews.
  const reviews = { today: 0, week: 0, total: 0, count: 0 };
  const guessed = { ...quests.guessed, byAgent: { ...quests.guessed.byAgent } }; // (how much of it is a guess, in lines from before a model with no known price counted as nothing)
  for (const r of part(() => learningReviews(), [])) {
    const c = r.costUsd, t = new Date(r.time).getTime();
    total += c; reviews.total += c; reviews.count += r.count ?? 1;
    const guess = r.guessedUsd ?? 0;
    guessed.total += guess;
    if (t >= day.getTime()) { today += c; reviews.today += c; guessed.today += guess; const who = CREW[r.agent as CrewId]?.name; if (who) { byAgent[who] = (byAgent[who] ?? 0) + c; if (guess) guessed.byAgent[who] = (guessed.byAgent[who] ?? 0) + guess; } }
    if (now - t < 7 * 86_400_000) { week += c; reviews.week += c; guessed.week += guess; }
  }
  return { today, week, total, byAgent, reviews, small: quests.small, guessed };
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

export async function agentDetail(id: CrewId) {
  const c = CREW[id];
  const spec = id === "quartermaster" ? quartermasterSpec() : specOf(id)!;
  const { model, effort } = resolveModel({ id, model: spec.model, effort: spec.effort });
  const runs = recentQuests(Number.MAX_SAFE_INTEGER).filter((q) => currentName(q.character) === c.name).reverse();
  const done = runs.filter((r) => r.status === "done").length;
  const spent = spendOf(runs);
  ensureWorkspace(id);
  const memoryFile = workspace(id).memory;
  const mcp = takesQuests(id) ? await mcpToolsFor(id, undefined, { looking: true }) : []; // Velocity's crew member works the app, and no connector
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
    model, effort: effort ?? "default", defaultModel: offeredDefault(spec.model ?? DEFAULT_MODEL), defaultEffort: spec.effort ?? "default",
    overridden: !!(agentSettings(id).model || agentSettings(id).effort),
    xp: done * 10,
    // Their badges, every step with its date, and what's counted toward the next (crewbadges.service.ts). Null with badges off.
    badges: memberBadges(id),
    stats: {
      runs: runs.length,
      done,
      successRate: runs.length ? Math.round((100 * done) / runs.length) : null,
      cost: spent.usd, guessed: spent.guessed, // guessed: how much of it is on a model whose price wasn't known
      avgSeconds: runs.length ? Math.round(runs.reduce((s, r) => s + r.seconds, 0) / runs.length) : null,
      lastActive: runs[0]?.time ?? null,
    },
    runs: linked.slice(0, 100).map((r) => ({ ...r, cost: questCost(r) })),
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
// finishedSeen: the same for finishedLately, by its own stamp.
// here: is the browser asking on the camp's own machine? Some settings are changed only there (see onlyHere).
// lan: the addresses your other machines reach it at (LAN mode), or null: the server knows, and says.
export async function state(full: boolean, historySeen: string | undefined, here: boolean, lan: string[] | null, finishedSeen?: string): Promise<CampState> {
  return fullState(full, historySeen, here, lan, finishedSeen);
}
async function fullState(full: boolean, historySeen: string | undefined, here: boolean, lan: string[] | null, finishedSeen?: string) {
  let historyNow = historyVersion();
  const sameHistory = !full && historySeen === historyNow;
  const read = part<QuestEntry[] | null>(() => allQuests(), null);
  const all = read ?? [];
  const tally = questTally(all);
  const finishedNow = read ? tally.finishedVersion : "unread"; // (as for history, below: a page that has them keeps them)
  const sameFinished = !full && !!finishedSeen && (!read || finishedSeen === finishedNow);
  const none = <T,>(make: () => T): T => (full ? make() : (undefined as T)); // not sent: the page keeps what it had
  // One that can't be read isn't what this stamp says, so it goes out under another: a page that has
  // your conversations keeps them, and it's asked for again on every refresh until it can be read.
  const past = () => part(() => history(), null) ?? (historyNow = "unread", full || !historySeen ? { projects: [{ id: GENERAL, name: "General" }], conversations: [] } : undefined as unknown as ReturnType<typeof history>);
  return {
    bootId: BOOT_ID,
    ...(here && process.env.CAMP_CHATGPT_PLAN === "1" ? { planAvailable: true } : {}),
    // Plan off, but an account may still be signed in: Settings offers to unlock and sign out only.
    ...(here && process.env.CAMP_CHATGPT_PLAN !== "1" && planStoreExists() ? { planSignOut: true } : {}),
    here,
    characters: CREW_IDS.map((id) => {
      const c = CREW[id];
      const base = id === "quartermaster" ? QM_DEFAULTS : specOf(id);
      const { model, effort } = resolveModel({ id, model: base?.model, effort: base?.effort });
      const override = agentSettings(id);
      return {
        id, name: c.name, emoji: c.emoji, role: c.role, personality: c.personality,
        // A crew member you added: everything the dialog needs to show and edit them.
        custom: !!c.custom, color: c.color ?? null,
        ...(c.custom ? { handles: c.handles, notFor: c.notFor, persona: (ownOf(id) ?? c).persona ?? "", abilities: c.abilities ?? {}, aliases: (ownOf(id) ?? c).aliases,
          // Their own name and icon (what the dialog edits), and their names under theme packs.
          ownName: (ownOf(id) ?? c).name, ownEmoji: (ownOf(id) ?? c).emoji, matchTheme: !!ownOf(id)?.matchTheme, themed: ownOf(id)?.themed ?? {},
          // The drawing made for them, if one was: it's in their ring in place of the emoji.
          mark: c.mark ?? null } : {}),
        model, effort: effort ?? "default",
        maxTurns: resolveTurns({ id, maxTurns: base?.maxTurns }), defaultMaxTurns: base?.maxTurns ?? DEFAULT_TURNS,
        defaultModel: offeredDefault(base?.model ?? DEFAULT_MODEL), defaultEffort: base?.effort ?? "default",
        overridden: !!(override.model || override.effort || override.maxTurns),
        helpers: id !== "quartermaster" && takesQuests(id) && override.helpers === true, // may send helpers of its own while it works
        // Velocity's crew member: with the crew while Velocity is on, and never sent a quest. Their model is Velocity's setting.
        ...(takesQuests(id) ? {} : { velocity: true }),
      };
    }),
    // The theme pack that's on, and every pack there is: the page needs the others' names for the
    // seven too, to know whose an old name in the history is.
    pack: activePack().id,
    packs: PACKS,
    // Packs of yours in camp/packs.json that didn't pass the check, and why (Settings says so), and
    // the names your packs used to give, by crew id: old history is still written with them.
    packsLeftOut: packsLeftOut(),
    // The same for crew members you added, in camp/crew.json (Settings → Crew says so).
    crewLeftOut: crewLeftOut(),
    packNamesBefore: RETIRED,
    // Other models you've connected (DeepSeek, Gemini, Groq, OpenAI, OpenRouter): which, and how many models each offers. Never a key.
    providers: none(() => providersState()),
    anthropic: anthropicKeyState(),
    // Velocity (velocity.service.ts): whether it's on, and how it's set. Its crew member is in `characters` only while it is.
    velocity: velocityState(),
    // Reading aloud (voice.service.ts): whether ElevenLabs is connected, and which voice and model read. Never the key.
    voice: voiceState(),
    // What's remembered, line by line, and what's waiting for your say (keeping.service.ts).
    // (Pinned notes left in old files are offered as rules first, once: migratePins.)
    // (Doubled dates and empty notes are put right once too: fixDates, an automatic change you can undo.)
    memory: none(() => { part(migratePins, undefined); part(fixDates, undefined); return part(() => memoryOverview(), []); }),
    // Sent on every refresh, light ones too: the inbox's count (header, sidebar, Today) includes them,
    // and the crew proposes them after a run has ended, from any page.
    memoryProposals: part(() => proposals(), []),
    // What memory's upkeep did on its own this week, with undo, and what's waiting out its veto window (levels.service.ts).
    memoryAuto: none(() => part<AutoState>(() => autoState(), { setting: memoryAuto(), changes: [], held: [], breakers: [], trust: [] })),
    memories: none(() => CREW_IDS.map((id) => ({ id, name: CREW[id].name, emoji: CREW[id].emoji, memory: part(() => readMemory(id), ""), sessions: recentSessions(id, 1000).length }))),
    xp: tally.xp,
    // Crew badges, by crew id: what each has earned, their streak, and whether one is new to you
    // (crewbadges.service.ts). On every refresh, as levels are: both sit on a crew card.
    badges: badgesShown(),
    // When the expeditions of the last fortnight that went well finished (Halloween's pumpkins are carved from them).
    // Left out when the page has them already: they're most of a light answer and seldom change.
    finishedLately: sameFinished ? (undefined as unknown as string[]) : tally.finishedLately,
    finishedVersion: finishedNow,
    running: [...runningWork().values()].map((w) => ({ id: w.id, label: w.label, task: w.task ?? "" })),
    queued: queuedWork().map((w) => ({ id: w.id, label: w.label, task: w.task ?? "", after: w.after ?? null, held: w.held ?? null, ...(w.retext ? { text: w.said ?? "" } : {}) })),
    // Runs a restart cut off that wait on you to say (queue.service.ts): set to ask, or cut off twice in a row.
    cutOff: cutOffWaiting(),
    parallel: parallelLimit(),
    sandbox: { on: shellSettings().sandbox === true, available: sandboxAvailable(), kind: sandboxKind() },
    // Everything the Settings page shows that isn't already above.
    settings: {
      approval: approvalLevel(),
      allow: shellSettings().allow ?? [],
      exact: shellSettings().exact ?? [],
      allowedIn: allowedIn(), // what "Always allow" kept, by the folder each was approved for (allow and exact above have none: they hold in every folder)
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
      campHooks: campHooks(), // the camp's own hooks, for every conversation (hooks.service.ts)
      autoTitles: autoTitlesOn(),
      adhdReplies: adhdRepliesOn(),
      uploadKeepDays: uploadKeepDays(), // null: uploads are never deleted by themselves
      fixAttempts: fixAttempts(),
      fixAttemptsMax: FIX_ATTEMPTS_MAX,
      reviewChanges: reviewChangesOn(),
      reviewOtherProvider: reviewOtherProviderOn(),
      reviewers: none(() => reviewersNow()), // the providers that may be approved to review changes, and whether each is
      prWatch: prWatchOn(),
      pickUp: pickUpMode(), // a run a restart cut off: picked up by itself, asked about, or left
      termActions: termActions(),
      memoryCare: memoryCare(),
      meaning: meaningStatus(), // finding memory by meaning: the switch, the model and how much is embedded (meaning.service.ts)
      learning: learning(), // the learning review and the skills curator (Settings → Skills)
      smallModel: smallModel(),
      autoExclude: autoExcluded(), // models Auto never picks
      modelPrices: modelPrices(), // what you've said other providers' models cost (costs.service.ts)
      jiraWrite: writeBackSettings(),
      jiraCrewWrite: jiraCrewWrite(), // whether the crew has jira_write (jirawrite.tool.ts)
      standup: standupSettings(),
      linearWrite: linearWriteSettings(),
      // Phone approvals: whether a topic is set, never the topic itself (it's what answers an ask
      // from a phone). Settings → Phone on this machine reads it from GET /api/phone.
      // failing: notifications aren't getting through at the moment: since when, what ntfy said, how many were given up on.
      phone: { topicSet: !!phoneSettings().topic, server: phoneSettings().server ?? "", approve: phoneSettings().approve ?? null, on: !!phoneConfig(), ...phoneStatus() },
      runtimeLocked: process.env.CAMP_RUNTIME ?? null,
      outpost: OUTPOST.name, // this outpost's name ("Tosche Station"); Settings, General renames it
      outpostDescription: OUTPOST.description ?? "", // what it's for, in the user's words; Settings, General edits it
      chart: chartAddress(process.env.CAMP_CHART), // the star chart that started this outpost, if one did: the header links back to it
      // The machine this outpost runs on ("OP-NUC"), without the .local a Mac adds: the header names it
      // when the page is open on another machine (over the network, or the desktop app's remote mode).
      machine: hostname().replace(/\.local$/i, ""),
      // Where it can be reached from: only here, or (LAN mode) your other machines, at these addresses.
      lan,
    },
    installedSkills: none(() => part(() => installedSkills(), [])),
    archivedSkills: none(() => part(() => archivedSkills(), [])), // skills the curator set aside (skills/_archive): kept, and one click to restore
    curator: none(() => lastPass()),               // its last look: when, and what it moved
    reviews: none(() => part(() => learningReviews().filter((r) => r.kind !== "past").slice(-40).reverse(), [])), // the latest learning reviews, for Usage
    limits: campRuntime() === "claude-code" ? planLimits().map((l) => ({ ...l, label: limitLabel(l.type) })) : [],
    credit: campRuntime() === "claude-code" ? creditState() : null, // extra usage: running on credit, and how much is left
    limitsMeasured: usageMeasuredAt() || null, // when the plan's own usage figures were last read
    pausedUntil: pausedUntil(),
    pauseMessage: pausedUntil() ? pauseMessage(pausedUntil()!) : null,
    jobsRunBy: schedulerOwner()?.owner ?? null, // "ui" (here), "watch" (a terminal or background watcher), or nobody yet
    phone: !!phoneConfig(),
    asks: openAsks(),
    paused: pauseState(), // everything is paused by you (camp/PAUSE): { since?, reason? }, or null
    settingsTrouble: settingsTrouble(), // why the settings file can't be used, and what's in force meanwhile, or null
    goals: loadGoals(),
    // next: when it next comes due, worked out here so the page needn't know cron. scriptApproved: false means its script won't run until you approve it.
    jobs: loadJobs().map((j) => ({ ...j, next: j.enabled ? nextRunOf(j)?.toISOString() ?? null : null, ...(jobProblem(j) ? { problem: jobProblem(j)! } : {}), ...(j.script ? { scriptApproved: part(() => scriptApproved(j), false) } : {}) })),
    triggers: loadTriggers().map(({ seen, had, tries: _tries, ...t }) => ({ ...t, seen: (seen?.length ?? 0) + Object.keys(had ?? {}).length })),
    quests: none(() => all.slice(-2_000).filter((q) => !isSmall(q)).slice(-80).reverse().map((q) => ({ ...q, cost: questCost(q) }))),
    spend: spending(tally),
    budgetUsd: budgetUsd() ?? null,
    connectors: full ? await connectorStatus() : (undefined as unknown as Awaited<ReturnType<typeof connectorStatus>>),
    wiki: none(() => part(() => wikiPages(), [])),
    skills: part(() => pendingDetails(), []),
    inboxCount: part(() => inboxUnread(), 0), // for the badge in Settings' own menu: what you haven't marked as read
    unrated: part(() => unratedRuns(), { count: 0 }),    // runs from the last two weeks you haven't given a thumb, and the newest of them (feedback.service.ts)
    inbox: none(() => part(() => inboxEntries(), [])),
    links: ((caughtUp) => loadLinks().map((l) => ({ ...l, repoHooks: repoHooksOf(l), claudeHooks: claudeHooksOf(l), lspFound: serversFound(l), caughtUp: caughtUp(l) })))(lastCaughtUp()), // (with what its repository's .outpost/hooks.json and .claude/settings.json say, for the trust prompt, the language servers it has, and its last catch-up with its remote)
    history: sameHistory ? (undefined as unknown as ReturnType<typeof history>) : past(), // your conversations, filed under projects (the sidebar)
    historyVersion: historyNow, // (read after `history`, which may change it)
    jira: jiraStatus(),   // whether your Jira account is linked, and as whom (never the token)
    linear: linearStatus(), // the same for Linear (never the key)
    ticketPeople: { jira: peopleOf("jira"), linear: peopleOf("linear") }, // whose tickets count when nobody is watching, per tracker, beside your own (ticketpeople.service.ts)
    figma: figmaStatus(),   // and for Figma (never the token)
    slack: slackStatus(), // whether Slack is on, who may use it, and whether it's connected (never a token)
    gcal: calendarStatus(), // whether your Google Calendar is linked, as whom, and whether the crew may add events (never a token)
    // The pull requests of recent worktrees, as the camp last saw them (prs.ts). attention: there's something new to look at.
    prs: prStates().map((p) => ({ ...p, attention: needsYou(p) })),
    runtime: campRuntime(),
    login: campRuntime() === "claude-code" ? await claudeLogin() : null,
    // Files of the outpost's that are there but can't be read, and why: what they hold is missing above.
    unreadable: unreadable(), // (last, once everything has been read)
  };
}

// Who could stand in as the reviewer of the crew's changes (shown under Settings → Limits & budget):
// each other provider that's connected, with whether you've approved it under Settings → Models, and
// each runner that's switched on there (switching it on is its approval). Claude is the camp's own.
export type ReviewerOption = { id: string; name: string; approved: boolean; usable: boolean };
function reviewersNow(): ReviewerOption[] {
  const approved = new Set(reviewProviders());
  const out: ReviewerOption[] = [];
  for (const p of providersState()) if (p.connected) out.push({ id: p.id, name: p.name, approved: approved.has(p.id), usable: true });
  for (const [id, name] of Object.entries(RUNNER_NAMES)) if (runnerSettings(id).on && !runnerHidden(id)) out.push({ id, name, approved: true, usable: true });
  return out;
}
