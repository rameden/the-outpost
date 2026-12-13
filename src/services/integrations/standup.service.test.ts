// Standup from Jira: columns mapped from the board, flagged tickets with and without comments,
// unassigned tickets, unmapped statuses, paged issues & boards, field caching in camp/jira.json,
// status history & doneEarlier cut-off, assignable people, Agile 401/403 in plain words without
// retries, and the four standup HTTP routes. Everything talks to a local stand-in server.

import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("standup");
process.env.OUTPOST_SECRETS = "file";
process.env.JIRA_ALLOW_ANY_HOST = "1";

const TOKEN = "fake-standup-token";
const AUTH = `Basic ${Buffer.from(`me@example.com:${TOKEN}`).toString("base64")}`;

const doc = (...content: object[]) => ({ type: "doc", version: 1, content });
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

const seen: { method: string; url: string; body?: unknown }[] = [];

// Mutable stand-in state reset before each test so scenarios stay concise and isolated.
let agileStatus: number | null = null;
let agileErrorBody: unknown = { errorMessages: ["Scoped token lacks Jira Software scope."] };
let boardConfigOverride: Record<string, unknown> | null = null;
let sprintsOverride: unknown[] | null = null;
let sprintIssuePages: { issues: unknown[]; total: number }[] | null = null;
let commentsByKey: Record<string, unknown[]> = {};
let changelogByKey: Record<string, unknown[]> = {};
let changelogDelayMs = 0;
let commentDelayMs = 0;
let changelogFailByKey: Record<string, { status: number; body?: unknown }> = {};
let commentFailByKey: Record<string, { status: number; body?: unknown }> = {};
let inFlightChangelogs = 0;
let inFlightComments = 0;
let peakEnrichConcurrency = 0;
let batchesOverlapped = false;
let pendingEnrich = 0;
const drainWaiters: (() => void)[] = [];
function waitEnrichIdle(): Promise<void> {
  return pendingEnrich === 0 ? Promise.resolve() : new Promise((ok) => drainWaiters.push(ok));
}
function finishEnrich() {
  pendingEnrich--;
  if (pendingEnrich === 0) while (drainWaiters.length) drainWaiters.shift()!();
}
let boardsPages: { values: unknown[]; isLast: boolean; total: number }[] | null = null;
let boardLocation: { projectKey?: string; projectName?: string } | null = { projectKey: "MP", projectName: "Mira Platform" };
let assignableList: unknown[] = [];
let assignStatus: number | null = null;
let assignErrorBody: unknown = { errorMessages: ["User cannot be assigned to this issue."] };
// Who has each ticket in the stand-in Jira right now: PUT /assignee changes it, GET ?fields=assignee
// reads it, and a test sets it directly to play a teammate changing it in Jira.
type Holder = { accountId: string; displayName: string } | null;
let assigneeNow: Record<string, Holder> = {};
const NAMES: Record<string, string> = { "acc-alice": "Alice Park", "acc-bob": "Bob", "acc-carol": "Carol Zero", "acc-dave": "Dave Moss" };

const DEFAULT_COLUMNS = [
  { name: "To Do", statuses: [{ id: "100" }, { id: "101" }] },
  { name: "Building", statuses: [{ id: "200" }, { id: "201" }] },
  { name: "Review", statuses: [{ id: "300" }] },
  { name: "Done", statuses: [{ id: "400" }, { id: "401" }] },
];

const DEFAULT_FIELDS = [
  { id: "customfield_10016", name: "Story point estimate", custom: true, schema: { type: "number", custom: "com.atlassian.jira.plugin.system.customfieldtypes:jsw-story-points" } },
  { id: "customfield_10038", name: "Story Points", custom: true, schema: { type: "number", custom: "com.atlassian.jira.plugin.system.customfieldtypes:float" } },
  { id: "customfield_10021", name: "Flagged", custom: true, schema: { type: "array", custom: "com.atlassian.jira.plugin.system.customfieldtypes:multicheckboxes" } },
];

const DEFAULT_ISSUES = [
  // Flagged ticket WITH two comments (latest has multiple lines + mention)
  {
    id: "1", key: "MP-101",
    fields: {
      summary: "Fix auth redirect",
      issuetype: { name: "Story" },
      status: { id: "201", name: "Blocked", statusCategory: { key: "indeterminate" } },
      assignee: { accountId: "acc-alice", displayName: "Alice Park" },
      parent: { key: "MP-10", fields: { summary: "Auth Overhaul", issuetype: { name: "Epic", hierarchyLevel: 1 } } },
      created: "2026-12-01T09:00:00.000Z",
      flagged: true,
      customfield_10038: 3,
      customfield_10016: 99, // unused duplicate field: board estimation fieldId must win
      customfield_10021: [{ id: "10019", value: "Impediment" }],
    },
    changelog: {
      total: 2,
      histories: [
        // Descending order (as Jira expand=changelog returns)
        { created: "2026-12-10T14:00:00.000Z", items: [{ field: "status", fromString: "In Progress", toString: "Blocked" }] },
        { created: "2026-12-08T10:00:00.000Z", items: [{ field: "status", fromString: "To Do", toString: "In Progress" }] },
      ],
    },
  },
  // Flagged ticket WITHOUT any comments (flagged via customfield only, no built-in bool)
  {
    id: "2", key: "MP-102",
    fields: {
      summary: "Upgrade Redis client",
      issuetype: { name: "Task" },
      status: { id: "300", name: "In Review", statusCategory: { key: "indeterminate" } },
      assignee: { accountId: "acc-bob", displayName: "Bob" },
      parent: null,
      created: "2026-12-02T09:00:00.000Z",
      customfield_10038: 2,
      customfield_10021: [{ id: "10019", value: "Impediment" }],
    },
    changelog: {
      total: 1,
      histories: [
        { created: "2026-12-11T09:30:00.000Z", items: [{ fieldId: "status", fromString: "In Progress", toString: "In Review" }] },
      ],
    },
  },
  // Unassigned sub-task whose parent is Story MP-101 (inherits MP-10 epic, does NOT treat MP-101 as epic)
  {
    id: "3", key: "MP-103",
    fields: {
      summary: "Add redirect unit tests",
      issuetype: { name: "Sub-task", subtask: true },
      status: { id: "101", name: "Backlog", statusCategory: { key: "new" } },
      assignee: null,
      parent: { key: "MP-101", fields: { summary: "Fix auth redirect", issuetype: { name: "Story", hierarchyLevel: 0 } } },
      created: "2026-12-05T11:00:00.000Z",
      flagged: false,
      customfield_10038: 1,
    },
    changelog: { total: 0, histories: [] },
  },
  // Ticket whose status isn't mapped on the board
  {
    id: "4", key: "MP-104",
    fields: {
      summary: "Investigate flaky webhook",
      issuetype: { name: "Bug" },
      status: { id: "9999", name: "On Hold", statusCategory: { key: "indeterminate" } },
      assignee: { accountId: "acc-alice", displayName: "Alice Park" },
      created: "2026-12-04T08:00:00.000Z",
      flagged: false,
      customfield_10038: null,
    },
    changelog: {
      total: 1,
      histories: [{ created: "2026-12-09T16:00:00.000Z", items: [{ field: "status", fromString: "To Do", toString: "On Hold" }] }],
    },
  },
  // Done earlier this sprint (before last working day)
  {
    id: "5", key: "MP-105",
    fields: {
      summary: "Ship telemetry endpoint",
      issuetype: { name: "Story" },
      status: { id: "400", name: "Closed", statusCategory: { key: "done" } },
      assignee: { accountId: "acc-alice", displayName: "Alice Park" },
      created: "2026-12-01T08:00:00.000Z",
      flagged: false,
      customfield_10038: 5,
    },
    changelog: {
      total: 1,
      histories: [{ created: "2026-12-09T12:00:00.000Z", items: [{ field: "status", fromString: "In Review", toString: "Closed" }] }],
    },
  },
  // Done since the last working day (should NOT be counted in doneEarlier)
  {
    id: "6", key: "MP-106",
    fields: {
      summary: "Clean up old feature flag",
      issuetype: { name: "Task" },
      status: { id: "401", name: "Done", statusCategory: { key: "done" } },
      assignee: { accountId: "acc-alice", displayName: "Alice Park" },
      created: "2026-12-02T08:00:00.000Z",
      flagged: false,
    },
    changelog: {
      total: 1,
      histories: [{ created: "2026-12-13T15:00:00.000Z", items: [{ field: "status", fromString: "In Review", toString: "Done" }] }],
    },
  },
];

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : undefined;
    seen.push({ method: req.method!, url: req.url!, body });
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.headers.authorization !== AUTH) return json(401, { errorMessages: [] });
    const u = new URL(req.url!, "http://127.0.0.1");
    const path = u.pathname;

    if (path === "/rest/api/3/myself") return json(200, { accountId: "acc-me", displayName: "Ryley Ameden" });

    if (path.startsWith("/rest/agile/") && agileStatus !== null) {
      return json(agileStatus, agileErrorBody);
    }

    if (path === "/rest/agile/1.0/board") {
      const startAt = Number(u.searchParams.get("startAt") ?? "0");
      const pages = boardsPages ?? [
        { values: [{ id: 6982, name: "Mira Platform Board", type: "scrum", location: boardLocation }], isLast: true, total: 1 },
      ];
      const pageIdx = startAt === 0 ? 0 : 1;
      return json(200, pages[pageIdx] ?? { values: [], isLast: true, total: 0 });
    }

    if (/^\/rest\/agile\/1\.0\/board\/\d+$/.test(path)) {
      const id = Number(path.split("/").pop());
      return json(200, { id, name: "Mira Platform Board", type: "scrum", location: boardLocation });
    }

    if (/^\/rest\/agile\/1\.0\/board\/\d+\/configuration$/.test(path)) {
      const id = Number(path.split("/")[5]);
      return json(200, boardConfigOverride ?? {
        id,
        name: "Mira Platform Board",
        type: "scrum",
        location: boardLocation,
        columnConfig: { columns: DEFAULT_COLUMNS },
        estimation: { type: "field", field: { fieldId: "customfield_10038", displayName: "Story Points" } },
      });
    }

    if (/^\/rest\/agile\/1\.0\/board\/\d+\/sprint$/.test(path)) {
      return json(200, {
        values: sprintsOverride ?? [{ id: 21067, name: "Mira Platform - 20261210", state: "active", endDate: "2026-12-23T05:03:05.000Z", originBoardId: 6982 }],
      });
    }

    if (/^\/rest\/agile\/1\.0\/board\/\d+\/sprint\/\d+\/issue$/.test(path)) {
      const startAt = Number(u.searchParams.get("startAt") ?? "0");
      if (sprintIssuePages) {
        let offset = 0;
        for (const page of sprintIssuePages) {
          if (offset === startAt) return json(200, { startAt, maxResults: page.issues.length, total: page.total, issues: page.issues });
          offset += page.issues.length;
        }
        return json(200, { startAt, maxResults: 100, total: sprintIssuePages[0]?.total ?? 0, issues: [] });
      }
      return json(200, { startAt: 0, maxResults: 100, total: DEFAULT_ISSUES.length, issues: DEFAULT_ISSUES });
    }

    if (path === "/rest/api/3/field") {
      return json(200, DEFAULT_FIELDS);
    }

    const respondEnrich = (kind: "changelog" | "comment", delayMs: number, send: () => void) => {
      pendingEnrich++;
      if (kind === "changelog") inFlightChangelogs++;
      else inFlightComments++;
      peakEnrichConcurrency = Math.max(peakEnrichConcurrency, inFlightChangelogs + inFlightComments);
      if (inFlightChangelogs > 0 && inFlightComments > 0) batchesOverlapped = true;
      const done = () => {
        if (kind === "changelog") inFlightChangelogs--;
        else inFlightComments--;
        send();
        finishEnrich();
      };
      if (delayMs > 0) setTimeout(done, delayMs);
      else done();
    };

    const clMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/changelog$/);
    if (clMatch) {
      const key = decodeURIComponent(clMatch[1]);
      const fail = changelogFailByKey[key];
      return respondEnrich("changelog", fail ? 0 : changelogDelayMs, () => {
        if (fail) return json(fail.status, fail.body ?? { errorMessages: [`Changelog error for ${key}`] });
        const values = changelogByKey[key] ?? [];
        return json(200, { startAt: 0, maxResults: 100, total: values.length, isLast: true, values });
      });
    }

    const assignMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/assignee$/);
    if (assignMatch && req.method === "PUT") {
      if (assignStatus !== null) return json(assignStatus, assignErrorBody);
      const to = (body as { accountId?: string | null }).accountId ?? null;
      assigneeNow[decodeURIComponent(assignMatch[1])] = to ? { accountId: to, displayName: NAMES[to] ?? to } : null;
      res.writeHead(204);
      return res.end();
    }

    const issueMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)$/);
    if (issueMatch) {
      const key = decodeURIComponent(issueMatch[1]);
      if (u.searchParams.get("fields") === "assignee") return json(200, { id: key, key, fields: { assignee: assigneeNow[key] ?? null } });
      const fail = commentFailByKey[key];
      return respondEnrich("comment", fail ? 0 : commentDelayMs, () => {
        if (fail) return json(fail.status, fail.body ?? { errorMessages: [`Comment error for ${key}`] });
        return json(200, { id: key, key, fields: { comment: { comments: commentsByKey[key] ?? [] } } });
      });
    }

    if (path === "/rest/api/3/user/assignable/search") {
      return json(200, assignableList);
    }

    return json(404, { errorMessages: [`Unhandled path: ${path}`] });
  });
});

const SITE = await listenLocally(server);
const jira = await import("./jira.service.ts");
const standup = await import("./standup.service.ts");
const settings = await import("../outposts/settings.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");

after(async () => {
  rl.close();
  await new Promise((ok) => server.close(ok));
});

beforeEach(async () => {
  seen.length = 0;
  agileStatus = null;
  agileErrorBody = { errorMessages: ["Scoped token lacks Jira Software scope."] };
  boardConfigOverride = null;
  sprintsOverride = null;
  sprintIssuePages = null;
  boardsPages = null;
  boardLocation = { projectKey: "MP", projectName: "Mira Platform" };
  assignableList = [];
  assignStatus = null;
  assignErrorBody = { errorMessages: ["User cannot be assigned to this issue."] };
  assigneeNow = Object.fromEntries(DEFAULT_ISSUES.map((i) => [i.key, (i.fields as { assignee?: Holder }).assignee ?? null]));
  changelogByKey = {};
  changelogDelayMs = 0;
  commentDelayMs = 0;
  changelogFailByKey = {};
  commentFailByKey = {};
  inFlightChangelogs = 0;
  inFlightComments = 0;
  peakEnrichConcurrency = 0;
  batchesOverlapped = false;
  commentsByKey = {
    "MP-101": [
      { created: "2026-12-08T10:00:00.000Z", body: doc(p("Older comment")) },
      { created: "2026-12-10T15:00:00.000Z", body: doc(p("   "), p("Waiting on Okta callback allowlist"), p("Second line ignored")) },
    ],
    "MP-102": [],
  };
  jira.forgetJiraTriesForTests();
  await jira.connectJira({ siteUrl: SITE, email: "me@example.com", apiToken: TOKEN });
  settings.setStandupSettings({ boardId: 6982, people: [], hidden: [] });
  seen.length = 0;
});

test("maps board columns dynamically (not 5), flagged comments, unassigned tickets, unmapped statuses, epics, doneEarlier, and caches fields", async () => {
  // Monday Dec 14, 2026: last working day is Friday Dec 11, 2026 00:00 local time.
  const monday = new Date(2026, 11, 14, 9, 30, 0);
  const res = await standup.loadStandup({ now: monday });

  assert.deepEqual(res.sprint, { id: 21067, name: "Mira Platform - 20261210", ends: "2026-12-23T05:03:05.000Z" });
  // 4-column board (proves columns aren't hard-coded to 5)
  assert.deepEqual(res.columns, [
    { name: "To Do", statuses: ["100", "101"] },
    { name: "Building", statuses: ["200", "201"] },
    { name: "Review", statuses: ["300"] },
    { name: "Done", statuses: ["400", "401"] },
  ]);

  const byKey = new Map(res.tickets.map((t) => [t.key, t]));

  // Flagged ticket WITH comment: first non-empty line of the latest comment, board estimation field wins for points
  assert.deepEqual(byKey.get("MP-101"), {
    key: "MP-101",
    url: `${SITE}/browse/MP-101`,
    summary: "Fix auth redirect",
    type: "Story",
    column: 1,
    status: "Blocked",
    since: "2026-12-10T14:00:00.000Z",
    assignee: "acc-alice",
    points: 3,
    epic: { key: "MP-10", name: "Auth Overhaul" },
    parent: null,
    flagged: true,
    flagNote: "Waiting on Okta callback allowlist",
  });

  // Flagged ticket WITHOUT comment: flagNote is null, custom field triggers flagged even without Agile boolean
  assert.equal(byKey.get("MP-102")?.flagged, true);
  assert.equal(byKey.get("MP-102")?.flagNote, null);
  assert.equal(byKey.get("MP-102")?.column, 2);
  assert.equal(byKey.get("MP-102")?.parent, null);

  // Unassigned sub-task: assignee null, carries parent Story key instead of inheriting parent's epic, falls back to created
  assert.equal(byKey.get("MP-103")?.assignee, null);
  assert.equal(byKey.get("MP-103")?.column, 0);
  assert.equal(byKey.get("MP-103")?.since, "2026-12-05T11:00:00.000Z");
  assert.equal(byKey.get("MP-103")?.parent, "MP-101");
  assert.equal(byKey.get("MP-103")?.epic, null);

  // Ticket whose status isn't on the board: valid column index by statusCategory, keeps real status name
  assert.equal(byKey.get("MP-104")?.status, "On Hold");
  assert.equal(byKey.get("MP-104")?.column, 1);

  // Done earlier: MP-105 entered Done Dec 9 (< Fri Dec 11); MP-106 entered Done Dec 13 (>= Fri Dec 11)
  assert.deepEqual(res.doneEarlier, { "acc-alice": 1 });

  // People: sorted alphabetically, unassigned excluded, initials derived cleanly
  assert.deepEqual(res.people, [
    { id: "acc-alice", name: "Alice Park", initials: "AP" },
    { id: "acc-bob", name: "Bob", initials: "BO" },
  ]);

  // Field lookup ran once and was cached in camp/jira.json
  assert.equal(seen.filter((s) => s.url === "/rest/api/3/field").length, 1);
  const saved = JSON.parse(readFileSync(jira.JIRA_PATH, "utf8"));
  assert.deepEqual(saved.fields, { points: "customfield_10038", flagged: "customfield_10021" });

  // Second standup read uses cached fields and makes 0 /rest/api/3/field calls
  seen.length = 0;
  await standup.loadStandup({ now: monday });
  assert.equal(seen.filter((s) => s.url === "/rest/api/3/field").length, 0);
});

test("paginates two pages of sprint issues and falls back to per-issue changelog when truncated", async () => {
  const page1 = [
    {
      id: "10", key: "MP-201",
      fields: { summary: "Page one first", issuetype: { name: "Story" }, status: { id: "100", name: "To Do", statusCategory: { key: "new" } }, assignee: null, created: "2026-12-01T00:00:00.000Z" },
      changelog: { total: 0, histories: [] },
    },
    {
      id: "11", key: "MP-202",
      fields: { summary: "Page one second", issuetype: { name: "Story" }, status: { id: "200", name: "In Progress", statusCategory: { key: "indeterminate" } }, assignee: { accountId: "acc-alice", displayName: "Alice Park" }, created: "2026-12-01T00:00:00.000Z" },
      // Truncated expand=changelog triggers per-issue /changelog fallback
      changelog: { total: 120, histories: [{ created: "2026-12-02T00:00:00.000Z", items: [{ field: "summary" }] }] },
    },
  ];
  const page2 = [
    {
      id: "12", key: "MP-203",
      fields: { summary: "Page two ticket", issuetype: { name: "Bug" }, status: { id: "300", name: "In Review", statusCategory: { key: "indeterminate" } }, assignee: { accountId: "acc-bob", displayName: "Bob" }, created: "2026-12-03T00:00:00.000Z" },
      changelog: { total: 1, histories: [{ created: "2026-12-10T10:00:00.000Z", items: [{ field: "status", toString: "In Review" }] }] },
    },
  ];
  sprintIssuePages = [
    { issues: page1, total: 3 },
    { issues: page2, total: 3 },
  ];
  changelogByKey["MP-202"] = [
    // Ascending order (as /issue/{key}/changelog returns)
    { created: "2026-12-03T08:00:00.000Z", items: [{ field: "status", toString: "In Progress" }] },
    { created: "2026-12-11T17:45:00.000Z", items: [{ field: "status", toString: "In Progress" }] },
  ];

  const res = await standup.loadStandup();
  assert.deepEqual(res.tickets.map((t) => t.key), ["MP-201", "MP-202", "MP-203"]);
  assert.equal(res.tickets.find((t) => t.key === "MP-202")?.since, "2026-12-11T17:45:00.000Z");

  const issueCalls = seen.filter((s) => s.url.includes("/sprint/21067/issue"));
  assert.equal(issueCalls.length, 2);
  assert.match(issueCalls[0].url, /startAt=0/);
  assert.match(issueCalls[1].url, /startAt=2/);
  assert.equal(seen.filter((s) => s.url.startsWith("/rest/api/3/issue/MP-202/changelog")).length, 1);
});

test("Agile API 403 and 401 fail in plain words without retrying", async () => {
  agileStatus = 403;
  await assert.rejects(
    standup.standupBoards(),
    (e: unknown) => e instanceof jira.JiraError && e.status === 403 && e.fixable === true
      && /isn't allowed to read boards and sprints \(the Agile API\)/.test(e.message)
      && /Scoped token lacks Jira Software scope\./.test(e.message),
  );
  assert.equal(seen.length, 1, "403 on Agile API must not retry");

  seen.length = 0;
  agileStatus = 401;
  agileErrorBody = { errorMessages: [] };
  await assert.rejects(
    standup.loadStandup(),
    (e: unknown) => e instanceof jira.JiraError && e.status === 401 && e.fixable === true
      && /isn't allowed to read boards and sprints \(the Agile API\)/.test(e.message),
  );
  // loadStandup fires boardConfig + activeSprints in parallel once each (2 requests total, 0 retries)
  assert.equal(seen.length, 2, "401 on Agile API must not retry");
});

test("respects saved route order, people with zero tickets, hidden people, and empty sprint / missing board errors", async () => {
  standup.saveStandupSettings({
    people: [
      { id: "acc-bob", name: "Bob" },
      { id: "acc-carol", name: "Carol Zero" }, // no tickets in sprint, still appears on route
    ],
    hidden: ["acc-alice"],
  });
  const res = await standup.loadStandup();
  assert.deepEqual(res.people, [
    { id: "acc-bob", name: "Bob", initials: "BO" },
    { id: "acc-carol", name: "Carol Zero", initials: "CZ" },
  ]);

  sprintsOverride = [];
  await assert.rejects(standup.loadStandup(), (e: unknown) => e instanceof jira.JiraError && e.fixable && /no active sprint/i.test(e.message));

  standup.saveStandupSettings({ boardId: null });
  await assert.rejects(standup.loadStandup(), (e: unknown) => e instanceof jira.JiraError && e.fixable && /Pick a Jira board/i.test(e.message));
  assert.throws(() => standup.saveStandupSettings({ boardId: -5 }), (e: unknown) => e instanceof jira.JiraError && e.fixable);
});

test("boards paginates scrum boards and assignable search filters active Atlassian users", async () => {
  boardsPages = [
    { values: [{ id: 2, name: "Zebra Board", type: "scrum", location: { projectKey: "ZB", projectName: "Zebra" } }], isLast: false, total: 2 },
    { values: [{ id: 6982, name: "Mira Platform Board", type: "scrum", location: { projectKey: "MP", projectName: "Mira Platform" } }], isLast: true, total: 2 },
  ];
  const boards = await standup.standupBoards();
  assert.deepEqual(boards.map((b) => b.id), [6982, 2], "sorted alphabetically across both pages");
  assert.equal(seen.filter((s) => s.url.startsWith("/rest/agile/1.0/board?")).length, 2);

  assignableList = [
    { accountId: "acc-1", displayName: "Ada Lovelace", active: true, accountType: "atlassian" },
    { accountId: "acc-bot", displayName: "Jira Bot", active: true, accountType: "app" },
    { accountId: "acc-old", displayName: "Former Dev", active: false, accountType: "atlassian" },
  ];
  const people = await standup.standupAssignable("ada");
  assert.deepEqual(people, [{ id: "acc-1", name: "Ada Lovelace", initials: "AL" }]);
  const searchReq = seen.find((s) => s.url.startsWith("/rest/api/3/user/assignable/search"));
  assert.ok(searchReq && searchReq.url.includes("project=MP") && searchReq.url.includes("query=ada"));
});

let routeServer: { base: string; token: string; close: () => Promise<void> } | null = null;
async function getRouteServer() {
  if (routeServer) return routeServer;
  const { holdPort } = await import("../../../tests/helpers/port.ts");
  const held = await holdPort();
  process.env.CAMP_PORT = String(held.port);
  const { connectorsRoutes } = await import("../../routes/connectors.routes.ts");
  const { listener } = await import("../../routes/router.ts");
  const { TOKEN: CAMP_TOKEN } = await import("../outposts/key.service.ts");
  const app = http.createServer(listener(connectorsRoutes));
  await new Promise<void>((ok) => app.listen(held.server, ok));
  routeServer = {
    base: `http://127.0.0.1:${held.port}`,
    token: CAMP_TOKEN,
    close: () => new Promise<void>((ok) => app.close(() => ok())),
  };
  return routeServer;
}

after(async () => {
  if (routeServer) await routeServer.close();
});

test("standup routes serve boards, settings, standup snapshot, assignable people, and map Agile 403 to 400", async () => {
  const { base, token } = await getRouteServer();
  const headers = { "x-camp-token": token, "content-type": "application/json" };

  const rBoards = await fetch(`${base}/api/jira/boards`, { headers });
  assert.equal(rBoards.status, 200);
  const bJson = await rBoards.json() as { boards: { id: number }[] };
  assert.deepEqual(bJson.boards.map((b) => b.id), [6982]);

  const rSet = await fetch(`${base}/api/jira/standup/settings`, {
    method: "POST",
    headers,
    body: JSON.stringify({ boardId: 6982, people: [{ id: "acc-bob", name: "Bob" }], hidden: [] }),
  });
  assert.equal(rSet.status, 200);
  assert.equal(((await rSet.json()) as { boardId: number }).boardId, 6982);

  const rStandup = await fetch(`${base}/api/jira/standup`, { headers });
  assert.equal(rStandup.status, 200);
  const sJson = await rStandup.json() as { sprint: { id: number }; tickets: unknown[] };
  assert.equal(sJson.sprint.id, 21067);
  assert.equal(sJson.tickets.length, 6);

  assignableList = [{ accountId: "acc-9", displayName: "Grace Hopper", active: true, accountType: "atlassian" }];
  const rPeople = await fetch(`${base}/api/jira/standup/people?q=grace`, { headers });
  assert.equal(rPeople.status, 200);
  assert.deepEqual(await rPeople.json(), { people: [{ id: "acc-9", name: "Grace Hopper", initials: "GH" }] });

  agileStatus = 403;
  const rDenied = await fetch(`${base}/api/jira/standup`, { headers });
  assert.equal(rDenied.status, 400);
  const errJson = await rDenied.json() as { error: string };
  assert.match(errJson.error, /Agile API/);
});

test("assignStandupTicket sends PUT /assignee with accountId or null, returns updated ticket + previousAssignee, and refuses bad key or off-route person", async () => {
  // Confirm jiraWrite is off: assigning in standup is NOT gated by jiraWrite.
  assert.equal(jira.writeBackSettings().on, false);

  // Assign unassigned MP-103 to Alice (on route via sprint issues).
  const assigned = await standup.assignStandupTicket("MP-103", "acc-alice");
  assert.equal(assigned.previousAssignee, null);
  assert.equal(assigned.ticket.key, "MP-103");
  assert.equal(assigned.ticket.assignee, "acc-alice");
  assert.equal(assigned.ticket.parent, "MP-101");
  assert.equal(assigned.ticket.epic, null);

  const puts = seen.filter((s) => s.method === "PUT" && s.url.endsWith("/assignee"));
  assert.equal(puts.length, 1);
  assert.equal(puts[0].url, "/rest/api/3/issue/MP-103/assignee");
  assert.deepEqual(puts[0].body, { accountId: "acc-alice" });

  // Unassign MP-101 (to: null) returns previousAssignee "acc-alice" and sends { accountId: null }.
  seen.length = 0;
  const unassigned = await standup.assignStandupTicket("MP-101", null);
  assert.equal(unassigned.previousAssignee, "acc-alice");
  assert.equal(unassigned.ticket.assignee, null);
  assert.equal(unassigned.ticket.flagged, true);
  assert.equal(unassigned.ticket.flagNote, "Waiting on Okta callback allowlist");
  const unassignPut = seen.find((s) => s.method === "PUT");
  assert.equal(unassignPut?.url, "/rest/api/3/issue/MP-101/assignee");
  assert.deepEqual(unassignPut?.body, { accountId: null });

  // Assign to a saved person with zero tickets on the route (allowed).
  seen.length = 0;
  standup.saveStandupSettings({ people: [{ id: "acc-carol", name: "Carol Zero" }], hidden: [] });
  const toZero = await standup.assignStandupTicket("MP-103", "acc-carol");
  assert.equal(toZero.ticket.assignee, "acc-carol");
  assert.equal(seen.filter((s) => s.method === "PUT").length, 1);

  // Refused key: ticket not in the board's active sprint must not call PUT /assignee.
  seen.length = 0;
  await assert.rejects(
    standup.assignStandupTicket("MP-999", "acc-alice"),
    (e: unknown) => e instanceof jira.JiraError && e.fixable && /isn't in this board's active sprint/.test(e.message),
  );
  assert.equal(seen.filter((s) => s.method === "PUT").length, 0);

  // Refused key: malformed key must fail before talking to Jira at all.
  seen.length = 0;
  await assert.rejects(
    standup.assignStandupTicket("not-a-key", "acc-alice"),
    (e: unknown) => e instanceof jira.JiraError && e.fixable && /isn't a Jira ticket key/.test(e.message),
  );
  assert.equal(seen.length, 0);

  // Refused person: unknown accountId not on the route must not call PUT /assignee.
  seen.length = 0;
  await assert.rejects(
    standup.assignStandupTicket("MP-103", "acc-stranger"),
    (e: unknown) => e instanceof jira.JiraError && e.fixable && /isn't on this standup's route/.test(e.message),
  );
  assert.equal(seen.filter((s) => s.method === "PUT").length, 0);

  // Refused person: a hidden person is not on the route.
  seen.length = 0;
  standup.saveStandupSettings({ people: [{ id: "acc-bob", name: "Bob" }], hidden: ["acc-alice"] });
  await assert.rejects(
    standup.assignStandupTicket("MP-103", "acc-alice"),
    (e: unknown) => e instanceof jira.JiraError && e.fixable && /isn't on this standup's route/.test(e.message),
  );
  assert.equal(seen.filter((s) => s.method === "PUT").length, 0);
});

test("POST /api/jira/standup/assign deduplicates by x-idempotency-key and surfaces Jira refusals", async () => {
  const { base, token } = await getRouteServer();
  const baseHeaders = { "x-camp-token": token, "content-type": "application/json" };

  // First call with an idempotency key performs PUT /assignee once.
  const key1 = "standup-assign-test-key-001";
  const r1 = await fetch(`${base}/api/jira/standup/assign`, {
    method: "POST",
    headers: { ...baseHeaders, "x-idempotency-key": key1 },
    body: JSON.stringify({ key: "MP-103", to: "acc-alice" }),
  });
  assert.equal(r1.status, 200);
  const body1 = await r1.json() as { ticket: { key: string; assignee: string | null }; previousAssignee: string | null };
  assert.equal(body1.ticket.key, "MP-103");
  assert.equal(body1.ticket.assignee, "acc-alice");
  assert.equal(body1.previousAssignee, null);
  assert.equal(seen.filter((s) => s.method === "PUT").length, 1);

  // Repeat with the same idempotency key returns the first answer without calling Jira again.
  const r1Repeat = await fetch(`${base}/api/jira/standup/assign`, {
    method: "POST",
    headers: { ...baseHeaders, "x-idempotency-key": key1 },
    body: JSON.stringify({ key: "MP-103", to: "acc-alice" }),
  });
  assert.equal(r1Repeat.status, 200);
  assert.deepEqual(await r1Repeat.json(), body1);
  assert.equal(seen.filter((s) => s.method === "PUT").length, 1);

  // Refused key maps to HTTP 400 and does not hit PUT /assignee.
  const rBadKey = await fetch(`${base}/api/jira/standup/assign`, {
    method: "POST",
    headers: baseHeaders,
    body: JSON.stringify({ key: "MP-999", to: "acc-alice" }),
  });
  assert.equal(rBadKey.status, 400);
  assert.match(((await rBadKey.json()) as { error: string }).error, /active sprint/);

  // Refused person maps to HTTP 400 and does not hit PUT /assignee.
  const rBadPerson = await fetch(`${base}/api/jira/standup/assign`, {
    method: "POST",
    headers: baseHeaders,
    body: JSON.stringify({ key: "MP-103", to: "acc-nobody" }),
  });
  assert.equal(rBadPerson.status, 400);
  assert.match(((await rBadPerson.json()) as { error: string }).error, /not on this standup's route|isn't on this standup's route/);

  // Jira 400 refusal maps to 400 with Jira's reason and is NOT cached under the idempotency key.
  assignStatus = 400;
  const key2 = "standup-assign-test-key-002";
  const rRefused = await fetch(`${base}/api/jira/standup/assign`, {
    method: "POST",
    headers: { ...baseHeaders, "x-idempotency-key": key2 },
    body: JSON.stringify({ key: "MP-103", to: "acc-bob" }),
  });
  assert.equal(rRefused.status, 400);
  assert.match(((await rRefused.json()) as { error: string }).error, /User cannot be assigned to this issue\./);

  // Retrying with the same key after Jira recovers succeeds.
  assignStatus = null;
  const rRecovered = await fetch(`${base}/api/jira/standup/assign`, {
    method: "POST",
    headers: { ...baseHeaders, "x-idempotency-key": key2 },
    body: JSON.stringify({ key: "MP-103", to: "acc-bob" }),
  });
  assert.equal(rRecovered.status, 200);
  assert.equal(((await rRecovered.json()) as { ticket: { assignee: string } }).ticket.assignee, "acc-bob");
});

const putsTo = (key: string) => seen.filter((s) => s.method === "PUT" && s.url === `/rest/api/3/issue/${key}/assignee`);

test("Undo with an expected assignee that still has the ticket reverts it, checking Jira first", async () => {
  // Nobody -> Alice, then Undo (expects Alice, sends nobody).
  await standup.assignStandupTicket("MP-103", "acc-alice");
  seen.length = 0;
  const undone = await standup.assignStandupTicket("MP-103", null, "acc-alice");
  assert.equal(undone.ticket.assignee, null);
  assert.equal(undone.previousAssignee, "acc-alice");
  assert.ok(seen.some((s) => s.method === "GET" && s.url === "/rest/api/3/issue/MP-103?fields=assignee"));
  assert.deepEqual(putsTo("MP-103").map((s) => s.body), [{ accountId: null }]);
  assert.equal(assigneeNow["MP-103"], null);

  // Bob -> Alice, then Undo back to Bob (expects Alice).
  await standup.assignStandupTicket("MP-102", "acc-alice");
  seen.length = 0;
  const back = await standup.assignStandupTicket("MP-102", "acc-bob", "acc-alice");
  assert.equal(back.ticket.assignee, "acc-bob");
  assert.deepEqual(putsTo("MP-102").map((s) => s.body), [{ accountId: "acc-bob" }]);
  assert.equal(assigneeNow["MP-102"]?.accountId, "acc-bob");
});

test("stale Undo (A→B, someone sets C in Jira, Undo) writes nothing and says who has it now", async () => {
  // A→B: Bob had MP-102, standup gives it to Alice.
  await standup.assignStandupTicket("MP-102", "acc-alice");
  // B→C: a teammate gives it to Dave in Jira.
  assigneeNow["MP-102"] = { accountId: "acc-dave", displayName: "Dave Moss" };
  seen.length = 0;

  await assert.rejects(
    standup.assignStandupTicket("MP-102", "acc-bob", "acc-alice"),
    (e: unknown) => {
      assert.ok(e instanceof standup.StandupConflict);
      assert.equal(e.status, 409);
      assert.deepEqual(e.answer.current, { id: "acc-dave", name: "Dave Moss", initials: "DM" });
      assert.equal(e.answer.ticket.key, "MP-102");
      assert.equal(e.answer.ticket.assignee, "acc-dave");
      assert.match(e.answer.error, /MP-102 changed in Jira.*Dave Moss has it now.*Undo left it as it is/);
      return true;
    },
  );
  assert.equal(putsTo("MP-102").length, 0);
  assert.equal(assigneeNow["MP-102"]?.accountId, "acc-dave");

  // Someone unassigned it in Jira instead: current is nobody, still no write.
  assigneeNow["MP-102"] = null;
  seen.length = 0;
  await assert.rejects(
    standup.assignStandupTicket("MP-102", "acc-bob", "acc-alice"),
    (e: unknown) => e instanceof standup.StandupConflict && e.answer.current === null && e.answer.ticket.assignee === null && /nobody has it now/.test(e.answer.error),
  );
  assert.equal(putsTo("MP-102").length, 0);

  // Expected nobody, but someone took it: refused too.
  assigneeNow["MP-103"] = { accountId: "acc-dave", displayName: "Dave Moss" };
  await assert.rejects(standup.assignStandupTicket("MP-103", "acc-alice", null), standup.StandupConflict);
  assert.equal(putsTo("MP-103").length, 0);

  // A malformed expected is refused before Jira is asked anything.
  seen.length = 0;
  await assert.rejects(
    standup.assignStandupTicket("MP-103", null, 42),
    (e: unknown) => e instanceof jira.JiraError && e.status === 400 && !(e instanceof standup.StandupConflict),
  );
  assert.equal(seen.length, 0);
});

test("two Undos of the same assignment at once: the second sees the first's change and is refused", async () => {
  await standup.assignStandupTicket("MP-103", "acc-alice");
  seen.length = 0;
  const [first, second] = await Promise.allSettled([
    standup.assignStandupTicket("MP-103", null, "acc-alice"),
    standup.assignStandupTicket("MP-103", null, "acc-alice"),
  ]);
  assert.equal(first.status, "fulfilled");
  assert.equal(second.status, "rejected");
  assert.ok(second.status === "rejected" && second.reason instanceof standup.StandupConflict);
  assert.equal(putsTo("MP-103").length, 1);
});

test("POST /api/jira/standup/assign with a stale expected answers 409 with the current assignee; a fresh one 200", async () => {
  const { base, token } = await getRouteServer();
  const headers = { "x-camp-token": token, "content-type": "application/json" };
  const post = (body: unknown, key?: string) => fetch(`${base}/api/jira/standup/assign`, {
    method: "POST", headers: key ? { ...headers, "x-idempotency-key": key } : headers, body: JSON.stringify(body),
  });

  assert.equal((await post({ key: "MP-102", to: "acc-alice" })).status, 200);
  assigneeNow["MP-102"] = { accountId: "acc-dave", displayName: "Dave Moss" };
  seen.length = 0;

  const stale = await post({ key: "MP-102", to: "acc-bob", expected: "acc-alice" }, "standup-undo-stale-001");
  assert.equal(stale.status, 409);
  const body = await stale.json() as { error: string; current: unknown; ticket: { key: string; assignee: string | null } };
  assert.match(body.error, /Dave Moss has it now/);
  assert.deepEqual(body.current, { id: "acc-dave", name: "Dave Moss", initials: "DM" });
  assert.equal(body.ticket.key, "MP-102");
  assert.equal(body.ticket.assignee, "acc-dave");
  assert.equal(putsTo("MP-102").length, 0);

  // Dave really has it, so an Undo expecting Dave goes through.
  const fresh = await post({ key: "MP-102", to: "acc-bob", expected: "acc-dave" }, "standup-undo-fresh-001");
  assert.equal(fresh.status, 200);
  assert.equal(((await fresh.json()) as { ticket: { assignee: string } }).ticket.assignee, "acc-bob");
  assert.deepEqual(putsTo("MP-102").map((s) => s.body), [{ accountId: "acc-bob" }]);
});

function makeEnrichIssue(key: string, opts: { truncated?: boolean; flagged?: boolean } = {}) {
  return {
    id: key,
    key,
    fields: {
      summary: `Summary for ${key}`,
      issuetype: { name: "Story" },
      status: { id: "200", name: "Building", statusCategory: { key: "indeterminate" } },
      assignee: { accountId: "acc-alice", displayName: "Alice Park" },
      created: "2026-12-01T09:00:00.000Z",
      flagged: opts.flagged === true,
    },
    changelog: opts.truncated
      ? { total: 50, histories: [{ created: "2026-12-02T00:00:00.000Z", items: [{ field: "summary" }] }] }
      : { total: 1, histories: [{ created: "2026-12-09T10:00:00.000Z", items: [{ field: "status", toString: "Building" }] }] },
  };
}

test("loadStandup overlaps changelog and flagged-comment enrichment within one shared 6-slot pool", async () => {
  // Part A: 2 truncated changelogs + 2 flagged comments (MP-302 needs both).
  // With 120ms delay per request, serial batches would take >= 240ms; concurrent takes ~120ms.
  const issues = [
    makeEnrichIssue("MP-301", { truncated: true }),
    makeEnrichIssue("MP-302", { truncated: true, flagged: true }),
    makeEnrichIssue("MP-303", { flagged: true }),
  ];
  sprintIssuePages = [{ issues, total: issues.length }];
  changelogByKey = {
    "MP-301": [{ created: "2026-12-11T08:00:00.000Z", items: [{ field: "status", toString: "Building" }] }],
    "MP-302": [{ created: "2026-12-12T09:00:00.000Z", items: [{ field: "status", toString: "Building" }] }],
  };
  commentsByKey = {
    "MP-302": [{ created: "2026-12-12T10:00:00.000Z", body: doc(p("Blocked on API deploy")) }],
    "MP-303": [{ created: "2026-12-12T11:00:00.000Z", body: doc(p("Waiting on QA")) }],
  };
  changelogDelayMs = 120;
  commentDelayMs = 120;

  const t0 = performance.now();
  const res = await standup.loadStandup();
  const elapsed = performance.now() - t0;

  assert.equal(batchesOverlapped, true, "changelog and flagged-comment requests must overlap in flight");
  assert.ok(elapsed < 220, `expected concurrent time near max (~120ms), not sum (>=240ms); got ${elapsed.toFixed(1)}ms`);
  assert.ok(peakEnrichConcurrency <= 6, `peak concurrency exceeded 6: ${peakEnrichConcurrency}`);

  // Result order, shape, enriched fields, and Jira request counts stay identical.
  assert.deepEqual(res.tickets.map((t) => t.key), ["MP-301", "MP-302", "MP-303"]);
  assert.equal(res.tickets[0].since, "2026-12-11T08:00:00.000Z");
  assert.equal(res.tickets[0].flagNote, null);
  assert.equal(res.tickets[1].since, "2026-12-12T09:00:00.000Z");
  assert.equal(res.tickets[1].flagNote, "Blocked on API deploy");
  assert.equal(res.tickets[2].since, "2026-12-09T10:00:00.000Z");
  assert.equal(res.tickets[2].flagNote, "Waiting on QA");
  assert.equal(seen.filter((s) => s.url.endsWith("/changelog?startAt=0&maxResults=100")).length, 2);
  assert.equal(seen.filter((s) => s.url.endsWith("?fields=comment")).length, 2);

  // Part B: 5 changelogs + 5 comments (10 total) must overlap while capping combined concurrency at 6.
  seen.length = 0;
  peakEnrichConcurrency = 0;
  batchesOverlapped = false;
  const many = [
    ...Array.from({ length: 5 }, (_, i) => makeEnrichIssue(`MP-31${i}`, { truncated: true })),
    ...Array.from({ length: 5 }, (_, i) => makeEnrichIssue(`MP-32${i}`, { flagged: true })),
  ];
  sprintIssuePages = [{ issues: many, total: many.length }];
  changelogByKey = Object.fromEntries(
    Array.from({ length: 5 }, (_, i) => [`MP-31${i}`, [{ created: `2026-12-11T0${i}:00:00.000Z`, items: [{ field: "status", toString: "Building" }] }]]),
  );
  commentsByKey = Object.fromEntries(
    Array.from({ length: 5 }, (_, i) => [`MP-32${i}`, [{ created: "2026-12-12T10:00:00.000Z", body: doc(p(`Flag note ${i}`)) }]]),
  );
  changelogDelayMs = 35;
  commentDelayMs = 35;

  const res2 = await standup.loadStandup();
  assert.equal(batchesOverlapped, true, "large batches should still interleave and overlap");
  assert.equal(peakEnrichConcurrency, 6, "shared pool must use up to 6 slots and never exceed 6");
  assert.deepEqual(res2.tickets.map((t) => t.key), many.map((i) => i.key));
  assert.equal(res2.tickets[4].since, "2026-12-11T04:00:00.000Z");
  assert.equal(res2.tickets[9].flagNote, "Flag note 4");
  assert.equal(seen.filter((s) => s.url.endsWith("/changelog?startAt=0&maxResults=100")).length, 5);
  assert.equal(seen.filter((s) => s.url.endsWith("?fields=comment")).length, 5);
});

test("loadStandup fails with JiraError when either enrichment batch fails and stops queuing remaining work", async () => {
  const issues = [
    makeEnrichIssue("MP-401", { truncated: true }),
    makeEnrichIssue("MP-402", { truncated: true }),
    makeEnrichIssue("MP-403", { flagged: true }),
    makeEnrichIssue("MP-404", { flagged: true }),
  ];
  sprintIssuePages = [{ issues, total: issues.length }];
  changelogByKey = {
    "MP-401": [{ created: "2026-12-11T08:00:00.000Z", items: [{ field: "status", toString: "Building" }] }],
    "MP-402": [{ created: "2026-12-11T09:00:00.000Z", items: [{ field: "status", toString: "Building" }] }],
  };
  commentsByKey = {
    "MP-403": [{ created: "2026-12-12T10:00:00.000Z", body: doc(p("Blocked")) }],
    "MP-404": [{ created: "2026-12-12T11:00:00.000Z", body: doc(p("Still blocked")) }],
  };

  // Changelog batch failure rejects loadStandup with the JiraError.
  changelogFailByKey = { "MP-401": { status: 500, body: { errorMessages: ["Changelog store unavailable"] } } };
  await assert.rejects(
    standup.loadStandup(),
    (e: unknown) => e instanceof jira.JiraError && e.status === 500 && /Changelog store unavailable/.test(e.message),
  );
  await waitEnrichIdle();

  // Flagged-comment batch failure rejects loadStandup with the JiraError.
  changelogFailByKey = {};
  commentFailByKey = { "MP-403": { status: 500, body: { errorMessages: ["Comment lookup failed"] } } };
  await assert.rejects(
    standup.loadStandup(),
    (e: unknown) => e instanceof jira.JiraError && e.status === 500 && /Comment lookup failed/.test(e.message),
  );
  await waitEnrichIdle();

  // When an early request fails in a queue larger than 6, queued items past the active slots aren't started.
  seen.length = 0;
  commentFailByKey = {};
  const many = [
    ...Array.from({ length: 6 }, (_, i) => makeEnrichIssue(`MP-41${i}`, { truncated: true })),
    ...Array.from({ length: 6 }, (_, i) => makeEnrichIssue(`MP-42${i}`, { flagged: true })),
  ];
  sprintIssuePages = [{ issues: many, total: many.length }];
  changelogFailByKey = { "MP-410": { status: 403, body: { errorMessages: ["Forbidden changelog"] } } };
  changelogDelayMs = 35;
  commentDelayMs = 35;

  await assert.rejects(
    standup.loadStandup(),
    (e: unknown) => e instanceof jira.JiraError && e.status === 403 && /Forbidden changelog/.test(e.message),
  );
  await waitEnrichIdle();

  const enrichCalls = seen.filter((s) => s.url.includes("/changelog?") || s.url.endsWith("?fields=comment"));
  assert.ok(enrichCalls.length <= 6, `expected fail-fast pool to skip queued work after failure, got ${enrichCalls.length} requests`);
});
