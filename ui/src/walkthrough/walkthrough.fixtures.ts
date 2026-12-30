// Two made-up walkthroughs for the tests beside this: a small change (one stop, three files: a
// card with a map) and a larger one (two stops over seven files, with a function that has an edit
// in each, a hub three pieces share, more callers than a folded map draws, the same lines added to
// three scenes, and a lock file in no stop).

import type { Caller, Edit, Facts, Hub, Piece, PieceKind, PieceState, Repeat, Stop, Use, WalkStatus, Walkthrough } from "../../../src/shared/walkthrough.ts";

const HEAD = "b".repeat(40), BASE = "a".repeat(40);

// A piece with edits of so many lines added and removed each, numbered from the top of the file.
export function piece(file: string, name: string, kind: PieceKind, state: PieceState, line: number, edits: [added: number, removed: number][], test = false): Piece {
  const id = kind === "file" || kind === "generated" ? file : `${file}#${name}`;
  const made: Edit[] = edits.map(([added, removed], i) => ({
    id: `${id}@${i + 1}`, line: line + i * 4, was: removed ? line + i * 4 : 0,
    added: Array.from({ length: added }, (_, n) => `+ ${name} ${i + 1}.${n + 1}`), removed: Array.from({ length: removed }, (_, n) => `- ${name} ${i + 1}.${n + 1}`),
  }));
  return { id, file, name, kind, state, test, line, endLine: line + 10, added: made.reduce((n, e) => n + e.added.length, 0), removed: made.reduce((n, e) => n + e.removed.length, 0), edits: made };
}
const use = (from: string, to: string): Use => ({ from, to, lines: [1], by: "imports" });
const caller = (file: string, name: string, uses: string[], kind: PieceKind = "function", test = false): Caller => ({ name, file, line: 12, kind, test, uses, by: "imports" });
const hub = (file: string, name: string, users: string[], kind: PieceKind = "function"): Hub => ({ id: `hub:${file}#${name}`, name, file, line: 23, kind, users, by: "imports" });
const repeat = (lines: string[], places: [file: string, name: string, edit: number][]): Repeat => ({
  id: "repeat:1", lines, test: false, places: places.map(([file, name, n]) => ({ file, piece: `${file}#${name}`, edit: `${file}#${name}@${n}`, line: 44, count: lines.length })),
});
const facts = (pieces: Piece[], more: Partial<Facts> = {}): Facts => ({
  base: BASE, head: HEAD, files: new Set(pieces.map((p) => p.file)).size, added: pieces.reduce((n, p) => n + p.added, 0), removed: pieces.reduce((n, p) => n + p.removed, 0),
  moved: [], pieces, uses: [], callers: [], hubs: [], repeats: [], unfollowed: [], callersCut: [], ...more,
});
const stop = (title: string, edits: string[], more: Partial<Stop> = {}): Stop => ({
  title, words: `${title}: what it's for.`, watch: [], say: `${title}, in a sentence.`, check: { q: `What about ${title.toLowerCase()}?`, a: "This." }, script: title, edits, ...more,
});
const kept = (o: Pick<Walkthrough, "title" | "stops" | "notInStop" | "facts" | "size" | "branch">, more: Partial<Walkthrough> = {}): Walkthrough => ({
  ...o, id: "w1", link: "web", folder: "/r/web-tally", base: BASE, head: HEAD, built: "2026-12-29T12:00:00.000Z", checked: true, failed: [],
  estimate: { files: o.facts.files, lines: o.facts.added + o.facts.removed, pieces: o.facts.pieces.length, edits: o.facts.pieces.reduce((n, p) => n + p.edits.length, 0), tokens: 4200, size: "card", model: "claude-haiku-5-5" },
  took: { model: "claude-haiku-5-5", seconds: 9, asks: 1, input: 4100, output: 380, costUsd: 0.01 }, ...more,
});

// ---- A small change: the tally counts by a step.
const T = "src/tally.ts", R = "src/report.ts", TT = "src/tally.test.ts";
const smallPieces = [
  piece(T, "imports", "imports", "changed", 1, [[1, 0]]),
  piece(T, "STEP", "constant", "new", 4, [[1, 0]]),
  piece(T, "tally", "function", "changed", 6, [[3, 1]]),
  piece(R, "report", "function", "changed", 10, [[2, 2]]),
  piece(TT, "counts by the step", "test", "new", 8, [[6, 0]], true),
  piece(TT, "a step of one is as it was", "test", "new", 16, [[5, 0]], true),
];
export const SMALL_FACTS = facts(smallPieces, {
  uses: [use(`${T}#tally`, `${T}#STEP`), use(`${R}#report`, `${T}#tally`), use(`${TT}#counts by the step`, `${T}#tally`)],
  callers: [caller("src/main.ts", "main", [`${R}#report`])],
});
export const SMALL: Walkthrough = kept({
  title: "The tally counts by a step", branch: "by-step", size: "card", facts: SMALL_FACTS, notInStop: [],
  stops: [stop("Counting by a step", smallPieces.flatMap((p) => p.edits.map((e) => e.id)), {
    words: "tally() now adds STEP where it added one, and report() prints the step beside the count.",
    watch: ["Anything that counted on tally() going up by one.", "report() prints `STEP` even when it is 1."],
    say: "The tally goes up by a step you can set, and the report says which.",
    check: { q: "What does tally() add when STEP is 1?", a: "One, as it did before." },
  })],
});

// ---- A larger change: two scenes hold their level, and end at once when there's no room.
const C = "ui/scenes/catapult.tsx", G = "ui/scenes/ghosttrain.tsx", W = "ui/scenes/tower.tsx", CT = "ui/scenes/catapult.test.tsx", S = "ui/scenes/scene.ts", LOCK = "package-lock.json";
const largePieces = [
  piece(C, "CatapultScene", "function", "changed", 40, [[8, 3], [3, 0]]), // its level, then its ending: one edit for each stop
  piece(C, "arm", "function", "new", 90, [[14, 0]]),
  piece(C, "LEVEL", "constant", "new", 12, [[1, 0]]),
  piece(C, "Rig", "type", "changed", 20, [[2, 1]]),
  piece(C, "imports", "imports", "changed", 1, [[1, 1]]),
  piece(G, "GhostTrainScene", "function", "changed", 30, [[6, 2], [3, 0]]),
  piece(W, "TowerScene", "function", "changed", 30, [[3, 0]]),
  piece(W, "oldLevel", "function", "removed", 70, [[0, 9]]),
  piece(CT, "the rig holds its level", "test", "new", 20, [[12, 0]], true),
  piece(CT, "it ends at once with no room", "test", "new", 40, [[9, 0]], true),
  piece(CT, "setup", "code", "changed", 4, [[1, 0]], true),
  piece(LOCK, "package-lock.json", "generated", "changed", 1, []),
];
const e = (id: string, n = 1) => `${id}@${n}`;
export const LARGE_FACTS = facts(largePieces, {
  files: 6,
  uses: [use(`${C}#CatapultScene`, `${C}#arm`), use(`${C}#CatapultScene`, `${C}#LEVEL`), use(`${CT}#the rig holds its level`, `${C}#CatapultScene`), use(`${W}#TowerScene`, `${C}#LEVEL`)],
  callers: [
    caller("ui/scenes/halloween.ts", "HALLOWEEN", [`${C}#CatapultScene`], "constant"),
    caller("ui/scenes/halloween.test.ts", "every scene is listed", [`${G}#GhostTrainScene`], "test", true),
    caller("ui/scenes/Scenes.tsx", "Scenes", [`${G}#GhostTrainScene`]),
    caller("ui/scenes/pick.ts", "pickScene", [`${C}#CatapultScene`, `${W}#TowerScene`]),
  ],
  hubs: [
    hub(S, "depthAt", [`${C}#CatapultScene`, `${G}#GhostTrainScene`, `${C}#arm`]),
    hub(S, "PX", [`${C}#CatapultScene`, `${G}#GhostTrainScene`], "constant"),          // two users: not on a folded map
    hub(S, "Stage", [`${C}#CatapultScene`, `${G}#GhostTrainScene`, `${C}#arm`], "type"), // a type: not on a folded map
  ],
  // The ending is the same three lines in each scene: nothing uses anything, and it's one edit all the same.
  repeats: [repeat(["if (!place) {", "  done();", "}"], [[C, "CatapultScene", 2], [G, "GhostTrainScene", 2], [W, "TowerScene", 1]])],
});
export const LARGE: Walkthrough = kept({
  title: "Rigs hold their level and end at once", branch: "steady-rigs", size: "page", facts: LARGE_FACTS,
  notInStop: [{ file: LOCK, note: "A lock file, rewritten by the install." }],
  stops: [
    stop("Rigs stand on levelled ground", [e(`${C}#CatapultScene`), e(`${C}#arm`), e(`${C}#LEVEL`), e(`${C}#Rig`), e(`${C}#imports`), e(`${G}#GhostTrainScene`), e(`${W}#oldLevel`), e(`${CT}#the rig holds its level`), e(`${CT}#setup`)], {
      words: "CatapultScene() and GhostTrainScene() work their base out from depthAt(), so what lands later doesn't lift them.",
      watch: ["The base leans on depthAt(), which the change didn't touch.", "oldLevel() is gone: nothing may still call it."],
      say: "The rigs remember how high the ground was when they were levelled.",
      check: { q: "What does arm() hang from?", a: "The rig's own level, not the heap's surface." },
    }),
    stop("Over at once when there's no room", [e(`${C}#CatapultScene`, 2), e(`${G}#GhostTrainScene`, 2), e(`${W}#TowerScene`), e(`${CT}#it ends at once with no room`)], {
      words: "Each scene ends on its first frame when there's nowhere to stand, where it used to wait out its whole run.",
      say: "A scene with no room is over at once.",
      check: { q: "How long does TowerScene() run with no place?", a: "One frame." },
    }),
  ],
});

export const status = (w: Walkthrough | undefined, more: Partial<WalkStatus> = {}): WalkStatus => ({
  state: w ? (w.checked ? "done" : "unchecked") : "none", branch: w?.branch ?? "by-step", head: w?.head ?? HEAD, behind: false, ...(w ? { walkthrough: w } : {}), ...more,
});
