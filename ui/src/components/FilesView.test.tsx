// Every change in one window: the changed files by folder on the left, the picked one's diff on the
// right (split, or unified, and the choice is remembered), j and k to step, / to the filter, and
// ticked files committed through the run's Commit dialog.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { changeTree, treeOrder } from "../utils/changetree.ts";
import type { Change } from "./Changes.tsx";
import { FilesPanel } from "./Files.tsx";
import { FilesView } from "./FilesView.tsx";

const WT = { link: "demo", path: "/work/wt", branch: "camp/fix" };
const of = (root: Change["root"], marks: Record<string, string>): Change[] => Object.entries(marks).map(([path, mark]) => ({ root, path, mark }));
const CHANGES = of(WT, { "src/app.ts": "M", "src/deep/list.tsx": "A", "README.md": "M", "old.md": "D", "notes/": "U" });

const DIFFS: Record<string, string> = {
  "src/app.ts": "@@ -1,3 +1,3 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;\n",
  "src/deep/list.tsx": "@@ -0,0 +1,1 @@\n+export const list = [];",
  "README.md": "@@ -1,1 +1,1 @@\n-# Old\n+# New\n",
};
let posts: { url: string; body: Record<string, unknown> }[] = [];
beforeEach(() => {
  posts = [];
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") posts.push({ url, body: JSON.parse(String(init.body ?? "{}")) });
    const path = new URL(url, "http://camp").searchParams.get("path") ?? "";
    if (url.startsWith("/api/tree/diff")) return new Response(JSON.stringify({ diff: DIFFS[path] ?? "", untracked: path.includes("deep") }));
    if (url.startsWith("/api/repo/commit/draft")) return new Response(JSON.stringify({ message: "Fix the app" }));
    if (url.startsWith("/api/repo/commit")) return new Response(JSON.stringify({ ok: true, commit: "abc123 Fix the app" }));
    if (url.startsWith("/api/tree")) return new Response(JSON.stringify({ root: "/work/wt", changed: { "src/app.ts": "M" }, entries: [{ name: "src", dir: true }] }));
    return new Response("{}");
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function open(changes = CHANGES) {
  const onClose = vi.fn(), onMention = vi.fn(), onCommitted = vi.fn();
  const r = render(<FilesView changes={changes} onClose={onClose} onMention={onMention} onCommitted={onCommitted} />);
  return { ...r, onClose, onMention, onCommitted, dialog: screen.getByRole("dialog", { name: "Changes" }) };
}
const fileNames = (d: HTMLElement) => [...d.querySelectorAll(".pc-files__row .pc-files__path")].map((n) => n.textContent);
const shownFile = (d: HTMLElement) => d.querySelector(".pc-diff__head .pc-diff__path")?.textContent;
const key = (d: HTMLElement, k: string) => fireEvent.keyDown(d, { key: k });
// A file's row button, by the name it shows.
// A row's or folder's line counts as drawn: "+2 −1".
const counts = (el: Element) => el.querySelector(".pc-diffcounts")?.textContent?.replace(/\s+/g, "");
const file = (d: HTMLElement, name: string) => [...d.querySelectorAll<HTMLButtonElement>(".pc-files__row")].find((b) => b.querySelector(".pc-files__path")?.textContent === name)!;

test("the tree groups the files by folder, top of the folder first, names in order, and by root when there are several", () => {
  const tree = changeTree([...CHANGES, ...of({ link: "another" }, { "x.ts": "M" })]);
  expect(tree.map((r) => r.root.link)).toEqual(["another", "demo"]);
  expect(tree[1].groups.map((g) => [g.dir, g.files.map((f) => f.path)])).toEqual([
    ["", ["notes/", "old.md", "README.md"]],
    ["src", ["src/app.ts"]],
    ["src/deep", ["src/deep/list.tsx"]],
  ]);
  expect(treeOrder(tree).map((c) => c.path)).toEqual(["x.ts", "notes/", "old.md", "README.md", "src/app.ts", "src/deep/list.tsx"]);
});

test("it lists the files under their folders with what happened and the line counts, and shows the first file's diff old beside new", async () => {
  const { dialog } = open();
  expect(fileNames(dialog)).toEqual(["notes/", "old.md", "README.md", "app.ts", "list.tsx"]);
  const src = within(dialog).getByRole("group", { name: "src" });
  expect(within(src).getByRole("button", { expanded: true }).textContent).toBe("src1");
  expect(dialog.querySelector(".pc-files__letter")?.getAttribute("data-state")).toBe("added"); // a new folder counts as added
  await waitFor(() => expect(counts(file(dialog, "app.ts"))).toBe("+2−1"));
  expect(dialog.querySelector(".fv-meta")?.textContent).toContain("5 files");
  expect(shownFile(dialog)).toBe("notes/");
  expect(dialog.textContent).toContain("A new folder git doesn't know yet");
  // A folder folds away; folded, it sums its files' counts.
  fireEvent.click(within(src).getByRole("button", { expanded: true }));
  expect(fileNames(dialog)).not.toContain("app.ts");
  expect(counts(within(src).getByRole("button", { expanded: false }))).toBe("+2−1");
});

test("picking a file shows what changed in it; a deleted file has nothing to show", async () => {
  const { dialog } = open();
  fireEvent.click(file(dialog, "app.ts"));
  expect(shownFile(dialog)).toBe("src/app.ts");
  const table = await within(dialog).findByRole("table", { name: "Changes in app.ts, old beside new" });
  const cells = (r: Element) => [...r.children].filter((c) => !c.matches(".pc-diff__sign")).map((c) => c.textContent);
  expect([...table.querySelectorAll("tbody tr")].map(cells)).toEqual([
    ["1", "const a = 1;", "1", "const a = 1;"],
    ["2", "const b = 2;", "2", "const b = 3;"],
    ["", "", "3", "const c = 4;"],
  ]);
  expect(file(dialog, "app.ts").getAttribute("aria-current")).toBe("true");
  fireEvent.click(file(dialog, "old.md"));
  expect(dialog.textContent).toContain("This file was deleted.");
});

test("j and k step through the files, opening a folded folder, and the pager says where you are", async () => {
  const { dialog } = open();
  expect(within(dialog).getByText("File 1 of 5")).toBeTruthy();
  key(dialog, "k");
  expect(shownFile(dialog)).toBe("notes/"); // already at the top
  key(dialog, "j"); key(dialog, "j");
  expect(shownFile(dialog)).toBe("README.md");
  fireEvent.click(within(within(dialog).getByRole("group", { name: "src" })).getByRole("button", { expanded: true }));
  key(dialog, "j");
  expect(shownFile(dialog)).toBe("src/app.ts");
  expect(fileNames(dialog)).toContain("app.ts"); // its folder opened again
  expect(within(dialog).getByText("File 4 of 5")).toBeTruthy();
  key(dialog, "k");
  expect(shownFile(dialog)).toBe("README.md");
  fireEvent.click(within(dialog).getByRole("button", { name: "Next file" }));
  expect(shownFile(dialog)).toBe("src/app.ts");
});

test("the filter narrows the list, / goes to it, and typing j there types rather than steps", () => {
  const { dialog } = open();
  const filter = within(dialog).getByRole("searchbox", { name: "Filter the changed files" });
  key(dialog, "/");
  expect(document.activeElement).toBe(filter);
  fireEvent.keyDown(filter, { key: "j" });
  expect(shownFile(dialog)).toBe("notes/");
  fireEvent.change(filter, { target: { value: "SRC ts" } });
  expect(fileNames(dialog)).toEqual(["app.ts", "list.tsx"]);
  expect(shownFile(dialog)).toBe("src/app.ts");
  expect(within(dialog).getByText("File 1 of 2")).toBeTruthy();
  fireEvent.change(filter, { target: { value: "nowhere" } });
  expect(fileNames(dialog)).toEqual([]);
  expect(dialog.textContent).toContain("Nothing matches “nowhere”.");
  fireEvent.change(filter, { target: { value: "" } });
  // The kind buttons narrow to what happened: new counts files git doesn't know yet.
  fireEvent.click(within(dialog).getByRole("button", { name: "New (2)" }));
  expect(fileNames(dialog)).toEqual(["notes/", "list.tsx"]);
  expect(within(dialog).getByRole("button", { name: "New (2)" }).getAttribute("aria-pressed")).toBe("true");
});

test("split is the default; unified is a click away, and the choice is remembered", async () => {
  const first = open();
  fireEvent.click(file(first.dialog, "README.md"));
  await within(first.dialog).findByRole("table", { name: /old beside new/ });
  expect(within(first.dialog).getByRole("button", { name: "Split" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(within(first.dialog).getByRole("button", { name: "Unified" }));
  const table = within(first.dialog).getByRole("table", { name: "Changes in README.md, in one column" });
  expect([...table.querySelectorAll("tbody tr")].map((r) => `${r.querySelector(".pc-diff__code")!.getAttribute("data-kind")}|${r.querySelector(".pc-diff__code")!.textContent}`)).toEqual(["del|# Old", "add|# New"]);
  expect(localStorage.getItem("camp-diff-layout")).toBe("unified");
  first.unmount();
  const again = open();
  expect(within(again.dialog).getByRole("button", { name: "Unified" }).getAttribute("aria-pressed")).toBe("true");
});

test("ticked files go to the Commit dialog: only those when some are left out, the whole worktree when none are", async () => {
  const { dialog, onCommitted } = open();
  const commit = within(dialog).getByRole("button", { name: "Commit 5 files…" });
  fireEvent.click(within(dialog).getByRole("checkbox", { name: "Commit old.md" }));
  fireEvent.click(within(dialog).getByRole("checkbox", { name: "Commit everything in src" }));
  expect(within(dialog).getByRole("checkbox", { name: "Commit every changed file" }) as HTMLInputElement).toHaveProperty("indeterminate", true);
  expect(within(dialog).getByText("3 of 5 files")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Commit 3 files…" }));
  const box = await screen.findByRole("dialog", { name: "Commit to camp/fix" });
  expect(box.textContent).toContain("The 3 files you picked");
  await waitFor(() => expect((within(box).getByRole("textbox") as HTMLTextAreaElement).value).toBe("Fix the app"));
  fireEvent.click(within(box).getByRole("button", { name: /^Commit\b/ }));
  await waitFor(() => expect(onCommitted).toHaveBeenCalled());
  expect(posts.find((p) => p.url === "/api/repo/commit")?.body).toEqual({ link: "demo", path: "/work/wt", message: "Fix the app", paths: ["src/deep/list.tsx", "README.md", "notes/"] });
  // Afterwards every box is ticked again; all of them commits the worktree as the run's Commit button does.
  expect(commit.textContent).toBe("Commit 5 files…");
  fireEvent.click(commit);
  const all = await screen.findByRole("dialog", { name: "Commit to camp/fix" });
  expect(all.textContent).toContain("All 5 changed files");
});

test("your own checkout can't be committed from here, and the button says why", () => {
  const { dialog } = open(of({ link: "demo" }, { "a.ts": "M" }));
  const commit = within(dialog).getByRole("button", { name: "Commit 1 file…" }) as HTMLButtonElement;
  expect(commit.disabled).toBe(true);
  expect(commit.title).toContain("Commit works in a run's worktree");
  fireEvent.click(within(dialog).getByRole("checkbox", { name: "Commit a.ts" }));
  expect(within(dialog).getByRole("button", { name: "Commit …" }).title).toBe("Tick the files to commit.");
});

test("with nothing changed it says so; Esc and the close button close it", () => {
  const { dialog, onClose } = open([]);
  expect(dialog.textContent).toContain("Nothing has changed");
  expect(dialog.textContent).toContain("Every file matches its last commit.");
  expect(within(dialog).queryByRole("region", { name: "Changed files" })).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledTimes(2);
});

test("the button on the Changes rail opens it, and focus goes back to the button when it closes", async () => {
  localStorage.setItem("camp-changes", "closed");
  render(<FilesPanel roots={[WT]} onHide={() => {}} onMention={() => {}} />);
  const button = await screen.findByRole("button", { name: "See every change" });
  button.focus();
  fireEvent.click(button);
  const dialog = await screen.findByRole("dialog", { name: "Changes" }); // fetched when it's opened
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  expect(fileNames(dialog)).toEqual(["app.ts"]);
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Changes" })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(button));
});
