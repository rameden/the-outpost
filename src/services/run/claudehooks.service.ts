// Claude Code's hooks, from a linked repository's .claude/settings.json (and settings.local.json),
// translated into the camp's own (hooks.service.ts), so a team's existing hook scripts work here.
//
// Claude Code doesn't run them itself: it would run them against its own tool names, outside the
// camp's sandbox. Instead they're read here, under the same rules as .outpost/hooks.json:
// - Off until you trust them in the folder's settings, and that trust is pinned to a sha256: of
//   the hooks the two files declare (and disableAllHooks), not the whole files, since Claude Code
//   writes its permission lists into settings.local.json as you use it. Once the hooks change
//   (another branch, an edit), they're off until you look again and trust them again.
// - Read from the folder that was linked, never from an expedition's worktree of it, and the
//   crew's file tools can't write .claude/settings*.json (links.service.ts, tools.tool.ts).
// - They always run in the sandbox; where there's none (Windows), they don't run at all.
//
// How they translate:
// - PreToolUse, Stop and PreCompact are the camp's events of the same name.
// - PostToolUse on Edit, Write or MultiEdit is PostEdit (after an edit that changed the file, so a
//   formatter's change is noticed); on any other tool (Bash, an MCP tool) it's the camp's
//   PostToolUse. One on every tool is both: PostEdit, and PostToolUse on every tool but the edits.
// - Matchers name Claude Code's tools: Edit and MultiEdit are edit_file, Write is write_file, Bash
//   is bash, and so on (TOOL_NAMES). MCP tools have the same names here. A name the camp has no
//   tool for is left out, and so is a matcher that isn't a list of names.
// - SessionStart and UserPromptSubmit are the camp's own, for every conversation (Settings →
//   Approvals), so a repository can't declare them; they're left out, as is every other event.
// What's left out is listed in the folder's settings, beside the trust prompt.

import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { LinkHook, RepoHooks } from "./hooks.service.js";
import { w } from "../crew/words.service.js";
import type { Link } from "../projects/links.service.js";

export const CLAUDE_SETTINGS_FILES = [".claude/settings.json", ".claude/settings.local.json"] as const;
export const CLAUDE_SETTINGS_PATH = CLAUDE_SETTINGS_FILES[0];

// Claude Code's tools, and the camp's that do the same.
export const TOOL_NAMES: Record<string, string> = {
  Edit: "edit_file", MultiEdit: "edit_file", Write: "write_file", Bash: "bash",
  Read: "read_file", Glob: "glob", Grep: "grep", LS: "list_dir", WebFetch: "web_fetch", WebSearch: "web_search",
};
const EDIT_TOOLS = ["edit_file", "write_file"];
// Every tool but the edits, as a matcher (matches() wraps it in ^(?:…)$).
export const NOT_EDITS = `(?!(?:${EDIT_TOOLS.join("|")})$).*`;
const CAMP_WIDE = new Set(["SessionStart", "UserPromptSubmit"]);
const MAX_HOOKS = 16;
const MAX_BYTES = 256 * 1024;

// What a matcher names, in the camp's tools: every tool, or a list (and the names left out).
function toolsOf(matcher: string): { all: true } | { all: false; tools: string[]; unknown: string[] } {
  const m = matcher.trim();
  if (!m || m === "*" || m === ".*") return { all: true };
  const tools: string[] = [], unknown: string[] = [];
  for (const part of m.split("|").map((p) => p.trim()).filter(Boolean)) {
    const mine = TOOL_NAMES[part] ?? (/^mcp__[\w-]+(__[\w.*-]*)?$/.test(part) ? part : undefined);
    if (mine) { if (!tools.includes(mine)) tools.push(mine); } else unknown.push(part);
  }
  return { all: false, tools, unknown };
}
const matcherOf = (tools: string[]) => tools.join("|");
// A hook as cleanHooks (hooks.service.ts) would keep it: a one-line command and a timeout within
// reason (the event and matcher are made here, so they're right). Kept apart from hooks.service.ts,
// which reads this module, so the two don't import each other.
const MAX_TIMEOUT_S = 600;
function oneHook(raw: Record<string, unknown>): LinkHook | null {
  const command = String(raw.command ?? "").trim();
  if (!command || command.includes("\n")) return null;
  const t = Number(raw.timeout);
  return { event: raw.event as LinkHook["event"], command, ...(raw.matcher ? { matcher: String(raw.matcher) } : {}), ...(Number.isFinite(t) && t > 0 ? { timeout: Math.min(Math.round(t), MAX_TIMEOUT_S) } : {}) };
}

// Claude Code's "hooks" setting ({ Event: [{ matcher?, hooks: [{ type: "command", command, timeout? }] }] }),
// as the camp's hooks, and what was left out (with why). file: where it's from, for the list.
export function translateClaudeHooks(setting: unknown, file: string = CLAUDE_SETTINGS_PATH): { hooks: LinkHook[]; skipped: string[] } {
  const hooks: LinkHook[] = [], skipped: string[] = [];
  if (!setting || typeof setting !== "object" || Array.isArray(setting)) return { hooks, skipped };
  const add = (raw: Record<string, unknown>, where: string) => {
    const kept = oneHook(raw);
    if (!kept) return void skipped.push(`${where}: its command isn't one line`);
    if (hooks.length >= MAX_HOOKS) return void skipped.push(`${where}: more than ${MAX_HOOKS} hooks`);
    if (!hooks.some((h) => JSON.stringify(h) === JSON.stringify(kept))) hooks.push(kept);
  };
  for (const [event, groups] of Object.entries(setting as Record<string, unknown>)) {
    if (!Array.isArray(groups)) { skipped.push(`${file}: ${event} isn't a list`); continue; }
    for (const group of groups) {
      const matcher = typeof (group as any)?.matcher === "string" ? (group as any).matcher.trim() : "";
      const label = `${file}: ${event}${matcher ? ` ${matcher}` : ""}`;
      for (const h of Array.isArray((group as any)?.hooks) ? (group as any).hooks : []) {
        const command = typeof h?.command === "string" ? h.command.trim() : "";
        const where = `${label}: ${command ? `"${command.length > 60 ? `${command.slice(0, 57)}…` : command}"` : "(no command)"}`;
        if (h?.type !== "command" || !command) { skipped.push(`${where}: a "${h?.type ?? "?"}" hook, not a command`); continue; }
        const base = { command, ...(typeof h.timeout === "number" ? { timeout: h.timeout } : {}) };
        if (CAMP_WIDE.has(event)) { skipped.push(`${where}: ${event} is the ${w("camp")}'s own, for every conversation (Settings → Approvals), not a folder's`); continue; }
        if (event === "Stop" || event === "PreCompact") { add({ event, ...base }, where); continue; }
        if (event !== "PreToolUse" && event !== "PostToolUse") { skipped.push(`${where}: the ${w("camp")} has no ${event} event`); continue; }
        const named = toolsOf(matcher);
        if (event === "PreToolUse") {
          if (named.all) { add({ event, ...base }, where); continue; }
          if (named.unknown.length) skipped.push(`${where}: no tool here for ${named.unknown.join(", ")}`);
          if (named.tools.length) add({ event, ...base, matcher: matcherOf(named.tools) }, where);
          continue;
        }
        // PostToolUse: after an edit it's PostEdit; after any other tool, PostToolUse.
        if (named.all) { add({ event: "PostEdit", ...base }, where); add({ event: "PostToolUse", ...base, matcher: NOT_EDITS }, where); continue; }
        if (named.unknown.length) skipped.push(`${where}: no tool here for ${named.unknown.join(", ")}`);
        const edits = named.tools.filter((t) => EDIT_TOOLS.includes(t));
        const others = named.tools.filter((t) => !EDIT_TOOLS.includes(t));
        if (edits.length) add({ event: "PostEdit", ...base, ...(edits.length < EDIT_TOOLS.length ? { matcher: matcherOf(edits) } : {}) }, where);
        if (others.length) add({ event: "PostToolUse", ...base, matcher: matcherOf(others) }, where);
      }
    }
  }
  return { hooks, skipped };
}

// What a linked folder's .claude/settings.json and settings.local.json say about hooks, and whether
// they're on, as .outpost/hooks.json's state (repoHooksOf), plus what was left out. Read from the
// folder that was linked (link.path), never a worktree. Null when neither file declares hooks.
export type ClaudeHooks = RepoHooks & { skipped: string[] };
export function claudeHooksOf(link: Link): ClaudeHooks | null {
  const off = (why: string): ClaudeHooks => ({ state: "unreadable", why, hooks: [], dropped: 0, skipped: [] });
  try { if (lstatSync(join(link.path, ".claude")).isSymbolicLink()) return off(".claude is a symlink"); } catch { return null; }
  const declared: { file: string; hooks: unknown; disableAllHooks?: true }[] = [];
  for (const file of CLAUDE_SETTINGS_FILES) {
    const abs = join(link.path, file);
    let raw: string;
    try {
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) return off(`${file} is a symlink`);
      if (!st.isFile()) return off(`${file} isn't a file`);
      if (st.size > MAX_BYTES) return off(`${file} is bigger than ${MAX_BYTES / 1024} KB`);
      raw = readFileSync(abs, "utf8");
    } catch { continue; } // (not there)
    let said: any;
    try { said = JSON.parse(raw); } catch { return off(`${file} isn't JSON`); }
    if (!said || typeof said !== "object" || Array.isArray(said)) return off(`${file} isn't a settings object`);
    if (said.hooks === undefined && said.disableAllHooks !== true) continue;
    declared.push({ file, hooks: said.hooks ?? null, ...(said.disableAllHooks === true ? { disableAllHooks: true as const } : {}) });
  }
  if (!declared.some((d) => d.hooks)) return null;
  const sha256 = createHash("sha256").update(JSON.stringify(declared)).digest("hex");
  const hooks: LinkHook[] = [], skipped: string[] = [];
  if (declared.some((d) => d.disableAllHooks)) skipped.push("disableAllHooks is on, so none of them run");
  else for (const d of declared) {
    const t = translateClaudeHooks(d.hooks, d.file);
    for (const h of t.hooks) if (hooks.length < MAX_HOOKS && !hooks.some((k) => JSON.stringify(k) === JSON.stringify(h))) hooks.push(h);
    skipped.push(...t.skipped);
  }
  const state = !link.trustedClaudeHooks ? "untrusted" : link.trustedClaudeHooks === sha256 ? "trusted" : "changed";
  return { state, sha256, hooks, dropped: skipped.length, skipped };
}
