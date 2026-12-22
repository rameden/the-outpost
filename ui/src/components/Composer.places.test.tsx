// What the message box keeps for where you are, and what an answer that comes late may touch: where a
// new conversation works survives a list of folders that couldn't be read, what's attached stays in the
// conversation it was attached in, and a send that lands after you've moved on leaves the page alone.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import { REPO_CHANGED, RUN_ENDED } from "../services/bus.service.ts";
import type { CampState } from "../types/camp.ts";
import { LONG_PASTE } from "../utils/longpaste.ts";
import { Composer, type ComposerHandle } from "./Composer.tsx";

type Body = Record<string, unknown> & { text: string; attachments?: { path: string }[]; workspaces?: unknown };
const REPO = { link: "web", branch: "main", access: "write", worktrees: [{ path: "/w/web-camp/w1", branch: "fix" }], branches: ["main", "fix"] };
const J = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
const sends: (Body & { url: string; key: string })[] = [];
let landing: { ok: (r: Response) => void; fail: (e: unknown) => void }[] = [], uploads: typeof landing = [];
const heads: string[] = []; // the upload folder each file asked for
let reads = 0, repos: () => Promise<Response> = () => Promise.resolve(J({ repos: [REPO] }));
const good = () => Promise.resolve(J({ repos: [REPO] })), down = () => Promise.reject(new TypeError("Failed to fetch"));
const later = (list: typeof landing) => new Promise<Response>((ok, fail) => { list.push({ ok, fail }); });

beforeEach(() => {
  sends.length = 0; heads.length = 0; landing = []; uploads = []; reads = 0; repos = good; localStorage.clear();
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url === "/api/send" || url === "/api/steer") { sends.push({ url, ...JSON.parse(String(init?.body)), key: (init?.headers as Record<string, string>)["x-idempotency-key"] }); return later(landing); }
    if (url === "/api/repos") { reads++; return repos(); }
    if (url.startsWith("/api/upload")) heads.push((init?.headers as Record<string, string>)["x-upload-batch"] ?? "none");
    if (url.startsWith("/api/upload") || url.startsWith("/api/jira") || url.startsWith("/api/attach")) return later(uploads);
    return Promise.resolve(J({ live: true, models: [], files: [], resources: [], prompts: [] }));
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const state = (links = [{ name: "web", path: "/w/web", access: "write" }]) => ({ characters: [], links, running: [], queued: [], parallel: 3, pausedUntil: null, runtime: "api", providers: [],
  history: { projects: [{ id: "general", name: "General" }, { id: "p1", name: "P1", links: ["web"] }], conversations: [] } }) as unknown as CampState;
type Place = { projectPick?: { current?: string; onPick: (id?: string) => void; onDefault: () => void }; S?: CampState; context?: Record<string, unknown>; draftKey?: string; hidden?: boolean };
const A: Place = { context: { replyTo: "runA" }, draftKey: "c:A" }, B: Place = { context: { replyTo: "runB" }, draftKey: "c:B" };
const NEW: Place = { context: { project: "p1", folders: ["web"] }, draftKey: "p:p1" };
const settle = (ms = 30) => act(() => new Promise((r) => setTimeout(r, ms)));
async function setup(at: Place) {
  const ref = createRef<ComposerHandle>(), store = createFeedStore(), onSent = vi.fn();
  let cur: Place = { S: state(), ...at };
  const el = () => <Composer ref={ref} store={store} refresh={() => {}} patch={() => {}} onSent={onSent} S={cur.S!} context={cur.context as never} draftKey={cur.draftKey} hidden={cur.hidden} projectPick={cur.projectPick} />;
  const view = render(el());
  const go = async (p: Place) => { cur = { ...cur, hidden: false, ...p }; view.rerender(el()); await settle(); };
  await settle();
  return {
    ref, store, onSent, go, box: view.container,
    write: (t: string) => act(() => ref.current!.setText(t)),
    attach: (name: string) => act(() => ref.current!.attachUploaded({ name, path: `camp/uploads/b/${name}` } as never)),
    submit: async () => { fireEvent.submit(view.container.querySelector("form.composer-form")!); await settle(); },
    paste: async (files: File[]) => { fireEvent.paste(screen.getByRole("textbox"), { clipboardData: { files, getData: () => "" } }); await settle(); },
    has: (t: string) => view.container.textContent!.includes(t),
  };
}
const land = async (n = 0, o: object = { ok: true, id: "r1", position: 0, attached: 0, thread: "A" }) => { await act(async () => landing[n].ok(J(o))); await settle(); };
const where = () => screen.getByRole("button", { name: /^Where to work in web/ }).getAttribute("aria-label");
async function pick(name: string | RegExp, existing = false) {
  if (!screen.queryByRole("radio", { name: "Branch" })) { fireEvent.click(screen.getByRole("button", { name: /^Where to work in web/ })); await settle(); }
  if (existing) { fireEvent.click(screen.getByRole("button", { name: /^Pick or make a worktree of web/ })); await settle(); }
  fireEvent.click(screen.getByRole(existing ? "menuitemradio" : "radio", { name })); await settle();
}
const again = async () => { window.dispatchEvent(new Event("focus")); await settle(350); }; // the folders are read again

// ---------- Where it works ----------
test("a worktree picked for the next request is still picked after the folders couldn't be read, and it's what's sent", async () => {
  const c = await setup(NEW);
  await pick("Worktree");
  const picked = where();
  expect(picked).toContain("new branch");
  repos = down; await c.go({ S: state() }); await again();
  expect(where()).toBe(picked);
  expect(c.has("couldn't be read just now. What you chose is kept.")).toBe(true);
  await c.go({ S: state() });
  repos = good; await again();
  expect(where()).toBe(picked);
  expect(c.has("couldn't be read")).toBe(false);
  c.write("change it"); await c.submit();
  expect(sends[0].workspaces).toEqual({ web: { mode: "new" } });
});

test("with no list of folders at all it isn't sent, and says why; Try again reads them and it goes", async () => {
  repos = down;
  const c = await setup(NEW);
  c.write("change it"); await c.submit();
  expect(sends).toEqual([]);
  expect(c.has("Not sent: the list of your folders couldn't be read, so there's no telling where this would run.")).toBe(true);
  expect(localStorage.getItem("camp-draft:p:p1")).toBe("change it");
  repos = good;
  fireEvent.click(screen.getByRole("button", { name: "Try again" })); await settle();
  expect(c.has("Not sent")).toBe(false);
  await c.submit();
  expect(sends).toHaveLength(1);
});

test("a send before the folders have been read waits for them", async () => {
  let answer: (r: Response) => void = () => {};
  repos = () => new Promise((r) => { answer = r; });
  const c = await setup(NEW);
  c.write("change it"); await c.submit();
  expect([sends.length, c.has("Not sent: still reading your folders")]).toEqual([0, true]);
  await act(async () => answer(J({ repos: [REPO] }))); await settle();
  expect(c.has("Not sent")).toBe(false);
});

test("a picked worktree that's gone stops the send rather than turning into your checkout", async () => {
  const c = await setup(NEW);
  await pick(/^fix/, true);
  repos = () => Promise.resolve(J({ repos: [{ ...REPO, worktrees: [] }] })); await again();
  expect(where()).toContain("worktree gone");
  c.write("change it"); await c.submit();
  expect([sends.length, c.has("the worktree picked for web isn't there any more")]).toEqual([0, true]);
});

test("a project that starts in a new worktree still does after a failed read, and your checkout is there to be picked", async () => {
  const fresh: Place = { ...NEW, context: { ...NEW.context, newWorktree: true } };
  const c = await setup(fresh);
  repos = down; await again();
  c.write("one"); await c.submit();
  expect(sends[0].workspaces).toEqual({ web: { mode: "new" } });
  await land();
  repos = good; await again();
  await pick("Branch");
  expect(where()).toContain("main");
  c.write("two"); await c.submit();
  expect(sends[1].workspaces).toEqual({ web: { mode: "existing", path: "/w/web" } });
});

test("a follow-up goes whether or not the folders could be read", async () => {
  repos = down;
  const c = await setup({ ...A, context: { replyTo: "runA", folders: ["web"] } });
  c.write("and then"); await c.submit();
  expect(sends).toHaveLength(1);
});

test("the folders are read when something changes them, not each time the page's state is", async () => {
  const c = await setup(NEW);
  expect(reads).toBe(1);
  for (let i = 0; i < 5; i++) await c.go({ S: state() });
  expect(reads).toBe(1);
  await c.go({ S: state([{ name: "web", path: "/w/web2", access: "write" }]) }); // pointed elsewhere
  expect(reads).toBe(2);
  for (const name of [REPO_CHANGED, RUN_ENDED]) window.dispatchEvent(new CustomEvent(name, { detail: {} })); // together, they're one read
  await settle(350);
  expect(reads).toBe(3);
});

// ---------- What's attached ----------
test("what's attached stays in its conversation: not sent from another, and there when you're back", async () => {
  const c = await setup(A);
  c.attach("secrets.csv"); c.write("about A");
  await c.go(B);
  expect(c.has("secrets.csv")).toBe(false);
  c.write("hello B"); await c.submit();
  expect(sends[0].attachments ?? []).toEqual([]);
  await land();
  await c.go({ hidden: true, draftKey: "tickets", context: undefined }); // a page with no message box in between
  await c.go(A);
  expect(c.has("secrets.csv")).toBe(true);
  await c.submit();
  expect(sends[1]).toMatchObject({ text: "about A", replyTo: "runA", attachments: [{ path: "camp/uploads/b/secrets.csv" }] });
});

test("an upload that finishes, or fails, after you've left is for the conversation it was pasted into", async () => {
  const c = await setup(A);
  await c.paste([new File(["a"], "one.txt"), new File(["b"], "two.txt")]);
  expect([c.has("one.txt"), c.has("two.txt")]).toEqual([true, true]);
  await c.go(B);
  await act(async () => uploads[0].ok(J({ path: "camp/uploads/b1/one.txt", name: "one.txt", batch: "b1" }))); await settle();
  await act(async () => uploads[1].fail(new Error("disk full"))); await settle();
  expect([c.has("one.txt"), c.has("two.txt"), c.has("disk full")]).toEqual([false, false, false]);
  await c.go(A);
  expect([c.has("one.txt"), c.has("two.txt"), c.has("disk full")]).toEqual([true, true, true]);
});

test("a ticket attached on the way to another page goes with that page's message", async () => {
  const c = await setup(A);
  act(() => c.ref.current!.attachJira({ key: "WEB-1", summary: "Broken" }, "jira", "new:"));
  await settle();
  expect(c.has("WEB-1")).toBe(false);
  await c.go({ context: undefined, draftKey: "new:" });
  expect(c.has("WEB-1")).toBe(true);
});

test("a long paste that couldn't be saved as a file after you've left goes back into the message it was pasted in", async () => {
  const c = await setup(A), long = "x".repeat(LONG_PASTE + 1);
  c.write("see: ");
  fireEvent.paste(screen.getByRole("textbox"), { clipboardData: { files: [], getData: () => long } }); await settle();
  await c.go(B);
  c.write("for B");
  await act(async () => uploads[0].fail(new Error("disk full"))); await settle();
  expect(localStorage.getItem("camp-draft:c:B")).toBe("for B");
  expect(localStorage.getItem("camp-draft:c:A")).toBe(`see: ${long}`);
});

test("picking a project for a new message takes the message there, unless one is begun there already", async () => {
  const onPick = vi.fn(), start: Place = { context: undefined, draftKey: "new:", projectPick: { onPick, onDefault: () => {} } };
  const c = await setup(start);
  const choose = async () => { fireEvent.click(screen.getByRole("button", { name: /^Project for this conversation/ })); fireEvent.click(await screen.findByRole("menuitemradio", { name: "P1" })); await settle(); };
  c.attach("plan.csv"); c.write("build it");
  await choose();
  expect(onPick).toHaveBeenCalledWith("p1");
  await c.go({ ...NEW, draftKey: "new:p1" });
  expect([c.has("plan.csv"), localStorage.getItem("camp-draft:new:p1"), localStorage.getItem("camp-draft:new:")]).toEqual([true, "build it", null]);
  await c.go(start);
  expect(c.has("plan.csv")).toBe(false);
  c.attach("other.csv"); c.write("something else");
  await choose();
  expect([localStorage.getItem("camp-draft:new:p1"), localStorage.getItem("camp-draft:new:")]).toEqual(["build it", "something else"]);
});

test("on Today, picking a project leaves the message where it is", async () => {
  const c = await setup({ context: undefined, draftKey: "home", projectPick: { onPick: () => {}, onDefault: () => {} } });
  c.attach("plan.csv"); c.write("build it");
  fireEvent.click(screen.getByRole("button", { name: /^Project for this conversation/ })); fireEvent.click(await screen.findByRole("menuitemradio", { name: "P1" })); await settle();
  expect([c.has("plan.csv"), localStorage.getItem("camp-draft:home"), localStorage.getItem("camp-draft:new:p1")]).toEqual([true, "build it", null]);
});

// ---------- Late answers ----------
test("a send that lands after you've moved on doesn't move you, and touches nothing where you are", async () => {
  const c = await setup(A);
  c.attach("forA.csv"); c.write("for A"); await c.submit();
  await c.go(B);
  c.attach("forB.csv"); c.write("for B, half written");
  await land();
  expect(c.onSent).not.toHaveBeenCalled();
  expect(c.has("forB.csv")).toBe(true);
  expect(localStorage.getItem("camp-draft:c:B")).toBe("for B, half written");
  expect(localStorage.getItem("camp-draft:c:A")).toBe(null);
  await c.go(A);
  expect(c.has("forA.csv")).toBe(false);
});

test("only what was sent is cleared: what's attached and typed while it was going stays", async () => {
  const c = await setup(A);
  c.attach("first.csv"); c.write("first"); await c.submit();
  c.attach("next.csv"); c.write("first and more");
  await land();
  expect(c.onSent).toHaveBeenCalledTimes(1);
  expect([c.has("first.csv"), c.has("next.csv")]).toEqual([false, true]);
  expect(localStorage.getItem("camp-draft:c:A")).toBe(" and more");
});

test("a send that fails after you've moved on says so, and is kept where it was written", async () => {
  const c = await setup(A);
  c.attach("forA.csv"); c.write("for A"); await c.submit();
  await c.go(B);
  await act(async () => landing[0].ok(J({ error: "The outpost is full" }, 500))); await settle();
  expect(c.has("The outpost is full")).toBe(false); // not in B's box
  expect(c.store.getState().items.some((i) => "text" in i && String(i.text).includes("A message didn't go: The outpost is full"))).toBe(true);
  await c.go(A);
  expect([c.has("The outpost is full"), c.has("forA.csv"), localStorage.getItem("camp-draft:c:A")]).toEqual([true, true, "for A"]);
  await c.submit(); // the same message, so the same try
  expect(sends[1].key).toBe(sends[0].key);
});

test("Enter in another conversation while one is still going says so, and keeps the message", async () => {
  const c = await setup(A);
  c.write("for A"); await c.submit();
  await c.go(B);
  c.write("for B"); await c.submit();
  expect(sends).toHaveLength(1);
  expect(c.has("Your last message is still on its way")).toBe(true);
  expect(localStorage.getItem("camp-draft:c:B")).toBe("for B");
  await land(); await c.submit();
  expect(sends[1]).toMatchObject({ text: "for B", replyTo: "runB" });
});

const lose = async (n: number) => { await act(async () => landing[n].fail(new TypeError("Failed to fetch"))); await settle(); };
const MAYBE = "The first try may have gone through";

test("your checkout picked for one of several folders is sent by its path; the others keep their new worktree", async () => {
  const links = [{ name: "web", path: "/w/web", access: "write" }, { name: "api", path: "/w/api", access: "write" }];
  repos = () => Promise.resolve(J({ repos: [REPO, { ...REPO, link: "api", worktrees: [] }] }));
  const c = await setup({ ...NEW, S: state(links), context: { project: "p1", folders: ["web", "api"], newWorktree: true } });
  fireEvent.click(screen.getByRole("button", { name: /^Where to work in web/ })); await settle();
  fireEvent.click(screen.getAllByRole("radio", { name: "Branch" })[0]); await settle();
  expect(where()).toContain("main");
  c.write("x"); await c.submit();
  expect(sends[0].workspaces).toEqual({ web: { mode: "existing", path: "/w/web" }, api: { mode: "new" } });
});

test("a list the camp refuses to give (503) keeps the worktree picked, and it's what's sent", async () => {
  const c = await setup(NEW); await pick("Worktree");
  repos = () => Promise.resolve(J({ error: "git didn't answer" }, 503)); await again();
  c.write("x"); await c.submit();
  expect(sends[0].workspaces).toEqual({ web: { mode: "new" } });
});

test("a slow list that comes after a later one failed is used", async () => {
  const rs: typeof landing = []; repos = () => later(rs);
  const c = await setup(NEW); await again();
  await act(async () => rs[1].fail(new TypeError("Failed to fetch"))); await settle();
  await act(async () => rs[0].ok(J({ repos: [REPO] }))); await settle();
  c.write("go"); await c.submit();
  expect(sends).toHaveLength(1);
});

test("what's attached while the page open has no message box waits for the first one you go to", async () => {
  const c = await setup({ hidden: true, draftKey: "memory", context: undefined });
  c.attach("shot.png"); await settle();
  await c.go(A); expect(c.has("shot.png")).toBe(true);
  await c.go(B); expect(c.has("shot.png")).toBe(false);
});

test("sent again after a lost answer it's the same message; with another choice it says the first may be in, then goes as a new one", async () => {
  const c = await setup(NEW); c.write("x"); await c.submit(); await lose(0);
  await c.submit(); await lose(1);
  expect(sends[1].key).toBe(sends[0].key);
  await pick("Worktree"); await c.submit();
  expect(sends).toHaveLength(2);
  expect(c.has(MAYBE)).toBe(true);
  await c.submit();
  expect(sends[2].workspaces).toEqual({ web: { mode: "new" } });
  expect(sends[2].key).not.toBe(sends[0].key);
  await lose(2);
  // Back to what was chosen first: that's the first try again.
  await pick("Branch"); await c.submit();
  expect(sends[3].key).toBe(sends[0].key);
});

test("an answer cut off on the way counts as lost: the message may be in", async () => {
  const c = await setup(NEW); c.write("x"); await c.submit();
  await act(async () => landing[0].ok(new Response('{"ok":tr'))); await settle();
  await pick("Worktree"); await c.submit();
  expect(sends).toHaveLength(1);
  expect(c.has(MAYBE)).toBe(true);
});

test("a send the camp refused, tried again with another choice, just goes", async () => {
  const c = await setup(NEW); c.write("x"); await c.submit();
  await act(async () => landing[0].ok(J({ error: "no" }, 400))); await settle();
  await pick("Worktree"); await c.submit();
  expect(sends[1].workspaces).toEqual({ web: { mode: "new" } });
  expect(sends[1].key).not.toBe(sends[0].key);
});

test("a message a button sends doesn't make the box's own, tried again, a new one", async () => {
  const c = await setup(A); c.write("mine"); await c.submit(); await lose(0);
  await act(async () => { void c.ref.current!.send("Ask for fixes"); }); await settle();
  await lose(1);
  await c.submit();
  expect(sends[2].text).toBe("mine");
  expect(sends[2].key).toBe(sends[0].key);
});

test("a folder's files go up together, whatever the message does meanwhile", async () => {
  const c = await setup(A); c.write("first"); await c.submit();
  const files = ["a", "b", "c"].map((n) => { const f = new File(["x"], n); Object.defineProperty(f, "webkitRelativePath", { value: `dir/${n}` }); return f; });
  const el = c.box.querySelector("input[webkitdirectory]")!;
  Object.defineProperty(el, "files", { value: files, configurable: true }); fireEvent.change(el); await settle();
  const up = async (n: number) => { await act(async () => uploads[n].ok(J({ path: `camp/uploads/b1/dir/${n}`, name: String(n), batch: "b1" }))); await settle(); };
  await up(0); await land(); await up(1); await up(2);
  expect(heads).toEqual(["none", "b1", "b1"]);
});
