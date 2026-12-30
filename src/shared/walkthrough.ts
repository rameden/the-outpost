// Walkthrough: the facts of a change, and the two rules that read them. A walkthrough explains a
// branch before it's pushed as a map: stops (what the change is for), stars (the pieces that
// changed) and lines (what uses what). The facts are everything on that map that no model wrote:
// they come from git and the code index (services/walkthrough/facts.service.ts).
//
// Pure, and read by the server and the page alike: nothing here imports from either.

/** What a piece is. `imports`, `comment` and `code` are a file's lines outside every definition:
 *  its import lines, its comments that belong to no definition, and its other statements.
 *  `file` is a file that isn't read as code (a stylesheet, a document, a picture), whole.
 *  `generated` is a file a program wrote (a lock file, build output): counted, never read. */
export type PieceKind = "function" | "method" | "class" | "module" | "constant" | "type" | "test" | "imports" | "comment" | "code" | "file" | "generated";
/** `removed`: the definition (or the file) is gone, and the piece stands where it stood before. */
export type PieceState = "new" | "changed" | "removed";

/** One run of changed lines inside one piece: what the change took out and what it put in, whole.
 *  A stop owns edits, not pieces, so a function with edits for two purposes shows in both stops. */
export type Edit = {
  id: string;        // "<piece id>@<n>": the piece's nth edit, from the top of the file
  line: number;      // where it is in the file as it now stands: its first added line, or the line the removed ones stood before
  was: number;       // where its first removed line stood before; 0 when it removed nothing
  added: string[];
  removed: string[];
};

/** One thing the change touched: a definition, a test, or a file's loose lines of one kind. */
export type Piece = {
  id: string;        // "<file>#<name>"; the file's path alone for a whole file
  file: string;
  name: string;
  kind: PieceKind;
  state: PieceState;
  test: boolean;     // in a test file, or one that only tests read
  line: number;      // the definition as it now stands (as it stood, for a removed one); the first changed line for loose lines
  endLine: number;
  added: number;
  removed: number;
  edits: Edit[];     // empty for a generated file, for one that isn't text and for one that's held
  held?: "secret";   // a file with a secret's name (.env, a key): counted, and its lines never read
};

/** How a use was found: the folder's language server said so, or the file's imports were followed. */
export type FoundBy = "server" | "imports";

/** A line on the map: one piece uses another, on these lines of its own (as the file now stands). */
export type Use = { from: string; to: string; lines: number[]; by: FoundBy };

/** Something the change didn't touch that uses a piece it did: how far the change reaches. */
export type Caller = { name: string; file: string; line: number; kind: PieceKind; test: boolean; uses: string[]; by: FoundBy };

/** Code the change didn't touch that two or more of its pieces use, on the lines they added. */
export type Hub = { id: string; name: string; file: string; line: number; kind: PieceKind; users: string[]; by: FoundBy };

/** The same lines added in several files: one edit made more than once. `lines` are the ones
 *  every place has; a place may run on a little longer (`count`) with lines only some share. */
export type Repeat = {
  id: string;
  lines: string[];
  test: boolean;     // every place is in a test file
  places: { file: string; piece: string; edit: string; line: number; count: number }[];
};

export type Facts = {
  base: string;      // the commits, as full shas
  head: string;
  files: number;     // as git counts them, generated ones included
  added: number;
  removed: number;
  moved: { from: string; to: string }[];
  pieces: Piece[];
  uses: Use[];
  callers: Caller[];
  hubs: Hub[];
  repeats: Repeat[];
  /** Files whose uses couldn't be followed past the file itself: no language server answered for
   *  them and their imports aren't ones this can read. Their stars may have no lines. */
  unfollowed: string[];
  /** Changed files that more files import than were read for callers: their callers may not all be here. */
  callersCut: string[];
};

// ---------- The fold rule ----------
// Fold by kind, never by size: tests fold together, and so do types with the imports and comments
// around them. Every function and constant is a star of its own, however small (a rule that folded
// short edits hid a one-line function half a change turned on).

export type Fold = "tests" | "types" | "generated";

export const isTypeKind = (kind: PieceKind): boolean => kind === "type";

/** Which fold a piece goes into on the folded map; null for a star of its own. */
export function foldOf(piece: Pick<Piece, "kind" | "test">): Fold | null {
  if (piece.kind === "generated") return "generated";
  if (piece.test || piece.kind === "test") return "tests";
  if (isTypeKind(piece.kind) || piece.kind === "imports" || piece.kind === "comment") return "types";
  return null;
}

// ---------- The size rule ----------
// A small change gets a card in the conversation and a large one the full-screen map. The card can
// always open the map, so the rule only picks which one comes first.

export type WalkSize = "card" | "page";
export const CARD_LIMITS = { files: 5, lines: 150, stops: 1 } as const;

export function walkSize(change: { files: number; lines: number; stops: number }): WalkSize {
  return change.files <= CARD_LIMITS.files && change.lines <= CARD_LIMITS.lines && change.stops <= CARD_LIMITS.stops ? "card" : "page";
}

/** What the size rule counts of a change: its files and changed lines, less the generated ones
 *  (a lock file's two thousand lines don't make a change large). */
export function sizeOf(facts: Pick<Facts, "files" | "added" | "removed" | "pieces">): { files: number; lines: number } {
  const generated = facts.pieces.filter((p) => p.kind === "generated");
  return { files: facts.files - generated.length, lines: facts.added + facts.removed - generated.reduce((n, p) => n + p.added + p.removed, 0) };
}

// ---------- The stops ----------
// A stop is one thing the change is for. The facts say what changed; the stops are the words about
// it, written by a model that was handed the facts (services/walkthrough/stops.service.ts) and
// checked against them with no model.

/** One stop. It owns edits, not pieces: a function with edits for two purposes shows in both stops. */
export type Stop = {
  title: string;
  words: string;                    // what it's for
  watch: string[];                  // what to watch for
  say: string;                      // a line to say out loud
  check: { q: string; a: string };  // one question to check yourself, and its answer
  script: string;                   // for the ear: short, written to be heard, naming the functions it's about
  edits: string[];                  // Edit ids, in the order the facts have them
};

/** A changed file with edits no stop took, and a line on why (a lock file, a comment tidied in passing). */
export type NotInStop = { file: string; note: string };

/** What the model writes: a line on the whole change, its stops, and what's in none of them. */
export type Stops = { title: string; stops: Stop[]; notInStop: NotInStop[] };

/** Every edit of the facts by its id, with the piece it's in. */
export function editsOf(facts: Pick<Facts, "pieces">): Map<string, { piece: Piece; edit: Edit }> {
  const out = new Map<string, { piece: Piece; edit: Edit }>();
  for (const piece of facts.pieces) for (const edit of piece.edits) out.set(edit.id, { piece, edit });
  return out;
}

/** The pieces a stop shows, in the facts' order: every piece one of its edits is in. A piece with
 *  edits in two stops is in both. */
export function piecesOf(stop: Pick<Stop, "edits">, facts: Pick<Facts, "pieces">): Piece[] {
  const own = new Set(stop.edits);
  return facts.pieces.filter((p) => p.edits.some((e) => own.has(e.id)));
}

// A name the words can point at: a definition, by the name it's written with in code.
const NAMED = new Set<PieceKind>(["function", "method", "class", "module", "constant", "type"]);
const IDENT = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
/** Whether a piece has a name of its own to say (a test, a file and a file's loose lines don't). */
export const hasName = (piece: Pick<Piece, "kind" | "name">): boolean => NAMED.has(piece.kind) && IDENT.test(piece.name);

/** Every name the facts hold that words may use: the changed definitions, the hubs they share and
 *  the unchanged code that calls them. A member is known by its whole name (`Store.read`) and by its
 *  own (`read`). */
export function knownNames(facts: Pick<Facts, "pieces" | "hubs" | "callers">): Set<string> {
  const out = new Set<string>();
  const add = (name: string) => { if (!IDENT.test(name)) return; out.add(name); out.add(name.slice(name.lastIndexOf(".") + 1)); };
  for (const p of facts.pieces) if (hasName(p)) add(p.name);
  for (const h of facts.hubs) add(h.name);
  for (const c of facts.callers) if (c.kind !== "test") add(c.name);
  return out;
}

/** The names a text marks as code: `name()` (the way the words write a function) and anything
 *  between backticks that is one name and nothing else. A name written as a plain word isn't
 *  marked, so it isn't found: the check can only hold the words to the names they mark. */
export function namesMarked(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\(\)/g)) out.add(m[1]);
  for (const m of text.matchAll(/`([^`\n]+)`/g)) { const name = m[1].replace(/\(\)$/, ""); if (IDENT.test(name)) out.add(name); }
  return [...out];
}

/** Whether a text says a name, as a word of its own: `saidAt` in "saidAt shows the last line", not in "unsaidAtAll". */
export function says(text: string, name: string): boolean {
  const own = name.slice(name.lastIndexOf(".") + 1);
  return new RegExp(`(?<![\\w$])${own.replace(/[$]/g, "\\$&")}(?![\\w$])`).test(text);
}

// ---------- A walkthrough, as it's kept ----------

/** How big a build is likely to be, said before it starts: nothing here needs a model. */
export type WalkEstimate = {
  files: number;     // changed files, less the generated ones
  lines: number;     // changed lines, less the generated files'
  pieces: number;
  edits: number;
  tokens: number;    // roughly what the model will read and write, in all
  size: WalkSize;    // which of the two it's likely to be (a card needs one stop, which only the build can say)
  model: string;     // what it would be built on
};

/** What a build took. Tokens are what the model read (cache included) and wrote, over every ask.
 *  firstFailed: what the check found in the first answer, when a second was asked for: kept
 *  whether or not the second passed, so the check's rule can be tuned from what it turns down. */
export type WalkTook = { model: string; seconds: number; asks: number; input: number; output: number; costUsd: number; firstFailed?: string[] };

export type Walkthrough = Stops & {
  id: string;
  link: string;       // the linked folder, by name
  folder: string;     // the worktree it was built in
  branch: string;
  base: string;       // where the branch left the default branch
  head: string;       // the commit it explains
  built: string;      // when, as an ISO time
  size: WalkSize;
  facts: Facts;
  /** False: the stops failed the check twice and are kept as they came. `failed` says what was wrong. */
  checked: boolean;
  failed: string[];
  estimate: WalkEstimate;
  took: WalkTook;
};

/** Where a branch's walkthrough stands. `behind`: the one there is explains an earlier commit. */
export type WalkState = "none" | "building" | "done" | "unchecked" | "failed";
export type WalkStatus = {
  state: WalkState;
  branch: string;
  head: string;
  behind: boolean;
  walkthrough?: Walkthrough;
  error?: string;     // why the last build of this commit came to nothing: with `failed`, or beside a kept one that was asked for anew
  uncommitted?: number; // files in the folder with edits nobody committed: a walkthrough explains commits, so they aren't in it
};

/** A walkthrough asked for in a conversation: the folder's branch, and the run its card sits under. */
export type Walked = { link: string; path: string; branch: string; after: string };
