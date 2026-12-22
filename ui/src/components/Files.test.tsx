// The Files flyout: it lists the attached folder, opens folders a level at a time, marks what
// git says changed, opens a file in a viewer, puts references in your message, and leaves
// secrets shut.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { FilesPanel, FilesRail } from "./Files.tsx";
import { loadHighlighter } from "../utils/code.ts";

const gets: string[] = [];
let worktreeGone = false;
// The highlighter is a script of its own, fetched when first wanted; here it's in hand from the start.
beforeAll(async () => { await loadHighlighter(); });
beforeEach(() => {
  gets.length = 0; worktreeGone = false;
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    gets.push(url);
    const q = new URL(url, "http://camp").searchParams;
    const path = q.get("path");
    if (q.get("root") && worktreeGone) return new Response(JSON.stringify({ error: "That isn't a worktree of links/demo." }), { status: 404 });
    if (url.startsWith("/api/tree/diff")) return new Response(JSON.stringify({ diff: "@@ -1,2 +1,2 @@\n # Demo\n-Hi.\n+Hello.\n", untracked: false }));
    if (url.startsWith("/api/tree/file")) return new Response(JSON.stringify({ path, abs: `/work/demo/${path}`, size: 14, text: "# Demo\nHello.\n" }));
    if (path === "") return new Response(JSON.stringify({
      root: "/work/demo", changed: { "src/app.ts": "M", "notes/": "U" },
      entries: [{ name: "notes", dir: true }, { name: "src", dir: true }, { name: ".env", dir: false, size: 20, secret: true }, { name: "README.md", dir: false, size: 14 }],
    }));
    if (path === "src") return new Response(JSON.stringify({ root: "/work/demo", entries: [{ name: "app.ts", dir: false, size: 120 }, { name: "page [id].tsx", dir: false, size: 9 }] }));
    return new Response(JSON.stringify({ root: "/work/demo", entries: [] }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (roots = [{ link: "demo" } as { link: string; path?: string; branch?: string }]) => {
  const onHide = vi.fn(), onMention = vi.fn();
  render(<FilesPanel roots={roots} onHide={onHide} onMention={onMention} />);
  return { onHide, onMention };
};
// The tree itself: the list of changed files under it names some of the same files (Changes.test.tsx).
const tree = () => within(screen.getByRole("tree", { name: "Attached folders" }));
// A row of the tree is a treeitem (it takes the focus and the keys); its drawn row, with the mark and the @, is inside it.
const row = (name: string) => tree().getByText(name).closest("li")!;
const drawn = (name: string) => tree().getByText(name).closest(".pc-tree__row")!;
const focused = (name: string) => waitFor(() => expect(document.activeElement).toBe(row(name)));

test("it lists the attached folder, and opens a folder when you click it", async () => {
  show();
  await tree().findByText("README.md");
  expect(row("demo").getAttribute("aria-expanded")).toBe("true");
  expect(tree().queryByText("app.ts")).toBeNull();
  fireEvent.click(drawn("src"));
  await tree().findByText("app.ts");
  expect(gets).toEqual(["/api/tree?link=demo&path=", "/api/tree?link=demo&path=src"]);
  expect(row("src").getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(drawn("src"));
  expect(tree().queryByText("app.ts")).toBeNull();
});

test("files git reports as changed carry a letter, and the folders around them a dot", async () => {
  show();
  fireEvent.click(await tree().findByText("src"));
  await tree().findByText("app.ts");
  expect(drawn("app.ts").textContent).toContain("M");
  expect(drawn("src").textContent).toContain("•");
  expect(drawn("notes").textContent).toContain("U");
  expect(drawn("README.md").querySelector(".ft-mark")).toBeNull();
});

test("the @ beside a row puts a reference to it in your message", async () => {
  const { onMention } = show();
  fireEvent.click(await tree().findByText("src"));
  await tree().findByText("app.ts");
  fireEvent.click(screen.getByRole("button", { name: "Mention app.ts in your message" }));
  fireEvent.click(screen.getByRole("button", { name: "Mention src in your message" }));
  fireEvent.click(screen.getByRole("button", { name: "Mention demo in your message" }));
  expect(onMention.mock.calls.map((c) => c[0])).toEqual(["links/demo/src/app.ts", "links/demo/src/", "links/demo/"]);
});

test("a file opens in a viewer with its text, and can be mentioned from there", async () => {
  const { onMention } = show();
  fireEvent.click(await tree().findByText("README.md"));
  const dialog = await screen.findByRole("dialog", { name: "links/demo/README.md" });
  // A Markdown file opens laid out to read; its source is a tab away.
  await waitFor(() => expect(dialog.querySelector(".file-page h1")?.textContent).toBe("Demo"));
  expect(dialog.getAttribute("data-side")).toBe("right"); // a sheet from the right, not a box in the middle
  fireEvent.click(screen.getByRole("tab", { name: "Source" }));
  expect((within(dialog).getByRole("textbox", { name: "Edit README.md" }) as HTMLTextAreaElement).value).toBe("# Demo\nHello.\n");
  expect(dialog.textContent).toContain("2 lines");
  expect(dialog.textContent).toContain("Markdown");                       // its language, told from its name
  expect(dialog.querySelector(".pc-editor__colour .hljs-section")?.textContent).toBe("# Demo"); // and coloured as that
  expect([...dialog.querySelectorAll(".pc-editor__gutter span")].map((n) => n.textContent?.trim()).join("\n")).toBe("1\n2\n3"); // the editor numbers the empty last line too
  fireEvent.click(screen.getByRole("button", { name: "Mention in message" }));
  expect(onMention).toHaveBeenCalledWith("links/demo/README.md");
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(tree().getByText("README.md"));
  await screen.findByRole("dialog");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a secret is listed but never opened", async () => {
  show();
  fireEvent.click(await tree().findByText(".env"));
  expect(gets.some((u) => u.startsWith("/api/tree/file"))).toBe(false);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Mention .env in your message" })).toBeNull();
});

const worktree = { link: "demo", path: "/work/demo-camp/fix", branch: "camp/fix" };
const inWorktree = "root=%2Fwork%2Fdemo-camp%2Ffix";

test("a conversation's worktree is shown with its branch; one that can't be read says so, and the folder itself only when you ask", async () => {
  show([worktree]);
  await tree().findByText("README.md");
  expect(gets[0]).toBe(`/api/tree?link=demo&${inWorktree}&path=`);
  expect(row("demo").textContent).toContain("camp/fix");
  cleanup();

  gets.length = 0; worktreeGone = true;
  show([worktree]);
  await tree().findByText("Couldn't read this folder: That isn't a worktree of links/demo.");
  expect(tree().queryByText("Empty")).toBeNull();
  expect(gets).toEqual([`/api/tree?link=demo&${inWorktree}&path=`]);
  expect(row("demo").textContent).toContain("camp/fix");
  fireEvent.click(screen.getByRole("button", { name: "Show demo itself instead" }));
  await tree().findByText("README.md");
  expect(gets.at(-1)).toBe("/api/tree?link=demo&path=");
  expect(row("demo").textContent).not.toContain("camp/fix");
  fireEvent.click(screen.getByRole("button", { name: "Refresh the files" })); // and back to the worktree
  await tree().findByText(/^Couldn't read this folder/);
});

test("when git can't say what changed, the tree says so and keeps the marks it had", async () => {
  const camp = globalThis.fetch;
  let failing = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const r = await camp(url, init);
    if (!failing || !url.startsWith("/api/tree?")) return r;
    const { changed: _, ...rest } = await r.json();
    return new Response(JSON.stringify({ ...rest, unmarked: "no answer" }));
  }));
  show([{ link: "demo" }]);
  await tree().findByText("README.md");
  const marked = row("notes").outerHTML;
  failing = true;
  fireEvent.click(screen.getByRole("button", { name: "Refresh the files" }));
  await tree().findByText("Couldn't check what changed here: no answer");
  expect(row("notes").outerHTML).toBe(marked);
  expect(tree().getByText("README.md")).toBeTruthy();
});

test("one failed read keeps the worktree on show, and Save off until a read works: then it writes there", async () => {
  const camp = globalThis.fetch;
  let down = false;
  const posts: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (down) throw new TypeError("Failed to fetch");
    if (init?.method === "POST") posts.push(url);
    return camp(url, init);
  }));
  show([worktree]);
  fireEvent.click(await tree().findByText("README.md"));
  fireEvent.click(await screen.findByRole("tab", { name: "Source" }));
  fireEvent.change(await screen.findByRole("textbox"), { target: { value: "mine\n" } });
  const save = () => screen.getByRole("button", { name: "Save" });
  expect(save().hasAttribute("disabled")).toBe(false);

  down = true;
  fireEvent.focus(window);
  await tree().findByText("Couldn't read this folder: Failed to fetch");
  expect(row("demo").textContent).toContain("camp/fix");
  expect(tree().getByText("README.md")).toBeTruthy(); // as it was last read
  expect(save().hasAttribute("disabled")).toBe(true);
  fireEvent.click(save());
  expect(posts).toEqual([]);

  down = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(save().hasAttribute("disabled")).toBe(false));
  expect(tree().queryByText(/^Couldn't read/)).toBeNull();
  fireEvent.click(save());
  await waitFor(() => expect(posts).toEqual([`/api/tree/file?link=demo&${inWorktree}&path=README.md`]));
  expect(gets.every((u) => u.includes(inWorktree))).toBe(true);
});

test("a folder that couldn't be read never says it's empty, and an older answer doesn't replace a newer one", async () => {
  const camp = globalThis.fetch;
  let fail: (() => void) | null = null, held = false;
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    if (held) { held = false; return new Promise((_, no) => { fail = () => no(new TypeError("Failed to fetch")); }); }
    return camp(url);
  }));
  show();
  await tree().findByText("README.md");
  held = true;
  fireEvent.focus(window);
  await waitFor(() => expect(fail).toBeTruthy());
  gets.length = 0;
  fireEvent.focus(window);
  await waitFor(() => expect(gets.length).toBe(1));
  await act(async () => { fail!(); });
  expect(tree().queryByText(/^Couldn't read/)).toBeNull();
  expect(tree().getByText("README.md")).toBeTruthy();
  held = true; fail = null;
  fireEvent.click(tree().getByText("notes"));
  await waitFor(() => expect(fail).toBeTruthy());
  await act(async () => { fail!(); });
  await tree().findByText("Couldn't read this folder: Failed to fetch");
  expect(tree().queryByText("Empty")).toBeNull();
});

test("arrow keys walk the tree, refresh reads it again, and it hides", async () => {
  const { onHide } = show();
  await tree().findByText("README.md");
  row("demo").focus();
  fireEvent.keyDown(row("demo"), { key: "ArrowDown" });
  await focused("notes");
  fireEvent.keyDown(row("notes"), { key: "ArrowDown" });
  await focused("src");
  fireEvent.keyDown(row("src"), { key: "ArrowRight" });
  await tree().findByText("app.ts");
  fireEvent.keyDown(row("src"), { key: "ArrowRight" });
  await focused("app.ts");
  fireEvent.keyDown(row("app.ts"), { key: "ArrowLeft" });
  await focused("src");

  const before = gets.length;
  fireEvent.click(screen.getByRole("button", { name: "Refresh the files" }));
  await waitFor(() => expect(gets.slice(before)).toEqual(["/api/tree?link=demo&path=", "/api/tree?link=demo&path=src"]));
  expect(onHide).not.toHaveBeenCalled(); // the rail's own buttons don't close it
  fireEvent.click(screen.getByRole("button", { name: "Hide the files" }));
  expect(onHide).toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Hide the files" }).textContent).toBe("Files");
});

test("the tab on the right edge brings it back", () => {
  const onShow = vi.fn();
  render(<FilesRail onShow={onShow} />);
  fireEvent.click(screen.getByRole("button", { name: "Show files" }));
  expect(onShow).toHaveBeenCalled();
});

test("a file's changes since the last commit are shown old beside new", async () => {
  show();
  fireEvent.click(await tree().findByText("README.md"));
  const dialog = await screen.findByRole("dialog", { name: "links/demo/README.md" });
  await waitFor(() => expect(dialog.querySelector(".file-page")).not.toBeNull());
  fireEvent.click(screen.getByRole("tab", { name: "Changes" }));
  const table = await within(dialog).findByRole("table", { name: "Changes since the last commit, old beside new" });
  const rows = table.querySelectorAll("tbody tr");
  expect(rows.length).toBe(2);
  const cells = [...rows[1].children].map((c) => `${c.className}${c.getAttribute("data-kind") ? `[${c.getAttribute("data-kind")}]` : ""}=${c.textContent}`);
  expect(cells).toEqual(["pc-diff__no=2", "pc-diff__sign[del]=−", "pc-diff__code[del]=Hi.", "pc-diff__no=2", "pc-diff__sign[add]=+", "pc-diff__code[add]=Hello."]);
  expect(gets.at(-1)).toBe("/api/tree/diff?link=demo&path=README.md");
  fireEvent.click(screen.getByRole("tab", { name: "Source" }));
  expect((within(dialog).getByRole("textbox") as HTMLTextAreaElement).value).toBe("# Demo\nHello.\n");
});
