// Per-agent model and effort, chosen from mission control (or /model in the terminal).
// Stored in camp/settings.json and read at the start of every run, so a change applies to
// that agent's next quest without restarting anything. Anything not set falls back to the
// defaults in code (roster.ts / quartermaster.service.ts).

import { existsSync, statSync } from "node:fs";
import { changingFile, keepDamaged, readJsonOr, writeJsonAtomic } from "../../utils/atomic.js";
import { emit } from "../run/events.service.js";
import type { CrewId } from "../crew/crew.service.js";
import { DEFAULT_PACK, isPack } from "../../shared/packs.js";
import type { BadgesShown } from "../../shared/crewbadges.js";
import { oneLine } from "../../utils/text.js";
import { AUTO_SETTINGS, type AutoSetting } from "../memory/levels.service.js";
import { campFile } from "../../config/paths.js";
import { pricesFrom } from "../run/costs.service.js";

export const SETTINGS_PATH = campFile("settings.json");
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];
// maxTurns: how many replies (each with its tool calls) one run may take before it stops.
// helpers: this crew member may send helpers of its own while it works (see quartermaster.service.ts).
export type AgentSettings = { model?: string; effort?: Effort; maxTurns?: number; helpers?: boolean };
export const DEFAULT_TURNS = 20;
export const TURNS_MIN = 5;
export const TURNS_MAX = 200;
// A crew member's run that uses all its turns without finishing carries on, with its context
// intact, for up to this many more allowances of the same size before it stops and hands off.
// Briefing a fresh run instead meant it started cold and read the whole project again. (Scheduled
// jobs and the Quartermaster's own run don't carry on: see agent.service.ts.)
export const TURN_EXTENSIONS = 2;
// sandbox: on macOS, run commands with no network and writes limited to the working folder, without asking (see sandbox.service.ts).
// deny / ask: patterns (with * for anything) a command is checked against before anything else:
// a denied one never runs, whatever else would allow it; an "ask" one always waits for you, even
// in the sandbox. reviewer: the smallest model clears routine commands before you're asked (reviewer.service.ts).
// allowHosts: hosts a sandboxed command may reach, through the camp's proxy (netproxy.service.ts; macOS).
// god: every command runs without asking, outside the sandbox (your deny and ask rules still hold).
// folders: what "Always allow" on an approval card kept, by the folder it was approved for: there it
// runs unasked, and nowhere else. allow / exact themselves have no folder (the lines you write in
// Settings, and what was kept before folders were saved): see approvalOf in shell.service.ts.
export type FolderAllowed = { allow?: string[]; exact?: string[] };
export type ShellSettings = { autoApprove?: boolean; allow?: string[]; exact?: string[]; folders?: Record<string, FolderAllowed>; sandbox?: boolean; god?: boolean; deny?: string[]; ask?: string[]; reviewer?: boolean; explain?: boolean; allowHosts?: string[] };
// Phone notifications through an ntfy server (see phone.service.ts). Off unless a topic is set.
export type PhoneSettings = { server?: string; topic?: string; approve?: string[] };
type Settings = {
  agents: Partial<Record<CrewId, AgentSettings>>;
  budgetUsd?: number;     // stop an expedition once it has spent this much (all agents together)
  shell?: ShellSettings;  // which shell commands run without asking (see shell.service.ts)
  runtime?: "claude-code" | "api";
  uploads?: { keepDays?: number }; // delete uploads nothing uses once they're this many days old (uploads.service.ts); never, unless set
  hooks?: unknown[];       // the camp's own hooks, for every conversation: SessionStart, UserPromptSubmit (hooks.service.ts cleans them)
  compactAt?: number;      // the share of a model's context (0.3 to 0.95) at which a long run's transcript is compacted (compaction.service.ts), or sooner on a Claude model (compactsAt, windows.provider.ts); 0.7 unless set, 0 for never
  refusalFallback?: boolean; // on the API: a request a model declines is carried on by another Claude model (on unless false)
  parallel?: number;      // how many expeditions mission control runs at once (the rest wait)
  questsAtOnce?: number;  // how many dispatched quests run at once, across every expedition
  pickUp?: PickUpMode;    // a run a restart cut off: picked up by itself ("on", unless set), offered on a card ("ask"), or left ("off")
  selfEdit?: boolean;     // let agents change files in the folder the camp's own code is in (read-only to them otherwise: see isOwnCode in tools.tool.ts)
  autoTitles?: boolean;   // name new conversations with the smallest model (titles.service.ts)
  adhdReplies?: boolean;  // the crew writes ADHD-style replies (config/replystyle.ts, added to every prompt in agent.service.ts)
  crewBadges?: "quiet" | "off"; // where crew badges show: everywhere (unless set), on cards and pages only, or nowhere (shared/crewbadges.ts); counted either way
  pack?: string;          // the theme pack: what the crew are called, in the page and in their own prompts (packs.ts)
  phone?: PhoneSettings;
  jiraFilter?: string;    // which Jira tickets are pulled in (JQL); see jira.service.ts
  fixAttempts?: number;   // how many times a quest is sent back to fix its own failing checks (0 = never)
  reviewChanges?: boolean; // have the Warden review what changed before the Quartermaster reports
  browserLookback?: boolean; // the built-in browser keeps the last five minutes of your tabs, for a bug report after the fact (lookback.service.ts); off unless true
  reviewOtherProvider?: boolean; // have that review done by a model from a different maker than the author's, when an approved provider can take it (crossreview.service.ts); off unless true
  runFoundChecks?: boolean; // in a folder with no checks of its own, run the ones the camp finds there (verify.service.ts); off unless true
  prWatch?: boolean;       // look at the pull requests of recent worktrees now and then (pulls.service.ts); on unless false
  githubLogin?: string;    // the GitHub account this outpost works as: its gh calls, pushes and pull requests (github.service.ts); gh's active account unless set
  jiraWrite?: JiraWrite;   // what the camp may write to Jira (jira.service.ts); nothing unless "on"
  jiraCrewWrite?: boolean; // whether the crew has jira_write (jirawrite.tool.ts): a ticket, a description or a comment, each on a card you approve; off unless true
  standup?: { boardId?: number; people?: StandupPersonSetting[]; hidden?: string[] }; // Standup view: Jira board, saved route order, hidden people (standup.service.ts)
  linearFilter?: LinearFilter; // which Linear issues are pulled in (linear.service.ts); yours and not done unless set
  linearWrite?: JiraWrite; // what the camp may write to Linear (linear.service.ts): the same moments as Jira's; nothing unless "on"
  ticketPeople?: { jira?: TicketPerson[]; linear?: TicketPerson[] }; // whose tickets and comments count when nobody is watching, per tracker, beside your own (ticketpeople.service.ts); nobody's unless listed
  providersApproved?: string[];             // other providers you've said may be sent confidential projects' work (approved where you work, say)
  smallModel?: string;                      // what does the camp's own small jobs (titles, tidying a memory, suggestions): a Claude model, or "<provider>:<model>", or "auto"
  memoryCare?: { tidy?: boolean; suggest?: boolean; auto?: AutoSetting; generalFeedback?: boolean }; // looking after what the crew remembers (see keeping.service.ts; auto: levels.service.ts; generalFeedback: feedback.service.ts)
  semanticRecall?: boolean;                 // false: memory is found by words alone (see meaning.service.ts). On unless turned off.
  // The learning loop: the review that proposes memory and skills while a run goes (review.ts), and the curator that shelves skills nobody uses (curator.service.ts).
  learning?: { review?: boolean; every?: number; curator?: boolean; staleDays?: number; archiveDays?: number; everyDays?: number };
  termActions?: TermAction[];               // the terminal's quick actions: your own commands, a click away (at most five)
  alwaysSkills?: Record<string, string[]>; // crew member → the skills ("<owner>/<name>") loaded into every one of their prompts, not just listed
  skillCommands?: Record<string, SkillCommand[]>; // "<owner>/<name>" → the scripts of an imported skill that run without asking (skillpacks.service.ts)
  drive?: { brief?: boolean; briefAt?: string; briefNews?: boolean; retro?: boolean; debrief?: boolean; night?: boolean; nightFrom?: string; nightTo?: string; restart?: boolean; restartAt?: string; catchUp?: boolean; catchUpAt?: string }; // what the camp does unasked: a brief each weekday morning (brief.service.ts), a retro each week (reports.service.ts), a debrief when a ticket is done (reports.service.ts)
  // Runners: other companies' coding CLIs run over the Agent Client Protocol (acp.provider.ts). on: off unless true. connect: its own
  // sign-in ("signin", the default) or a provider's key the camp holds. auto: its models Auto may pick (none unless listed).
  // held: by way of connecting, what a check found that keeps it from being run until a check passes (acp.provider.ts: heldBackFor).
  // inFull: by way of connecting, whether the last check that passed found its reports of the camp's tools carrying the tool's name and input (reportsInFull).
  runners?: Record<string, { on?: boolean; connect?: string; auto?: string[]; held?: Record<string, string>; inFull?: Record<string, boolean> }>;
  autoExclude?: string[];  // models (or id prefixes, like "openrouter:") Auto never picks (routing.service.ts); set in Settings → Models, or by hand
  modelPrices?: Record<string, ModelPrice>; // what another provider's model costs you, by id ("groq:kimi-k3") or for all of a provider's ("groq:"); 0 and 0 is free (costs.service.ts)
  processes?: { perRun?: number; perCamp?: number }; // the crew's background processes (procs.service.ts): how many one run, and the whole outpost, may have running
};
// Writing to Jira is off unless you turn it on. With it on, the camp comments on a ticket when
// work starts from it and when its pull request opens, and (if you name a status) moves it.
export const JIRA_MOMENTS = ["start", "review", "pr", "merged"] as const;
export type JiraMoment = (typeof JIRA_MOMENTS)[number];
// skip: the moments you've turned off (every moment is on until you do).
export type JiraWrite = { on?: boolean; startStatus?: string; reviewStatus?: string; prStatus?: string; doneStatus?: string; skip?: JiraMoment[] };
// Standup settings (standup.service.ts): the Jira board to read the active sprint from, the saved
// route order (including people added by name who may have no tickets yet), and hidden accountIds.
export type StandupPersonSetting = { id: string; name: string };
export type StandupSettings = { boardId: number | null; people: StandupPersonSetting[]; hidden: string[] };
// Which Linear issues the camp pulls in. team: a team's key (ENG), every team when empty. state: a
// workflow state's name ("In Review"), or empty for any that isn't done or canceled. assignee: "me",
// "anyone", "none" (unassigned), or a person's name or email. label: a label's name, any when empty.
export type LinearFilter = { team?: string; state?: string; assignee?: string; label?: string };
// A command an imported skill may run without asking. For one of the skill's own scripts: the
// command as it's typed, the script it runs, and that file's fingerprint when you approved it (a
// script that has changed since asks again). Otherwise just a command prefix, like "pnpm add".
export type SkillCommand = { prefix: string; file?: string; sha256?: string };

// The file is parsed once and kept until it changes: one refresh of the page asks for a setting
// dozens of times, every command asks again, and the file holds every "always allow" you've given.
// The file's stamp is taken on every call (before it's read, so a change in between is caught the
// next time), which is how an edit by hand or by another camp process is picked up. The folder is
// in the stamp too, so a camp somewhere else (each test file has its own) never sees this one's.
// A write that replaces the file (atomic.ts) is a new file, which is what the inode is there to tell.
let cache: { stamp: string; s: Settings } | null = null;
function stampOf(): string {
  let st;
  try { st = statSync(SETTINGS_PATH, { throwIfNoEntry: false }); } catch { /* can't be looked at: as good as missing */ }
  return `${process.cwd()}|${st ? `${st.mtimeMs}:${st.size}:${st.ino}` : "none"}`;
}
// What's kept is frozen all the way down, so nothing given it can change what the next caller reads.
function frozen<T>(v: T): T {
  if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); for (const x of Object.values(v)) frozen(x); }
  return v;
}
// A part of the settings that's the caller's own, to keep or change as it likes.
const own = <T>(v: T): T => structuredClone(v);

// A new outpost's settings, before there's a file. Each save writes the whole object, so what's
// set here is written down the first time anything is changed, and from then on it's that outpost's
// own setting. generalFeedback starts off here (each project keeps to its own feedback), while a
// file that leaves it out still means on: that's how outposts made before this have it saved.
const FRESH = (): Settings => ({ agents: {}, memoryCare: { generalFeedback: false } });

// What stands in for settings that are there but can't be read, with none read before in this
// process: every command asks, and a run a restart cut off is offered rather than picked up.
const STRICT = (): Settings => ({ ...FRESH(), shell: { autoApprove: false, sandbox: false }, pickUp: "ask" });

// The settings as last read well here, for when the file no longer can be; and what's wrong with
// it now, if anything is. strict: the strict ones are standing in.
let good: { camp: string; s: Settings } | null = null;
let wrong: { camp: string; how: "closed" | "damaged"; strict: boolean } | null = null;
const CLOSED = Symbol("can't be opened"), DAMAGED = Symbol("can't be parsed, or isn't there");

// What's wrong with the settings file, in words for the page, or null.
export function settingsTrouble(): string | null {
  read();
  if (wrong?.camp !== process.cwd()) return null;
  return `${SETTINGS_PATH} ${wrong.how === "closed" ? "couldn't be opened" : "has a mistake in it and couldn't be read"}. ` +
    (wrong.strict ? "Until it can be, every command asks you first, and your command rules, budget cap and other settings aren't in force. " : "The settings from before are still in force. ") +
    (wrong.how === "closed" ? "Nothing you change is saved until it can be opened."
      : wrong.strict ? "Nothing you change is saved until you fix the file, or delete it to start again. A copy of it is kept beside it."
      : "A copy of it is kept beside it. The next change you save here replaces the file.");
}
// Said once in the conversation when it starts; the page shows it for as long as it lasts.
function trouble(now: typeof wrong) {
  if (JSON.stringify(now) === JSON.stringify(wrong)) return;
  wrong = now;
  if (now) emit({ type: "notice", who: "Settings", emoji: "⚠️", depth: 0, text: settingsTrouble()! });
  emit({ type: "changed", what: "settings" });
}

// The settings as they are, to look at: shared, and frozen. Anything handed on from here that
// isn't a plain value goes through own().
function read(): Settings {
  const stamp = stampOf();
  if (cache?.stamp === stamp) return cache.s;
  // A new outpost's settings are for one with no file. When there's a file that can't be opened, or
  // that isn't settings (a hand-edit typo: a copy is kept aside, atomic.ts), the ones last read here
  // stay in force, else the strict ones do: losing the file never loosens what runs without you.
  const camp = process.cwd();
  const s = readJsonOr(SETTINGS_PATH, DAMAGED, () => CLOSED);
  if (s === CLOSED) {
    // Not kept under the file's stamp, which is the same once it can be opened again.
    const known = good?.camp === camp ? good.s : null;
    cache = null;
    trouble({ camp, how: "closed", strict: !known });
    return known ?? frozen(STRICT());
  }
  const usable = !!s && typeof s === "object" && !Array.isArray(s);
  if (!usable && existsSync(SETTINGS_PATH)) {
    if (s !== DAMAGED) keepDamaged(SETTINGS_PATH, new Error("it isn't an object of settings"));
    const known = good?.camp === camp ? good.s : null;
    cache = { stamp, s: known ?? frozen(STRICT()) };
    trouble({ camp, how: "damaged", strict: !known });
    return cache.s;
  }
  const kept = frozen(usable ? { ...(s as Settings), agents: (s as Settings).agents ?? {} } : FRESH());
  cache = { stamp, s: kept };
  good = { camp, s: kept };
  trouble(null);
  return kept;
}
// The settings to change and save: a copy, so a change that's never saved (or a save that fails) leaves no trace.
// Every setter below loads, changes and saves under the file's lock (changingFile): a run in another
// process (the terminal, the watcher) may be allowing a command or setting a runner aside at the same
// moment, and whichever saved second would put back the settings as it read them.
const load = (): Settings => own(read());

function save(s: Settings) {
  // The strict settings are the outpost's stand-in, not your choice: they're never written over yours.
  if (wrong?.strict && wrong.camp === process.cwd() && existsSync(SETTINGS_PATH)) throw new Error(`That wasn't saved. ${settingsTrouble()}`);
  writeJsonAtomic(SETTINGS_PATH, s, { mode: 0o600 }); // it can hold your phone topic: yours to read, nobody else's
  cache = null; // read back from the file, so what's kept is always what's on disk
  good = { camp: process.cwd(), s: frozen(own(s)) }; // …unless it's spoiled before anyone reads it
  emit({ type: "changed", what: "settings" });
}

export const budgetUsd = () => read().budgetUsd;
export function setBudgetUsd(value: number | null) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (value && value > 0) s.budgetUsd = Math.round(value * 100) / 100;
    else delete s.budgetUsd;
    save(s);
  });
}
// Would one budget let a run spend more than another? None is no limit, and so is one that rounds
// to nothing. Asked of a request from another machine: from there a budget only goes down.
export const loosensBudget = (to: number | null | undefined, from: number | null | undefined = budgetUsd()) => {
  const cap = (usd: number | null | undefined) => Math.round((usd ?? 0) * 100) / 100 || Infinity;
  return cap(to) > cap(from);
};

// How many expeditions (and direct chats, and jobs) mission control runs at the same time.
// More at once uses up a subscription's limits (or API spend) faster.
export const PARALLEL_DEFAULT = 3;
export const PARALLEL_MAX = 8;
export const parallelLimit = () => Math.min(PARALLEL_MAX, Math.max(1, Math.round(read().parallel ?? PARALLEL_DEFAULT)));
export function setParallelLimit(n: number) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    s.parallel = Math.min(PARALLEL_MAX, Math.max(1, Math.round(n)));
    save(s);
  });
}

export const shellSettings = (): ShellSettings => own(read().shell ?? {});

// How long an upload nothing uses any more is kept, in days. Null: for good (the default).
export const UPLOAD_DAYS_MAX = 3650;
export const uploadKeepDays = (): number | null => { const d = read().uploads?.keepDays; return typeof d === "number" && d >= 1 ? Math.min(UPLOAD_DAYS_MAX, Math.round(d)) : null; };
export function setUploadKeepDays(days: number | null) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (days && days >= 1) s.uploads = { keepDays: Math.min(UPLOAD_DAYS_MAX, Math.round(days)) };
    else delete s.uploads;
    save(s);
  });
}

// When a model declines a request (its safety checks, not an error), let another Claude model
// carry on instead of ending the run (agent.service.ts). On unless you set "refusalFallback": false.
export const refusalFallbackOn = () => read().refusalFallback !== false;
// The share of the model's context a run may fill before its transcript is compacted
// (compaction.service.ts). "compactAt": 0 turns it off; anything else is held between 0.3 and 0.95.
// On a Claude model a run is compacted at 220,000 tokens at the latest (100,000 on Haiku 5.5, or later with a
// very large system prompt: compactionPoint in windows.provider.ts): of a 1M
// context even the smallest share is more than that, so there the share only says whether it's done.
export const DEFAULT_COMPACT_AT = 0.7;
export function compactAt(): number {
  const v = read().compactAt;
  if (v === 0) return 0;
  return typeof v === "number" && Number.isFinite(v) ? Math.min(0.95, Math.max(0.3, v)) : DEFAULT_COMPACT_AT;
}

// The theme pack (packs.ts). Anything unknown, or nothing, is the Guild. crew.service.ts puts it on the
// crew (setPack there is what the page calls): this only keeps the choice.
export const packId = (): string => { const id = read().pack; return isPack(id) ? id : DEFAULT_PACK; };
export function setPackId(id: string) {
  return changingFile(SETTINGS_PATH, () => {
    if (!isPack(id)) throw new Error(`No theme pack called "${id}".`);
    const s = load();
    if (id === DEFAULT_PACK) delete s.pack; else s.pack = id;
    save(s);
  });
}

// "Always allow" on a shell approval: that exact command runs without asking from now on, in the
// folder it was approved for (approvalFolder in tools.tool.ts: the outpost's folder, or the linked
// folder the command ran in) and nowhere else. Kept under "shell": { "folders": { "<folder>": … } }.
function keepForFolder(folder: string, kind: "allow" | "exact", line: string) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const folders = { ...(s.shell?.folders ?? {}) };
    const lines = new Set(folders[folder]?.[kind] ?? []);
    lines.add(line);
    folders[folder] = { ...(folders[folder] ?? {}), [kind]: [...lines] };
    s.shell = { ...(s.shell ?? {}), folders };
    save(s);
  });
}
export const allowShellCommand = (command: string, folder: string) => keepForFolder(folder, "exact", command.trim());

// "Always allow commands like this": a pattern you agreed to on an approval card joins that
// folder's allow-list (shell.service.ts decides which patterns may be kept this way, before this is called).
export const allowShellPattern = (pattern: string, folder: string) => keepForFolder(folder, "allow", pattern.trim().replace(/\s+/g, " "));

// Take back what "Always allow" kept: one line of one folder, or (with no line) all of them, in
// every folder. Only ever makes the crew ask more, so it's taken from any machine.
export function forgetShellAllowed(which?: { folder: string; kind: "allow" | "exact"; line: string }) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (!s.shell?.folders) return;
    const folders = { ...s.shell.folders };
    if (!which) for (const f of Object.keys(folders)) delete folders[f];
    else if (folders[which.folder]) {
      const left = { ...folders[which.folder], [which.kind]: (folders[which.folder][which.kind] ?? []).filter((l) => l !== which.line) };
      if (!left[which.kind]!.length) delete left[which.kind];
      if (Object.keys(left).length) folders[which.folder] = left; else delete folders[which.folder];
    }
    s.shell = { ...s.shell, folders };
    if (!Object.keys(folders).length) delete s.shell.folders;
    save(s);
  });
}

export function setShellSandbox(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    s.shell = { ...(s.shell ?? {}), sandbox: on };
    delete s.shell.god; // the sandbox switch chooses between the sandbox and asking
    save(s);
  });
}

// Dispatched quests running at once, camp-wide. One Quartermaster can send several adventurers
// in a turn, and several expeditions can run side by side; this caps the total.
// The crew's background processes (bash with background: true, procs.service.ts): how many may run
// at once for one run, and across the outpost. Set by hand in camp/settings.json.
export const PROCS_PER_RUN = 3;
export const PROCS_PER_CAMP = 10;
export function processLimits(): { perRun: number; perCamp: number } {
  const p = read().processes ?? {};
  const n = (v: unknown, d: number) => (typeof v === "number" && v >= 1 ? Math.min(50, Math.round(v)) : d);
  return { perRun: n(p.perRun, PROCS_PER_RUN), perCamp: n(p.perCamp, PROCS_PER_CAMP) };
}
export const QUESTS_DEFAULT = 4;
export const questLimit = () => Math.min(16, Math.max(1, Math.round(read().questsAtOnce ?? QUESTS_DEFAULT)));

export const QUESTS_MAX = 16;
export function setQuestLimit(n: number) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    s.questsAtOnce = Math.min(QUESTS_MAX, Math.max(1, Math.round(n)));
    save(s);
  });
}

// The Jira tickets the camp pulls in (the Jira page, and the attach menu's first list), as JQL.
export const JIRA_FILTER_DEFAULT = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";
export const jiraFilter = () => read().jiraFilter?.trim() || JIRA_FILTER_DEFAULT;
export function setJiraFilter(jql: string) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const clean = jql.trim();
    if (clean && clean !== JIRA_FILTER_DEFAULT) s.jiraFilter = clean.slice(0, 2000); else delete s.jiraFilter;
    save(s);
  });
}

// When your checks fail after a quest, the same adventurer is sent back to fix them, this many times at most.
export const FIX_ATTEMPTS_DEFAULT = 1;
export const FIX_ATTEMPTS_MAX = 3;
export const fixAttempts = () => Math.min(FIX_ATTEMPTS_MAX, Math.max(0, Math.round(read().fixAttempts ?? FIX_ATTEMPTS_DEFAULT)));
export function setFixAttempts(n: number) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    s.fixAttempts = Math.min(FIX_ATTEMPTS_MAX, Math.max(0, Math.round(n)));
    save(s);
  });
}
// A second pair of eyes on changes before they're reported. Off unless you turn it on: it's another quest's worth of usage.
export const reviewChangesOn = () => read().reviewChanges === true;
export function setReviewChanges(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (on) s.reviewChanges = true; else delete s.reviewChanges;
    save(s);
  });
}
// That review, by a model from a different maker than the one that wrote the change, on a provider
// you've approved for it. Off unless you turn it on: the review then goes to another company, which
// is sent the diff and the files the reviewer reads, and bills you for it. (It was on unless turned
// off once; a camp that never touched it reads as off now, since nothing ever stored `true`.)
export const reviewOtherProviderOn = () => read().reviewOtherProvider === true;
export function setReviewOtherProvider(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (on) s.reviewOtherProvider = true; else delete s.reviewOtherProvider;
    save(s);
  });
}
// Who may stand in as the reviewer of the crew's changes: the providers you've approved under
// Settings → Models (the same tick that clears them for confidential projects), and the runners
// you've switched on there. One approval, kept in one place: each is then sent the diff and the
// files its reviewer reads, and bills you for it, while the review by another provider is on.
export const reviewProviders = (): string[] =>
  [...providersApproved(), ...Object.keys(read().runners ?? {}).filter((id) => runnerSettings(id).on)].sort();
// The built-in browser keeps the last five minutes of what you do on your own tabs, in memory, so
// a bug that already happened can still be reported. Off unless you turn it on.
export const browserLookbackOn = () => read().browserLookback === true;
export function setBrowserLookback(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (on) s.browserLookback = true; else delete s.browserLookback;
    save(s);
  });
}
// A linked folder with no checks set up: the camp looks for likely ones there (its package.json
// scripts and the like) and says what it found. Running them is off unless you turn it on: unlike
// your own checks, these commands come from the folder's files, which a quest may just have changed.
export const runFoundChecksOn = () => read().runFoundChecks === true;
export function setRunFoundChecks(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (on) s.runFoundChecks = true; else delete s.runFoundChecks;
    save(s);
  });
}

// What the camp does without being asked. brief: each weekday at briefAt (your local time) it
// writes down where things stand, from its own record and one look at GitHub and Jira: no model
// is called, so it's on unless you turn it off. retro: once a week the smallest model reads the
// week's requests and what reviewers said, and proposes things worth keeping, for you to approve.
// That one is a model call, so it follows "suggestions" (memoryCare) unless you set it yourself.
// debrief: when a ticket is done (an Outpost ticket reaching Done, a Jira ticket's pull request merging), the smallest model reads how the crew did on it and proposes
// lessons for the Quartermaster, the crew and the project (reports.service.ts). The same kind of call, the same default.
// night: the night shift (nightshift.service.ts). Between nightFrom and nightTo (your local time; the hours may
// cross midnight), once the camp has been idle a while, it drafts memory tidies and writes a report for
// the morning. It only drafts and reports, and it's off unless you turn it on. drive() always sets the
// three; they're optional in the type so a page written before the night shift is still a Drive.
// briefNews: the morning brief also has the smallest model search the web for AI news, features,
// best practices and trends that could help the outpost (briefnews.service.ts). A model call, so it's off
// unless you turn it on.
// restart: the nightly restart (nightrestart.service.ts). Each day at restartAt (this machine's time) the outpost
// restarts itself, once nothing is going. Off unless you turn it on; optional in the type as night is.
// catchUp: the nightly catch-up (nightcatchup.service.ts). Each day at catchUpAt (this machine's time) the linked
// folders that are git repositories are fetched and fast-forwarded. Off unless you turn it on; optional as night is.
export type Drive = { brief: boolean; briefAt: string; briefNews?: boolean; retro: boolean; debrief: boolean; night?: boolean; nightFrom?: string; nightTo?: string; restart?: boolean; restartAt?: string; catchUp?: boolean; catchUpAt?: string };
const CLOCK = /^([01]?\d|2[0-3]):[0-5]\d$/;
export function drive(): Drive {
  const d = read().drive ?? {};
  return { brief: d.brief !== false, briefAt: typeof d.briefAt === "string" && CLOCK.test(d.briefAt) ? d.briefAt.padStart(5, "0") : "08:00", briefNews: d.briefNews === true, retro: typeof d.retro === "boolean" ? d.retro : memoryCare().suggest, debrief: typeof d.debrief === "boolean" ? d.debrief : memoryCare().suggest,
    night: d.night === true, nightFrom: clock(d.nightFrom, "01:00"), nightTo: clock(d.nightTo, "05:00"),
    restart: d.restart === true, restartAt: clock(d.restartAt, "04:00"),
    catchUp: d.catchUp === true, catchUpAt: clock(d.catchUpAt, "03:30") };
}
const clock = (t: unknown, otherwise: string) => (typeof t === "string" && CLOCK.test(t) ? t.padStart(5, "0") : otherwise);
export function setDrive(c: { brief?: unknown; briefAt?: unknown; briefNews?: unknown; retro?: unknown; debrief?: unknown; night?: unknown; nightFrom?: unknown; nightTo?: unknown; restart?: unknown; restartAt?: unknown; catchUp?: unknown; catchUpAt?: unknown }) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const next = { ...(s.drive ?? {}) };
    if (typeof c.brief === "boolean") { if (c.brief) delete next.brief; else next.brief = false; }
    if (typeof c.briefAt === "string" && CLOCK.test(c.briefAt)) next.briefAt = c.briefAt.padStart(5, "0");
    if (typeof c.briefNews === "boolean") { if (c.briefNews) next.briefNews = true; else delete next.briefNews; }
    if (typeof c.retro === "boolean") next.retro = c.retro;
    if (typeof c.debrief === "boolean") next.debrief = c.debrief;
    if (typeof c.night === "boolean") { if (c.night) next.night = true; else delete next.night; }
    if (typeof c.nightFrom === "string" && CLOCK.test(c.nightFrom)) next.nightFrom = c.nightFrom.padStart(5, "0");
    if (typeof c.nightTo === "string" && CLOCK.test(c.nightTo)) next.nightTo = c.nightTo.padStart(5, "0");
    if (typeof c.restart === "boolean") { if (c.restart) next.restart = true; else delete next.restart; }
    if (typeof c.restartAt === "string" && CLOCK.test(c.restartAt)) next.restartAt = c.restartAt.padStart(5, "0");
    if (typeof c.catchUp === "boolean") { if (c.catchUp) next.catchUp = true; else delete next.catchUp; }
    if (typeof c.catchUpAt === "string" && CLOCK.test(c.catchUpAt)) next.catchUpAt = c.catchUpAt.padStart(5, "0");
    if (Object.keys(next).length) s.drive = next; else delete s.drive;
    save(s);
  });
}

// A run a restart cut off part-way (queue.service.ts): the outpost picks it up by itself, asks
// first with a card on the page, or leaves it as it is until you resume it.
export const PICKUP_MODES = ["on", "ask", "off"] as const;
export type PickUpMode = (typeof PICKUP_MODES)[number];
export const isPickUpMode = (v: unknown): v is PickUpMode => (PICKUP_MODES as readonly unknown[]).includes(v);
export const pickUpMode = (): PickUpMode => { const m = read().pickUp; return isPickUpMode(m) ? m : "on"; };
export function setPickUpMode(mode: PickUpMode) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (mode === "on") delete s.pickUp; else s.pickUp = mode;
    save(s);
  });
}

export const prWatchOn = () => read().prWatch !== false;
export function setPrWatch(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (on) delete s.prWatch; else s.prWatch = false;
    save(s);
  });
}

// The GitHub login this outpost has chosen to work as (github.service.ts), or null when it never chose:
// then it goes by whatever account gh has active on this machine. Only a name gh could have
// given: letters, digits, - and _ (a company's managed accounts have one), never a leading "-".
const GITHUB_LOGIN = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
export const githubLogin = (): string | null => { const l = read().githubLogin; return typeof l === "string" && GITHUB_LOGIN.test(l) ? l : null; };
export function setGithubLogin(login: string | null) {
  return changingFile(SETTINGS_PATH, () => {
    if (login !== null && !GITHUB_LOGIN.test(login)) throw new Error(`"${login}" isn't a GitHub login.`);
    const s = load();
    if (login) s.githubLogin = login; else delete s.githubLogin;
    save(s);
  });
}

export const jiraWrite = (): JiraWrite => own(read().jiraWrite ?? {});
export function setJiraWrite(w: WriteInput) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const next = cleanWrite(w);
    if (Object.keys(next).length) s.jiraWrite = next; else delete s.jiraWrite;
    save(s);
  });
}

// Whether the Quartermaster and the Scribe may write to Jira with your yes on a card (jirawrite.tool.ts).
// Off unless you turn it on: off, they aren't sent the tool at all.
export const jiraCrewWrite = (): boolean => read().jiraCrewWrite === true;
export function setJiraCrewWrite(on: unknown) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (on === true) s.jiraCrewWrite = true; else delete s.jiraCrewWrite;
    save(s);
    return on === true;
  });
}

const STANDUP_PEOPLE_MAX = 200;
export function standupSettings(): StandupSettings {
  const st = read().standup;
  const boardId = typeof st?.boardId === "number" && Number.isInteger(st.boardId) && st.boardId > 0 ? st.boardId : null;
  const seen = new Set<string>();
  const people: StandupPersonSetting[] = [];
  for (const p of Array.isArray(st?.people) ? st.people : []) {
    const id = typeof p === "string" ? oneLine(p, 128) : oneLine((p as { id?: unknown })?.id, 128);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof p === "string" ? "" : oneLine((p as { name?: unknown })?.name, 120);
    people.push({ id, name });
    if (people.length >= STANDUP_PEOPLE_MAX) break;
  }
  const hidden = [...new Set((Array.isArray(st?.hidden) ? st.hidden : []).map((x) => oneLine(x, 128)).filter(Boolean))].slice(0, STANDUP_PEOPLE_MAX);
  return { boardId, people, hidden };
}
export function setStandupSettings(patch: { boardId?: unknown; people?: unknown; hidden?: unknown }): StandupSettings {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const now = standupSettings();
    let boardId = now.boardId;
    if ("boardId" in patch && patch.boardId !== undefined) {
      if (patch.boardId === null || patch.boardId === "") boardId = null;
      else if (typeof patch.boardId === "number" && Number.isInteger(patch.boardId) && patch.boardId > 0) boardId = patch.boardId;
      else throw new Error("Pick a valid Jira board.");
    }
    let people = now.people;
    if ("people" in patch && patch.people !== undefined) {
      if (!Array.isArray(patch.people)) throw new Error("Send standup people as a list.");
      const known = new Map(now.people.map((p) => [p.id, p.name]));
      const seen = new Set<string>();
      const next: StandupPersonSetting[] = [];
      for (const item of patch.people) {
        const id = typeof item === "string" ? oneLine(item, 128) : item && typeof item === "object" ? oneLine((item as { id?: unknown }).id, 128) : "";
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const rawName = item && typeof item === "object" ? oneLine((item as { name?: unknown }).name, 120) : "";
        next.push({ id, name: rawName || known.get(id) || "" });
        if (next.length >= STANDUP_PEOPLE_MAX) break;
      }
      people = next;
    }
    let hidden = now.hidden;
    if ("hidden" in patch && patch.hidden !== undefined) {
      if (!Array.isArray(patch.hidden)) throw new Error("Send hidden standup people as a list.");
      hidden = [...new Set(patch.hidden.map((x) => oneLine(x, 128)).filter(Boolean))].slice(0, STANDUP_PEOPLE_MAX);
    }
    const kept: NonNullable<Settings["standup"]> = {
      ...(boardId !== null ? { boardId } : {}),
      ...(people.length ? { people } : {}),
      ...(hidden.length ? { hidden } : {}),
    };
    if (Object.keys(kept).length) s.standup = kept; else delete s.standup;
    save(s);
    return standupSettings();
  });
}
// What you may let the camp write to a ticket tracker (Jira's, and Linear's, are the same shape).
export type WriteInput = { on?: unknown; startStatus?: unknown; reviewStatus?: unknown; prStatus?: unknown; doneStatus?: unknown; moments?: unknown };
function cleanWrite(w: WriteInput): JiraWrite {
  const name = (v: unknown) => oneLine(v, 60);
  const next: JiraWrite = { ...(w.on ? { on: true } : {}) };
  for (const k of ["startStatus", "reviewStatus", "prStatus", "doneStatus"] as const) if (name(w[k])) next[k] = name(w[k]);
  const moments = w.moments && typeof w.moments === "object" ? w.moments as Record<string, unknown> : {};
  const skip = JIRA_MOMENTS.filter((m) => moments[m] === false);
  if (skip.length) next.skip = skip;
  return next;
}

export const linearWrite = (): JiraWrite => own(read().linearWrite ?? {});
export function setLinearWrite(w: WriteInput) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const next = cleanWrite(w);
    if (Object.keys(next).length) s.linearWrite = next; else delete s.linearWrite;
    save(s);
  });
}
// The people whose tickets and comments count in work nobody is watching, per tracker, by the
// tracker's own id for each (a name can be changed by its owner; the id can't) with the name they
// were added under. Your own account always counts and isn't kept here. What's kept is only ever
// what you put there: ticketpeople.service.ts is the rule that reads it.
export type TicketPerson = { id: string; name: string; email?: string; kind?: "app" | "customer" | "guest" };
export const TICKET_PEOPLE_MAX = 200;
const cleanPeople = (list: unknown): TicketPerson[] => {
  const out = new Map<string, TicketPerson>();
  for (const p of Array.isArray(list) ? list : []) {
    const id = oneLine((p as { id?: unknown })?.id, 128);
    if (!id || out.has(id)) continue;
    const sent = (p as { email?: unknown })?.email, email = typeof sent === "string" && sent.includes("@") ? oneLine(sent, 200) : "", kind = (p as { kind?: unknown })?.kind;
    out.set(id, { id, name: oneLine((p as { name?: unknown })?.name, 120) || id, ...(email ? { email } : {}), ...(kind === "app" || kind === "customer" || kind === "guest" ? { kind } : {}) });
    if (out.size >= TICKET_PEOPLE_MAX) break;
  }
  return [...out.values()];
};
export const ticketPeople = (tracker: "jira" | "linear"): TicketPerson[] => cleanPeople(read().ticketPeople?.[tracker]);
export function setTicketPeople(tracker: "jira" | "linear", people: unknown): TicketPerson[] {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const next = cleanPeople(people), all = { ...(s.ticketPeople ?? {}) };
    if (next.length) all[tracker] = next; else delete all[tracker];
    if (Object.keys(all).length) s.ticketPeople = all; else delete s.ticketPeople;
    save(s);
    return next;
  });
}
export const LINEAR_FILTER_DEFAULT: Required<LinearFilter> = { team: "", state: "", assignee: "me", label: "" };
export const linearFilter = (): Required<LinearFilter> => ({ ...LINEAR_FILTER_DEFAULT, ...own(read().linearFilter ?? {}) });
export function setLinearFilter(f: { team?: unknown; state?: unknown; assignee?: unknown; label?: unknown }) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const next: LinearFilter = {};
    for (const k of ["team", "state", "assignee", "label"] as const) {
      const v = oneLine(f[k], 80);
      if (v && v !== LINEAR_FILTER_DEFAULT[k]) next[k] = v;
    }
    if (Object.keys(next).length) s.linearFilter = next; else delete s.linearFilter;
    save(s);
  });
}

// A runner's settings (acp.provider.ts): off until you switch it on, on its own sign-in unless
// you chose a key, and in Auto's choices only for the models you added.
export type RunnerSettings = { on: boolean; connect: string; auto: string[]; held: Record<string, string>; inFull: Record<string, boolean> };
export function runnerSettings(id: string): RunnerSettings {
  const r = read().runners?.[id];
  // (A hold whose words can't be read is still a hold: an entry edited by hand doesn't lift it.)
  const held = r?.held && typeof r.held === "object" ? Object.fromEntries(Object.entries(r.held).filter(([, v]) => v).map(([k, v]) => [k, typeof v === "string" ? v : "A check found something, but what it found can't be read from the settings file."])) : {};
  const inFull = r?.inFull && typeof r.inFull === "object" ? Object.fromEntries(Object.entries(r.inFull).filter(([, v]) => typeof v === "boolean")) : {};
  return { on: r?.on === true, connect: typeof r?.connect === "string" && r.connect ? r.connect : "signin", auto: Array.isArray(r?.auto) ? r!.auto!.filter((x) => typeof x === "string" && x) : [], held, inFull };
}
export function setRunnerSettings(id: string, patch: Partial<RunnerSettings>) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const next = { ...runnerSettings(id), ...patch };
    const kept = { ...(next.on ? { on: true } : {}), ...(next.connect !== "signin" ? { connect: next.connect } : {}), ...(next.auto.length ? { auto: [...new Set(next.auto)].sort() } : {}), ...(Object.keys(next.held).length ? { held: next.held } : {}), ...(Object.keys(next.inFull).length ? { inFull: next.inFull } : {}) };
    const all = { ...(s.runners ?? {}) };
    if (Object.keys(kept).length) all[id] = kept; else delete all[id];
    if (Object.keys(all).length) s.runners = all; else delete s.runners;
    save(s);
  });
}

// Other providers you've cleared for confidential work. By default a project marked confidential
// (web: careful, or off) is never sent to another provider; one you've approved here is the exception.
// It's your statement about your own agreement with that provider: the camp can't check it.
export const providersApproved = (): string[] => own(read().providersApproved ?? []);
export const providerApproved = (id: string) => providersApproved().includes(id);
export function setProviderApproved(id: string, on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const next = new Set(s.providersApproved ?? []);
    if (on) next.add(id); else next.delete(id);
    if (next.size) s.providersApproved = [...next].sort(); else delete s.providersApproved;
    save(s);
  });
}

// The camp's own small jobs (naming a conversation, tidying a memory, suggesting what to keep)
// go to the smallest Claude model unless you've pointed them somewhere else, such as a free model
// from a provider you've connected, or "auto" (Auto picks the cheapest model that's up to each one: small.provider.ts). Null: the default.
export const autoExcluded = (): string[] => (Array.isArray(read().autoExclude) ? read().autoExclude!.filter((x) => typeof x === "string" && x) : []);
// Take a model out of Auto's choices (on: false), or give it back (on: true).
export function setAutoExcluded(model: string, on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const next = new Set(autoExcluded());
    if (on) next.delete(model); else next.add(model);
    if (next.size) s.autoExclude = [...next].sort(); else delete s.autoExclude;
    save(s);
  });
}

// What other providers' models cost you, in dollars per million tokens, for the ones no price is
// listed for (costs.service.ts) or where yours is another: a free tier is 0 and 0. Counted from the
// next request on; what's already in the log keeps what it cost then. One that can't be read as a
// price is left out, so its model goes on being one whose price isn't known, never one you said is free.
export type ModelPrice = { input: number; output: number };
export const PRICE_MAX = 10_000;
const isPrice = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= PRICE_MAX;
export function modelPrices(): Record<string, ModelPrice> {
  const all = read().modelPrices;
  if (!all || typeof all !== "object" || Array.isArray(all)) return {};
  return Object.fromEntries(Object.entries(all).filter(([id, p]) => id.indexOf(":") > 0 && isPrice(p?.input) && isPrice(p?.output)).map(([id, p]) => [id, { input: p.input, output: p.output }]));
}
pricesFrom(modelPrices);
// Null takes the price back out.
export function setModelPrice(id: string, price: { input: unknown; output: unknown } | null) {
  if (id.indexOf(":") < 1) throw new Error("Only another provider's model takes a price: Claude's are listed already.");
  if (price && !(isPrice(price.input) && isPrice(price.output))) throw new Error(`A price is two numbers from 0 to ${PRICE_MAX}: dollars per million tokens in, and out.`);
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const next = modelPrices();
    if (price) next[id] = { input: price.input as number, output: price.output as number }; else delete next[id];
    if (Object.keys(next).length) s.modelPrices = next; else delete s.modelPrices;
    save(s);
  });
}
export const smallModel = (): string | null => read().smallModel ?? null;
export function setSmallModel(model: string | null) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (model) s.smallModel = model; else delete s.smallModel;
    save(s);
  });
}

// Finding memory by meaning as well as by words (meaning.service.ts): a small model on this
// machine. On unless you turn it off.
export const semanticRecall = (): boolean => read().semanticRecall !== false;
export function setSemanticRecall(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (on) delete s.semanticRecall; else s.semanticRecall = false;
    save(s);
  });
}

// Looking after memory. tidy: when a memory or a project's notes near what a prompt can hold,
// have the smallest model draft a merged version for you to approve (on unless you turn it off;
// it runs rarely). suggest: after each run, have it propose up to three things worth keeping
// (off unless you turn it on: it's a small call on every run). generalFeedback: feedback given outside
// a project is shown in every project's prompts too (feedback.service.ts). Off in a new outpost (FRESH);
// a settings file that leaves it out means on, as it did before.
export const memoryCare = (): { tidy: boolean; suggest: boolean; auto: AutoSetting; generalFeedback: boolean } => ({ tidy: read().memoryCare?.tidy !== false, suggest: read().memoryCare?.suggest === true, auto: memoryAuto(), generalFeedback: read().memoryCare?.generalFeedback !== false });
// How much of memory's upkeep happens on its own (levels.service.ts): off, notes only, or notes and rules (the default: levels 1 and 2 on).
export const memoryAuto = (): AutoSetting => { const a = read().memoryCare?.auto; return a && AUTO_SETTINGS.includes(a) ? a : "notes+rules"; };
export function setMemoryCare(c: { tidy?: unknown; suggest?: unknown; auto?: unknown; generalFeedback?: unknown }) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const now = memoryCare();
    const auto = AUTO_SETTINGS.includes(c.auto as AutoSetting) ? c.auto as AutoSetting : now.auto;
    const next = { tidy: typeof c.tidy === "boolean" ? c.tidy : now.tidy, suggest: typeof c.suggest === "boolean" ? c.suggest : now.suggest,
      generalFeedback: typeof c.generalFeedback === "boolean" ? c.generalFeedback : now.generalFeedback };
    const kept = { ...(next.tidy ? {} : { tidy: false }), ...(next.suggest ? { suggest: true } : {}), ...(auto !== "notes+rules" ? { auto } : {}), ...(next.generalFeedback ? {} : { generalFeedback: false }) };
    if (Object.keys(kept).length) s.memoryCare = kept; else delete s.memoryCare;
    save(s);
  });
}

// The learning loop (review.ts, curator.service.ts).
// review: while a run goes, every `every` tool calls, a copy of it is asked what's worth keeping.
// It can only propose (memory suggestions, skill drafts): both wait for you. Off unless you turn
// it on: each review is a model call on the run's own model.
// curator: skills the crew wrote that nobody has opened for staleDays are marked stale, and after
// archiveDays moved to skills/_archive/ (never deleted; pinned ones are left alone). It looks once
// every everyDays, when the camp is idle. On unless you turn it off: it calls no model.
export const LEARNING_DEFAULTS = { review: false, every: 10, curator: true, staleDays: 14, archiveDays: 30, everyDays: 7 } as const;
export type Learning = { review: boolean; every: number; curator: boolean; staleDays: number; archiveDays: number; everyDays: number };
const LEARNING_RANGE = { every: [2, 200], staleDays: [1, 365], archiveDays: [2, 730], everyDays: [1, 90] } as const;
const within = (v: unknown, [lo, hi]: readonly [number, number], fallback: number) => {
  const n = Math.round(Number(v));
  return v != null && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};
export function learning(): Learning {
  const l = read().learning ?? {};
  const staleDays = within(l.staleDays, LEARNING_RANGE.staleDays, LEARNING_DEFAULTS.staleDays);
  return {
    review: l.review === true,
    every: within(l.every, LEARNING_RANGE.every, LEARNING_DEFAULTS.every),
    curator: l.curator !== false,
    staleDays,
    archiveDays: Math.max(staleDays + 1, within(l.archiveDays, LEARNING_RANGE.archiveDays, LEARNING_DEFAULTS.archiveDays)), // a skill is stale before it's shelved
    everyDays: within(l.everyDays, LEARNING_RANGE.everyDays, LEARNING_DEFAULTS.everyDays),
  };
}
export function setLearning(c: { [K in keyof Learning]?: unknown }): Learning {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const now = learning();
    const next: Learning = {
      review: typeof c.review === "boolean" ? c.review : now.review,
      curator: typeof c.curator === "boolean" ? c.curator : now.curator,
      every: within(c.every, LEARNING_RANGE.every, now.every),
      staleDays: within(c.staleDays, LEARNING_RANGE.staleDays, now.staleDays),
      archiveDays: within(c.archiveDays, LEARNING_RANGE.archiveDays, now.archiveDays),
      everyDays: within(c.everyDays, LEARNING_RANGE.everyDays, now.everyDays),
    };
    // Only what differs from the defaults is written, so a default that changes later reaches you.
    const kept = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== LEARNING_DEFAULTS[k as keyof Learning]));
    if (Object.keys(kept).length) s.learning = kept; else delete s.learning;
    save(s);
    return learning();
  });
}

// The terminal's quick actions: chips in the terminal's header that run a command of yours.
// where: in a new terminal (which can start in a linked folder, or a folder inside one), or in the
// terminal you're looking at. commands: run in order, each only if the one before it succeeded.
// ask: type it in and leave Enter to you, for something you'd rather read before it runs.
// They live in camp/settings.json, which no crew member can read or write: only you set what runs.
export type TermAction = { label: string; commands: string[]; where: "new" | "current"; folder?: string; sub?: string; ask?: boolean };
export const TERM_ACTIONS_MAX = 5;
const TERM_LABEL_MAX = 14, TERM_COMMANDS_MAX = 8, TERM_COMMAND_MAX = 400;
// What you sent, checked and tidied. It throws (saying which action and why) rather than keep half of it.
export function cleanTermActions(raw: unknown): TermAction[] {
  if (!Array.isArray(raw)) throw new Error("Send the quick actions as a list.");
  if (raw.length > TERM_ACTIONS_MAX) throw new Error(`That's more than ${TERM_ACTIONS_MAX} quick actions. Remove one first.`);
  const seen = new Set<string>();
  return raw.map((a: any, i) => {
    const n = `Quick action ${i + 1}`;
    const label = String(a?.label ?? "").replace(/\s+/g, " ").trim();
    if (!label) throw new Error(`${n} needs a name.`);
    if (label.length > TERM_LABEL_MAX) throw new Error(`${n}: keep the name to ${TERM_LABEL_MAX} characters (it's a chip).`);
    if (seen.has(label.toLowerCase())) throw new Error(`Two quick actions are called "${label}". Give each its own name.`);
    seen.add(label.toLowerCase());
    const lines = (Array.isArray(a?.commands) ? a.commands : String(a?.commands ?? "").split("\n")).map((l: unknown) => String(l).trim()).filter(Boolean);
    if (!lines.length) throw new Error(`"${label}" needs a command.`);
    if (lines.length > TERM_COMMANDS_MAX) throw new Error(`"${label}": at most ${TERM_COMMANDS_MAX} commands in a chain.`);
    // Typed into a shell as they are, so nothing that isn't plain text (an escape or control character would act as a key press).
    if (lines.some((l: string) => l.length > TERM_COMMAND_MAX || /[\x00-\x1f\x7f]/.test(l))) throw new Error(`"${label}": each command is one line of plain text, up to ${TERM_COMMAND_MAX} characters.`);
    const where = a?.where === "current" ? "current" : "new";
    const folder = where === "new" ? String(a?.folder ?? "").trim() : "";
    if (folder && !/^[A-Za-z0-9_-]+$/.test(folder)) throw new Error(`"${label}": pick one of your linked folders.`);
    const sub = folder ? String(a?.sub ?? "").trim().replace(/^\.\//, "").replace(/\/+$/, "") : "";
    if (sub && (sub.startsWith("/") || sub.startsWith("~") || sub.split("/").includes("..") || sub.length > 200 || /[\x00-\x1f\x7f]/.test(sub))) throw new Error(`"${label}": the folder inside ${folder} is a path within it, like apps/web.`);
    return { label, commands: lines, where, ...(folder ? { folder } : {}), ...(sub ? { sub } : {}), ...(a?.ask ? { ask: true } : {}) };
  });
}
export const termActions = (): TermAction[] => { try { return cleanTermActions(read().termActions ?? []); } catch { return []; } };
export function setTermActions(raw: unknown): TermAction[] {
  return changingFile(SETTINGS_PATH, () => {
    const list = cleanTermActions(raw);
    const s = load();
    if (list.length) s.termActions = list; else delete s.termActions;
    save(s);
    return list;
  });
}

// Skills a crew member always follows: their instructions go into every prompt in full, instead
// of waiting to be opened when a task seems to match.
export const alwaysSkills = (): Record<string, string[]> => own(read().alwaysSkills ?? {});
export function setAlwaysSkills(all: Record<string, string[]>) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const clean: Record<string, string[]> = {};
    for (const [id, list] of Object.entries(all)) if (list.length) clean[id] = [...new Set(list)];
    if (Object.keys(clean).length) s.alwaysSkills = clean; else delete s.alwaysSkills;
    save(s);
  });
}

export const skillCommands = (): Record<string, SkillCommand[]> => own(read().skillCommands ?? {});
export function setSkillCommands(skill: string, commands: SkillCommand[] | null) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const all = { ...(s.skillCommands ?? {}) };
    if (commands?.length) all[skill] = commands; else delete all[skill];
    if (Object.keys(all).length) s.skillCommands = all; else delete s.skillCommands;
    save(s);
  });
}

export const autoTitlesOn = () => read().autoTitles === true;
export function setAutoTitles(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (on) s.autoTitles = true;
    else delete s.autoTitles;
    save(s);
  });
}
export const adhdRepliesOn = () => read().adhdReplies === true;
export function setAdhdReplies(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (on) s.adhdReplies = true;
    else delete s.adhdReplies;
    save(s);
  });
}
// Where crew badges show (crewbadges.service.ts): everywhere unless you've said otherwise.
export const crewBadgesShown = (): BadgesShown => { const v = read().crewBadges; return v === "quiet" || v === "off" ? v : "on"; };
export function setCrewBadgesShown(shown: BadgesShown) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (shown === "on") delete s.crewBadges;
    else s.crewBadges = shown;
    save(s);
  });
}
// The camp's own hooks (SessionStart, UserPromptSubmit), as saved: hooks.service.ts says which are kept.
export const campHooksSaved = (): unknown[] => own(Array.isArray(read().hooks) ? read().hooks! : []);
export function setCampHooks(hooks: unknown[]) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (hooks.length) s.hooks = hooks;
    else delete s.hooks;
    save(s);
  });
}

export const selfEditAllowed = () => read().selfEdit === true;
export function setSelfEdit(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (on) s.selfEdit = true;
    else delete s.selfEdit;
    save(s);
  });
}

export const phoneSettings = (): PhoneSettings => own(read().phone ?? {});
export function setPhoneSettings(p: PhoneSettings) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    if (p.topic || p.server || p.approve) s.phone = p;
    else delete s.phone;
    save(s);
  });
}

// The approval level for shell commands, as the settings page shows it:
//   "ask"     every command waits for you (even ls)
//   "safe"    simple read-only commands run; the rest ask (the default)
//   "sandbox" read-only commands run; the rest run in the sandbox without asking (macOS, Linux)
//   "god"     every command runs without asking, outside the sandbox: the network, installs,
//             pushes, writes anywhere you can write. Your "never run" rules still stop a command
//             and your "always ask" rules still ask. Scheduled jobs, which run with nobody here,
//             get the sandbox instead (see sandboxOn in tools.tool.ts).
export type ApprovalLevel = "ask" | "safe" | "sandbox" | "god";
export function approvalLevel(): ApprovalLevel {
  const sh = shellSettings();
  if (sh.autoApprove === false) return "ask";
  if (sh.god === true) return "god";
  return sh.sandbox ? "sandbox" : "safe";
}
export function setApprovalLevel(level: ApprovalLevel) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const sh: ShellSettings = { ...(s.shell ?? {}) };
    delete sh.god;
    if (level === "ask") { sh.autoApprove = false; sh.sandbox = false; }
    else { delete sh.autoApprove; sh.sandbox = level === "sandbox"; if (level === "god") sh.god = true; }
    s.shell = sh;
    save(s);
  });
}

// Your own allow-list (command prefixes that run without asking) and the "Always allow" commands.
export function setShellReviewer(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    s.shell = { ...(s.shell ?? {}), reviewer: on };
    if (!on) delete s.shell.reviewer;
    save(s);
  });
}
// Approvals in plain words: the smallest model says what a command does, on its card (explain.service.ts).
export function setPlainApprovals(on: boolean) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    s.shell = { ...(s.shell ?? {}), explain: on };
    if (!on) delete s.shell.explain;
    save(s);
  });
}
type ShellLists = { allow?: string[]; exact?: string[]; deny?: string[]; ask?: string[]; allowHosts?: string[] };
// The lists as they'd be kept. Prefixes are matched against the command with spaces collapsed;
// exact commands as typed (trimmed).
function cleanShellLists(patch: ShellLists): ShellLists {
  const clean = (l: string[], collapse: boolean) =>
    [...new Set(l.map((x) => { const t = String(x).trim(); return collapse ? t.replace(/\s+/g, " ") : t; }).filter(Boolean))].slice(0, 200);
  return {
    ...(patch.allow ? { allow: clean(patch.allow, true) } : {}),
    ...(patch.exact ? { exact: clean(patch.exact, false) } : {}),
    ...(patch.deny ? { deny: clean(patch.deny, true) } : {}),
    ...(patch.ask ? { ask: clean(patch.ask, true) } : {}),
    ...(patch.allowHosts ? { allowHosts: clean(patch.allowHosts, true).map((h) => h.toLowerCase()).filter((h) => /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) } : {}),
  };
}
export function setShellLists(patch: ShellLists) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    s.shell = { ...(s.shell ?? {}), ...cleanShellLists(patch) };
    save(s);
  });
}

// Would a change let the crew's shell do more than it may now? Asked of a request from another
// machine (server.ts): it may make the rules stricter, never looser.
//   levels: ask < safe < sandbox < god, each running more without your OK than the one before.
//   lists:  a new line in the allow-list, the "Always allowed" commands or the sandbox's hosts
//           loosens; so does a line gone from "Never run" or "Always ask". A line changed is one
//           gone and one new, so rewording a rule counts as loosening too.
const LEVELS: ApprovalLevel[] = ["ask", "safe", "sandbox", "god"];
export const loosensApproval = (to: ApprovalLevel, from: ApprovalLevel = approvalLevel()) => LEVELS.indexOf(to) > LEVELS.indexOf(from);
export function loosensShell(patch: ShellLists): boolean {
  const now = shellSettings();
  const next = cleanShellLists(patch);
  const adds = (to: string[] | undefined, from: string[] = []) => !!to && to.some((x) => !from.includes(x));
  const drops = (to: string[] | undefined, from: string[] = []) => !!to && from.some((x) => !to.includes(x));
  return adds(next.allow, now.allow) || adds(next.exact, now.exact) || adds(next.allowHosts, now.allowHosts)
    || drops(next.deny, now.deny) || drops(next.ask, now.ask);
}

// What runs the crew: your Claude subscription through Claude Code (the default), or the API
// with an API key. CAMP_RUNTIME overrides the setting (the test suite uses "api" with a fake API).
export type Runtime = "claude-code" | "api";
export function campRuntime(): Runtime {
  const env = process.env.CAMP_RUNTIME;
  if (env === "api" || env === "claude-code") return env;
  return read().runtime ?? "claude-code";
}
export function setRuntime(runtime: Runtime) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    s.runtime = runtime;
    save(s);
  });
}

export function agentSettings(id: CrewId): AgentSettings {
  return own(read().agents[id] ?? {});
}

// Set (or with an empty value, clear) an agent's model/effort/turn-limit override.
export function setAgentSettings(id: CrewId, patch: { model?: string | null; effort?: Effort | null; maxTurns?: number | null; helpers?: boolean | null }) {
  return changingFile(SETTINGS_PATH, () => {
    const s = load();
    const next: AgentSettings = { ...(s.agents[id] ?? {}) };
    if (patch.model !== undefined) patch.model ? (next.model = patch.model) : delete next.model;
    if (patch.effort !== undefined) patch.effort ? (next.effort = patch.effort) : delete next.effort;
    if (patch.helpers !== undefined) patch.helpers ? (next.helpers = true) : delete next.helpers;
    if (patch.maxTurns !== undefined) {
      if (patch.maxTurns) next.maxTurns = Math.min(TURNS_MAX, Math.max(TURNS_MIN, Math.round(patch.maxTurns)));
      else delete next.maxTurns;
    }
    if (Object.keys(next).length) s.agents[id] = next;
    else delete s.agents[id];
    save(s);
  });
}
