// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { setCrewColors } from "../format.ts";
import { conversationMarkdown, exportConversation, markdownName } from "./exportMarkdown.ts";
import type { ExpNode, FeedNode } from "./reducer.ts";

const run = (more: Partial<ExpNode>): ExpNode => ({ kind: "exp", id: "e", expId: "run1", task: "", source: "user", followUp: false, thread: "run1",
  attachments: [], time: "2026-11-20T10:00:00.000Z", nodes: [], end: { status: "done", seconds: 4, changed: 0, workspaces: [] }, ...more });

afterEach(() => vi.unstubAllGlobals());

test("a small conversation: title, date, each request and the answer shown, code fences intact, tool chatter left out", () => {
  // A pack that renames the crew: the file uses the names the page shows.
  setCrewColors([{ id: "quartermaster", name: "Captain", emoji: "🧭", role: "Plans" }, { id: "scout", name: "Pathfinder", emoji: "🔭", role: "Researches" }]);
  const nodes: FeedNode[] = [
    run({ expId: "run1", task: "How do I start the page?", attachments: [{ kind: "file", name: "notes.md" }, { kind: "image", name: "shot.png", image: true }],
      nodes: [
        { kind: "plan", id: "p", steps: [{ n: 1, text: "Look in package.json", quests: [] }] },
        { kind: "tool", id: "t", who: "Scout", tool: "read_file", input: "package.json" },
        { kind: "quest", id: "q", who: "Scout", emoji: "🔭", status: "done", nodes: [{ kind: "msg", id: "qm", who: "Scout", emoji: "🔭", text: "Found it in scripts.", streaming: false }] },
        { kind: "msg", id: "m0", who: "Quartermaster", emoji: "🎒", text: "Let me look.", streaming: false },
        { kind: "msg", id: "m1", who: "Quartermaster", emoji: "🎒", text: "Run this:\n\n```bash\nnpm run ui\n```\n\nThen open the page.", streaming: false },
      ] }),
    run({ expId: "run2", task: "And the tests?", nodes: [{ kind: "msg", id: "m2", who: "Scout", emoji: "🔭", text: "```sh\nnpm test", streaming: false }] }),
    run({ expId: "run3", task: "One more", end: { status: "out_of_turns", seconds: 9, changed: 0, workspaces: [] } }),
  ];
  const md = conversationMarkdown("Starting the page", "2026-11-20T10:00:00.000Z", nodes);
  const date = new Date("2026-11-20T10:00:00.000Z").toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  expect(md).toBe([
    "# Starting the page", "", date, "",
    "## You", "", "How do I start the page?", "", "Attached: notes.md, shot.png", "",
    "## Captain", "", "Run this:", "", "```bash", "npm run ui", "```", "", "Then open the page.", "",
    "## You", "", "And the tests?", "",
    "## Pathfinder", "", "```sh", "npm test", "```", "", // a block left open is closed
    "## You", "", "One more", "",
    "_No answer: it ended as out of turns._", "",
  ].join("\n"));
  expect(md).not.toContain("Look in package.json");
  expect(md).not.toContain("read_file");
  expect(md).not.toContain("Found it in scripts.");
  expect(md).not.toContain("Let me look.");
});

test("the file is named after the title, without characters a file name can't carry", () => {
  expect(markdownName("Fix: the nav / header?")).toBe("Fix the nav header.md");
  expect(markdownName("   ")).toBe("Conversation.md");
});

test("exporting reads the conversation's record and saves it as <title>.md", async () => {
  const events = [
    { type: "expedition_start", seq: 1, id: "run1", task: "Hello there", source: "user", thread: "run1", time: "2026-11-20T10:00:00.000Z" },
    { type: "tool", seq: 2, expeditionId: "run1", who: "Quartermaster", tool: "read_file", input: "a.ts", time: "2026-11-20T10:00:01.000Z" },
    { type: "text", seq: 3, expeditionId: "run1", who: "Quartermaster", emoji: "🎒", text: "Hi.", time: "2026-11-20T10:00:02.000Z" },
  ];
  const fetch = vi.fn(async () => new Response(JSON.stringify({ events })));
  vi.stubGlobal("fetch", fetch);
  let saved: Blob | null = null;
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => { saved = b; return "blob:x"; }, revokeObjectURL: () => {} }));
  const names: string[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  await exportConversation({ id: "run1", title: "Greeting", created: "2026-11-20T10:00:00.000Z" });
  expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe("/api/conversation?id=run1");
  expect(names).toEqual(["Greeting.md"]);
  const text = await saved!.text();
  expect(text.startsWith("# Greeting\n")).toBe(true);
  expect(text).toMatch(/## You\n\nHello there\n\n## \S+\n\nHi\.\n$/);
  expect(text).not.toContain("read_file");
  click.mockRestore();
});
