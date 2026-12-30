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

import { startFakeApi, whoAsks, type Reply } from "../../tests/helpers/fake-api.ts";

// The outpost's name, and who the Today page greets: the first word of git's user.name, which the
// script sets for the throwaway's server alone (scripts/site-shots.ts).
export const OUTPOST = "Juniper";
export const PERSON = "Robin";

export const ASK = "Research how other agent harnesses handle memory, then write it up as a short doc.";
export const PLAN = [
  "1. Scout: survey how four open-source agent harnesses keep memory between runs (plain notes files, vector recall, rolling summaries), with a source for each claim.",
  "2. Scribe: turn the findings into a one-page doc, outputs/agent-memory.md, with a comparison table and a short recommendation.",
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
    brief: "Turn the Scout's findings into a one-page doc, outputs/agent-memory.md: a short opening, the comparison table, and a recommendation in two or three sentences. Keep the Scout's sources.",
  },
  {
    who: "warden", say: "The doc is written. The Warden checks it against the sources.",
    brief: "Check outputs/agent-memory.md against the Scout's sources. Flag any claim the sources don't back up, and say plainly if there is none.",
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
  Scribe: "Wrote `outputs/agent-memory.md`: one page, with the comparison table and a three-sentence recommendation (start with notes files, add recall by meaning when they outgrow one read). The Scout's sources are kept at the foot.",
  Warden: "Checked the doc against the Scout's sources. Every row of the table is backed. One thing to soften: \"most pair plain notes with another\" is two of four, so I'd say \"two of the four\".",
};
const DONE = "Done. The doc is at `outputs/agent-memory.md`: three patterns, a comparison table and a recommendation to start with notes files. The Warden backed every row and asked for one softer phrase, \"two of the four\", which you may want before you share it.";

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
  const calls = callsIn(body), second = said(body).includes(SECOND);
  const plan = calls.find((c) => c.name === "submit_plan");
  if (!plan) return second ? { text: SECOND_SPLIT, tools: [{ name: "submit_plan", input: { plan: SECOND_PLAN } }] } : { text: SPLIT, tools: [{ name: "submit_plan", input: { plan: PLAN } }] };
  if (!/approved/i.test(plan.result ?? "")) return { text: "Understood. Nothing was started." };
  if (second) return { text: "That one is for later." };
  const sent = calls.filter((c) => c.name === "dispatch"), back = sent.filter((c) => c.result !== undefined);
  if (back.length < sent.length) return { text: "Waiting on the step that's out." };
  const next = STEPS[back.length];
  return next ? { text: next.say, tools: [{ name: "dispatch", input: { adventurer: next.who, brief: next.brief, step: back.length + 1 } }] } : { text: DONE };
}

function scribe(body: any): Reply {
  const wrote = callsIn(body).find((c) => c.name === "write_file");
  return wrote ? { text: REPORTS.Scribe, delayMs: TOOK.Scribe } : { tools: [{ name: "write_file", input: { path: "outputs/agent-memory.md", content: DOC } }] };
}

export type StandIn = Awaited<ReturnType<typeof startStandIn>>;

export async function startStandIn(o: { log?: (line: string) => void } = {}) {
  const api = await startFakeApi((body) => {
    const who = whoAsks(body);
    o.log?.(`model ← ${who} (${body.messages.length} messages)${body.stream ? "" : ", whole"}`);
    if (who === "Quartermaster") return quartermaster(body);
    if (who === "Scout") return { text: FINDINGS, delayMs: TOOK.Scout };
    if (who === "Scribe") return scribe(body);
    if (who === "Warden") return { text: REPORTS.Warden, delayMs: TOOK.Warden };
    // Anyone else (a small job of the outpost's own: a title, a summary): a word, in the form it was asked for.
    return { text: "ok", whole: !body.stream };
  });
  return {
    url: api.url, seen: api.seen, close: api.close,
    // What the outpost's server is told, so its crew asks here and nowhere else.
    env: { CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "site-shots-key-not-real", ANTHROPIC_BASE_URL: api.url, OUTPOST_RULE_SAMPLE: "0" },
  };
}
