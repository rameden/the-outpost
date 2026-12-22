// The file viewer flyout: a Markdown file is laid out to read (its source a tab away), other text
// keeps its line numbers, and a file the camp keeps itself (a crew member's output) opens too.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FileViewer, frontMatter } from "./FileViewer.tsx";
import { isMarkdown } from "../utils/filetype.ts";

const gets: string[] = [];
let text = "";
beforeEach(() => {
  gets.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    gets.push(url);
    const path = new URL(url, "http://camp").searchParams.get("path");
    return new Response(JSON.stringify({ path, abs: `/camp/${path}`, size: text.length, text }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const TICKET = `---
summary: Share the whole thread
status: draft
---

# MP-745: Share entire thread

Opens the **Web Link** modal. See \`links/mi-web-app/src/share.ts:12\`.

## Acceptance criteria
- [x] Share sits in the menu
- [ ] It asks for a password

| Field | Default | Note |
| :-- | --: | :-: |
| Require password | on | ask |
| Expiration | 7 days | |
`;

test("a crew member's Markdown output opens laid out to read: headings, a checklist, a table, its front matter apart", async () => {
  text = TICKET;
  const onClose = vi.fn(), onMention = vi.fn();
  render(<FileViewer root={{ link: "@camp" }} rel="agents/scribe/outputs/MP-745-revised.md" onClose={onClose} onMention={onMention} />);
  const fly = await screen.findByRole("dialog", { name: "camp/agents/scribe/outputs/MP-745-revised.md" });
  expect(fly.getAttribute("data-side")).toBe("right"); // a sheet from the right edge, held modal
  expect(fly.getAttribute("aria-modal")).toBe("true");
  await waitFor(() => expect(within(fly).getByRole("heading", { level: 1 }).textContent).toBe("MP-745: Share entire thread"));
  expect(gets[0]).toBe("/api/tree/file?link=%40camp&path=agents%2Fscribe%2Foutputs%2FMP-745-revised.md");
  // Front matter is a small table of its own, not a rule and a run-on line.
  expect([...fly.querySelectorAll(".file-page > dl > dt")].map((d) => `${d.textContent}${d.nextElementSibling!.textContent}`)).toEqual(["summaryShare the whole thread", "statusdraft"]);
  expect(within(fly).getByText("Web Link").tagName).toBe("STRONG");
  const boxes = within(fly).getAllByRole("checkbox") as HTMLInputElement[];
  expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([[true, true], [false, true]]);
  const table = within(fly).getByRole("table");
  expect([...table.querySelectorAll("th")].map((c) => c.textContent)).toEqual(["Field", "Default", "Note"]);
  expect([...table.querySelectorAll("tbody tr")].map((r) => [...r.children].map((c) => c.textContent).join("="))).toEqual(["Require password=on=ask", "Expiration=7 days="]);
  expect((table.querySelectorAll("td")[2] as HTMLElement).style.textAlign).toBe("center");
  expect((table.querySelectorAll("td")[1] as HTMLElement).style.textAlign).toBe("right");
  // A path in the page is still a link to that file.
  expect(within(fly).getByRole("link", { name: "links/mi-web-app/src/share.ts:12" })).toBeTruthy();

  // Read / Source, and no Changes: the camp's own files aren't compared against a commit.
  expect(screen.getAllByRole("tab").map((t) => `${t.textContent}${t.getAttribute("aria-selected") === "true" ? " *" : ""}`)).toEqual(["Read *", "Source"]);
  fireEvent.click(screen.getByRole("tab", { name: "Source" }));
  expect((within(fly).getByRole("textbox") as HTMLTextAreaElement).value).toContain("| Require password | on |");
  expect(fly.querySelector(".file-page")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Mention in message" }));
  expect(onMention).toHaveBeenCalledWith("camp/agents/scribe/outputs/MP-745-revised.md");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalled();
});

test("sent to a line of a Markdown file, it opens on the source at that line; other files have no Read tab", async () => {
  text = "# Notes\none\ntwo\n";
  const { unmount } = render(<FileViewer root={{ link: "demo" }} rel="docs/notes.md" line={2} onClose={() => {}} onMention={() => {}} />);
  const fly = await screen.findByRole("dialog");
  await waitFor(() => expect(fly.querySelector(".pc-editor__mark")).not.toBeNull());
  expect(screen.getAllByRole("tab").map((t) => `${t.textContent}${t.getAttribute("aria-selected") === "true" ? " *" : ""}`)).toEqual(["Read", "Source *", "Changes"]);
  unmount();
  text = "export const a = 1;\n";
  render(<FileViewer root={{ link: "demo" }} rel="src/a.ts" onClose={() => {}} onMention={() => {}} />);
  await waitFor(() => expect(screen.getByRole("dialog").querySelector(".pc-editor__text")).not.toBeNull());
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["File", "Changes"]);
});

test("a video plays in the viewer, whatever its size, from the camp's own address for it", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ path: "outpost-promo.mp4", abs: "/camp/outpost-promo.mp4", size: 3_250_000, video: true }))));
  render(<FileViewer root={{ link: "@camp" }} rel="camp/agents/artificer/outputs/outpost-promo/outpost-promo.mp4" onClose={() => {}} onMention={() => {}} />);
  const fly = await screen.findByRole("dialog");
  await waitFor(() => expect(fly.querySelector("video")).not.toBeNull());
  const video = fly.querySelector("video")!;
  expect(video.getAttribute("src")).toMatch(/^\/api\/tree\/video\?link=%40camp&path=camp%2Fagents%2Fartificer%2Foutputs%2Foutpost-promo%2Foutpost-promo\.mp4&t=/);
  expect(video.hasAttribute("controls")).toBe(true);
  expect(screen.queryAllByRole("tab")).toEqual([]);
  expect(fly.textContent).not.toContain("too large");
});

test("what counts as Markdown, and how front matter is told from the page", () => {
  expect(["a.md", "B.MD", "c.markdown", "d.mdx", "e.txt", "md"].map(isMarkdown)).toEqual([true, true, true, true, false, false]);
  expect(frontMatter("# No front matter\n---\nnot: meta\n")).toEqual({ meta: [], body: "# No front matter\n---\nnot: meta\n" });
  expect(frontMatter('---\ntitle: "Quoted"\nempty:\n  nested: skipped\n---\nBody')).toEqual({ meta: [["title", "Quoted"]], body: "Body" });
});

test("the page around it redrawing (a new onClose each time) doesn't read the file again; Escape uses the latest one", async () => {
  text = "export const a = 1;\n";
  const viewer = (onClose = () => {}) => <FileViewer root={{ link: "demo" }} rel="src/a.ts" onClose={onClose} onMention={() => {}} />;
  const { rerender } = render(viewer());
  await waitFor(() => expect(screen.getByRole("dialog").querySelector(".pc-editor__text")).not.toBeNull());
  expect(gets.length).toBe(1);
  for (let i = 0; i < 5; i++) rerender(viewer());
  expect(gets.length).toBe(1);
  const onClose = vi.fn();
  rerender(viewer(onClose));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(gets.length).toBe(1);
});

// A camp that keeps one file and takes saves of it: what was sent, and what it answers.
function campWith(first: string, answer: (sent: { text: string; was?: string; over?: boolean }) => Response | null = () => null) {
  const disk = { text: first, version: "v1" };
  const posts: { text: string; was?: string; over?: boolean }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const about = { path: "src/app.ts", abs: "/repo/src/app.ts" };
    if (init?.method === "POST") {
      const sent = JSON.parse(String(init.body));
      posts.push(sent);
      const other = answer(sent);
      if (other) return other;
      disk.text = sent.text; disk.version = `v${posts.length + 1}`;
    }
    return new Response(JSON.stringify({ ...about, size: disk.text.length, ...disk }));
  }));
  return { disk, posts };
}
const typeIn = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });

test("a file in a linked folder is edited where it's shown: Save and ⌘S write it, Revert puts it back", async () => {
  const { posts } = campWith("const a = 1;\n");
  const onSaved = vi.fn();
  render(<FileViewer root={{ link: "demo" }} rel="src/app.ts" onClose={() => {}} onMention={() => {}} onSaved={onSaved} />);
  const box = await screen.findByRole("textbox", { name: "Edit src/app.ts" }) as HTMLTextAreaElement;
  expect(box.value).toBe("const a = 1;\n");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

  typeIn(box, "const a = 2;\n");
  expect(screen.getByRole("img", { name: "Unsaved changes" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Revert" }));
  expect(box.value).toBe("const a = 1;\n");
  expect(screen.queryByRole("img", { name: "Unsaved changes" })).toBeNull();

  typeIn(box, "const a = 2;\n");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(posts).toEqual([{ text: "const a = 2;\n", was: "v1", over: false }]);
  expect(onSaved).toHaveBeenCalledTimes(1);

  // The next save names the version the last one left.
  typeIn(box, "const a = 3;\n");
  fireEvent.keyDown(box, { key: "s", metaKey: true });
  await waitFor(() => expect(posts.length).toBe(2));
  expect(posts[1]).toEqual({ text: "const a = 3;\n", was: "v2", over: false });
});

test("a file with Windows line endings keeps them when it's saved", async () => {
  const { posts } = campWith("one\r\ntwo\r\n");
  render(<FileViewer root={{ link: "demo" }} rel="src/app.ts" onClose={() => {}} onMention={() => {}} />);
  const box = await screen.findByRole("textbox") as HTMLTextAreaElement;
  expect(box.value).toBe("one\ntwo\n");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  typeIn(box, "one\ntwo\nthree\n");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(posts.length).toBe(1));
  expect(posts[0].text).toBe("one\r\ntwo\r\nthree\r\n");
});

test("a file that changed on disk isn't written over: load it as it is, or save over it", async () => {
  const theirs = { path: "src/app.ts", abs: "/repo/src/app.ts", size: 7, text: "theirs\n", version: "v9" };
  const { posts } = campWith("mine\n", (sent) => (sent.over ? null : new Response(JSON.stringify({ error: "This file changed on disk since you opened it.", now: theirs }), { status: 409 })));
  render(<FileViewer root={{ link: "demo" }} rel="src/app.ts" onClose={() => {}} onMention={() => {}} />);
  const box = await screen.findByRole("textbox") as HTMLTextAreaElement;
  typeIn(box, "mine, edited\n");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toContain("changed on disk");
  expect(box.value).toBe("mine, edited\n");

  fireEvent.click(screen.getByRole("button", { name: "Save mine over it" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(posts[1]).toEqual({ text: "mine, edited\n", was: "v1", over: true });

  typeIn(box, "again\n");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  fireEvent.click(await screen.findByRole("button", { name: "Load it as it is now" }));
  expect(box.value).toBe("theirs\n");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test("closing with changes unsaved asks first: keep editing, discard, or save and go", async () => {
  const { posts } = campWith("a\n");
  const onClose = vi.fn(), onMention = vi.fn();
  render(<FileViewer root={{ link: "demo" }} rel="src/app.ts" onClose={onClose} onMention={onMention} />);
  const box = await screen.findByRole("textbox") as HTMLTextAreaElement;
  const answer = (name: string) => fireEvent.click(within(screen.getByRole("dialog", { name: /Unsaved changes/ })).getByRole("button", { name }));
  typeIn(box, "b\n");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  answer("Keep editing");
  expect(box.value).toBe("b\n");

  fireEvent.click(screen.getByRole("button", { name: "Mention in message" }));
  expect(onMention).not.toHaveBeenCalled();
  answer("Save");
  await waitFor(() => expect(onMention).toHaveBeenCalledWith("links/demo/src/app.ts"));
  expect(posts.map((p) => p.text)).toEqual(["b\n"]);

  typeIn(box, "c\n");
  fireEvent.click(screen.getByRole("button", { name: "Close the file" }));
  answer("Discard them");
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(posts.length).toBe(1);
});

test("text typed while the question's Save is being written keeps the question up", async () => {
  const { posts } = campWith("a\n");
  const onClose = vi.fn();
  render(<FileViewer root={{ link: "demo" }} rel="src/app.ts" onClose={onClose} onMention={() => {}} />);
  const box = await screen.findByRole("textbox") as HTMLTextAreaElement;
  typeIn(box, "b\n");
  fireEvent.keyDown(document, { key: "Escape" });
  const asked = screen.getByRole("dialog", { name: /Unsaved changes/ });
  fireEvent.click(within(asked).getByRole("button", { name: "Save" }));
  typeIn(box, "c\n");
  await waitFor(() => expect(within(asked).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false));
  expect(posts.map((p) => p.text)).toEqual(["b\n"]);
  expect(onClose).not.toHaveBeenCalled();
  expect(box.value).toBe("c\n");
});

test("a save that fails from the question keeps the file open, with the edit and why", async () => {
  campWith("a\n", () => new Response(JSON.stringify({ error: "The disk is full." }), { status: 500 }));
  const onClose = vi.fn();
  render(<FileViewer root={{ link: "demo" }} rel="src/app.ts" onClose={onClose} onMention={() => {}} />);
  const box = await screen.findByRole("textbox") as HTMLTextAreaElement;
  typeIn(box, "b\n");
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(within(screen.getByRole("dialog", { name: /Unsaved changes/ })).getByRole("button", { name: "Save" }));
  await screen.findByText("The disk is full.");
  expect(screen.queryByRole("dialog", { name: /Unsaved changes/ })).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(box.value).toBe("b\n");
});

test("while the file's folder can't be read, nothing is saved: not by Save, ⌘S or the question", async () => {
  const { posts } = campWith("a\n");
  const again = vi.fn();
  const at = (unread?: string) => <FileViewer root={{ link: "demo", path: "/wt" }} rel="src/app.ts" unread={unread} onReadAgain={again} onClose={() => {}} onMention={() => {}} />;
  const { rerender } = render(at());
  const box = await screen.findByRole("textbox") as HTMLTextAreaElement;
  typeIn(box, "b\n");
  rerender(at("Failed to fetch"));
  expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  fireEvent.keyDown(box, { key: "s", metaKey: true });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(again).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document, { key: "Escape" });
  const asked = within(screen.getByRole("dialog", { name: /Unsaved changes/ }));
  expect(asked.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(asked.getByRole("button", { name: "Keep editing" }));
  expect(posts).toEqual([]);
  rerender(at());
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(posts.map((p) => p.text)).toEqual(["b\n"]));
});

test("a file, or its changes, that couldn't be read says so, and is read again when you ask", async () => {
  let down = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (down) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(url.startsWith("/api/tree/diff") ? { diff: "", untracked: false } : { path: "a.ts", abs: "/r/a.ts", size: 2, text: "a\n", version: "v1" }));
  }));
  render(<FileViewer root={{ link: "demo" }} rel="a.ts" onClose={() => {}} onMention={() => {}} />);
  await screen.findByText(/^Couldn't read this file/);
  down = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  const box = await screen.findByRole("textbox") as HTMLTextAreaElement;
  typeIn(box, "b\n");
  down = true;
  fireEvent.click(screen.getByRole("tab", { name: "Changes" }));
  await screen.findByText(/^Couldn't read what's changed/);
  expect(screen.queryByText(/Nothing has changed/)).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "File" }));
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("b\n"); // the edit is still there
  down = false;
  fireEvent.click(screen.getByRole("tab", { name: "Changes" }));
  await screen.findByText(/Nothing has changed/);
});

test("the camp's own files are read, not edited", async () => {
  text = "plain\n";
  render(<FileViewer root={{ link: "@camp" }} rel="agents/scribe/outputs/notes.txt" onClose={() => {}} onMention={() => {}} />);
  const fly = await screen.findByRole("dialog");
  // Read only: the text is in a box that takes no typing, labelled with the file, not "Edit …".
  const box = await within(fly).findByRole("textbox", { name: "agents/scribe/outputs/notes.txt" }) as HTMLTextAreaElement;
  expect(box.value).toBe("plain\n");
  expect(box.readOnly).toBe(true);
  expect(screen.queryByRole("textbox", { name: /^Edit / })).toBeNull();
});

test("in a browser that isn't on the camp's own machine, a file is read and not edited", async () => {
  campWith("const a = 1;\n");
  render(<FileViewer root={{ link: "demo" }} rel="src/app.ts" away onClose={() => {}} onMention={() => {}} />);
  const fly = await screen.findByRole("dialog");
  const box = await within(fly).findByRole("textbox", { name: "src/app.ts" }) as HTMLTextAreaElement;
  expect(box.value).toBe("const a = 1;\n");
  expect(box.readOnly).toBe(true);
  expect(screen.queryByRole("textbox", { name: /^Edit / })).toBeNull();
  expect(fly.textContent).toContain("Files are edited on the camp's own machine.");
});

test("an HTML file opens as its page, in a sandboxed frame let in by a name and not the key; its source a tab away", async () => {
  const posts: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/preview")) { posts.push([url, JSON.parse(String(init?.body))]); return new Response(JSON.stringify({ page: "/api/preview/abc123/docs/index.html" })); }
    const path = new URL(url, "http://camp").searchParams.get("path");
    return new Response(JSON.stringify({ path, abs: `/camp/${path}`, size: 20, text: "<h1>Hi</h1>\n", version: "v1" }));
  }));
  render(<FileViewer root={{ link: "site" }} rel="docs/index.html" onClose={() => {}} onMention={() => {}} />);
  const frame = await screen.findByTitle("index.html, as a page");
  expect(frame.tagName).toBe("IFRAME");
  expect(frame.getAttribute("src")).toBe("/api/preview/abc123/docs/index.html");
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(posts).toEqual([["/api/preview?link=site&path=docs%2Findex.html", { text: "<h1>Hi</h1>\n" }]]);
  expect(screen.getByRole("tab", { name: "Preview" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.click(screen.getByRole("tab", { name: "Source" }));
  await waitFor(() => expect(screen.queryByTitle("index.html, as a page")).toBeNull());
});

test("an SVG opens as its picture, drawn from its text", async () => {
  text = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>`;
  render(<FileViewer root={{ link: "site" }} rel="art/mark.svg" onClose={() => {}} onMention={() => {}} />);
  const img = await screen.findByRole("img", { name: "mark.svg" });
  expect(img.getAttribute("src")).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`);
  expect(screen.getByRole("tab", { name: "Preview" }).getAttribute("aria-selected")).toBe("true");
});

test("sent to a line of an HTML file, it opens at the source", async () => {
  text = "<p>one</p>\n<p>two</p>\n";
  render(<FileViewer root={{ link: "site" }} rel="index.html" line={2} onClose={() => {}} onMention={() => {}} />);
  await waitFor(() => expect(screen.getByRole("tab", { name: "Source" }).getAttribute("aria-selected")).toBe("true"));
});

test("a PDF opens in the browser's own viewer", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = new URL(url, "http://camp").searchParams.get("path");
    return new Response(JSON.stringify({ path, abs: `/camp/${path}`, size: 900, pdf: true }));
  }));
  render(<FileViewer root={{ link: "site" }} rel="papers/spec.pdf" onClose={() => {}} onMention={() => {}} />);
  const frame = await screen.findByTitle("spec.pdf");
  expect(frame.getAttribute("src")).toMatch(/^\/api\/tree\/pdf\?link=site&path=papers%2Fspec\.pdf&t=/);
  expect(screen.queryByRole("tab")).toBeNull();
});
