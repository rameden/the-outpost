// The skills in a crew member's prompt: the ones set always on, in full, and an index of the rest,
// name and description only.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { skillsStamp } from "../../utils/helpers.js";
import { alwaysSkills } from "../outposts/settings.service.js";
// Paths inside the camp are written with forward slashes on every system (Windows takes them too),
// so what the crew and the page are shown reads the same everywhere.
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
type SkillMeta = { name: string; desc: string; path: string; dir: string };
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
        skills.push({ name: unquoted(text.match(/^name:\s*(.+)$/m)?.[1] ?? sub), desc: unquoted(text.match(/^description:\s*(.+)$/m)?.[1] ?? ""), path, dir: join(dir, sub) });
      } catch { /* gone */ }
    }
  }
  skillMetaCache.set(at, { stamp, skills });
  return skills;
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
