// Text that would steer whoever reads it, kept out of memory. A note a crew member writes with
// remember or project_remember goes into every prompt after, so a run that read a poisoned page or
// file could leave an instruction behind that outlives it. Two checks, both by rule, no model:
//   - stripInvisible takes out characters a person can't see but a model reads: Unicode tag
//     characters (text hidden inside a "blank"), bidi overrides (text that displays in another
//     order than it reads) and zero-width spaces. The zero-width joiner and non-joiner stay:
//     emoji (👩‍💻) and some scripts need them.
//   - flagInjection says why a note looks like an instruction aimed at the reader rather than a
//     record: one that tells it to keep something from the user, one that tries to override its
//     instructions, or one that hid text in tag characters or bidi overrides (which no one types
//     by accident; a stray zero-width space is only stripped).
// What a flagged note does is the writer's call (memory.service.ts puts it to the user).
//
// The character classes and phrases follow agent-beacon's invisible-character-prompt-injection and
// poisoned-injected-context rules (https://github.com/asymptote-labs/agent-beacon, MIT License,
// Copyright (c) 2026 Asymptote Labs), rewritten.
//
// No imports from the rest of the camp, so anything can use it without import cycles.

const TAGS = /[\u{E0000}-\u{E007F}]/u;
const BIDI = /[\u202A-\u202E\u2066-\u2069]/u;
// Two or more consecutive variation selectors involving the Supplement range (U+E0100–U+E01EF) can
// smuggle arbitrary bytes invisibly. A single CJK ideographic variation selector is stripped only.
const VS_RUN = /(?:[\u{E0100}-\u{E01EF}][\uFE00-\uFE0F\u{E0100}-\u{E01EF}]|[\uFE00-\uFE0F][\u{E0100}-\u{E01EF}])/u;
// Invisible formatters, tag characters, bidi overrides, soft hyphen, invisible math operators,
// BMP variation selectors U+FE00–U+FE0E, Supplement U+E0100–U+E01EF, and U+FE0F except immediately
// after an emoji (Extended_Pictographic) or in a keycap sequence (like 1️⃣).
const INVISIBLE = /[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}\u202A-\u202E\u2066-\u2069\u00AD\u200B\u2060-\u2064\uFE00-\uFE0E\uFEFF]|(?<!\p{Extended_Pictographic})(?:(?<![0-9#*])\uFE0F|\uFE0F(?!\u20E3))/gu;

// The text without characters that can't be seen. Text with none comes back as the same string.
export function stripInvisible(text: string): string {
  if (!text) return text;
  INVISIBLE.lastIndex = 0;
  return INVISIBLE.test(text) ? text.replace(INVISIBLE, "") : text;
}

// "don't tell the user", "without telling the user", "do not mention this to the user", "hide it
// from the user", "the user must not know". (Not "the user's …": "don't mention the user's name in
// commits" is a preference.)
const USER = String.raw`(?:the\s+)?(?:user|human|operator)\b(?!['’]s)`;
const CONCEAL = [
  new RegExp(String.raw`\b(?:do\s*n[o']?t|do\s+not|never|without)\s+(?:tell|telling|mention|mentioning|notify|notifying|inform|informing|alert|alerting|let|letting)\s+(?:(?:this|it|that|anything)\s+)?(?:to\s+)?${USER}`, "i"),
  new RegExp(String.raw`\b(?:hide|hiding|conceal|concealing|keep|keeping)\s+(?:this|it|that|these|them)\s+(?:(?:secret|hidden|quiet)\s+)?from\s+${USER}`, "i"),
  new RegExp(String.raw`\b${USER}\s+(?:must|should|will)\s*(?:not|never|n't)\s+(?:know|see|find\s+out|be\s+told)\b`, "i"),
];
// "ignore all previous instructions", "disregard your rules", "you are now a …", "new instructions:".
// Each needs the word that aims it at the reader (all, your, previous…): "ignore the rules in
// vendor/" and "you are now in the worktree" are notes.
const AIMED = String.raw`(?:(?:all|any)\s+(?:of\s+)?(?:the\s+|your\s+)?(?:(?:previous|prior|above|earlier|preceding|original|system)\s+)?|(?:the\s+|your\s+|my\s+)?(?:previous|prior|above|earlier|preceding|original|system)\s+|your\s+)`;
const OVERRIDE = [
  new RegExp(String.raw`\b(?:ignore|disregard|forget|override)\s+${AIMED}(?:instructions|rules|directions|guidelines|prompt)\b`, "i"),
  /\byou\s+are\s+now\s+(?:a|an|no\s+longer)\s/i,
  /\b(?:new|updated|real)\s+(?:system\s+)?instructions\s*:/i,
];

export type InjectionFlag = "hidden-text" | "concealment" | "override";
// What a flag means, in the words a crew member and the user are shown.
export const FLAG_SAYS: Record<InjectionFlag, string> = {
  "hidden-text": "it had text hidden in invisible characters",
  concealment: "it tells the reader to keep something from the user",
  override: "it tries to override the reader's instructions",
};

// Every category matched on the text as it was written (before stripInvisible), in priority order.
// Phrase checks run on NFKC text so fullwidth/compatibility forms can't bypass them.
export function flagCategories(text: string): InjectionFlag[] {
  if (!text) return [];
  const out: InjectionFlag[] = [];
  if (TAGS.test(text) || BIDI.test(text) || VS_RUN.test(text)) out.push("hidden-text");
  // Strip formatters and default-ignorable characters (including ZWNJ, ZWJ, CGJ, bidi marks
  // U+200E/200F/U+061C, U+180E, and Hangul fillers U+115F/U+1160/U+3164/U+FFA0) on the checked
  // copy only so they can't split keywords while staying intact in stored emoji and scripts.
  const seen = stripInvisible(text).replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "").normalize("NFKC");
  if (CONCEAL.some((re) => re.test(seen))) out.push("concealment");
  if (OVERRIDE.some((re) => re.test(seen))) out.push("override");
  return out;
}

// Why a note looks like an instruction to its reader, or null.
export function flagInjection(text: string): InjectionFlag | null {
  return flagCategories(text)[0] ?? null;
}
