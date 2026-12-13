// Standup view: reads the chosen Jira board's active sprint, columns, status histories,
// flagged notes, assignable people and saved route settings. Only raw HTTP calls live in
// jira.service.ts; all standup shaping lives here.

import { setStandupSettings, standupSettings, type StandupSettings } from "../outposts/settings.service.js";
import {
  JIRA_KEY,
  JiraError,
  adfToText,
  cacheJiraFields,
  cachedJiraFields,
  connectedJiraClient,
  type JiraChangelogHistory,
  type JiraComment,
  type JiraCustomFields,
  type JiraField,
  type JiraSprint,
  type JiraSprintIssue,
} from "./jira.service.js";

export type StandupTicket = {
  key: string;
  url: string;
  summary: string;
  type: string;
  column: number; // index into columns
  status: string;
  since: string; // when it entered this status
  assignee: string | null; // accountId; null is open work
  points: number | null;
  epic: { key: string; name: string } | null;
  parent: string | null; // parent Story/Task/Bug key for sub-tasks; null otherwise
  flagged: boolean;
  flagNote: string | null;
};

export type StandupPerson = { id: string; name: string; initials: string };

export type Standup = {
  sprint: { id: number; name: string; ends: string | null };
  columns: { name: string; statuses: string[] }[]; // the board's, in order
  people: StandupPerson[]; // saved order; id is Jira's accountId
  tickets: StandupTicket[]; // every ticket in the sprint
  doneEarlier: Record<string, number>; // per person: Done before the last working day
};

export type StandupBoard = {
  id: number;
  name: string;
  type: string;
  projectKey: string | null;
  projectName: string | null;
};

export type StandupAssignResult = {
  ticket: StandupTicket;
  previousAssignee: string | null;
};

// What an Undo is answered with (409) when the ticket changed hands in Jira after the assign it
// would reverse: nothing was written, and this is who has it now.
export type StandupAssignConflict = {
  error: string;
  current: StandupPerson | null; // null: nobody has it
  ticket: StandupTicket; // as Jira has it now
};

export class StandupConflict extends JiraError {
  constructor(readonly answer: StandupAssignConflict) { super(answer.error, 409, true); }
}

// Initials for a person's stop on the route: first and last word, or first two letters of one word.
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return Array.from(parts[0]).slice(0, 2).join("").toUpperCase();
  const first = Array.from(parts[0])[0] ?? "";
  const last = Array.from(parts[parts.length - 1])[0] ?? "";
  return (first + last).toUpperCase() || "?";
}

// Start of the previous weekday (00:00:00 local time; no holidays).
// Monday rolls back 3 days to Friday; Sunday rolls back 2 days to Friday; Tue–Sat roll back 1 day.
export function lastWorkingDayStart(now = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = d.getDay();
  const back = day === 1 ? 3 : day === 0 ? 2 : 1;
  d.setDate(d.getDate() - back);
  return d;
}

function findCustomFields(fields: JiraField[]): JiraCustomFields {
  const byName = (want: string) => fields.find((f) => f.name.trim().toLowerCase() === want);
  const points =
    byName("story points")
    ?? byName("story point estimate")
    ?? fields.find((f) => f.schema?.custom?.toLowerCase().includes("story-points"));
  const flagged =
    byName("flagged")
    ?? fields.find((f) => f.schema?.custom?.toLowerCase().includes("multicheckboxes") && f.name.toLowerCase().includes("flag"));
  return { points: points?.id ?? null, flagged: flagged?.id ?? null };
}

function isFlaggedValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.trim().length > 0;
  return false;
}

// Jira's expand=changelog returns histories newest-first, while /issue/{key}/changelog returns
// oldest-first. Always pick the latest valid timestamp across all status transitions.
function latestStatusChange(histories: JiraChangelogHistory[] | undefined): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const h of histories ?? []) {
    if (!h.created) continue;
    const changedStatus = (h.items ?? []).some((it) => it.field === "status" || it.fieldId === "status");
    if (!changedStatus) continue;
    const ms = Date.parse(h.created);
    if (!Number.isFinite(ms)) continue;
    if (ms >= bestMs) { bestMs = ms; best = h.created; }
  }
  return best;
}

// First non-empty line of the ticket's latest comment, turned from ADF (or plain text) into text.
function firstCommentLine(comments: JiraComment[]): string | null {
  if (!comments.length) return null;
  let latest = comments[comments.length - 1];
  let bestMs = -Infinity;
  for (const c of comments) {
    const ms = c.created ? Date.parse(c.created) : Number.NaN;
    if (Number.isFinite(ms) && ms >= bestMs) { bestMs = ms; latest = c; }
  }
  const text = adfToText(latest.body);
  if (!text) return null;
  return text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null;
}

const ENRICHMENT_CONCURRENCY = 6;

async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  async function worker() {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

function pickActiveSprint(sprints: JiraSprint[], boardId: number): JiraSprint | null {
  if (!sprints.length) return null;
  return sprints.find((s) => s.originBoardId === boardId) ?? sprints[0];
}

function resolveColumn(
  status: JiraSprintIssue["fields"]["status"],
  colByStatus: Map<string, number>,
  columnCount: number,
): number {
  const id = status?.id != null ? String(status.id) : "";
  const mapped = id ? colByStatus.get(id) : undefined;
  if (mapped !== undefined) return mapped;
  // Ticket's status isn't mapped to any column on the board: fall back by Jira's status category so
  // column is always a valid index into columns and the ticket stays visible in standup.
  const cat = status?.statusCategory?.key;
  if (cat === "done") return columnCount - 1;
  if (cat === "indeterminate") return columnCount > 2 ? 1 : 0;
  return 0;
}

function isEpicRef(parent: NonNullable<JiraSprintIssue["fields"]["parent"]>): boolean {
  const typeName = parent.fields?.issuetype?.name?.toLowerCase();
  return typeName === "epic" || parent.fields?.issuetype?.hierarchyLevel === 1;
}

function subtaskParentKey(issue: JiraSprintIssue): string | null {
  const parent = issue.fields.parent;
  const key = parent?.key?.trim();
  if (!key || !parent || isEpicRef(parent)) return null;
  const it = issue.fields.issuetype;
  const isSubtask =
    it?.subtask === true
    || it?.hierarchyLevel === -1
    || /sub[- ]?task/i.test(it?.name ?? "");
  return isSubtask ? key : null;
}

function directEpic(issue: JiraSprintIssue): { key: string; name: string } | null {
  const parent = issue.fields.parent;
  if (parent?.key && isEpicRef(parent)) {
    return { key: parent.key, name: parent.fields?.summary?.trim() || parent.key };
  }
  const epic = issue.fields.epic;
  if (epic?.key) {
    // On Jira's Agile API, fields.epic.name is often empty while fields.epic.summary holds the title.
    return { key: epic.key, name: (epic.summary || epic.name || "").trim() || epic.key };
  }
  return null;
}

function buildRoutePeople(issues: JiraSprintIssue[], cfg: StandupSettings): StandupPerson[] {
  const jiraNames = new Map<string, string>();
  for (const issue of issues) {
    const id = issue.fields.assignee?.accountId?.trim();
    const display = issue.fields.assignee?.displayName?.trim();
    if (id && display) jiraNames.set(id, display);
  }
  // Route order: saved people first (excluding hidden), then newly discovered sprint assignees alphabetically.
  const hidden = new Set(cfg.hidden);
  const seenPeople = new Set<string>();
  const people: StandupPerson[] = [];
  for (const saved of cfg.people) {
    if (hidden.has(saved.id) || seenPeople.has(saved.id)) continue;
    seenPeople.add(saved.id);
    const name = jiraNames.get(saved.id) ?? (saved.name || saved.id);
    people.push({ id: saved.id, name, initials: initialsOf(name) });
  }
  const extra = [...jiraNames.entries()]
    .filter(([id]) => !hidden.has(id) && !seenPeople.has(id))
    .sort((a, b) => a[1].localeCompare(b[1], undefined, { sensitivity: "base" }));
  for (const [id, name] of extra) {
    seenPeople.add(id);
    people.push({ id, name, initials: initialsOf(name) });
  }
  return people;
}

function isTruncatedChangelog(issue: JiraSprintIssue): boolean {
  return !issue.changelog || (typeof issue.changelog.total === "number" && issue.changelog.total > (issue.changelog.histories?.length ?? 0));
}

function isIssueFlagged(issue: JiraSprintIssue, flaggedFieldId: string | null): boolean {
  return issue.fields.flagged === true || (flaggedFieldId !== null && isFlaggedValue(issue.fields[flaggedFieldId]));
}

type SprintContext = {
  client: ReturnType<typeof connectedJiraClient>;
  cfg: StandupSettings;
  active: JiraSprint;
  columns: { name: string; statuses: string[] }[];
  colByStatus: Map<string, number>;
  pointsFieldId: string | null;
  flaggedFieldId: string | null;
  issues: JiraSprintIssue[];
};

async function loadSprintContext(): Promise<SprintContext> {
  const cfg = standupSettings();
  if (cfg.boardId === null) {
    throw new JiraError("Pick a Jira board in Settings → Connectors first.", 400, true);
  }
  const boardId = cfg.boardId;
  const c = connectedJiraClient();

  // Board config and active sprint run in parallel; an Agile 401/403 surfaces immediately without retries.
  const [boardConfig, activeSprints] = await Promise.all([
    c.boardConfig(boardId),
    c.activeSprints(boardId),
  ]);
  const active = pickActiveSprint(activeSprints, boardId);
  if (!active) {
    throw new JiraError("This board has no active sprint right now.", 404, true);
  }

  // Custom field ids are looked up once per Jira site and cached alongside camp/jira.json.
  let custom = cachedJiraFields(c.siteUrl);
  if (!custom) {
    custom = findCustomFields(await c.fields());
    cacheJiraFields(c.siteUrl, custom);
  }
  // Prefer the board's configured estimation field over /rest/api/3/field when both exist.
  const pointsFieldId = boardConfig.estimation?.field?.fieldId?.trim() || custom.points || null;
  const flaggedFieldId = custom.flagged || null;

  const rawColumns = (boardConfig.columnConfig?.columns ?? []).map((col) => ({
    name: col.name,
    statuses: (col.statuses ?? []).map((s) => String(s.id)),
  }));
  const columns = rawColumns.length
    ? rawColumns
    : [{ name: "To Do", statuses: [] }, { name: "In Progress", statuses: [] }, { name: "Done", statuses: [] }];
  const colByStatus = new Map<string, number>();
  columns.forEach((col, index) => {
    for (const statusId of col.statuses) colByStatus.set(statusId, index);
  });

  const issueFields = [
    "summary", "status", "issuetype", "assignee", "parent", "epic",
    "created", "updated", "statuscategorychangedate", "flagged",
    ...(pointsFieldId ? [pointsFieldId] : []),
    ...(flaggedFieldId ? [flaggedFieldId] : []),
  ];
  const uniqueFields = [...new Set(issueFields)];
  const issues = await c.sprintIssues(boardId, active.id, uniqueFields, { expand: ["changelog"] });
  return { client: c, cfg, active, columns, colByStatus, pointsFieldId, flaggedFieldId, issues };
}

function shapeTicket(
  issue: JiraSprintIssue,
  ctx: SprintContext,
  histories: JiraChangelogHistory[] | undefined,
  flagged: boolean,
  flagNote: string | null,
): StandupTicket {
  const f = issue.fields;
  const assigneeId = f.assignee?.accountId?.trim() || null;
  const since = latestStatusChange(histories) ?? f.created ?? f.statuscategorychangedate ?? f.updated ?? "";
  const rawPoints = ctx.pointsFieldId ? f[ctx.pointsFieldId] : null;
  const points = typeof rawPoints === "number" && Number.isFinite(rawPoints) ? rawPoints : null;
  // Sub-tasks carry their parent Story/Task/Bug key instead of inheriting an epic chip.
  const parent = subtaskParentKey(issue);
  return {
    key: issue.key,
    url: ctx.client.issueUrl(issue.key),
    summary: (f.summary ?? "").trim(),
    type: f.issuetype?.name ?? "Task",
    column: resolveColumn(f.status, ctx.colByStatus, ctx.columns.length),
    status: f.status?.name ?? "",
    since,
    assignee: assigneeId,
    points,
    epic: parent ? null : directEpic(issue),
    parent,
    flagged,
    flagNote: flagged ? flagNote : null,
  };
}

// Build the full Standup snapshot fresh from Jira for the saved board.
export async function loadStandup(opts: { now?: Date } = {}): Promise<Standup> {
  const ctx = await loadSprintContext();
  const { client: c, cfg, active, columns, flaggedFieldId, issues } = ctx;

  // Flagged detection uses both Agile's built-in boolean and the site's Flagged custom field.
  const flaggedByKey = new Map<string, boolean>();
  for (const issue of issues) flaggedByKey.set(issue.key, isIssueFlagged(issue, flaggedFieldId));

  // Fetch missing/truncated changelogs and flagged-ticket REST v3 comments (Agile comments are v2
  // wiki markup) concurrently in one shared 6-slot pool so the two batches overlap without raising
  // peak Jira concurrency. Interleaving lets both kinds start together even on large batches.
  const needsChangelog = issues.filter(isTruncatedChangelog);
  const flaggedIssues = issues.filter((i) => flaggedByKey.get(i.key));
  const fetchedChangelogs = new Map<string, JiraChangelogHistory[]>();
  const flagNotes = new Map<string, string | null>();
  const enrichments: (() => Promise<void>)[] = [];
  const batchLen = Math.max(needsChangelog.length, flaggedIssues.length);
  for (let i = 0; i < batchLen; i++) {
    const cl = needsChangelog[i];
    if (cl) {
      enrichments.push(async () => {
        fetchedChangelogs.set(cl.key, await c.changelog(cl.key));
      });
    }
    const fl = flaggedIssues[i];
    if (fl) {
      enrichments.push(async () => {
        flagNotes.set(fl.key, firstCommentLine(await c.issueComments(fl.key)));
      });
    }
  }
  if (enrichments.length) {
    await mapPool(enrichments, ENRICHMENT_CONCURRENCY, (run) => run());
  }

  const tickets: StandupTicket[] = issues.map((issue) =>
    shapeTicket(
      issue,
      ctx,
      fetchedChangelogs.get(issue.key) ?? issue.changelog?.histories,
      flaggedByKey.get(issue.key) === true,
      flagNotes.get(issue.key) ?? null,
    ),
  );
  const people = buildRoutePeople(issues, cfg);

  // Done-earlier count per person: tickets in the last column that entered Done before the last working day.
  const doneEarlier: Record<string, number> = {};
  const lastCol = columns.length - 1;
  const cutoff = lastWorkingDayStart(opts.now).getTime();
  for (const t of tickets) {
    if (t.column !== lastCol || !t.assignee) continue;
    const ms = Date.parse(t.since);
    if (Number.isFinite(ms) && ms < cutoff) doneEarlier[t.assignee] = (doneEarlier[t.assignee] ?? 0) + 1;
  }

  return {
    sprint: { id: active.id, name: active.name, ends: active.endDate ?? null },
    columns,
    people,
    tickets,
    doneEarlier,
  };
}

// Changes to one ticket made one at a time here, so a check of who has it and the write that
// follows can't interleave with another change to the same ticket from this outpost.
const writing = new Map<string, Promise<unknown>>();
async function oneAtATime<T>(key: string, work: () => Promise<T>): Promise<T> {
  const run = (writing.get(key) ?? Promise.resolve()).then(work, work);
  const tail = run.catch(() => undefined);
  writing.set(key, tail);
  try {
    return await run;
  } finally {
    if (writing.get(key) === tail) writing.delete(key);
  }
}

// Assign (or unassign when `to` is null) a ticket in the board's active sprint to someone on the route.
// Not a jiraWrite moment: triggered directly by the person running standup, using the linked account.
// `expected` (Undo sends it): who the ticket must have in Jira right now (an accountId, or null for
// nobody). When it has someone else, nothing is written and a StandupConflict says who has it.
// Left out (undefined), the ticket is assigned whoever has it.
export async function assignStandupTicket(rawKey: unknown, rawTo: unknown, rawExpected?: unknown): Promise<StandupAssignResult> {
  const key = typeof rawKey === "string" ? rawKey.trim().toUpperCase() : "";
  if (!JIRA_KEY.test(key)) {
    throw new JiraError(`"${String(rawKey ?? "")}" isn't a Jira ticket key. A key looks like APP-123.`, 400, true);
  }
  let to: string | null;
  if (rawTo === null) {
    to = null;
  } else if (typeof rawTo === "string" && rawTo.trim()) {
    to = rawTo.trim();
  } else {
    throw new JiraError("Say who to assign the ticket to (a Jira accountId, or null to unassign).", 400, true);
  }
  let expected: string | null | undefined;
  if (rawExpected === undefined || rawExpected === null) {
    expected = rawExpected;
  } else if (typeof rawExpected === "string" && rawExpected.trim()) {
    expected = rawExpected.trim();
  } else {
    throw new JiraError("Say who the ticket should have now (a Jira accountId, or null for nobody).", 400, true);
  }

  const ctx = await loadSprintContext();
  const target = ctx.issues.find((i) => i.key === key);
  if (!target) {
    throw new JiraError(`${key} isn't in this board's active sprint.`, 400, true);
  }

  if (to !== null) {
    const people = buildRoutePeople(ctx.issues, ctx.cfg);
    if (!people.some((p) => p.id === to)) {
      throw new JiraError("That person isn't on this standup's route.", 400, true);
    }
  }

  const flagged = isIssueFlagged(target, ctx.flaggedFieldId);
  const [histories, flagNote] = await Promise.all([
    isTruncatedChangelog(target) ? ctx.client.changelog(target.key) : Promise.resolve(target.changelog?.histories),
    flagged ? ctx.client.issueComments(target.key).then(firstCommentLine) : Promise.resolve(null),
  ]);
  const before = shapeTicket(target, ctx, histories, flagged, flagNote);

  return oneAtATime(target.key, async () => {
    let previousAssignee = before.assignee;
    if (expected !== undefined) {
      // Read fresh, not from the sprint list above: someone may have changed it a moment ago.
      const now = await ctx.client.currentAssignee(target.key);
      previousAssignee = now?.accountId ?? null;
      if (previousAssignee !== expected) {
        const current = now ? { id: now.accountId, name: now.displayName, initials: initialsOf(now.displayName) } : null;
        throw new StandupConflict({
          error: `${target.key} changed in Jira since that assignment: ${current ? `${current.name} has it` : "nobody has it"} now, so Undo left it as it is.`,
          current,
          ticket: { ...before, assignee: previousAssignee },
        });
      }
    }
    await ctx.client.assign(target.key, to);
    return {
      ticket: { ...before, assignee: to },
      previousAssignee,
    };
  });
}

// Scrum boards available to pick from in Settings → Connectors (paginated across the site).
export async function standupBoards(query?: string): Promise<StandupBoard[]> {
  const c = connectedJiraClient();
  const name = query?.trim() || undefined;
  let list = await c.boards({ type: "scrum", name });
  if (!list.length && !name) list = await c.boards();
  return list
    .map((b) => ({
      id: b.id,
      name: b.name,
      type: b.type,
      projectKey: b.location?.projectKey ?? null,
      projectName: b.location?.projectName ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

// People assignable in the picked board's project, for adding someone to the route.
export async function standupAssignable(query = ""): Promise<StandupPerson[]> {
  const cfg = standupSettings();
  if (cfg.boardId === null) {
    throw new JiraError("Pick a Jira board in Settings → Connectors first.", 400, true);
  }
  const c = connectedJiraClient();
  const board = await c.board(cfg.boardId);
  let projectKey = board.location?.projectKey?.trim() || "";
  if (!projectKey) {
    const config = await c.boardConfig(cfg.boardId);
    projectKey = config.location?.projectKey?.trim() || "";
  }
  if (!projectKey) {
    throw new JiraError("Couldn't tell which Jira project that board belongs to.", 400, true);
  }
  const users = await c.assignableUsers(projectKey, query, 25);
  return users
    .filter((u) => u.accountId && u.displayName && u.active !== false && (!u.accountType || u.accountType === "atlassian"))
    .map((u) => ({ id: u.accountId, name: u.displayName, initials: initialsOf(u.displayName) }));
}

export function saveStandupSettings(input: { boardId?: unknown; people?: unknown; hidden?: unknown }): StandupSettings {
  try {
    return setStandupSettings(input);
  } catch (e) {
    throw new JiraError(e instanceof Error ? e.message : String(e), 400, true);
  }
}
