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
  edits: Edit[];     // empty for a generated file and for one that isn't text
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
