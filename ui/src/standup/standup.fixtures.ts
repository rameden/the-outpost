// Shared fixtures for Standup unit, component, and visual tests.
// Uses realistic names (as Jira sends them) and dates anchored around a fixed reference day.

import type { CampState, Standup, StandupPerson, StandupTicket } from "../types/camp.ts";

// Reference time: Friday, Dec 11, 2026 at 09:30 local time (so previous working day is Thu Dec 10, 00:00).
export const STANDUP_NOW = new Date(2026, 11, 11, 9, 30, 0);

const daysAgo = (n: number, hoursOffset = 2) =>
  new Date(STANDUP_NOW.getTime() - n * 86_400_000 - hoursOffset * 3_600_000).toISOString();

export const FIVE_COLUMNS = [
  { name: "To Do", statuses: ["10000"] },
  { name: "In Progress", statuses: ["10001"] },
  { name: "QA", statuses: ["10002"] },
  { name: "Deploy ready", statuses: ["10003"] },
  { name: "Done", statuses: ["10004"] },
];

export const THREE_COLUMNS = [
  { name: "To Do", statuses: ["1"] },
  { name: "In Progress", statuses: ["2"] },
  { name: "Done", statuses: ["3"] },
];

export const FIXTURE_PEOPLE: StandupPerson[] = [
  { id: "acc-ra", name: "Ryley Ameden", initials: "RA" },
  { id: "acc-da", name: "Dana Alvarez", initials: "DA" },
  { id: "acc-kw", name: "Kira Wu", initials: "KW" },
  { id: "acc-kg", name: "Kenji Goto", initials: "KG" },
  { id: "acc-ny", name: "Nadia Young", initials: "NY" },
  { id: "acc-st", name: "Samira Thomas", initials: "ST" },
  { id: "acc-ss", name: "Soren Sato", initials: "SS" },
  { id: "acc-jp", name: "Jules Park", initials: "JP" },
  { id: "acc-ml", name: "Maya Lin", initials: "ML" },
  { id: "acc-tc", name: "Theo Cruz", initials: "TC" },
  { id: "acc-eb", name: "Elena Brooks", initials: "EB" },
];

export function makeTicket(over: Partial<StandupTicket> & Pick<StandupTicket, "key" | "summary">): StandupTicket {
  return {
    url: `https://example.atlassian.net/browse/${over.key}`,
    type: "Story",
    column: 0,
    status: "To Do",
    since: daysAgo(2),
    assignee: null,
    points: 2,
    epic: { key: "MP-10", name: "Mira Studio" },
    parent: null,
    flagged: false,
    flagNote: null,
    ...over,
  };
}

export function makeStandup(over: Partial<Standup> = {}): Standup {
  const epicStudio = { key: "MP-10", name: "Mira Studio" };
  const epicDesign = { key: "MP-11", name: "Design Compliance" };
  const epicSkills = { key: "MP-12", name: "Skills Library" };
  const epicArtifacts = { key: "MP-13", name: "Mira Artifacts" };
  const epicIntegrations = { key: "MP-14", name: "Integrations" };

  const tickets: StandupTicket[] = [
    // Ryley Ameden (blocked + in flight + up next + recent done + 2 older done)
    makeTicket({ key: "MP-810", summary: "Update Landing Page", column: 1, status: "In Progress", assignee: "acc-ra", points: 2, epic: epicStudio, since: daysAgo(3), flagged: true, flagNote: "Waiting on final copy from marketing" }),
    makeTicket({ key: "MP-806", summary: "Adding back avatar for journalists", column: 2, status: "QA", assignee: "acc-ra", points: 2, epic: epicDesign, since: daysAgo(1) }),
    makeTicket({ key: "MP-842", summary: "Studio: paginate an agent's run history", column: 0, status: "To Do", assignee: "acc-ra", points: 3, epic: epicStudio, since: daysAgo(4) }),
    makeTicket({ key: "MP-788", summary: "Studio: empty state for a new workspace", column: 4, status: "Done", assignee: "acc-ra", points: 1, epic: epicStudio, since: daysAgo(0, 4) }),
    makeTicket({ key: "MP-750", summary: "Studio: wire workspace switcher", column: 4, status: "Done", assignee: "acc-ra", points: 2, epic: epicStudio, since: daysAgo(4) }),
    makeTicket({ key: "MP-751", summary: "Studio: header breadcrumbs", column: 4, status: "Done", assignee: "acc-ra", points: 1, epic: epicStudio, since: daysAgo(5) }),

    // Dana Alvarez
    makeTicket({ key: "MP-829", summary: "Skill builder: validate frontmatter on save", column: 1, status: "In Progress", assignee: "acc-da", points: 3, epic: epicSkills, since: daysAgo(2) }),
    makeTicket({ key: "MP-833", summary: "Import a skill from a zip", column: 1, status: "In Progress", assignee: "acc-da", points: 5, epic: epicSkills, since: daysAgo(3) }),
    makeTicket({ key: "MP-817", type: "Bug", summary: "Skill search ignores tags", column: 2, status: "QA", assignee: "acc-da", points: 1, epic: epicSkills, since: daysAgo(1) }),
    makeTicket({ key: "MP-666", type: "Bug", summary: "Skill detail view shows only SKILL.md for a multi-file skill", column: 0, status: "To Do", assignee: "acc-da", points: 2, epic: epicSkills, since: daysAgo(5) }),
    makeTicket({ key: "MP-740", summary: "Skill card tag pills", column: 4, status: "Done", assignee: "acc-da", points: 1, epic: epicSkills, since: daysAgo(4) }),

    // Kira Wu (flagged + QA + To Do + recent Done + 3 older Done)
    makeTicket({ key: "MP-838", summary: "Artifact export to PPT keeps speaker notes", column: 1, status: "In Progress", assignee: "acc-kw", points: 3, epic: epicArtifacts, since: daysAgo(2), flagged: true, flagNote: "Export service times out on decks over 40 slides" }),
    makeTicket({ key: "MP-804", summary: "Follow up artifact and schedule deletion — recipients", column: 2, status: "QA", assignee: "acc-kw", points: 3, epic: epicArtifacts, since: daysAgo(3) }),
    makeTicket({ key: "MP-846", summary: "PDF artifact: page numbers in the footer", column: 0, status: "To Do", assignee: "acc-kw", points: 1, epic: epicArtifacts, since: daysAgo(4) }),
    makeTicket({ key: "MP-809", type: "Bug", summary: "Artifact preview flickers on resize", column: 4, status: "Done", assignee: "acc-kw", points: 1, epic: epicArtifacts, since: daysAgo(0, 3) }),
    makeTicket({ key: "MP-710", summary: "PPT slide title wrap", column: 4, status: "Done", assignee: "acc-kw", points: 1, epic: epicArtifacts, since: daysAgo(3) }),
    makeTicket({ key: "MP-711", summary: "Export job retry cap", column: 4, status: "Done", assignee: "acc-kw", points: 2, epic: epicArtifacts, since: daysAgo(4) }),
    makeTicket({ key: "MP-712", summary: "Artifact download filename", column: 4, status: "Done", assignee: "acc-kw", points: 1, epic: epicArtifacts, since: daysAgo(6) }),

    // Kenji Goto
    makeTicket({ key: "MP-821", summary: "Slack: thread replies keep their context", column: 1, status: "In Progress", assignee: "acc-kg", points: 3, epic: epicIntegrations, since: daysAgo(2) }),
    makeTicket({ key: "MP-815", type: "Bug", summary: "Slack mention resolves to the wrong user", column: 3, status: "Deploy ready", assignee: "acc-kg", points: 1, epic: epicIntegrations, since: daysAgo(1) }),
    makeTicket({ key: "MP-852", summary: "Slack: app home tab", column: 0, status: "To Do", assignee: "acc-kg", points: 2, epic: epicIntegrations, since: daysAgo(3) }),

    // Nadia Young (needs work: nothing in To Do)
    makeTicket({ key: "MP-835", summary: "Library: prompt card hover states", column: 1, status: "In Progress", assignee: "acc-ny", points: 1, epic: epicDesign, since: daysAgo(1) }),
    makeTicket({ key: "MP-827", summary: "Focus ring on every button", column: 2, status: "QA", assignee: "acc-ny", points: 2, epic: epicDesign, since: daysAgo(2) }),

    // Samira Thomas
    makeTicket({ key: "MP-859", summary: "[Teams] Update prompts in teams app", column: 1, status: "In Progress", assignee: "acc-st", points: 2, epic: epicIntegrations, since: daysAgo(2) }),
    makeTicket({ key: "MP-696", summary: "Text input field UI fixes", column: 3, status: "Deploy ready", assignee: "acc-st", points: 0.5, epic: epicDesign, since: daysAgo(1) }),
    makeTicket({ key: "MP-861", summary: "Teams: adaptive card for approvals", column: 0, status: "To Do", assignee: "acc-st", points: 3, epic: epicIntegrations, since: daysAgo(2) }),

    // Soren Sato
    makeTicket({ key: "MP-848", summary: "Icon audit: replace icons that are not from Fjord", column: 1, status: "In Progress", assignee: "acc-ss", points: 2, epic: epicDesign, since: daysAgo(3) }),
    makeTicket({ key: "MP-853", type: "Bug", summary: "Tag contrast in dark mode", column: 0, status: "To Do", assignee: "acc-ss", points: 1, epic: epicDesign, since: daysAgo(2) }),

    // Jules Park (blocked)
    makeTicket({ key: "MP-844", type: "Bug", summary: "Scheduled artifact sends twice after an edit", column: 1, status: "In Progress", assignee: "acc-jp", points: 2, epic: epicArtifacts, since: daysAgo(2), flagged: true, flagNote: "Needs a decision: keep or drop the old schedule on edit" }),
    makeTicket({ key: "MP-849", summary: "Artifact recipients picker", column: 2, status: "QA", assignee: "acc-jp", points: 2, epic: epicArtifacts, since: daysAgo(1) }),
    makeTicket({ key: "MP-858", summary: "Artifact schedule: pause and resume", column: 0, status: "To Do", assignee: "acc-jp", points: 2, epic: epicArtifacts, since: daysAgo(3) }),

    // Maya Lin
    makeTicket({ key: "MP-824", summary: "Studio: tool permissions panel for an agent", column: 1, status: "In Progress", assignee: "acc-ml", points: 5, epic: epicStudio, since: daysAgo(3) }),
    makeTicket({ key: "MP-856", summary: "Studio: duplicate an agent", column: 0, status: "To Do", assignee: "acc-ml", points: 2, epic: epicStudio, since: daysAgo(2) }),

    // Theo Cruz
    makeTicket({ key: "MP-840", summary: "Token usage report per workspace", column: 1, status: "In Progress", assignee: "acc-tc", points: 3, epic: epicStudio, since: daysAgo(2) }),
    makeTicket({ key: "MP-819", type: "Task", summary: "ai-integration-service: retry on 429", column: 2, status: "QA", assignee: "acc-tc", points: 2, epic: epicIntegrations, since: daysAgo(1) }),
    makeTicket({ key: "MP-851", type: "Task", summary: "Rotate the staging API keys", column: 0, status: "To Do", assignee: "acc-tc", points: 1, epic: epicIntegrations, since: daysAgo(3) }),

    // Elena Brooks (needs work: nothing in To Do)
    makeTicket({ key: "MP-836", summary: "Skills library: sort by recently used", column: 3, status: "Deploy ready", assignee: "acc-eb", points: 1, epic: epicSkills, since: daysAgo(1) }),
    makeTicket({ key: "MP-818", summary: "Skill card: show the author", column: 4, status: "Done", assignee: "acc-eb", points: 1, epic: epicSkills, since: daysAgo(0, 5) }),

    // Open work (unassigned)
    makeTicket({ key: "MP-862", summary: "Library: move prompt card actions into a kebab menu", column: 0, status: "To Do", assignee: null, points: 2, epic: epicDesign }),
    makeTicket({ key: "MP-863", summary: "Skill builder: preview pane", column: 0, status: "To Do", assignee: null, points: 3, epic: epicSkills }),
    makeTicket({ key: "MP-864", type: "Bug", summary: "Artifact link expires a day early", column: 0, status: "To Do", assignee: null, points: 1, epic: epicArtifacts }),
    makeTicket({ key: "MP-865", summary: "Teams: search from the message extension", column: 0, status: "To Do", assignee: null, points: 3, epic: epicIntegrations }),
    makeTicket({ key: "MP-866", summary: "Studio: keyboard shortcuts sheet", column: 0, status: "To Do", assignee: null, points: 1, epic: epicStudio }),
    makeTicket({ key: "MP-867", type: "Bug", summary: "Avatar upload fails over 2 MB", column: 0, status: "To Do", assignee: null, points: 1, epic: epicDesign }),
    makeTicket({ key: "MP-868", summary: "Slack: unfurl artifact links", column: 0, status: "To Do", assignee: null, points: 2, epic: epicIntegrations }),
    makeTicket({ key: "MP-869", summary: "Skill versions: diff view", column: 0, status: "To Do", assignee: null, points: 5, epic: epicSkills }),
    makeTicket({ key: "MP-870", type: "Task", summary: "Tooltip delay from tokens", column: 0, status: "To Do", assignee: null, points: 0.5, epic: epicDesign }),
  ];

  return {
    sprint: { id: 42, name: "Mira Platform – 20261210", ends: "2026-12-18T17:00:00Z" },
    columns: FIVE_COLUMNS,
    people: FIXTURE_PEOPLE,
    tickets,
    doneEarlier: { "acc-ra": 2, "acc-da": 1, "acc-kw": 3 },
    ...over,
  };
}

export function makeStandupCamp(over: { jiraConnected?: boolean; boardId?: number | null; hidden?: string[]; people?: { id: string; name: string }[] } = {}): CampState {
  const jiraConnected = over.jiraConnected ?? true;
  const boardId = over.boardId === undefined ? 10 : over.boardId;
  return {
    jira: jiraConnected ? { connected: true, siteUrl: "https://example.atlassian.net", email: "dev@example.com" } : { connected: false },
    settings: {
      standup: {
        boardId,
        people: over.people ?? [],
        hidden: over.hidden ?? [],
      },
    },
  } as unknown as CampState;
}
