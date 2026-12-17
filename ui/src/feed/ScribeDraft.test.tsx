// The commit and pull request dialogs send the Scribe in, and take its draft when it comes back.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { REPO_CHANGED, RUN_ENDED, type RunEnded } from "../services/bus.service.ts";
import { CommitDialog } from "./CommitDialog.tsx";
import { PrDialog } from "./PrDialog.tsx";
import { WorkspaceBox } from "./Workspaces.tsx";
import { forgetScribeDrafts } from "../stores/scribedrafts.store.ts";

const W = { link: "web", path: "/code/web-camp/MP-544", base: "abc123" };
const calls: { url: string; body?: any }[] = [];
let answer: (url: string, body?: any) => { status?: number; json: unknown } = () => ({ json: {} });
beforeEach(() => {
  calls.length = 0;
  answer = (url) => url === "/api/repo/commit/draft" ? { json: { message: "MP-544: Open button" } }
    : url === "/api/send" ? { json: { ok: true, id: "scribe1", position: 0, attached: 0, thread: "t1" } }
    : url === "/api/repo/pr/draft" ? { json: { title: "MP-544: Open button", body: "## Checks\n- Passed", branch: "mp-544", existing: null } }
    : { json: { ok: true, commit: "abc Fix", url: "https://github.com/o/r/pull/9" } };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    const a = answer(url, body);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); forgetScribeDrafts(); });
const end = (e: RunEnded) => act(() => { window.dispatchEvent(new CustomEvent(RUN_ENDED, { detail: e })); });

test("commit: starts from the camp's line, sends the Scribe into the conversation, and takes its message", async () => {
  const onDone = vi.fn();
  const changed = vi.fn();
  window.addEventListener(REPO_CHANGED, changed);
  render(<CommitDialog w={W} expId="run1" branch="mp-544" changed={2} onClose={() => {}} onDone={onDone} />);
  const box = await screen.findByDisplayValue("MP-544: Open button");
  await waitFor(() => expect(calls.find((c) => c.url === "/api/send")).toBeTruthy());
  const sent = calls.find((c) => c.url === "/api/send")!.body;
  expect(sent).toMatchObject({ replyTo: "run1", aside: true });
  expect(sent.text).toMatch(/^@scribe .*commit-message skill/s);
  expect(sent.text).toContain("MP-544: Open button");
  expect(screen.getByRole("status").textContent).toMatch(/Scribe is writing/);
  end({ id: "someone-else", status: "done", text: "=== commit message ===\nWrong\n=== end ===" });
  expect((box as HTMLTextAreaElement).value).toBe("MP-544: Open button");
  end({ id: "scribe1", status: "done", text: "Read the diff.\n=== commit message ===\nMP-544: Add an Open button to citations\n=== end ===" });
  await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe("MP-544: Add an Open button to citations"));
  expect(screen.getByRole("status").textContent).toMatch(/Written by the Scribe/);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Commit\b/ }));
  await waitFor(() => expect(onDone).toHaveBeenCalledWith("abc Fix"));
  expect(calls.find((c) => c.url === "/api/repo/commit")!.body.message).toBe("MP-544: Add an Open button to citations");
  expect(changed).toHaveBeenCalled();
  window.removeEventListener(REPO_CHANGED, changed);
});

test("commit: what you've typed isn't replaced; the Scribe's draft waits behind a link", async () => {
  render(<CommitDialog w={W} expId="run1" branch="mp-544" changed={1} onClose={() => {}} onDone={() => {}} />);
  const box = await screen.findByDisplayValue("MP-544: Open button") as HTMLTextAreaElement;
  await waitFor(() => expect(calls.some((c) => c.url === "/api/send")).toBe(true));
  fireEvent.change(box, { target: { value: "My own words" } });
  end({ id: "scribe1", status: "done", text: "=== commit message ===\nThe Scribe's words\n=== end ===" });
  const use = await screen.findByRole("button", { name: "Use the Scribe's draft" });
  expect(box.value).toBe("My own words");
  fireEvent.click(use);
  expect(box.value).toBe("The Scribe's words");
});

test("commit: without a run to follow, no Scribe; a reply without a draft says so", async () => {
  const { unmount } = render(<CommitDialog w={W} branch="mp-544" changed={1} onClose={() => {}} onDone={() => {}} />);
  await screen.findByDisplayValue("MP-544: Open button");
  expect(calls.some((c) => c.url === "/api/send")).toBe(false);
  unmount();
  render(<CommitDialog w={W} expId="run1" branch="mp-544" changed={1} onClose={() => {}} onDone={() => {}} />);
  await waitFor(() => expect(calls.some((c) => c.url === "/api/send")).toBe(true));
  end({ id: "scribe1", status: "done", text: "Here you go: fix things" });
  await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/without a draft in the shape asked for/));
});

test("pull request: the Scribe's title and description take the draft's place", async () => {
  render(<PrDialog w={W} expId="run1" onClose={() => {}} onDone={() => {}} />);
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByDisplayValue("MP-544: Open button");
  await waitFor(() => expect(calls.some((c) => c.url === "/api/send")).toBe(true));
  const sent = calls.find((c) => c.url === "/api/send")!.body;
  expect(sent.text).toMatch(/pr-description skill/);
  expect(sent.text).toContain("## Checks");
  end({ id: "scribe1", status: "done", text: "=== title ===\nCitations get an Open button\n=== description ===\nFile citations now open the file.\n=== end ===" });
  await within(dialog).findByDisplayValue("Citations get an Open button");
  expect((within(dialog).getByLabelText("Description") as HTMLTextAreaElement).value).toBe("File citations now open the file.");
});

test("closed and opened again: the Scribe isn't sent twice, its draft is kept, and the button says where it stands", async () => {
  const ws = { link: "web", path: W.path, branch: "mp-544", created: true, changed: 2, commits: 0 };
  render(<WorkspaceBox workspaces={[ws]} task="Work on MP-544" expId="run1" />);
  fireEvent.click(screen.getByRole("button", { name: "Commit…" }));
  await screen.findByDisplayValue("MP-544: Open button");
  await waitFor(() => expect(calls.filter((c) => c.url === "/api/send")).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: /^Commit….*writing$/ })).toBeTruthy();
  end({ id: "scribe1", status: "done", text: "=== commit message ===\nMP-544: Add an Open button to citations\n=== end ===" });
  const again = await screen.findByRole("button", { name: /^Commit….*draft ready$/ });
  fireEvent.click(again);
  await screen.findByDisplayValue("MP-544: Add an Open button to citations");
  await new Promise((r) => setTimeout(r, 20));
  expect(calls.filter((c) => c.url === "/api/send")).toHaveLength(1);
  // Committed: the draft goes with it, and the next open writes a fresh one.
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Commit\b/ }));
  await waitFor(() => expect(calls.some((c) => c.url === "/api/repo/commit")).toBe(true));
  await waitFor(() => expect(screen.queryByText(/draft ready/)).toBeNull());
});

test("pull request: opened again after the Scribe wrote it, its text is shown, not the first draft", async () => {
  const { unmount } = render(<PrDialog w={W} expId="run1" onClose={() => {}} onDone={() => {}} />);
  await waitFor(() => expect(calls.some((c) => c.url === "/api/send")).toBe(true));
  unmount();
  end({ id: "scribe1", status: "done", text: "=== title ===\nCitations get an Open button\n=== description ===\nFile citations now open the file.\n=== end ===" });
  render(<PrDialog w={W} expId="run1" onClose={() => {}} onDone={() => {}} />);
  await screen.findByDisplayValue("Citations get an Open button");
  expect(calls.filter((c) => c.url === "/api/send")).toHaveLength(1);
  expect(screen.getByRole("status").textContent).toMatch(/Written by the Scribe/);
});
