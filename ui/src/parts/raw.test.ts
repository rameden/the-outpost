// Every piece of the page is drawn from the Parts Catalog (parts/parts.tsx). This holds the line: a file
// outside parts/ may keep the raw controls it has (raw.baseline.json, each with its reason in KEPT below),
// never gain one, and a new file starts with none. When a file moves to the parts its count drops: write the
// baseline again with `UPDATE_PARTS_BASELINE=1 npm run test:ui -- src/parts/raw.test.ts` so the drop is kept.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";

// The elements a part stands for: Button, Input/Select/TextArea/Toggle/Segmented, SpecTable, Dialog, Disclosure.
const RAW = ["button", "input", "select", "textarea", "table", "dialog", "details"] as const;
type Counts = Partial<Record<(typeof RAW)[number], number>>;

const SRC = join(import.meta.dirname, "..");
const BASELINE = join(import.meta.dirname, "raw.baseline.json");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const at = join(dir, d.name);
    if (d.isDirectory()) return d.name === "parts" && dir === SRC ? [] : files(at);
    return d.name.endsWith(".tsx") && !d.name.endsWith(".test.tsx") ? [at] : [];
  });
}

function count(text: string): Counts {
  const out: Counts = {};
  for (const tag of RAW) {
    const n = text.match(new RegExp(`<${tag}\\b`, "g"))?.length ?? 0;
    if (n) out[tag] = n;
  }
  return out;
}

function now(): Record<string, Counts> {
  const out: Record<string, Counts> = {};
  for (const file of files(SRC).sort()) {
    const counts = count(readFileSync(file, "utf8"));
    if (Object.keys(counts).length) out[relative(SRC, file)] = counts;
  }
  return out;
}

// Why each file in raw.baseline.json keeps what it has. The port is done, so what is left is decided, not owed:
// a file in the baseline needs its line here, and a line here whose file has left the baseline fails too.
const KEPT: Record<string, string> = {
  // The arcade's own look (mono capitals, 2px ink edges, a hard drop shadow, square): the catalog's Button would be wrong there.
  "components/GameBar.tsx": "the games' bar: Pause, Resume, Leave and the pill, in the arcade's look",
  "egg/Sortie.tsx": "Barnstorm's own button, in the arcade's look",
  "whiteout/RunOver.tsx": "Whiteout's Run again, in the arcade's look",
  // Things in a drawing that you press: placed by the drawing's geometry and part of the picture.
  "finds/Finds.tsx": "the find itself, a drawn piece you click",
  "trickortreat/TrickOrTreat.tsx": "the door, drawn from the decoration's mark by a CSS mask",
  "scenes/GroundControls.tsx": "the drift's keys, drawn as a key with a lamp; focusable while it can't be pressed",
  "trail/Trail.tsx": "the crew's moons on the rings, placed along the drawing",
  "trail/Ground.tsx": "a step's crew chip on the drawn trail, which opens that run",
  "standup/Route.tsx": "the stops on the drawn route: round marks placed along its line, one per person, and the parking lot",
  // What no part stands for.
  "browser/BrowserView.tsx": "a 1px box that catches keys and IME composition for the page shown; not a field",
  "browser/NetworkPane.tsx": "a table whose rows take focus, the arrow keys and Enter, and are marked selected; SpecTable's rows are plain",
  "components/Markdown.tsx": "the table a Markdown answer holds, inside Prose, which styles it as it does the answer's lists and code",
};

test("no file gains a raw control the Parts Catalog has a part for", () => {
  const found = now();
  if (process.env.UPDATE_PARTS_BASELINE) writeFileSync(BASELINE, `${JSON.stringify(found, null, 1)}\n`);
  const kept: Record<string, Counts> = JSON.parse(readFileSync(BASELINE, "utf8"));
  const over: string[] = [], under: string[] = [];
  for (const file of new Set([...Object.keys(found), ...Object.keys(kept)])) {
    for (const tag of RAW) {
      const has = found[file]?.[tag] ?? 0, had = kept[file]?.[tag] ?? 0;
      if (has > had) over.push(`${file}: <${tag}> ${had} → ${has}`);
      if (has < had) under.push(`${file}: <${tag}> ${had} → ${has}`);
    }
  }
  expect(over, "use the part from parts/parts.tsx (Button, Input, Select, TextArea, Toggle, SpecTable, Dialog, Disclosure)").toEqual([]);
  expect(under, "fewer raw controls now: write raw.baseline.json again (UPDATE_PARTS_BASELINE=1) to keep the drop").toEqual([]);
});

// (After the test above, which is the one that writes the baseline again when asked to.)
test("every raw control that stays has its reason", () => {
  const kept: Record<string, Counts> = JSON.parse(readFileSync(BASELINE, "utf8"));
  expect(Object.keys(kept).sort(), "say in KEPT why the file keeps its raw control, or move it to the part").toEqual(Object.keys(KEPT).sort());
});
