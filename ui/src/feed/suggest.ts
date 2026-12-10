// The reply a finished run's answer leads to, offered in the empty message box (Tab takes it).
//
// Only when the answer points one clear way on: a "Next step:" line, or a closing "Want me to …?".
// It's put in your words: "apply the patch, then tell me to send the Security Chief" becomes
// "Apply the patch, then send the Security Chief." When it asks for a word back ("say “go” and I'll
// plan it", "reply `yes` to ship"), the reply is that word alone: "go", not the sentence around it.
// A choice ("A or B"), a question back to you,
// or something only you can do offers nothing: the box stays as it was.

const MAX = 200;

// "**Next step:** …", "Next step — …", "- Next step: …". "Next steps:" over a list is several, so no one way.
const NEXT = /^\s*(?:[-*>]\s*)?(?:\*\*|__)?next step(?:\*\*|__)?\s*(?::|—|–|-)\s*(?:\*\*|__)?\s*(.+)$/i;
// A closing offer: "Want me to open the PR?", "Shall I commit it?", "Would you like me to …?"
const OFFER = /^(?:(?:do you |would you )?(?:want|like) me to|shall I|should I|can I)\s+(?:go ahead and\s+)?(.+?)\?$/i;

// A word you're asked to send back: "say “go”", "reply `yes`", "respond with 'ship it'", or a bare "say go".
// "say so" and "say the word" ask for no word in particular: those fall through to the step itself.
const Q = `["“'‘\`]`, ENDQ = `["”'’\`]`;
const ASKED = new RegExp(`\\b(?:say|reply(?: with)?|respond with|answer|send back)\\s+(?:${Q}([^"”'’\`\\n]{1,24})${ENDQ}|(go|yes|ok|okay|proceed)\\b)(\\s+or\\s+(?:${Q}|go\\b|yes\\b|no\\b))?`, "i");

export function suggestReply(answer: string): string | null {
  const lines = answer.split("\n").map((l) => l.trim()).filter(Boolean);
  const step = lines.map((l) => l.match(NEXT)?.[1]).findLast(Boolean);
  if (step) {
    // A word asked for anywhere on the line wins: "answer the two decisions above. If you say “push”,
    // I'll push the branch" leads to "push". Otherwise the step is its line's first sentence: what
    // follows is often something else ("Still open from earlier: …?").
    const word = asked(plain(step));
    return word === undefined ? ownWords(plain(step).split(/(?<=[.!])\s+(?=[A-Z])/)[0]) : word;
  }
  // Nothing marked: the answer's last sentence, if it asks for a word back or offers to do one thing.
  const last = plain(lines.at(-1) ?? "").split(/(?<=[.!])\s+/).at(-1) ?? "";
  const word = asked(last);
  if (word !== undefined) return word;
  const offer = last.match(OFFER)?.[1];
  const said = offer && ownWords(offer);
  return said ? `Yes, ${/^[A-Z][a-z]/.test(said) ? said[0].toLowerCase() + said.slice(1) : said}` : null; // "Open the PR." → "Yes, open the PR." ("PR #12" keeps its capital)
}

// The word the sentence asks you to send back, as it was written ("go"); null when it offers two
// ("say “merge” or “close”"); undefined when it asks for no word.
function asked(sentence: string): string | null | undefined {
  const m = sentence.match(ASKED);
  if (!m) return undefined;
  if (m[3]) return null;
  return (m[1] ?? m[2]).replace(/[.!,;:]+$/, "").trim() || null;
}

// The markdown that styles a line, not what it says (code in backticks stays: it's often the point).
const plain = (s: string) => s.replace(/\*\*|__/g, "").replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|[.,!?]|$)/g, "$1$2").trim();

// "tell me to X" → "X", "I'll X" → "X", "your" → "my". Null when it can't be said plainly as yours.
function ownWords(step: string): string | null {
  let s = step.replace(/[.!]+$/, "").trim();
  if (!s || s.length > MAX || s.includes("?")) return null;
  if (/\bor\b|\beither\b|\bwhether\b/i.test(s)) return null;                       // a choice, not a path
  if (/^(?:decide|choose|pick|answer|none|nothing|wait|you\b|once you|when you)/i.test(s)) return null; // yours to do, or nothing to do
  s = s
    .replace(/\b(?:just\s+)?(?:say the word|let me know|give me the go-ahead|say go|say so)(?:\s+and)?\s+I(?:'ll| will)\s+/gi, "")
    .replace(/\b(?:tell|ask) me to\s+/gi, "")
    .replace(/\bI(?:'ll| will| can| could)\s+/g, "")
    .replace(/[,;]?\s*(?:—\s*)?(?:once|when|if) you(?:'re| are)? (?:say so|ready|want(?: it)?|like|confirm|agree|'d like|give the go-ahead)\b.*$/i, "")
    .replace(/\s*(?:—|-)\s*just say the word$/i, "")
    .trim();
  // Anything still about me (the crew) or you can't be turned round cleanly.
  if (/\b(?:I|I'm|I've|me|my|mine|you|you're|you've)\b/.test(s)) return null;
  s = s.replace(/\byours\b/gi, "mine").replace(/\byour\b/gi, "my").replace(/[,;:\s]+$/, "");
  if (s.split(/\s+/).length < 2) return null;
  return `${s[0].toUpperCase()}${s.slice(1)}.`;
}
