// The reply a finished run's answer leads to, offered in the empty message box (Tab takes it).
//
// Only when the answer points one clear way on, to something the crew would do: a "Next step:"
// line, or a closing "Want me to …?". It's put in your words: "say the word and I'll open the PR"
// becomes "Open the PR.", "tell me to commit" becomes "Commit.", "Should the Comms Officer rewrite
// it?" becomes "Yes, have the Comms Officer rewrite it.". When it asks for a word back ("say “go”
// and I'll plan it", "reply `yes` to ship"), the reply is that word alone: "go", not the sentence
// around it. A choice ("A or B"), a question back to you, or something only you can do ("open the
// preview and try it", "in about 5 minutes, run the checks") offers nothing: the box stays as it was.

const MAX = 200;

// "**Next step:** …", "Next step — …", "Next step (about 5 minutes): …", "The audit is done. Next step: …".
// "Next steps:" over a list is several, so no one way; "Next step for you:" is yours.
const NEXT = /(?:^|[.!]\s+)(?:[-*>]\s*)?(?:\*\*|__)?next step(?:\s*\([^)]*\))?(?:\*\*|__)?\s*(?::|—|–|-)\s*(?:\*\*|__)?\s*(.+)$/i;
// A closing offer: "Want me to open the PR?", "Shall I commit it?", "Should I have the Engineer …?"
const OFFER = /^(?:(?:do you |would you )?(?:want|like) me to|shall I|should I|can I)\s+(?:go ahead and\s+)?(.+?)\?$/i;
// One for a crew member: "Should the Comms Officer rewrite it?", "Do you want the Artificer to fix …?"
const ROLE = "the [A-Z][\\w-]*(?: [A-Z][\\w-]*)?";
const ROLE_OFFER = new RegExp(`^(?:[Ss]hould|[Ss]hall|[Cc]an) (${ROLE}) (.+?)\\?$`);
const ROLE_WANT = new RegExp(`^(?:[Dd]o you |[Ww]ould you )?(?:want|like) (${ROLE}) to (.+?)\\?$`);

// A word you're asked to send back: "say “go”", "reply `yes`", "answer with `defaults`",
// "respond with 'refresh the PR description'", or a bare "say go". "say so" and "say the word"
// ask for no word in particular: those fall through to the step itself.
const Q = `["“'‘\`]`, ENDQ = `["”'’\`]`;
const ASKED = new RegExp(`\\b(?:say|reply(?: with)?|respond with|answer(?: with)?|send back)\\s+(?:${Q}([^"”'’\`\\n]{1,60})${ENDQ}|(go|yes|ok|okay|proceed)\\b)(\\s+or\\s+(?:${Q}|go\\b|yes\\b|no\\b))?`, "i");

// Something only you can do, or nothing to do yet: a decision, waiting, a step for later.
// A step that opens on "whether" ("whether to drop the stale line") is a question for you, too.
const YOURS = /^(?:decide|choose|pick|answer|none|nothing|wait|whether\b|you\b|once\b|when\b|after\b|in about\b|in \d)/i;
// What says the crew does it: "I'll …", "tell me to …", "have the Engineer …", or work the crew does on the code.
const CREW_SAID = /\b(?:I'll|I will|I'd|I would|I can|I could|(?:tell|ask) me to)\b/;
const CREW_SENT = /^(?:[Hh]ave|[Ss]end|[Gg]et|[Ll]et) (?:the )?[A-Z]/;
const CREW_WORK = /^(?:commit|push|merge|rebase|draft|write|fix|add|update|refresh|rewrite|plan|build|implement)\b/i;

export function suggestReply(answer: string): string | null {
  const lines = answer.split("\n").map((l) => l.trim()).filter(Boolean);
  const step = lines.map((l) => l.match(NEXT)?.[1]).findLast(Boolean);
  if (step) {
    const said = plain(step);
    // A word asked for anywhere on the line wins: "answer the two decisions above. If you say “push”,
    // I'll push the branch" leads to "push".
    const word = asked(said);
    if (word !== undefined) return word;
    // Otherwise the step is its line's first sentence, when the crew would do it: what follows is
    // often something else ("Still open from earlier: …?"). Failing that, an offer further along
    // ("the PR is ready for review. Do you want me to leave it there?").
    return ownWords(said.split(/(?<=[.!])\s+(?=[A-Z])/)[0], true) ?? said.split(/(?<=[.!?])\s+(?=[A-Z])/).map(offered).find(Boolean) ?? null;
  }
  // Nothing marked: the answer's last sentence, if it asks for a word back or offers to do one thing.
  const last = plain(lines.at(-1) ?? "").split(/(?<=[.!])\s+/).at(-1) ?? "";
  const word = asked(last);
  return word !== undefined ? word : offered(last);
}

// The word the sentence asks you to send back, as it was written ("go"); null when it offers two
// ("say “merge” or “close”"); undefined when it asks for no word.
function asked(sentence: string): string | null | undefined {
  const m = sentence.match(ASKED);
  if (!m) return undefined;
  if (m[3]) return null;
  return (m[1] ?? m[2]).replace(/[.!,;:]+$/, "").trim() || null;
}

// "Want me to open the PR?" → "Yes, open the PR."; "Should the Comms Officer rewrite it?" → "Yes, have the Comms Officer rewrite it."
function offered(sentence: string): string | null {
  const mine = sentence.match(OFFER)?.[1];
  const role = sentence.match(ROLE_OFFER) ?? sentence.match(ROLE_WANT);
  const said = mine ? ownWords(mine, false) : role ? ownWords(`have ${role[1]} ${role[2]}`, false) : null;
  return said ? `Yes, ${/^[A-Z][a-z]/.test(said) ? said[0].toLowerCase() + said.slice(1) : said}` : null; // "PR #12" keeps its capital
}

// The markdown that styles a line, not what it says (code in backticks stays: it's often the point).
const plain = (s: string) => s.replace(/\*\*|__/g, "").replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|[.,!?]|$)/g, "$1$2").trim();

// "tell me to X" → "X", "I'll X" → "X", "your" → "my". Null when it can't be said plainly as yours,
// or (crew) when nothing says it's the crew's to do rather than yours.
function ownWords(step: string, crew: boolean): string | null {
  let s = step.replace(/[.!]+$/, "").trim();
  if (!s || s.length > MAX || s.includes("?")) return null;
  // A choice, not a path. "whether" alone isn't one: "find out whether the BFF has a batch lookup" is
  // what the crew would look into, and a real "whether A or B" has its "or".
  if (/\bor\b|\beither\b/i.test(s)) return null;
  if (YOURS.test(s)) return null;
  if (crew && !CREW_SAID.test(s) && !CREW_SENT.test(s) && !CREW_WORK.test(s)) return null;
  s = s
    .replace(/\b(?:just\s+)?(?:say the word|let me know|give me the go-ahead|say go|say so)(?:\s+and)?\s+I(?:'ll| will)\s+/gi, "")
    .replace(/^.*?\b(?:tell|ask) me to\s+/i, "")                                    // "apply the patch, then tell me to send X": what you'd send is "send X"
    .replace(/,\s+(?:and the [A-Z]|so\b).*$/, "")                                     // "commit, and the Engineer makes one signed commit" → "commit"
    .replace(/^I(?:'ll| will| can| could|'d| would)\s+/, "")
    .replace(/[,;]?\s*(?:—\s*)?(?:once|when|if) you(?:'re| are)? (?:say so|ready|want(?: it)?|like|confirm|agree|'d like|give the go-ahead)\b.*$/i, "")
    .replace(/\s*(?:—|-)\s*just say the word$/i, "")
    .trim();
  // "re-link the folder, and I'll send the Navigator": your part comes first.
  if (/\band I(?:'ll| will)\b/.test(s)) return null;
  // Anything still about me (the crew) or you can't be turned round cleanly.
  if (/\b(?:I|I'm|I've|me|my|mine|you|you're|you've)\b/.test(s)) return null;
  s = s.replace(/\byours\b/gi, "mine").replace(/\byour\b/gi, "my").replace(/[,;:\s]+$/, "");
  if (!s) return null;
  return `${s[0].toUpperCase()}${s.slice(1)}.`;
}
