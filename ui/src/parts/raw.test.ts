// Every piece of the page is drawn from the Parts Catalog (parts/parts.tsx). This holds the line while the
// app moves over: a file outside parts/ may keep the raw controls it had (raw.baseline.json), never gain one,
// and a new file starts with none. When a file moves to the parts its count drops: write the baseline again
// with `UPDATE_PARTS_BASELINE=1 npm run test:ui -- src/parts/raw.test.ts` so the drop is kept.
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
