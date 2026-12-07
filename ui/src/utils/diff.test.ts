// A unified diff laid out old beside new, and the small pieces of getting about by keyboard:
// which typed text is a command for the page, and which code in an answer is a file to open.
import { expect, test } from "vitest";
import { parseCommand } from "../services/bus.service.ts";
import { compareTexts, rowCounts, sideBySide, type Cell } from "./diff.ts";
import { pathIn } from "../components/Markdown.tsx";

const show = (diff: string) => sideBySide(diff).map((r) => r.kind === "hunk" ? `~ ${r.label}` : `${r.left ? `${r.left.n}:${r.left.text}` : "·"} | ${r.right ? `${r.right.n}:${r.right.text}` : "·"}`);

test("removed lines sit beside the lines that replaced them", () => {
  const diff = "diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1,4 +1,5 @@\n one\n-two\n-three\n+TWO\n+THREE\n+and a half\n four\n";
  expect(show(diff)).toEqual(["1:one | 1:one", "2:two | 2:TWO", "3:three | 3:THREE", "· | 4:and a half", "4:four | 5:four"]);
  expect(sideBySide(diff).map((r) => r.kind)).toEqual(["same", "changed", "changed", "changed", "same"]);
});

test("lines only taken away, hunks further down the file, and a file that's all new", () => {
  expect(show("@@ -3,3 +3,2 @@ function a() {\n keep\n-gone\n end\n@@ -20,2 +19,2 @@ function b() {\n-x\n+y\n z\n"))
    .toEqual(["3:keep | 3:keep", "4:gone | ·", "5:end | 4:end", "~ function b() {", "20:x | 19:y", "21:z | 20:z"]);
  expect(show("@@ -0,0 +1,2 @@\n+first\n+second")).toEqual(["· | 1:first", "· | 2:second"]);
  expect(show("@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n")).toEqual(["1:a | 1:b"]);
  expect(sideBySide("")).toEqual([]);
});

// Two texts compared, row by row as the split layout draws them, a reworded line's changed words in [ ].
const cell = (c: Cell) => c ? `${c.n}:${c.pieces ? c.pieces.map((x) => x.changed ? `[${x.text}]` : x.text).join("") : c.text}` : "·";
const compare = (before: string, after: string) => compareTexts(before, after).map((r) => `${cell(r.left)} | ${cell(r.right)}`);

test("two texts line by line: what both keep, and each removed line beside the one that rewords it", () => {
  expect(compare("- one\n- two\n- three\n\n- four", "- one\n- two, said shorter\n- four\n- five")).toEqual([
    "1:- one | 1:- one", "2:- two | 2:- two[, said shorter]", "3:- three | ·", "4:- four | 3:- four", "· | 4:- five",
  ]);
  expect(rowCounts(compareTexts("- one\n- two\n- three", "- one\n- two, said shorter"))).toEqual({ add: 1, del: 2 });
  expect(compare("- 2026-01-05 Use British spelling in the docs", "- 2026-01-05 Use British spelling everywhere")).toEqual([
    "1:- 2026-01-05 Use British spelling [in the docs] | 1:- 2026-01-05 Use British spelling [everywhere]",
  ]);
  // Words changed with only a space or a comma between them are one mark.
  expect(compare("- deploy the web app at 9 am, Friday", "- deploy the web app at 10 pm, Monday")).toEqual([
    "1:- deploy the web app at [9 am, Friday] | 1:- deploy the web app at [10 pm, Monday]",
  ]);
  // Lines that share little sit side by side as git's runs do, first against first, nothing marked.
  expect(compare("- a b c d\n- e f g h", "- w x y z")).toEqual(["1:- a b c d | 1:- w x y z", "2:- e f g h | ·"]);
  // A reworded line further down is lined up with the one it rewords; the lines around it keep their order.
  expect(compare("- alpha one\n- the build runs on node 22 here\n- gamma", "- the build runs on node 24 here\n- delta"))
    .toEqual(["1:- alpha one | ·", "2:- the build runs on node [22] here | 1:- the build runs on node [24] here", "3:- gamma | 2:- delta"]);
  // Trailing spaces and blank lines aren't a change; an empty draft takes every line away.
  expect(compare("- a  \n\n- b", "- a\n- b\n")).toEqual(["1:- a | 1:- a", "2:- b | 2:- b"]);
  expect(compare("- a\n- b", "")).toEqual(["1:- a | ·", "2:- b | ·"]);
});

test("a message that starts with one of the page's commands is for the page", () => {
  expect(parseCommand("/new")).toEqual({ name: "new", arg: "" });
  expect(parseCommand("  /good  clear and short ")).toEqual({ name: "good", arg: "clear and short" });
  expect(parseCommand("/find Button")).toEqual({ name: "find", arg: "Button" });
  expect(parseCommand("/usr/local/bin is on my path")).toBeNull(); // not one of ours: it goes to the crew
  expect(parseCommand("/deploy now")).toBeNull();
  expect(parseCommand("see /new")).toBeNull();
});

test("code in an answer that's a file path can be opened, with its line if it names one", () => {
  expect(pathIn("apps/root/custom.d.ts")).toEqual({ path: "apps/root/custom.d.ts" });
  expect(pathIn("links/mi-web-app/src/a.ts:42")).toEqual({ path: "links/mi-web-app/src/a.ts", line: 42 });
  expect(pathIn("./src/app/[id]/page.tsx:7:3")).toEqual({ path: "./src/app/[id]/page.tsx", line: 7 });
  expect(pathIn("/Users/me/site/README.md")).toEqual({ path: "/Users/me/site/README.md" });
  for (const not of ["npm test", "useState", "package.json", "a/b", "https://x.y/z.html", "1/2.5", "git diff --stat", "src/"]) expect(pathIn(not), not).toBeNull();
});
