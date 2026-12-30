// What the screenshots show: one made-up afternoon in a demo outpost, and the stand-in model that
// plays the crew's part in it. Nothing here is anyone's real work, and no real model is asked.
//
// The story is the one the app's own README tells as the first thing to try: research, a write-up
// and a check, which the Quartermaster splits three ways. Then a second ask, whose plan is left
// waiting, so the Today page has something that waits on you.
//
// The stand-in is the tests' stand-in for the Messages API (tests/helpers/fake-api.ts). Like the
// smoke run's (tests/smoke/model.ts) it keeps nothing between calls: each reply is decided from the
// request alone (who is asking, and what the transcript already holds).

import { startFakeApi, systemText, whoAsks, type Reply } from "../../tests/helpers/fake-api.ts";

// The outpost's name, and who the Today page greets: the first word of git's user.name, which the
// script sets for the throwaway's server alone (scripts/site-shots.ts).
export const OUTPOST = "Juniper";
export const PERSON = "Robin";

export const ASK = "Research how other agent harnesses handle memory, then write it up as a short doc.";
export const PLAN = [
  "1. Scout: survey how four open-source agent harnesses keep memory between runs (plain notes files, vector recall, rolling summaries), with a source for each claim.",
  "2. Scribe: turn the findings into a one-page doc, agent-memory.md, with a comparison table and a short recommendation.",
  "3. Warden: check the doc against the Scout's sources and flag anything it can't back up.",
].join("\n");
const SPLIT = "This is research, then writing, then a check. Here's how I'd split it.";

const STEPS = [
  {
    who: "scout", say: "Plan approved. Sending the Scout first.",
    brief: "Survey how four open-source agent harnesses keep memory between runs. Sort what you find into patterns (plain notes files, vector recall, rolling summaries), say what each is good and weak at, and give a source for each claim.",
  },
  {
    who: "scribe", say: "The Scout is back with three patterns. The Scribe writes them up.",
    brief: "Turn the Scout's findings into a one-page doc, agent-memory.md in your outputs folder: a short opening, the comparison table, and a recommendation in two or three sentences. Keep the Scout's sources.",
  },
  {
    who: "warden", say: "The doc is written. The Warden checks it against the sources.",
    brief: "Check the Scribe's doc, camp/agents/scribe/outputs/agent-memory.md, against the Scout's sources. Flag any claim the sources don't back up, and say plainly if there is none.",
  },
] as const;

const FINDINGS = `## Findings: how agent harnesses handle memory

I read the docs and source of four open-source harnesses. Three patterns cover all of them.

| Pattern | How it works | Good at | Weak at |
| --- | --- | --- | --- |
| Notes files | The agent writes Markdown notes and reads them back at the start of a run | Easy to read, edit and diff | Grows without pruning |
| Vector recall | Past turns are embedded, and the nearest few are fetched for each task | Finds old detail by meaning | Hard to see why something came back |
| Rolling summaries | Old turns are folded into a running summary as the window fills | Keeps long sessions going | Loses detail a little at a time |

Two of the four pair notes files with one of the others. None lets you see where a remembered line came from.

**Sources:** each harness's memory docs and the module that writes memory, listed by pattern in my notes.`;

const DOC = `# How agent harnesses handle memory

Four open-source harnesses, three patterns. Most pair plain notes with one way of finding old detail.

| Pattern | Good at | Weak at |
| --- | --- | --- |
| Notes files | Easy to read, edit and diff | Grows without pruning |
| Vector recall | Finds old detail by meaning | Hard to see why something came back |
| Rolling summaries | Keeps long sessions going | Loses detail a little at a time |

## Recommendation

Start with notes files: they are the only pattern a person can read and correct. Add recall by meaning when the notes outgrow one read, and prune on a schedule.
`;

const REPORTS: Record<string, string> = {
  Scribe: "Wrote `camp/agents/scribe/outputs/agent-memory.md`: one page, with the comparison table and a three-sentence recommendation (start with notes files, add recall by meaning when they outgrow one read). The Scout's sources are kept at the foot.",
  Warden: "Checked the doc against the Scout's sources. Every row of the table is backed. One thing to soften: \"most pair plain notes with another\" is two of four, so I'd say \"two of the four\".",
};
const DONE = "Done. The doc is at `camp/agents/scribe/outputs/agent-memory.md`: three patterns, a comparison table and a recommendation to start with notes files. The Warden backed every row and asked for one softer phrase, \"two of the four\". The button below sends that fix to the Scribe.";
// The one obvious move the run leaves, offered as a button under that reply (nextstep.service.ts).
export const NEXT = { adventurer: "scribe", label: "Soften the phrase", size: "small", brief: "In camp/agents/scribe/outputs/agent-memory.md, change \"most pair plain notes with another\" to \"two of the four pair plain notes with another\", as the Warden asked. Change nothing else." };

// A crew member of your own, drafted from one line (the crew dialog, draft.service.ts): the line
// Robin types, and what the small model answers with.
export const NEWCOMER = "Reads our weekly analytics exports and says what changed, with the numbers.";
const DRAFT = {
  name: "Analyst", emoji: "", color: "", role: "Reads the weekly analytics exports and reports what changed",
  persona: "You read the numbers the team exports each week and say what changed, how much, and since when. Lead with the two or three changes that matter, give each its figure, and say plainly when a change is too small to mean anything.",
  personality: "Careful, brief, and never rounds a number to make a point.",
  handles: "Weekly figures, comparisons with last week and last month, and a short written summary.",
  notFor: "Code, research on the web, or polished writing.",
  abilities: { web: false, write: "outputs", shell: false, wiki: true },
  icon: [{ line: [5, 20, 5, 13] }, { line: [10, 20, 10, 8] }, { line: [15, 20, 15, 11] }, { line: [20, 20, 20, 4] }],
};

// The second ask, left waiting on its plan.
export const SECOND = "Draft the release notes for 2.4 from this month's merged pull requests.";
const SECOND_PLAN = [
  "1. Scout: list this month's merged pull requests and sort them into new, changed and fixed.",
  "2. Scribe: draft the release notes for 2.4 from that list, in the voice of the last three releases.",
].join("\n");
const SECOND_SPLIT = "Two steps: gather what merged, then write it up.";

// What Robin keeps on the Notes shelf.
export const NOTES = [
  { id: "demonote01", title: "Ideas: how the crew should remember", text: "Keep notes as plain files. Prune weekly. Ask the Scout what other harnesses do before changing anything." },
  { id: "demonote02", title: "Questions for Thursday's planning", text: "- Do we ship CSV export before the dark theme?\n- Who owns the import tests?\n- What slips if 2.4 goes out a week late?" },
  { id: "demonote03", title: "Release checklist", text: "- Tag the build\n- Run the import tests against last month's file\n- Draft the release notes\n- Tell support" },
];
// And the one job that runs by itself.
export const JOB = { name: "dependency-check", schedule: "weekdays 07:30", task: "List the dependencies with a new release since last time, and say which look safe to take." };

// ---------- The rest of the Tour: what the outpost has kept, the code it works on, and what it
// does with nobody watching. All of it made up, like the afternoon above. ----------

// What the Scout has kept (POST /api/agent/memory: a line is a dash, a date and the note).
export const MEMORY = {
  id: "scout",
  text: [
    "- 2026-12-02 Harbor's own docs are in docs/ of its repository. Start there before the web.",
    "- 2026-12-09 Robin wants the source beside each claim, not in a list at the end.",
    "- 2026-12-16 To compare agent harnesses, read the module that writes memory, not only the README.",
    "- 2026-12-28 Three patterns cover the four harnesses surveyed: notes files, vector recall and rolling summaries.",
  ].join("\n") + "\n",
};
// The wiki everyone shares: two facts from Robin, two notes from the crew.
export const WIKI = [
  { section: "facts", title: "Harbor", summary: "The shop's order system", text: "Harbor takes the shop's orders and sends the weekly export to the warehouse. The code is in the harbor repository, and its docs are in docs/." },
  { section: "facts", title: "Release days", summary: "Tuesdays, never Fridays", text: "Harbor releases on a Tuesday morning. Nothing goes out on a Friday." },
  { section: "notes", title: "How agent harnesses handle memory", summary: "Three patterns across four harnesses", text: "Notes files, vector recall and rolling summaries. Two of the four pair notes files with one of the others." },
] as const;
// Rules in force, and one more that waits for Robin (POST /api/rules/propose, then /settle).
export const RULES = [
  { place: "camp", text: "Give a source for every claim about another tool.", why: "Robin asked twice where a claim came from." },
  { place: "agent:scout", text: "Read a project's own docs before anything written about it.", why: "A blog post was out of date, and the docs weren't." },
];
export const RULE_WAITING = { place: "agent:scout", text: "Say so when a source is more than a year old.", why: "A finding leaned on a post from two years back." };

// The outpost's own tickets (POST /api/tickets).
export const TICKETS = [
  { title: "Export orders as CSV", description: "The warehouse wants the week's orders as one file it can open in a spreadsheet.", criteria: ["One row for each order line", "Dates as year-month-day", "The import tests still pass"], status: "doing", labels: ["export"] },
  { title: "Import tests fail on last month's file", description: "Two rows have a comma inside the customer's name.", criteria: ["Both rows import", "A test covers a quoted comma"], status: "todo", labels: ["bug"] },
  { title: "Dark theme for the orders table", description: "The table keeps its light colours when the rest of the page goes dark.", criteria: ["Rows, header and totals follow the theme"], status: "todo", labels: ["design"] },
  { title: "Release notes for 2.4", description: "From this month's merged pull requests.", criteria: ["New, changed and fixed, in that order"], status: "todo", labels: ["docs"] },
  { title: "Slow the sign-in form after five wrong tries", description: "Five wrong passwords in a minute, then a wait.", criteria: ["The sixth try waits thirty seconds"], status: "done", labels: ["security"] },
];

// A repository to link: Harbor, a few files and one commit (scripts/site-shots.ts makes it in the
// demo's own folder).
export const REPO = {
  name: "harbor",
  checks: ["npm test"],
  files: {
    "README.md": "# Harbor\n\nThe shop's order system. `npm test` runs the import tests.\n",
    "package.json": JSON.stringify({ name: "harbor", version: "2.3.0", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/orders.ts": "export type Order = { id: string; placed: string; lines: { item: string; count: number }[] };\n\nexport const total = (o: Order): number => o.lines.reduce((n, l) => n + l.count, 0);\n",
    "src/export.ts": "import { total, type Order } from \"./orders.ts\";\n\n// The week's orders, one row for each.\nexport function toCsv(orders: Order[]): string {\n  return [\"id,placed,items\", ...orders.map((o) => `${o.id},${o.placed},${total(o)}`)].join(\"\\n\");\n}\n",
    "docs/export.md": "# The weekly export\n\nSent to the warehouse each Monday as one CSV file.\n",
  } as Record<string, string>,
};

// One brief to three of the crew at once (the page's /parallel), each alone and reading only, and
// then the Quartermaster's comparison.
export const PANEL = {
  brief: "Should Harbor's weekly export stay CSV, or move to JSON? Say which you'd keep and why, in a few lines.",
  seats: ["scout", "wizard", "warden"],
};
const SEATS: Record<string, string> = {
  Scout: "**Keep CSV.** `docs/export.md` says the warehouse opens the file in a spreadsheet each Monday, and nothing in the repository reads the export back. JSON would help a program that doesn't exist yet.",
  Wizard: "**Move to JSON.** An order has lines, and `toCsv` in `src/export.ts` flattens them to a count. The day the warehouse wants the items themselves, a flat row needs a second file or a format of its own.",
  Warden: "**Keep CSV for now.** The export has no test of its own, so changing its format today changes something nothing checks. Write the test first, then decide.",
};
const COMPARED = `**Keep CSV, and write the export's test before changing anything.** Two of the three land there.

| | Would keep | Why |
| --- | --- | --- |
| Scout | CSV | The warehouse opens it in a spreadsheet, and nothing reads it back |
| Wizard | JSON | An order's lines don't fit a flat row |
| Warden | CSV | The export has no test, so a new format would go unchecked |

**Where they disagree:** the Wizard would move now, for the day the warehouse wants each line. The other two would wait until something asks for it.`;

// What the scheduled job reports when it's run (the Quartermaster answers it himself).
const JOB_REPORT = "Three dependencies have a new release since Friday. `tidewater` 3.2.1 and `quayside` 1.8.4 only fix bugs, and look safe to take. `mooring` 5.0 changes how dates are read: read its notes before taking it.";

// Other outposts on the demo's star chart (its page's New outpost), so the chart has more than one planet.
export const NEIGHBOURS = [
  { name: "Harbor", description: "The shop's code, its tickets and its releases." },
  { name: "Home", description: "Bills, the garden and the school calendar." },
];

// How long each of the three takes to answer, in milliseconds: a stand-in answers at once, and a
// picture where every step took "0s" reads as broken.
const TOOK = { Scout: 9_000, Scribe: 6_000, Warden: 4_000 };

type Call = { name: string; input: any; result?: string };
const blocksOf = (m: any): any[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? m.content : []);
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (typeof b?.text === "string" ? b.text : "")).join("\n") : "");
function callsIn(body: any): Call[] {
  const calls = new Map<string, Call>();
  for (const m of body.messages) for (const b of blocksOf(m)) {
    if (b.type === "tool_use") calls.set(b.id, { name: b.name, input: b.input });
    if (b.type === "tool_result") { const c = calls.get(b.tool_use_id); if (c) c.result = textOf(b.content); }
  }
  return [...calls.values()];
}
const said = (body: any): string => body.messages.filter((m: any) => m.role === "user").flatMap(blocksOf).map((b: any) => (b.type === "text" ? String(b.text) : "")).join("\n");

function quartermaster(body: any): Reply {
  if (systemText(body).includes("In this turn you compare reports.")) return { text: COMPARED, delayMs: 1_500 };
  if (said(body).includes(JOB.task)) return { text: JOB_REPORT };
  const calls = callsIn(body), second = said(body).includes(SECOND);
  const plan = calls.find((c) => c.name === "submit_plan");
  if (!plan) return second ? { text: SECOND_SPLIT, tools: [{ name: "submit_plan", input: { plan: SECOND_PLAN } }] } : { text: SPLIT, tools: [{ name: "submit_plan", input: { plan: PLAN } }] };
  if (!/approved/i.test(plan.result ?? "")) return { text: "Understood. Nothing was started." };
  if (second) return { text: "That one is for later." };
  const sent = calls.filter((c) => c.name === "dispatch"), back = sent.filter((c) => c.result !== undefined);
  if (back.length < sent.length) return { text: "Waiting on the step that's out." };
  const next = STEPS[back.length];
  if (next) return { text: next.say, tools: [{ name: "dispatch", input: { adventurer: next.who, brief: next.brief, step: back.length + 1 } }] };
  // All three are back: the next step is offered, and then the summary that says what its button does.
  return calls.some((c) => c.name === "offer_next_step") ? { text: DONE } : { tools: [{ name: "offer_next_step", input: NEXT }] };
}

// held: something to wait for before the report goes back (a picture of the run with this step still out).
async function scribe(body: any, held?: Promise<void>): Promise<Reply> {
  const wrote = callsIn(body).find((c) => c.name === "write_file");
  if (!wrote) return { tools: [{ name: "write_file", input: { path: "camp/agents/scribe/outputs/agent-memory.md", content: DOC } }] };
  await held;
  return { text: REPORTS.Scribe, delayMs: TOOK.Scribe };
}

export type StandIn = Awaited<ReturnType<typeof startStandIn>>;

export async function startStandIn(o: { log?: (line: string) => void } = {}) {
  let held: Promise<void> | undefined;
  const api = await startFakeApi((body) => {
    const who = whoAsks(body);
    o.log?.(`model ← ${who} (${body.messages.length} messages)${body.stream ? "" : ", whole"}`);
    if (who === "Quartermaster") return quartermaster(body);
    // A seat on the panel: the same brief, answered alone.
    if (said(body).includes(PANEL.brief) && SEATS[who]) return { text: SEATS[who], delayMs: who === "Scout" ? 5_000 : who === "Wizard" ? 7_000 : 4_000 };
    if (who === "Scout") return { text: FINDINGS, delayMs: TOOK.Scout };
    if (who === "Scribe") return scribe(body, held);
    if (who === "Warden") return { text: REPORTS.Warden, delayMs: TOOK.Warden };
    // The crew dialog's small model, asked to draft a crew member from a line about them.
    if (!body.stream && String(textOf(body.system)).startsWith("You set up a new member of a small team of AI agents")) return { text: JSON.stringify(DRAFT), whole: true };
    // Anyone else (a small job of the outpost's own: a title, a summary): a word, in the form it was asked for.
    return { text: "ok", whole: !body.stream };
  });
  return {
    url: api.url, seen: api.seen, close: api.close,
    // Keeps the Scribe's report back until the returned function is called, so the run can be
    // pictured with the second step out and the third waiting.
    hold: () => { let free = () => {}; held = new Promise<void>((ok) => { free = ok; }); return () => { held = undefined; free(); }; },
    // What the outpost's server is told, so its crew asks here and nowhere else.
    env: { CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "site-shots-key-not-real", ANTHROPIC_BASE_URL: api.url, OUTPOST_RULE_SAMPLE: "0" },
  };
}
