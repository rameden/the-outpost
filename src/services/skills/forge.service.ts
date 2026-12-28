// The Forge: how the camp learns new skills.
// The Quartermaster proposes a skill after a good expedition; it waits in skills/_pending/
// until you approve it with /review. Nothing in _pending is ever shown to a character.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { skillsStamp } from "../../utils/helpers.js";
import { posix } from "node:path";
import type { Interface } from "node:readline/promises";
import { changingFile, readJsonFile, writeAtomic, writeJsonAtomic } from "../../utils/atomic.js";
import { ROSTER } from "../../config/roster.js";
import type { Tool } from "../../tools/tools.tool.js";
import { emit } from "../run/events.service.js";
import { failed } from "../../stores/errlog.store.js";
import { noteSkillCreated } from "./curator.service.js";
import { a, w } from "../crew/words.service.js";
import { campFile, skillsDir } from "../../config/paths.js";
import { FLAG_SAYS, flagInjection, stripInvisible, type InjectionFlag } from "../../utils/injection.js";
import { redact } from "../../utils/redact.js";
import { fixable } from "../../utils/errors.js";
// Paths inside the camp are written with forward slashes.
const join = posix.join;

const SKILLS_DIR = skillsDir();
const PENDING_DIR = join(SKILLS_DIR, "_pending");
// Who a skill can belong to, as of now (crew members can be added while the camp runs).
const owners = () => ["shared", "quartermaster", ...Object.keys(ROSTER)];
export const skillOwners = owners;
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const livePath = (owner: string, name: string) => join(SKILLS_DIR, owner, name, "SKILL.md");
const pendingPath = (owner: string, name: string) => join(PENDING_DIR, owner, name, "SKILL.md");

function frontmatter(text: string, key: string): string {
  return text.match(new RegExp(`^${key}:\\s*(.+)$`, "m"))?.[1]?.trim() ?? "";
}

// Every live skill in camp, so the Quartermaster can avoid proposing duplicates.
let catalogCache: { stamp: string; text: string } | null = null;
export function skillCatalog(): string {
  // Each SKILL.md's time and size, so an edited description is in the catalog at once.
  const stamp = owners().map((owner) => skillsStamp(join(SKILLS_DIR, owner))).join("\n");
  if (catalogCache?.stamp === stamp) return catalogCache.text;
  const lines: string[] = [];
  for (const owner of owners()) {
    const dir = join(SKILLS_DIR, owner);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const path = livePath(owner, name);
      if (!existsSync(path)) continue;
      lines.push(`- ${owner}/${name}: ${frontmatter(readFileSync(path, "utf8"), "description")}`);
    }
  }
  const text = lines.join("\n") || "(none yet)";
  catalogCache = { stamp, text };
  return text;
}

// by: who's proposing it, kept as `created_by` (the Quartermaster when it's left out).
export const proposeSkillFor = (by?: string): Tool => ({
  // Built each time it's asked for, so the list of owners includes crew members added since start.
  get def(): Tool["def"] { return {
    name: "propose_skill",
    description:
      "Propose a new skill (or a replacement for an existing one) for a character. It does NOT go " +
      "live until the user approves it with /review. A skill is reusable how-to instructions the " +
      "character reads before a matching task: concrete steps, formats, and pitfalls, written for " +
      `any future task of that kind, not a story about this ${w("expedition")}.`,
    input_schema: {
      type: "object",
      properties: {
        owner: {
          type: "string",
          enum: owners(),
          description: `Who gets it: ${a("member")}'s id, 'quartermaster', or 'shared' for everyone.`,
        },
        name: { type: "string", description: "kebab-case, e.g. 'research-brief'" },
        description: {
          type: "string",
          description: "One line saying when to use it. This is all the character sees until they open it.",
        },
        triggers: {
          type: "array", items: { type: "string" },
          description: "2 to 6 short phrases a brief for this kind of work would hold ('review comment', 'merge conflict'). A run whose task holds every word of one gets the skill's instructions in full.",
        },
        instructions: { type: "string", description: "The SKILL.md body in Markdown." },
        reason: { type: "string", description: "One or two sentences for the user: what this captures and why." },
      },
      required: ["owner", "name", "description", "instructions", "reason"],
    },
  }; },
  run: async ({ owner, name, description, triggers, instructions, reason }) => {
    const done = draftSkill({ owner, name, description, triggers, instructions, reason, ...(by ? { by } : {}) });
    if (!done.ok) return done.error;
    const replaces = done.replaces ? " It would replace the current version." : "";
    return `Proposed ${owner}/${name}.${replaces} It is NOT active until the user approves it with /review.`;
  },
});
export const proposeSkill = proposeSkillFor();

// by: who wrote it. It's kept as `created_by` in the skill's front matter once approved, which is
// how the curator (curator.service.ts) knows a skill is the crew's own and not one you wrote or installed.
export type SkillDraft = { owner: string; name: string; description: string; triggers?: string[] | string; instructions: string; reason: string; by?: string };
// Trigger phrases as front matter keeps them: one line, comma-separated, each a few plain words.
export function triggerList(triggers: SkillDraft["triggers"]): string[] {
  const list = (Array.isArray(triggers) ? triggers : String(triggers ?? "").split(","))
    .map((t) => stripInvisible(String(t)).replace(/[\n\r,:"'\[\]]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase()).filter((t) => t && t.length <= 40);
  return [...new Set(list)].slice(0, 6);
}
export function triggersLine(triggers: SkillDraft["triggers"]): string {
  const list = triggerList(triggers);
  return list.length ? `triggers: ${list.join(", ")}\n` : "";
}

// Why a skill draft looks like hidden text or prompt injection, or null.
function skillFlag(draft: SkillDraft): InjectionFlag | null {
  const triggers = Array.isArray(draft.triggers) ? draft.triggers.join("\n") : String(draft.triggers ?? "");
  return flagInjection(String(draft.description ?? ""))
    ?? flagInjection(String(draft.instructions ?? ""))
    ?? flagInjection(String(draft.reason ?? ""))
    ?? flagInjection(triggers);
}

// Why a skill can't be drafted under this owner and name, or null when it can.
export function skillProblem(owner: string, name: string): string | null {
  if (!owners().includes(owner)) return `Unknown owner '${owner}'. Use one of: ${owners().join(", ")}.`;
  if (!NAME_RE.test(name)) return `Skill names must be kebab-case (got '${name}').`;
  return null;
}
// A skill's SKILL.md. review: the lines for whoever reviews it (when it was proposed, and why), which
// come off when it goes live.
function skillText({ name, description, triggers, instructions, reason, by }: SkillDraft, review: boolean): string {
  const desc = redact(stripInvisible(String(description))).replace(/\s+/g, " ").trim();
  const why = redact(stripInvisible(String(reason))).replace(/\s+/g, " ").trim();
  const body = redact(stripInvisible(String(instructions))).trim();
  const author = stripInvisible(String(by ?? "")).replace(/[^\w .()-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "quartermaster";
  return `---\nname: ${name}\ndescription: ${desc}\n${triggersLine(triggers)}created_by: ${author}\n` +
    (review ? `proposed: ${new Date().toISOString().slice(0, 10)}\nreason: ${why}\n` : "") + `---\n\n${body}\n`;
}

// A skill is part of the repo, not private state: its file is an ordinary one.
const SKILL_FILE = 0o644;

// Put a skill in the waiting pile. The Quartermaster does it through propose_skill; the weekly
// retro does it when the same kind of work keeps being asked for (reports.service.ts). Either way it waits
// for you.
export function draftSkill(draft: SkillDraft): { ok: true; replaces: boolean } | { ok: false; error: string } {
  const { owner, name } = draft;
  const problem = skillProblem(owner, name);
  if (problem) return { ok: false, error: problem };
  const flag = skillFlag(draft);
  if (flag) return { ok: false, error: `Refused: skill can't be proposed because ${FLAG_SAYS[flag]}.` };
  mkdirSync(join(PENDING_DIR, owner, name), { recursive: true });
  writeAtomic(pendingPath(owner, name), skillText(draft, true), { mode: SKILL_FILE });
  const replaces = existsSync(livePath(owner, name));
  emit({ type: "notice", who: "Forge", emoji: "📥", depth: 0, text: `Skill proposed: ${owner}/${name}.${replaces ? " It would replace the current version." : ""} Review it to approve.` });
  emit({ type: "changed", what: "skills" });
  return { ok: true, replaces };
}

// A skill goes live: written where the crew reads it, its unused clock started, and no longer among
// the ones you turned down. Approving a waiting skill and installing a rule's steps both end here.
function goLive(owner: string, name: string, text: string) {
  mkdirSync(join(SKILLS_DIR, owner, name), { recursive: true });
  writeAtomic(livePath(owner, name), text, { mode: SKILL_FILE });
  noteSkillCreated(`${owner}/${name}`); // its unused clock starts now, not at the curator's next look
  // The skill is live by now, so a list of turned-down ones that can't be read or saved is logged, not
  // thrown: the approval stands, and the skill doesn't go on waiting for review as well.
  try { changingFile(PASSED_PATH, () => { if (passedSkills().some((x) => x.owner === owner && x.name === name)) writeJsonAtomic(PASSED_PATH, forgetPassed(owner, name)); }); }
  catch (e) { failed(`taking ${owner}/${name} off the skills you turned down`, e); }
}

// Why a rule's steps can't go in under this name, or null when the name is free: a live skill of that
// name (any owner's), or one waiting for review (approving it would write over the steps, or make two of
// that name). The rule engine picks another name when it's taken (rules.service.ts).
export function skillTaken(name: string): string | null {
  const live = owners().find((o) => existsSync(livePath(o, name)));
  if (live) return `There's already a skill named ${live}/${name}: the rule's steps can't go in under that name.`;
  const waiting = pendingSkills().find((p) => p.name === name);
  if (waiting) return `A skill named ${waiting.owner}/${name} is waiting for review: approve or turn it down first.`;
  return null;
}
const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

// A rule's steps, live at once: approving the rule (or the levels applying it) is the approval, so the
// steps never wait apart from the rule that points to them. Refused, with nothing written, when the
// name is taken (skillTaken). Already live word for word (an earlier try that stopped before the rule
// was saved), it's the same skill, and installing it again succeeds.
// hash: what went live, so an undo takes out only that version. undo: takes it out again, if this
// call is the one that put it there (the rule couldn't be saved after all).
export type Installed = { ok: true; hash: string; undo: () => void };
export function installSkill(draft: SkillDraft): Installed | { ok: false; error: string } {
  const { owner, name } = draft;
  const problem = skillProblem(owner, name);
  if (problem) return { ok: false, error: problem };
  if (skillFlag(draft) === "hidden-text") return { ok: false, error: `Refused: skill can't be installed because ${FLAG_SAYS["hidden-text"]}.` };
  if (!stripInvisible(String(draft.instructions ?? "")).trim()) return { ok: false, error: `The skill ${owner}/${name} has no steps.` };
  const text = skillText(draft, false), path = livePath(owner, name);
  const fresh = !(existsSync(path) && readFileSync(path, "utf8") === text);
  if (fresh) { const taken = skillTaken(name); if (taken) return { ok: false, error: taken }; }
  const hash = hashOf(text);
  try { goLive(owner, name, text); }
  catch (e: any) {
    if (fresh) withdrawSkill(owner, name, hash);
    return { ok: false, error: `The skill ${owner}/${name} couldn't be written: ${String(e?.message ?? e)}` };
  }
  emit({ type: "changed", what: "skills" });
  if (fresh) emit({ type: "notice", who: "Forge", emoji: "🛠️", depth: 0, text: `Skill added with its rule: ${owner}/${name}.` });
  return { ok: true, hash, undo: () => { if (fresh) withdrawSkill(owner, name, hash); } };
}

// Take out a skill a rule's change installed, when that change is undone. hash: the version it
// installed; one changed since (edited, or replaced through the inbox) is left where it is.
export function withdrawSkill(owner: string, name: string, hash?: string): "removed" | "changed" | "gone" {
  if (skillProblem(owner, name) || !existsSync(livePath(owner, name))) return "gone";
  if (hash && hashOf(readFileSync(livePath(owner, name), "utf8")) !== hash) return "changed";
  rmSync(join(SKILLS_DIR, owner, name), { recursive: true, force: true });
  emit({ type: "changed", what: "skills" });
  return "removed";
}

// ---------- Skills you turned down ----------
// Remembered so the retro doesn't draft the same how-to again next week.
export const PASSED_PATH = campFile("skills-passed.json");
const MAX_PASSED = 80;
export type PassedSkill = { owner: string; name: string; description: string; when: string };
export function passedSkills(): PassedSkill[] {
  const kept = readJsonFile(PASSED_PATH, []);
  return Array.isArray(kept) ? kept.filter((p: any) => typeof p?.owner === "string" && typeof p?.name === "string") as PassedSkill[] : [];
}
const forgetPassed = (owner: string, name: string) => passedSkills().filter((p) => !(p.owner === owner && p.name === name));

// Where a skill of this name stands, whoever it belongs to: so nothing is drafted over a skill
// that's live, already waiting, or was turned down.
export function skillStanding(name: string): "live" | "waiting" | "passed" | null {
  if (owners().some((o) => existsSync(livePath(o, name)))) return "live";
  if (pendingSkills().some((p) => p.name === name)) return "waiting";
  if (passedSkills().some((p) => p.name === name)) return "passed";
  return null;
}

type Pending = { owner: string; name: string; path: string };

export function pendingSkills(): Pending[] {
  if (!existsSync(PENDING_DIR)) return [];
  const out: Pending[] = [];
  for (const owner of readdirSync(PENDING_DIR)) {
    const ownerDir = join(PENDING_DIR, owner);
    if (!existsSync(ownerDir) || !owners().includes(owner)) continue;
    for (const name of readdirSync(ownerDir)) {
      const path = pendingPath(owner, name);
      if (existsSync(path)) out.push({ owner, name, path });
    }
  }
  return out;
}

// The drafts waiting for review as a learning review is told of them: what each is for and the phrases
// that would hand it to a run, so a second draft for the same kind of work isn't put beside one.
export type WaitingSkill = { owner: string; name: string; description: string; triggers: string[] };
export function waitingSkills(): WaitingSkill[] {
  return pendingSkills().flatMap((p) => {
    try {
      const head = readFileSync(p.path, "utf8").match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
      return [{ owner: p.owner, name: p.name, description: frontmatter(head, "description"), triggers: triggerList(frontmatter(head, "triggers")) }];
    } catch { return []; } // approved or turned down meanwhile
  });
}

function clearPending(p: Pending) {
  rmSync(join(PENDING_DIR, p.owner, p.name), { recursive: true, force: true });
  const ownerDir = join(PENDING_DIR, p.owner);
  if (existsSync(ownerDir) && readdirSync(ownerDir).length === 0) rmSync(ownerDir, { recursive: true });
  if (existsSync(PENDING_DIR) && readdirSync(PENDING_DIR).length === 0) rmSync(PENDING_DIR, { recursive: true });
}

export type PendingDetail = { owner: string; name: string; reason: string; proposed: string; current: string | null };

// Everything a reviewer needs: the proposal, why, and what it would replace.
export function pendingDetails(): PendingDetail[] {
  return pendingSkills().map((p) => {
    const text = readFileSync(p.path, "utf8");
    const live = livePath(p.owner, p.name);
    return {
      owner: p.owner,
      name: p.name,
      reason: frontmatter(text, "reason"),
      proposed: text,
      current: existsSync(live) ? readFileSync(live, "utf8") : null,
    };
  });
}

function findPending(owner: string, name: string): Pending | undefined {
  return pendingSkills().find((p) => p.owner === owner && p.name === name);
}

export function approveSkill(owner: string, name: string): boolean {
  const p = findPending(owner, name);
  if (!p) return false;
  // The review metadata was for you; the character only needs name, description, and body.
  const raw = readFileSync(p.path, "utf8").replace(/^proposed:.*\n/m, "").replace(/^reason:.*\n/m, "");
  // Pre-existing or hand-edited pending files still go through the same guard as draftSkill.
  const flag = flagInjection(raw);
  if (flag) throw fixable(`Refused: skill can't be approved because ${FLAG_SAYS[flag]}.`);
  const clean = redact(stripInvisible(raw));
  goLive(p.owner, p.name, clean);
  clearPending(p);
  emit({ type: "changed", what: "skills" });
  return true;
}

export function rejectSkill(owner: string, name: string): boolean {
  const p = findPending(owner, name);
  if (!p) return false;
  const description = frontmatter(readFileSync(p.path, "utf8"), "description");
  changingFile(PASSED_PATH, () => writeJsonAtomic(PASSED_PATH, [...forgetPassed(p.owner, p.name), { owner: p.owner, name: p.name, description, when: new Date().toISOString() }].slice(-MAX_PASSED)));
  clearPending(p);
  emit({ type: "changed", what: "skills" });
  return true;
}

// Terminal review: walk through each pending skill and approve, reject, or skip it.
export async function reviewPending(rl: Interface): Promise<void> {
  const pending = pendingDetails();
  if (pending.length === 0) {
    console.log("\n📥 No skill proposals waiting.");
    return;
  }
  for (const p of pending) {
    console.log(`\n${"─".repeat(60)}\n📜 ${p.owner}/${p.name}${p.current ? "  (replaces the current version)" : "  (new)"}`);
    console.log(`Why: ${p.reason || "(no reason given)"}\n`);
    if (p.current) console.log(`--- current version ---\n${p.current}\n--- proposed version ---`);
    console.log(p.proposed);
    const answer = (await rl.question(`Approve ${p.owner}/${p.name}? [a]pprove / [r]eject / [s]kip `))
      .trim()
      .toLowerCase();
    if (answer === "a" || answer === "approve") {
      try {
        approveSkill(p.owner, p.name);
        console.log(`✅ ${p.owner}/${p.name} is live.`);
      } catch (e: unknown) {
        console.log(`⚠️  ${e instanceof Error ? e.message : String(e)}`);
      }
    } else if (answer === "r" || answer === "reject") {
      rejectSkill(p.owner, p.name);
      console.log(`🗑️  Rejected ${p.owner}/${p.name}.`);
    } else {
      console.log(`⏭️  Kept ${p.owner}/${p.name} for later.`);
    }
  }
}
