// A commit message and a pull request's title and description: where each starts, and the Scribe's
// turn at them. The dialogs (ui/src/feed/CommitDialog.tsx, PrDialog.tsx) open at once with the quick
// draft and send the Scribe in to write it properly, as a turn of its own in the conversation: it
// reads the real diff and follows the commit-message and pr-description skills, and its draft takes
// the quick one's place unless you've started editing. Nothing is committed or pushed by it.

// Where a commit message starts: the conversation's title, led by its ticket (once).
export function commitStart(title: string, ticket?: string): string {
  const plain = title.replace(/^work on\s+/i, "").replace(/…$/, "");
  return !ticket || plain.includes(ticket) ? plain : `${ticket}: ${plain}`;
}

export type DraftKind = "commit" | "pr";
export type CommitDraft = { message: string };
export type PrText = { title: string; body: string };

// The lines the Scribe's draft is fenced with, each alone on its line, at the end of its reply.
const MARK = { message: "=== commit message ===", title: "=== title ===", body: "=== description ===", end: "=== end ===" } as const;

// What the Scribe is asked: the branch and its worktree, what the camp drafted (it knows the ticket,
// the checks and the run's notes, which the diff doesn't), and how to hand the result back.
export function scribeAsk(kind: DraftKind, o: { branch: string; link: string; path: string; draft: CommitDraft | PrText; existing?: number }): string {
  const where = `the branch \`${o.branch}\` in links/${o.link} (its worktree is ${o.path})`;
  if (kind === "commit") {
    const d = o.draft as CommitDraft;
    return `@scribe Write the commit message for everything uncommitted on ${where}, following your commit-message skill. ` +
      "Read what changed with git (status, diff) and say what it does, not what was asked. Don't commit, push or change any file: I commit it myself.\n\n" +
      `A first draft, to start from:\n\n${d.message}\n\n` +
      `End your reply with the message alone between a line \`${MARK.message}\` and a line \`${MARK.end}\`.`;
  }
  const d = o.draft as PrText;
  return `@scribe ${o.existing ? `Rewrite the title and description of pull request #${o.existing}` : "Write the pull request title and description"} for ${where}, following your pr-description skill. ` +
    "Read the real diff against its base and check every line below against it. Don't push, open or update the pull request, or change any file: I do that myself.\n\n" +
    "A first draft, made from the record. It has facts the diff doesn't (the ticket, the checks that ran, what the run reported): keep the ones that hold.\n\n" +
    `Title: ${d.title}\n\n${d.body}\n\n` +
    `End your reply with the title on one line between \`${MARK.title}\` and \`${MARK.body}\`, then the description, then a line \`${MARK.end}\`.`;
}

// The text between two marker lines (the last such pair in the reply), trimmed; null without them.
function between(text: string, from: string, to: string): string | null {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const at = (mark: string, after: number) => lines.findIndex((l, i) => i > after && l.trim().toLowerCase() === mark);
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].trim().toLowerCase() === from) { start = i; break; }
  if (start < 0) return null;
  const end = at(to, start);
  const out = lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim();
  return out || null;
}

// The Scribe's draft from its reply, or null if it didn't hand one back in the asked-for shape.
export function draftFromReply(kind: "commit", reply: string): CommitDraft | null;
export function draftFromReply(kind: "pr", reply: string): PrText | null;
export function draftFromReply(kind: DraftKind, reply: string): CommitDraft | PrText | null {
  if (kind === "commit") {
    const message = between(reply, MARK.message, MARK.end);
    return message ? { message: unfenced(message) } : null;
  }
  const title = between(reply, MARK.title, MARK.body)?.split("\n")[0].trim();
  const body = between(reply, MARK.body, MARK.end);
  return title && body ? { title, body } : null;
}

// A message wrapped whole in a code fence (as models will) loses the fence.
const unfenced = (s: string) => s.replace(/^```[\w-]*\n([\s\S]*)\n```$/, "$1").trim();
