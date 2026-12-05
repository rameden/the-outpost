// The lossless check: whether a draft that takes the place of some lines still says what someone
// needs to act on them. A merge, a fold, a tightened rule or a rule drafted from notes may reword
// freely, but every specific in the lines it came from has to still be there: each backticked span
// (`git commit -S`), each flag (-S, --force-with-lease), each path (src/stores/rules.store.ts,
// ~/Outposts) and each number (8 weeks, #376, 0.72). A specific may also have gone to the skill a
// rule's steps were split into, so that skill's text counts as part of the draft.
//
// A credential counts for nothing: both sides are redacted first (utils/redact.ts), so a draft
// that says [redacted:api-key] where its source had the key loses nothing, and the key's digits
// aren't checked for as numbers.
//
// Pure: no files, no model, no camp. Automatic changes need it to pass (keeping.service.ts, the
// levels), and the nightly engine checks each of its drafts with it before one reaches you.
//
//   lossless(sources, draft, skill?, superseded?) → { ok, missing }
//     sources     the lines the draft replaces, as written (a leading "- " and date are ignored)
//     draft       the new line or lines
//     skill       optional: the text of a skill the steps went to
//     superseded  optional: specifics of the sources the draft replaces on purpose (an update: port 3000
//                 became 8080), which it may leave out. The caller checks they're the sources' own.
//     missing  the specifics not found, source by source (in each: spans, paths, flags, numbers); ok when there are none

import { redact } from "../../utils/redact.js";

export type LosslessResult = { ok: boolean; missing: string[] };

// A line's own words: no dash, date or pin in front (those are where a note was kept, not what it says).
const words = (line: string) => line.replace(/^\s*-\s+/, "").replace(/^(\d{4}-\d{2}(-\d{2})?\s+)+/, "").replace(/^📌\s*/u, "");

const TICKS = /`([^`\n]+)`/g;
// A path: has a slash with something on both sides of it, or starts at ~ or ./ ; or a file name with an extension.
const PATH = /(?:~|\.{1,2})?\/?[\w@.+-]+(?:\/[\w@.+-]*)+|(?:^|(?<=[\s("'[]))(?:~|\.{1,2})\/[\w@.+/-]*|\b[\w-]+\.(?:ts|tsx|js|mjs|cjs|json|jsonl|md|css|html|yml|yaml|toml|sh|py|txt|lock|env)\b/g;
// A flag: one dash and a letter, or two dashes and a word, standing on its own.
const FLAG = /(?<![\w-])--?[A-Za-z][\w-]*(?:=[^\s,;)]*)?/g;
// A number, with its # (a pull request), decimals or separators, and a % or unit glued to it left off.
const NUMBER = /#?\d+(?:[.,:]\d+)*/g;

// The specifics in one text, each kind taken out before the next is looked for, so a number inside a
// path or a backticked command is checked as part of it and not again on its own.
export function specificsOf(text: string): string[] {
  let rest = words(text);
  const out: string[] = [];
  const take = (re: RegExp, pick: (m: RegExpMatchArray) => string, keep = (s: string) => !!s) => {
    rest = rest.replace(re, (...args) => {
      const m = args as unknown as RegExpMatchArray;
      const s = pick(m).trim().replace(/[.,;:]+$/, "");
      if (keep(s)) out.push(s);
      return " ";
    });
  };
  take(TICKS, (m) => m[1]);
  rest = rest.replace(/\b(\d+)\/(\d+)(?:\/(\d+))?\b/g, " $1 $2 $3 "); // 12/05/2026 is a date, not a path: its numbers are checked
  take(PATH, (m) => m[0], (s) => s.length > 1 && !/^\/+$/.test(s));
  take(FLAG, (m) => m[0], (s) => !/^-\d/.test(s));
  take(NUMBER, (m) => m[0]);
  return [...new Set(out)];
}

// Is this specific in that text? Backticks around it don't matter, and a number has to stand alone
// (8 isn't kept by 80). Flags are case-sensitive (-S isn't -s); paths and spans are matched as written.
function holds(text: string, s: string): boolean {
  if (/^#?\d/.test(s)) return new RegExp(`(?<![\\w.#])#?${escape(s.replace(/^#/, ""))}(?![\\w]|[.,:]\\d)`).test(text);
  if (/^--?[A-Za-z]/.test(s)) return new RegExp(`(?<![\\w-])${escape(s)}(?![\\w-])`).test(text);
  return text.includes(s);
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function lossless(sources: string[], draft: string, skill?: string, superseded: string[] = []): LosslessResult {
  const into = redact(`${draft}\n${skill ?? ""}`);
  const gone = new Set(superseded.map((s) => redact(s).replace(/^`|`$/g, "").trim()));
  const missing = [...new Set(sources.map((s) => redact(s)).flatMap(specificsOf))].filter((s) => !gone.has(s) && !holds(into, s));
  return { ok: missing.length === 0, missing };
}
