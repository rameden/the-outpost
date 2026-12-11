// npm run prompt:sizes — what each crew member is sent on the first turn of a run in a plain camp,
// in characters: the system prompt's three parts, the tool definitions, and the largest blocks and
// tools in each, beside the budgets tests/integration/prompt-budget.test.ts holds them to. Run it
// before and after a change to quote what it did to the prompts. No model is called.
//   --all      every block and every tool, not only the largest
//   --json     the measurements as JSON
import { BUDGETS, CREW_IDS, PARTS, largest, measureCrew } from "../tests/helpers/prompt-sizes.ts";

const all = process.argv.includes("--all");
const { sizes, unsteady } = await measureCrew();
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(sizes, null, 2));
} else {
  const n = (x: number) => x.toLocaleString("en-US");
  const pad = (s: string, w: number) => s.padStart(w);
  console.log(`${"".padEnd(14)}${PARTS.map((p) => pad(p, 18)).join("")}${pad("total", 10)}`);
  for (const id of CREW_IDS) {
    const cells = PARTS.map((p) => pad(`${n(sizes[id][p].chars)} / ${n(BUDGETS[id][p])}`, 18));
    const total = PARTS.reduce((t, p) => t + sizes[id][p].chars, 0);
    console.log(`${id.padEnd(14)}${cells.join("")}${pad(n(total), 10)}`);
  }
  console.log("(size / budget, in characters; about four to a token)\n");
  for (const id of CREW_IDS) {
    console.log(id);
    for (const p of PARTS) {
      const shown = all ? sizes[id][p].pieces : largest(sizes[id][p].pieces, 4);
      if (!shown.length) continue;
      console.log(`  ${p.padEnd(7)} ${shown.map((b) => `${b.name} ${n(b.chars)}`).join(" · ")}`);
    }
  }
}
for (const u of unsteady) console.error(`⚠ ${u}`);
