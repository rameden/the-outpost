// Scores skill matching against the labelled briefs in skills-cases.ts: for each brief, did the
// skills it should be pointed to come up, and did anything else? Nothing is sent to a model: the
// matcher (src/services/run/skillindex.service.ts) is pure, over the SKILL.md files in skills/.
// Only the skills tracked in this repo are scored, so a camp's own skills don't move the numbers.
//
//   npm run eval:skills              the score and the misses
//   npm run eval:skills -- --check   the same, and exit 1 if it is below evals/skills-floor.json
//   npm run eval:skills -- --json    the score as JSON

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { matchSkills, skillsInDirs } from "../src/services/run/skillindex.service.ts";
import { SKILL_CASES, TRACKED, type SkillCase } from "./skills-cases.ts";

export type SkillRow = { id: string; crew: string; expect: string[]; got: string[]; missed: string[]; extra: string[] };
export type SkillScore = { cases: number; recall: number; precision: number; clean: number; rows: SkillRow[] };

const dirsOf = (crew: string) => (crew === "quartermaster" ? ["skills/shared", "skills/quartermaster"] : ["skills/shared", `skills/${crew}`]);

export function scoreSkills(cases: SkillCase[] = SKILL_CASES): SkillScore {
  let wanted = 0, found = 0, shown = 0, right = 0, clean = 0;
  const rows = cases.map((c): SkillRow => {
    const skills = skillsInDirs(dirsOf(c.crew)).filter((s) => TRACKED.includes(s.dir.replace(/^skills\//, "")));
    const got = matchSkills(skills, c.brief).map((m) => m.key);
    const missed = c.expect.filter((k) => !got.includes(k));
    const extra = got.filter((k) => !c.expect.includes(k));
    wanted += c.expect.length; found += c.expect.length - missed.length;
    shown += got.length; right += got.length - extra.length;
    if (!missed.length && !extra.length) clean++;
    return { id: c.id, crew: c.crew, expect: c.expect, got, missed, extra };
  });
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { cases: cases.length, recall: r2(wanted ? found / wanted : 1), precision: r2(shown ? right / shown : 1), clean: r2(clean / cases.length), rows };
}

// evals/skills-floor.json: the least this set may score. `npm test` fails below it.
export type SkillFloor = { recall: number; precision: number; clean: number };
export const readFloor = (): SkillFloor => JSON.parse(readFileSync(new URL("./skills-floor.json", import.meta.url), "utf8"));
export function belowFloor(s: SkillScore, f: SkillFloor): string[] {
  return (["recall", "precision", "clean"] as const).filter((k) => s[k] < f[k]).map((k) => `${k} ${s[k]} is below ${f[k]}`);
}

export function formatScore(s: SkillScore): string {
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const out = [`Skill matching over ${s.cases} briefs: found ${pct(s.recall)} of the skills that fit, ${pct(s.precision)} of what came up fitted, ${pct(s.clean)} of briefs exactly right.`];
  const off = s.rows.filter((r) => r.missed.length || r.extra.length);
  if (off.length) {
    out.push("", "Misses");
    for (const r of off) out.push(`  ${r.id} (${r.crew}):${r.missed.length ? ` missed ${r.missed.join(", ")}` : ""}${r.extra.length ? ` also brought up ${r.extra.join(", ")}` : ""}`);
  }
  return out.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const score = scoreSkills();
  if (args.includes("--json")) console.log(JSON.stringify(score, null, 2));
  else console.log(formatScore(score));
  if (args.includes("--check")) {
    const problems = belowFloor(score, readFloor());
    if (problems.length) { console.error(`\nBelow the committed floor (evals/skills-floor.json):\n${problems.map((p) => `  ✗ ${p}`).join("\n")}`); process.exit(1); }
    if (!args.includes("--json")) console.log(`\nAt or above the committed floor.`);
  }
}
