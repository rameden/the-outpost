// What each of the seven crew members is sent on the first turn of a run in a plain camp (default
// settings, no linked folder, no connectors, nothing in memory), measured in characters: the
// system prompt by its three parts and the tool definitions as the JSON the API is sent. Each is
// run for real (runDirect, the Quartermaster through its expedition) against the fake API, so the
// sizes are the ones the real builders make, and no model is called.
// Used by tests/integration/prompt-budget.test.ts and scripts/prompt-sizes.ts. Like enterSandbox,
// call it before anything from src/ is imported: it moves into a throwaway camp of its own.
import { homedir } from "node:os";
import { enterSandbox } from "./sandbox.ts";
import { startFakeApi } from "./fake-api.ts";

export const CREW_IDS = ["quartermaster", "scout", "scribe", "artificer", "warden", "wizard", "surveyor"] as const;
export type CrewId = (typeof CREW_IDS)[number];
export type PartName = "fixed" | "steady" | "moving" | "tools";
export const PARTS: PartName[] = ["fixed", "steady", "moving", "tools"];

export type Piece = { name: string; chars: number };
export type Sizes = Record<PartName, { chars: number; pieces: Piece[] }>;

// A request that names no skill, project or file, so no task-matched skill or memory comes in.
const TASK = "Say hello.";

// A part's blocks, for saying which grew: the prompt's own "## " headings (what comes before the
// first is "(opening)"), each tool by its name.
export function blocksOf(text: string): Piece[] {
  const out: Piece[] = [];
  let name = "(opening)", start = 0;
  const heads = [...text.matchAll(/^## (.+)$/gm)];
  for (const h of heads) {
    if (h.index! > start) out.push({ name, chars: h.index! - start });
    name = h[1].replace(/\s*[(;:].*$/, "").trim().slice(0, 40);
    start = h.index!;
  }
  if (text.length > start) out.push({ name, chars: text.length - start });
  return out;
}

export async function measureCrew(): Promise<{ sizes: Record<CrewId, Sizes>; unsteady: string[] }> {
  const dir = enterSandbox("prompt-sizes");
  process.env.OUTPOST_TRACE = "off";
  // The Quartermaster's start_project names where new projects go, under the home folder: a fixed
  // stand-in instead, the length of the usual one on a short home folder.
  process.env.OUTPOST_PROJECTS_DIR = "/home/outpost/Outposts/mae-projects";
  const api = await startFakeApi(() => ({ text: "Hello." }));
  process.env.ANTHROPIC_BASE_URL = api.url;
  const { runDirect } = await import("../../src/services/run/quartermaster.service.ts");
  const { rl } = await import("../../src/tools/tools.tool.ts");
  // Finding memory by meaning is on in a camp by default, and it lengthens recall's description;
  // whether its model is on this machine (and a test run never loads it) mustn't change the sizes,
  // so a stand-in for the model, which is never asked anything here.
  const { setEmbedder } = await import("../../src/services/memory/embedder.service.ts");
  const { semanticOn } = await import("../../src/services/memory/meaning.service.ts");
  setEmbedder(async (texts) => texts.map(() => new Float32Array(384)));
  // What could differ from one machine or day to the next, looked for in what's counted, so a
  // budget never passes on one machine and fails on another: the throwaway camp's path, the home
  // folder and today's date. (Today's sizes have none of them.)
  const now = new Date(), pad = (n: number) => String(n).padStart(2, "0");
  const varying: [string, string][] = [
    [dir, "the throwaway camp's path"], [homedir(), "the home folder"],
    [`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, "today's date"],
    [`${now.getMonth() + 1}/${now.getDate()}/${now.getFullYear()}`, "today's date"],
  ];
  const unsteady: string[] = semanticOn() ? [] : ["search by meaning is off (is node:sqlite missing?), so recall's description is shorter than in a camp"];
  const look = (who: string, part: string, text: string) => {
    for (const [s, what] of varying) if (text.includes(s)) unsteady.push(`${who} ${part}: has ${what} (${s})`);
  };
  const out = {} as Record<CrewId, Sizes>;
  try {
    for (const id of CREW_IDS) {
      const before = api.seen.length;
      const r = await runDirect(id, TASK);
      const first = api.seen[before];
      if (!r || !first) throw new Error(`${id}: no request reached the fake API (${r?.status ?? "no run"})`);
      const system: { text: string }[] = first.body.system;
      // The API is sent [fixed, steady, moving], leaving out a part that's empty (agent.service.ts).
      if (system.length !== 3) throw new Error(`${id}: expected the system prompt in 3 parts, got ${system.length}`);
      const [fixed, steady, moving] = system.map((b) => b.text);
      const tools: any[] = first.body.tools ?? [];
      const toolText = JSON.stringify(tools);
      for (const [part, text] of [["fixed", fixed], ["steady", steady], ["moving", moving], ["tools", toolText]]) look(id, part, text);
      const toolPieces = tools.map((t) => ({ name: String(t.name), chars: JSON.stringify(t).length }));
      out[id] = {
        fixed: { chars: fixed.length, pieces: blocksOf(fixed) },
        steady: { chars: steady.length, pieces: blocksOf(steady) },
        moving: { chars: moving.length, pieces: blocksOf(moving) },
        tools: { chars: toolText.length, pieces: toolPieces },
      };
    }
  } finally {
    rl.close();
    await api.close();
  }
  return { sizes: out, unsteady };
}

export const largest = (pieces: Piece[], n: number) => [...pieces].sort((a, b) => b.chars - a.chars || a.name.localeCompare(b.name)).slice(0, n);

// The budgets: what each crew member's first turn in a plain camp may grow to, in characters, held
// by tests/integration/prompt-budget.test.ts. Each is the size measured when it was set plus about
// 5%, so the prompt and the tools can't quietly grow by a quarter over a few hundred commits, as
// they did between 11/29 and 12/11/2026, without anyone deciding it. Raising one is allowed when
// the growth is meant: run `npm run prompt:sizes`, set the new size plus about 5% here, and quote
// the before and after in the PR. Lower one when a change makes a part smaller, so the room
// doesn't fill up again unseen.
export const BUDGETS: Record<CrewId, Record<PartName, number>> = {
  // Measured 12/11/2026 (fixed, steady, moving, tools): 18,246 324 5,055 27,782 · 6,179 324 1,408 15,464 ·
  // 6,586 324 1,411 16,758 · 7,421 324 1,420 26,914 · 10,175 324 1,411 16,969 · 8,529 324 1,407 27,804.
  // Each is that plus 5%, rounded up to the next hundred.
  // The crew's fixed parts, set again the same day for "Saying where you are" (465 characters, agent.service.ts):
  // measured 6,644 · 7,051 · 7,886 · 10,640 · 8,994, plus 5%.
  // The Quartermaster's tools, raised by 1,000 on 12/20/2026 for offer_choices (choices to pick from with a button, choices.service.ts).
  // 12/22/2026, the Surveyor joins the crew (a line more in everyone's "Your crew", and in the Quartermaster's
  // dispatch): the parts that went over are set again (Quartermaster fixed 19,499, tools 30,730; Scout fixed
  // 7,045), and the Surveyor's own are measured (12,454 · 324 · 1,491 · 15,610), each plus 5% as above.
  // 12/28/2026, "Your boundaries" says they are about work and that a question a member can answer is theirs
  // (262 characters in everyone's, crew.service.ts): the fixed parts that went over are set again (Quartermaster 20,595,
  // Scribe 7,723, Artificer 8,558, Warden 11,400, Wizard 9,726), each plus 5% as above.
  quartermaster: { fixed: 21_700, steady: 400, moving: 5_400, tools: 32_600 },
  scout:         { fixed:  7_400, steady: 400, moving: 1_500, tools: 16_300 },
  scribe:        { fixed:  8_200, steady: 400, moving: 1_500, tools: 18_300 },
  artificer:     { fixed:  9_000, steady: 400, moving: 1_500, tools: 28_300 },
  warden:        { fixed: 12_000, steady: 400, moving: 1_500, tools: 17_900 },
  wizard:        { fixed: 10_300, steady: 400, moving: 1_500, tools: 29_200 },
  surveyor:      { fixed: 13_100, steady: 400, moving: 1_500, tools: 16_400 },
};
