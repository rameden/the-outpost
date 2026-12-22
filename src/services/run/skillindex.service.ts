// The skills in a crew member's prompt: the ones set always on, in full, and an index of the rest,
// name and description only.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { skillsStamp } from "../../utils/helpers.js";
import { alwaysSkills } from "../outposts/settings.service.js";
import { wordsOf } from "../memory/memfit.service.js";
// Paths inside the camp are written with forward slashes.
const join = posix.join;

// Skills you set to "always on" for a crew member: their instructions, in full, in every prompt.
// (Only skills that member can use anyway: their own and the shared ones.)
const ALWAYS_EACH = 8000, ALWAYS_ALL = 24_000;
export function alwaysOn(id: string, dirs: string[]): { key: string; name: string; dir: string; body: string }[] {
  const out: { key: string; name: string; dir: string; body: string }[] = [];
  let used = 0;
  for (const key of alwaysSkills()[id] ?? []) {
    const dir = join("skills", key);
    const path = join(dir, "SKILL.md");
    if (!dirs.some((d) => dir.startsWith(`${d}/`)) || !/^[a-z0-9_-]+\/[a-z0-9-]+$/.test(key) || !existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    let body = text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
    const room = Math.min(ALWAYS_EACH, ALWAYS_ALL - used);
    if (room <= 0) break;
    if (body.length > room) body = `${body.slice(0, room)}\n…[cut for length: read the rest in ${path}]`;
    used += body.length;
    out.push({ key, name: text.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? key.split("/")[1], dir, body });
  }
  return out;
}
export function alwaysBlock(id: string, dirs: string[]): string {
  const on = alwaysOn(id, dirs);
  if (!on.length) return "";
  return "\n\n## Skills you always follow\nThe user has set these to apply to everything you do. Their instructions are here in full: follow them without being asked, and without opening them first. " +
    "Where one doesn't bear on the task in front of you, it simply doesn't apply.\n\n" +
    on.map((s) => `### ${s.name}\n${s.body}\n(Anything else it refers to, scripts or reference pages, is in ${s.dir}/.)`).join("\n\n");
}

// A front-matter value as it reads, not as it's written: one in quotes (as a description with a
// colon in it must be) comes out without them and without its backslashes.
function unquoted(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) { try { return String(JSON.parse(v)); } catch { return v.slice(1, -1); } }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

// Progressive disclosure: only name + description go in the prompt.
// always: skills whose instructions are in the prompt already (see alwaysBlock), marked so.
// Cached per skills folder, stamped by each SKILL.md in it, so every QM roster rebuild doesn't
// re-read every SKILL.md but an edit to one is picked up at once.
export type SkillMeta = { name: string; desc: string; path: string; dir: string; triggers: string[] };
const skillMetaCache = new Map<string, { stamp: string; skills: SkillMeta[] }>();
function skillsIn(dir: string): SkillMeta[] {
  const at = `${process.cwd()}|${dir}`;
  const stamp = skillsStamp(dir); // every SKILL.md's time and size, so an edit to one is seen
  const hit = skillMetaCache.get(at);
  if (hit?.stamp === stamp) return hit.skills;
  const skills: SkillMeta[] = [];
  if (existsSync(dir)) {
    for (const sub of readdirSync(dir)) {
      const path = join(dir, sub, "SKILL.md");
      if (!existsSync(path)) continue;
      try {
        const text = readFileSync(path, "utf8");
        skills.push({ name: unquoted(text.match(/^name:\s*(.+)$/m)?.[1] ?? sub), desc: unquoted(text.match(/^description:\s*(.+)$/m)?.[1] ?? ""), path, dir: join(dir, sub), triggers: triggersOf(text) });
      } catch { /* gone */ }
    }
  }
  skillMetaCache.set(at, { stamp, skills });
  return skills;
}
// A skill's trigger phrases, from its front matter: `triggers: commit, push, signed commit` on one
// line, or a YAML list under `triggers:`. Each is a few words a brief for that kind of work holds.
export function triggersOf(text: string): string[] {
  const head = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  const m = head.match(/^triggers:[ \t]*(.*)$/m);
  if (!m) return [];
  const inline = m[1].trim().replace(/^\[|\]$/g, "");
  const items = inline ? inline.split(",")
    : (head.slice((m.index ?? 0) + m[0].length).match(/^(?:\r?\n[ \t]+-[ \t]*.+)+/)?.[0] ?? "").split(/\r?\n/).map((l) => l.replace(/^[ \t]+-[ \t]*/, ""));
  return items.map((t) => unquoted(t)).filter(Boolean);
}
export const skillsInDirs = (dirs: string[]): SkillMeta[] => dirs.flatMap((dir) => skillsIn(dir));
// Every owner's skill folder (not the waiting pile or the archive): what the Quartermaster matches against, since it picks who works.
export const allSkillDirs = (): string[] => (existsSync("skills") ? readdirSync("skills").filter((o) => !/^[._]/.test(o)).map((o) => join("skills", o)) : []);

// ---------- Which skills fit a task ----------
// Words that say nothing about the kind of work, however often descriptions use them.
const VAGUE = new Set(["asked", "whenever", "task", "something", "like", "example", "work", "help", "skill", "follow", "instruction", "rule",
  "file", "change", "code", "run", "write", "new", "way", "kind", "own", "first", "read", "open", "check"].map((w) => [...wordsOf(w)][0] ?? w));
// Short words the matcher would drop (it keeps three letters and up) spelled out, on both sides.
const spelled = (t: string) => t.replace(/\bPRs?\b/gi, "pull request").replace(/\bMRs?\b/g, "merge request");
export type SkillMatch = { key: string; name: string; desc: string; path: string; dir: string; score: number; strong: boolean; why: string; asked?: true };
// A task that names a skill's SKILL.md (a /skill command from the message box or the terminal,
// src/shared/commands.ts skillRequest, or a brief that says "Follow skills/…/SKILL.md") asks for
// that skill, whatever its words: it goes first, and in full.
const names = (task: string, s: SkillMeta) => task.includes(s.path);
// A word a task holds thousands of times (a pasted log) is looked round at this many of its places
// from the start and as many from the end, no more: what's asked comes before a paste or after it.
const MAX_LOOKS = 300;
// How many places in a task were looked at (for tests).
export const looked = { places: 0 };
// Whether every word of a phrase is within a few words of its first, somewhere in the task. `at` is
// where each word is, in order. Looked for round the phrase's rarest word, so a common one costs nothing.
function near(ws: string[], at: ReadonlyMap<string, number[]>): boolean {
  const span = ws.length + 1;
  const places = ws.map((w) => at.get(w) ?? []);
  // The first of `list` at `from` or after.
  const next = (list: number[], from: number) => {
    let a = 0, b = list.length;
    while (a < b) { looked.places++; const m = (a + b) >> 1; if (list[m] < from) a = m + 1; else b = m; }
    return a;
  };
  const by = (i: number) => places.every((list) => list[next(list, i - span)] <= i + span);
  const [first] = places;
  const rarest = places.reduce((a, b) => (b.length < a.length ? b : a));
  const looks = rarest.length <= 2 * MAX_LOOKS ? rarest : [...rarest.slice(0, MAX_LOOKS), ...rarest.slice(-MAX_LOOKS)];
  for (const r of looks) {
    if (rarest === first) { if (by(r)) return true; continue; }
    for (let k = next(first, r - span); k < first.length && first[k] <= r + span; k++) if (by(first[k])) return true;
  }
  return false;
}
// Pure: the skills a task looks like, best first. A trigger phrase whose words are all in the task
// is a strong match (its instructions go in the prompt); otherwise enough of the words of its name
// and description is a suggestion (named, to be opened). Nothing is called, so it's free and
// gives the same answer every time; evals/skills.ts scores it on real briefs.
export function matchSkills(skills: SkillMeta[], task: string, limit = 3): SkillMatch[] {
  // The task as roots in order, so a phrase's words can be found near each other.
  const seq = spelled(task).split(/\s+/).map((t) => [...wordsOf(t)]);
  const at = new Map<string, number[]>();
  seq.forEach((ws, i) => ws.forEach((w) => { const there = at.get(w); if (there) there.push(i); else at.set(w, [i]); }));
  if (!at.size) return [];
  const has = (w: string) => at.has(w);
  const out: SkillMatch[] = [];
  for (const s of skills) {
    const key = s.dir.replace(/^skills\//, "");
    const base = { key, name: s.name, desc: s.desc, path: s.path, dir: s.dir };
    if (names(task, s)) { out.push({ ...base, score: 3, strong: true, why: "asked for by name", asked: true }); continue; }
    if (s.triggers.length) {
      // A skill that names its triggers is matched on them alone: its description is for the reader.
      // ("pull request title" near each other, not "pull request … title" a page apart.)
      const hits = s.triggers.filter((t) => { const ws = [...wordsOf(spelled(t))]; return ws.length > 0 && ws.every(has) && near(ws, at); });
      if (hits.length) out.push({ ...base, score: 1 + hits.length / 10, strong: true, why: hits.join(", ") });
      continue;
    }
    // One without (most the crew wrote before triggers): enough of its name and description, named only.
    const named = [...wordsOf(spelled(s.name.replace(/-/g, " ")))].filter((w) => !VAGUE.has(w));
    const terms = [...new Set([...named, ...wordsOf(spelled(s.desc))])].filter((w) => !VAGUE.has(w));
    const found = terms.filter(has);
    const share = found.length / Math.min(terms.length || 1, 12);
    const wholeName = named.length >= 2 && named.every(has) && near(named, at);
    if (wholeName || (found.length >= 4 && share >= 0.4)) out.push({ ...base, score: Math.min(share, 0.99) + (wholeName ? 0.5 : 0), strong: false, why: found.slice(0, 5).join(", ") });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

// What a run is told about the skills that fit its task, in the moving part of its prompt (it
// changes with the task). Up to two strong matches go in whole, as always-on ones do; the rest are
// named with the file to open. skip: skill folders already in the prompt in full (always on).
const FITS_EACH = 8000, FITS_ALL = 12_000;
// lead: the one who sends others (the Quartermaster): told which fit, to name them in its briefs, never given them whole.
// A skill the task names (asked) counts whoever owns it: you asked for it.
export function fitsBlock(dirs: string[], task: string, skip: string[] = [], lead = false): { text: string; inlined: string[]; suggested: string[]; asked: string[] } {
  const own = skillsInDirs(dirs);
  const others = skillsInDirs(allSkillDirs().filter((d) => !dirs.includes(d))).filter((s) => names(task, s));
  const found = matchSkills([...own, ...others].filter((s) => !skip.includes(s.dir)), task);
  const asked = found.filter((f) => f.asked).map((f) => f.key);
  if (!found.length) return { text: "", inlined: [], suggested: [], asked };
  const inlined: { m: SkillMatch; body: string }[] = [];
  let used = 0;
  for (const m of lead ? [] : found.filter((f) => f.strong).slice(0, 2)) {
    let body: string;
    try { body = readFileSync(m.path, "utf8").replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim(); } catch { continue; }
    const room = Math.min(FITS_EACH, FITS_ALL - used);
    if (room <= 500) break;
    if (body.length > room) body = `${body.slice(0, room)}\n…[cut for length: read the rest in ${m.path}]`;
    used += body.length;
    inlined.push({ m, body });
  }
  const named = found.filter((f) => !inlined.some((i) => i.m.key === f.key));
  if (lead) return { text: "## Skills that fit this request\nWhoever does this work should follow these: name each in their brief (\"Follow <path>\"), or follow it yourself if you do the work.\n" +
    found.map((m) => `- ${m.key}: ${m.desc} (${m.path})${m.asked ? " (asked for by name: every brief for this work names it)" : ""}`).join("\n"), inlined: [], suggested: found.map((m) => m.key), asked };
  const text = "## Skills for this task\nThese match what you've been asked to do. A skill is how this user wants this kind of work done: follow it rather than working from habit." +
    (inlined.length ? "\n\n" + inlined.map(({ m, body }) => `### ${m.name} (${m.path})${m.asked ? "\nYou were asked to use this skill by name." : ""}\n${body}\n(Anything else it refers to is in ${m.dir}/.)`).join("\n\n") : "") +
    (named.length ? `\n\n${inlined.length ? "Also likely to apply, open before you start" : "Open before you start"}:\n` + named.map((m) => `- ${m.name}: ${m.desc} (read ${m.path})`).join("\n") : "");
  return { text, inlined: inlined.map((i) => i.m.key), suggested: named.map((m) => m.key), asked };
}

// The names of the skills in these folders (what skillIndex lists, without the descriptions).
export function skillNames(dirs: string[]): string[] {
  return dirs.flatMap((dir) => skillsIn(dir).map((s) => s.name));
}

export function skillIndex(dirs: string[], always: string[] = []): string {
  const lines: string[] = [];
  for (const dir of dirs) {
    for (const s of skillsIn(dir)) {
      lines.push(always.includes(s.dir) ? `- ${s.name}: ${s.desc} (always on: its instructions are below)` : `- ${s.name}: ${s.desc} (read ${s.path} before using)`);
    }
  }
  return lines.join("\n") || "(none)";
}
