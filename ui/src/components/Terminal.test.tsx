// The terminal pane's own behaviour: it picks up the camp's sessions (or starts one, in your
// project's folder), switches and closes tabs, and hides without ending anything.
// xterm.js itself needs a real browser to draw, so a stand-in takes its place here.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const made: { opened: boolean; written: string[]; sizes: string[]; resets: number; onData?: (d: string) => void; options: Record<string, unknown> }[] = [];
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80; rows = 24; options: Record<string, unknown> = {};
    me = { opened: false, written: [] as string[], sizes: [] as string[], resets: 0, onData: undefined as ((d: string) => void) | undefined, options: this.options };
    constructor() { made.push(this.me); }
    loadAddon() {} focus() {} dispose() {}
    open() { this.me.opened = true; }
    write(d: string, then?: () => void) { if (d) this.me.written.push(d); then?.(); }
    resize(cols: number, rows: number) { this.cols = cols; this.rows = rows; this.me.sizes.push(`${cols}x${rows}`); }
    reset() { this.me.resets++; this.me.written.length = 0; }
    onData(fn: (d: string) => void) { this.me.onData = fn; return { dispose() {} }; }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

const { TerminalPanel, TerminalRail, actionInput, actionTitle, roughFit, RETRY_MS, RETRY_STEADY_MS } = await import("./Terminal.tsx");

let sessions: { id: string; title: string; cwd: string; exited: number | null; last?: string; action?: string; locked?: boolean }[] = [];
const posts: { path: string; body: any }[] = [];
const streams: { url: string; listeners: Record<string, (m: { data: string }) => void>; closed: boolean }[] = [];
let down = false; // the camp isn't answering (it's restarting)
let asked = 0; // how many times the list of sessions was asked for
beforeEach(() => {
  sessions = []; posts.length = 0; streams.length = 0; made.length = 0; down = false; asked = 0;
  localStorage.clear();
  vi.stubGlobal("EventSource", class {
    me: (typeof streams)[number];
    constructor(url: string) { this.me = { url, listeners: {}, closed: false }; streams.push(this.me); }
    addEventListener(name: string, fn: (m: { data: string }) => void) { this.me.listeners[name] = fn; }
    close() { this.me.closed = true; }
  });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (path === "/api/term") asked++;
    if (down) throw new TypeError("Failed to fetch");
    if (init?.method === "POST") posts.push({ path, body });
    if (path === "/api/term") return new Response(JSON.stringify({ terminals: sessions }));
    if (path === "/api/term/open") {
      const t = { id: `t${sessions.length + 1}`, title: body.title ?? (body.project ? "mi-web-app" : "mae"), cwd: "/x", exited: null, ...(body.action ? { action: body.action } : {}), ...(body.locked ? { locked: true } : {}) };
      sessions.push(t);
      return new Response(JSON.stringify(t));
    }
    return new Response(JSON.stringify({ ok: true }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (document as { visibilityState?: unknown }).visibilityState; });

// The browser tab the page is in goes to the background, or comes back to the front.
const look = (how: DocumentVisibilityState) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => how });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
};

const tabs = () => screen.getAllByRole("tab").map((t) => `${t.textContent}${t.getAttribute("aria-selected") === "true" ? " *" : ""}`);

test("with nothing open it starts a session in your project's folder, and what you type goes to it", async () => {
  render(<TerminalPanel project="p1" onHide={() => {}} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mi-web-app *"]));
  expect(posts[0]).toEqual({ path: "/api/term/open", body: { project: "p1", cols: 100, rows: 24 } });
  await vi.waitFor(() => expect(streams[0]?.url).toContain("/api/term/stream?id=t1"));
  streams[0].listeners.data({ data: JSON.stringify("hello\r\n") });
  expect(made[0].written).toEqual(["hello\r\n"]);
  made[0].onData!("ls\r");
  await vi.waitFor(() => expect(posts.find((p) => p.path === "/api/term/input")?.body).toEqual({ id: "t1", data: "ls\r" }));
});

test("it picks up sessions the camp already has, opens more, and closing a tab ends that shell", async () => {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }, { id: "b", title: "mi-web-app", cwd: "/b", exited: null }];
  render(<TerminalPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae", "2: mi-web-app *"]));
  expect(posts).toEqual([]); // nothing new was started
  fireEvent.click(screen.getByRole("tab", { name: /1: mae/ }));
  expect(tabs()).toEqual(["1: mae *", "2: mi-web-app"]);
  fireEvent.click(screen.getByRole("button", { name: "New terminal" }));
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae", "2: mi-web-app", "3: mae *"]));
  fireEvent.click(screen.getByRole("button", { name: "Close terminal 3" }));
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae", "2: mi-web-app *"]));
  expect(posts.at(-1)).toEqual({ path: "/api/term/close", body: { id: "t3" } });
});

test("hiding the pane closes nothing; a shell that ends says so", async () => {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  const onHide = vi.fn();
  render(<TerminalPanel onHide={onHide} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae *"]));
  fireEvent.click(screen.getByRole("tab", { name: /1: mae/ }));
  expect(onHide).not.toHaveBeenCalled(); // a tab is a tab, not the header
  fireEvent.click(screen.getByRole("button", { name: "Hide the terminal" }));
  expect(onHide).toHaveBeenCalledTimes(1);
  expect(posts.filter((p) => p.path === "/api/term/close")).toEqual([]);
  await vi.waitFor(() => expect(streams[0]?.listeners.exit).toBeTruthy());
  streams[0].listeners.exit({ data: JSON.stringify({ code: 0 }) });
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae (ended) *"]));
  expect(made[0].written.at(-1)).toMatch(/The shell ended/);
});

test("clicking the empty header beside the tabs hides the pane too", async () => {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  const onHide = vi.fn();
  render(<TerminalPanel onHide={onHide} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae *"]));
  fireEvent.click(screen.getByRole("tab", { name: /1: mae/ }));
  expect(onHide).not.toHaveBeenCalled(); // a tab is a tab, not the header
  fireEvent.click(document.querySelector(".pc-term__head")!); // the empty header beside the tabs
  expect(onHide).toHaveBeenCalledTimes(1);
});

test("while it's hidden, its tab brings it back", () => {
  const onShow = vi.fn();
  render(<TerminalRail onShow={onShow} />);
  fireEvent.click(screen.getByRole("button", { name: "Show terminal" }));
  expect(onShow).toHaveBeenCalled();
});

test("the hidden tab shows the last line of the terminal you last had open, and keeps it current", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null, last: "nothing to commit, working tree clean" },
      { id: "b", title: "web", cwd: "/b", exited: null, last: "VITE ready in 180 ms" }];
    localStorage.setItem("camp-term-tab", "a");
    const { container } = render(<TerminalRail onShow={() => {}} />);
    await vi.waitFor(() => expect(container.querySelector(".rail-peek")?.textContent).toBe("nothing to commit, working tree clean"));
    expect(screen.getByRole("button", { name: "Show terminal" }).title).toMatch(/^Last line: nothing to commit/);

    sessions[0] = { ...sessions[0], last: "3 files changed", exited: 0 };
    await vi.advanceTimersByTimeAsync(15000);
    await vi.waitFor(() => expect(container.querySelector(".rail-peek")?.textContent).toBe("3 files changed (ended)"));

    sessions = sessions.slice(1); // that one was closed: the newest one left stands in
    await vi.advanceTimersByTimeAsync(15000);
    await vi.waitFor(() => expect(container.querySelector(".rail-peek")?.textContent).toBe("VITE ready in 180 ms"));

    sessions = [];
    await vi.advanceTimersByTimeAsync(15000);
    await vi.waitFor(() => expect(container.querySelector(".rail-peek")).toBeNull());
    expect(screen.getByRole("button", { name: "Show terminal" }).textContent).toBe("Terminal");
  } finally { vi.useRealTimers(); }
});

const PUSH = { label: "Push", commands: ["git push origin HEAD"], where: "current" as const };
const DEV = { label: "Dev", commands: ["pnpm install", "pnpm dev:production"], where: "new" as const, folder: "mi-web-app", sub: "apps/root" };
const CHECK = { label: "Check", commands: ["pnpm lint", "pnpm test"], where: "current" as const, ask: true };

test("a quick action is typed as one chain, with Enter unless it's left to you", () => {
  expect(actionInput(PUSH)).toBe("git push origin HEAD\r");
  expect(actionInput(DEV)).toBe("pnpm install && pnpm dev:production\r");
  expect(actionInput(CHECK)).toBe("pnpm lint && pnpm test"); // typed, and waits
  expect(actionTitle(PUSH, false)).toBe("Runs in this terminal:\n\ngit push origin HEAD");
  expect(actionTitle(DEV, false)).toBe("Runs in a new terminal, in mi-web-app/apps/root:\n\npnpm install\npnpm dev:production");
  expect(actionTitle(CHECK, false)).toMatch(/^Types in this terminal, and waits for you to press Enter:/);
  expect(actionTitle(DEV, true)).toMatch(/^Dev has its own tab open: click to go to it\. Click again while you're there to run it again in that tab\./);
});

test("quick action chips: one runs in the terminal you're looking at, one opens its own (and leads back to it while it's going)", async () => {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  const onSetUp = vi.fn();
  render(<TerminalPanel project="p1" onHide={() => {}} actions={[PUSH, DEV, CHECK]} onSetUp={onSetUp} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae *"]));
  const chips = () => within(screen.getByRole("group", { name: "Quick actions" })).getAllByRole("button").map((b) => b.textContent || b.getAttribute("aria-label"));
  expect(chips()).toEqual(["Push", "Dev", "Check", "Set up quick actions"]);

  // In this terminal: typed into the tab that's showing, and run.
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/term/input", body: { id: "a", data: "git push origin HEAD\r" } }));
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/term/input", body: { id: "a", data: "pnpm lint && pnpm test" } }));
  expect(tabs()).toEqual(["1: mae *"]);

  // A new terminal: its own tab, named for the chip, in its folder, with the chain typed in.
  fireEvent.click(screen.getByRole("button", { name: "Dev" }));
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae", "2: Dev *"]));
  expect(posts.at(-1)).toEqual({ path: "/api/term/open", body: { project: "p1", cols: 100, rows: 24, folder: "mi-web-app", sub: "apps/root", title: "Dev", action: "Dev", locked: true, type: "pnpm install && pnpm dev:production\r" } });
  // Clicked again while it's going: back to its tab, not a second dev server.
  fireEvent.click(screen.getByRole("tab", { name: /1: mae/ }));
  const before = posts.length;
  expect(screen.getByRole("button", { name: "Dev" }).className).toContain("pc-topchip--busy"); // lit while its tab is going
  fireEvent.click(screen.getByRole("button", { name: "Dev" }));
  expect(tabs()).toEqual(["1: mae", "2: Dev *"]);
  expect(posts.length).toBe(before);
  // And again, now that you're looking at its tab: it runs again right there.
  fireEvent.click(screen.getByRole("button", { name: "Dev" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/term/input", body: { id: "t2", data: "pnpm install && pnpm dev:production\r" } }));
  expect(tabs()).toEqual(["1: mae", "2: Dev *"]);
  // Once that shell has ended, the chip starts a fresh one.
  streams.at(-1)!.listeners.exit({ data: JSON.stringify({ code: 0 }) });
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Dev" }).className).not.toContain("pc-topchip--busy"));
  fireEvent.click(screen.getByRole("button", { name: "Dev" }));
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae", "2: Dev (ended)", "3: Dev *"]));
  // "In this terminal" with a shell that has ended gets a fresh terminal instead of typing into nothing.
  fireEvent.click(screen.getByRole("tab", { name: /2: Dev/ }));
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/term/open", body: { project: "p1", cols: 100, rows: 24, type: "git push origin HEAD\r" } }));

  fireEvent.click(screen.getByRole("button", { name: "Set up quick actions" }));
  expect(onSetUp).toHaveBeenCalledTimes(1);
});

test("with no quick actions there's a way to set them up, and clicking a chip doesn't hide the pane", async () => {
  const onHide = vi.fn();
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  const { rerender } = render(<TerminalPanel onHide={onHide} onSetUp={() => {}} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae *"]));
  expect(screen.getByRole("button", { name: "Set up quick actions" }).textContent).toBe("Quick actions");
  rerender(<TerminalPanel onHide={onHide} actions={[PUSH]} onSetUp={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  expect(onHide).not.toHaveBeenCalled();
});

test("a locked terminal: a quick action doesn't type into it, and a warning asks where it should go instead", async () => {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  render(<TerminalPanel project="p1" onHide={() => {}} actions={[PUSH, DEV]} onSetUp={() => {}} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae *"]));
  // Lock it from its tab; the camp keeps that with the session.
  const lockBtn = screen.getByRole("button", { name: "Lock terminal 1" });
  expect(lockBtn.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(lockBtn);
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/term/lock", body: { id: "a", on: true } }));
  expect(screen.getByRole("button", { name: "Unlock terminal 1" }).getAttribute("aria-pressed")).toBe("true");

  // Push would have typed into it: it doesn't, and says so.
  const before = posts.length;
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  const warning = screen.getByRole("alertdialog", { name: "Terminal 1 (mae) is locked" });
  expect(warning.textContent).toContain("Push wasn't run. You locked this terminal so quick actions don't type into it.");
  expect(within(warning).getByText("git push origin HEAD")).toBeTruthy();
  expect(posts.length).toBe(before);
  // Cancel: nothing happens, and it stays locked.
  fireEvent.click(within(warning).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(posts.length).toBe(before);

  // Somewhere else: a fresh terminal gets it, and the locked one is untouched.
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Run in a new terminal" }));
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae", "2: mi-web-app *"]));
  expect(posts.at(-1)).toEqual({ path: "/api/term/open", body: { project: "p1", cols: 100, rows: 24, type: "git push origin HEAD\r" } });
  expect(posts.some((p) => p.path === "/api/term/input")).toBe(false);

  // Here after all: it's unlocked first, then run.
  fireEvent.click(screen.getByRole("tab", { name: /1: mae/ }));
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Unlock and run here" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/term/input", body: { id: "a", data: "git push origin HEAD\r" } }));
  expect(posts.at(-2)).toEqual({ path: "/api/term/lock", body: { id: "a", on: false } });
  expect(screen.getByRole("button", { name: "Lock terminal 1" })).toBeTruthy();
});

test("a terminal a chip opened for itself starts locked: other chips are stopped there, its own chip isn't", async () => {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  render(<TerminalPanel onHide={() => {}} actions={[PUSH, DEV]} onSetUp={() => {}} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae *"]));
  fireEvent.click(screen.getByRole("button", { name: "Dev" }));
  await vi.waitFor(() => expect(tabs()).toEqual(["1: mae", "2: Dev *"]));
  expect(screen.getByRole("button", { name: "Unlock terminal 2" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Lock terminal 1" })).toBeTruthy(); // a terminal of your own isn't
  // Push, while you're looking at the dev server's tab: stopped.
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  expect(screen.getByRole("alertdialog", { name: "Terminal 2 (Dev) is locked" })).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  // Dev's own chip still runs there.
  fireEvent.click(screen.getByRole("button", { name: "Dev" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/term/input", body: { id: "t2", data: "pnpm install && pnpm dev:production\r" } }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("when the stream reconnects, the screen is cleared before the camp sends the session's output again", async () => {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  render(<TerminalPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams[0]?.url).toContain("/api/term/stream?id=a"));
  const stream = streams[0].listeners;
  // The first connection: what the session has printed so far fills the screen.
  stream.open({ data: "" });
  stream.data({ data: JSON.stringify("$ npm test\r\n") });
  expect(made[0].resets).toBe(0);
  expect(made[0].written).toEqual(["$ npm test\r\n"]);
  // The connection drops and comes back: the camp sends all of it again, plus what's new.
  stream.open({ data: "" });
  expect(made[0].resets).toBe(1);
  stream.data({ data: JSON.stringify("$ npm test\r\nok\r\n") });
  expect(made[0].written).toEqual(["$ npm test\r\nok\r\n"]); // once, not under a copy of itself
});

test("a shell starts at the size of the pane it's in, and what it printed before is drawn at the size it was printed for", async () => {
  // A pane with nothing in it to measure yet: about what fits, never more. (Nothing to go on: the usual size.)
  expect(roughFit(480, 600)).toEqual({ cols: 56, rows: 33 });
  expect(roughFit(1400, 280)).toEqual({ cols: 171, rows: 13 });
  expect(roughFit(0, 0)).toEqual({ cols: 100, rows: 24 });
  expect(roughFit(60, 60)).toEqual({ cols: 20, rows: 5 });

  // In a narrow zone at the side, the session isn't started 100 columns wide.
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(480);
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  try {
    render(<TerminalPanel project="p1" onHide={() => {}} />);
    await vi.waitFor(() => expect(tabs()).toEqual(["1: mi-web-app *"]));
    expect(posts[0]).toEqual({ path: "/api/term/open", body: { project: "p1", cols: 56, rows: 33 } });

    // The camp says what size the session's output was written for: the terminal takes that size
    // for it, and the shell isn't told a size until it has all been drawn.
    await vi.waitFor(() => expect(streams[0]?.listeners.size).toBeTruthy());
    expect(posts.some((p) => p.path === "/api/term/resize")).toBe(false);
    streams[0].listeners.size({ data: JSON.stringify({ cols: 140, rows: 20 }) });
    expect(made[0].sizes).toEqual(["140x20"]);
    streams[0].listeners.data({ data: JSON.stringify("a long line\r\n") });
    await vi.waitFor(() => expect(posts.find((p) => p.path === "/api/term/resize")?.body).toEqual({ id: "t1", cols: 140, rows: 20 })); // (the stand-in fit changes nothing)
  } finally { width.mockRestore(); height.mockRestore(); }
});

// The camp restarting: the stream fails, the camp can't be reached for a while, then it's back.
async function dropped() {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  render(<TerminalPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams[0]?.listeners.error).toBeTruthy());
  streams[0].listeners.open({ data: "" });
  asked = 0;
  down = true;
  streams[0].listeners.error({ data: "" });
}

test("when the stream fails the tab says so, stops taking typing, and picks the shell up again once the camp is back", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await dropped();
    await vi.waitFor(() => expect(tabs()).toEqual(["1: mae (disconnected) *"]));
    const banner = screen.getByRole("status");
    expect(banner.textContent).toMatch(/No connection to the camp/);
    expect(banner.textContent).toMatch(/This terminal isn't taking typing/);
    expect(within(banner).getByRole("button", { name: "Try now" })).toBeTruthy();
    expect(streams[0].closed).toBe(true); // not left retrying by itself
    expect(made[0].options.disableStdin).toBe(true);
    expect(document.querySelector(".term-view.off")).toBeTruthy();

    down = false;
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    await vi.waitFor(() => expect(streams[1]?.url).toContain("/api/term/stream?id=a"));
    streams[1].listeners.open({ data: "" });
    await vi.waitFor(() => expect(tabs()).toEqual(["1: mae *"]));
    expect(screen.queryByRole("status")).toBeNull();
    expect(made[0].options.disableStdin).toBe(false);
    expect(made[0].resets).toBe(1); // the camp sends what it printed again, onto a clean screen
  } finally { vi.useRealTimers(); }
});

test("when the camp comes back without the shell, the tab says it's gone and offers a new one", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await dropped();
    sessions = []; // a restarted camp has no shells
    down = false;
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    await vi.waitFor(() => expect(tabs()).toEqual(["1: mae (gone) *"]));
    expect(screen.getByRole("alert").textContent).toMatch(/restarted, and this terminal's shell ended with it/);
    expect(streams).toHaveLength(1); // no stream is opened for a shell that isn't there
    expect(made[0].options.disableStdin).toBe(true);
    await vi.advanceTimersByTimeAsync(RETRY_STEADY_MS * 2);
    expect(asked).toBe(1); // and the camp isn't asked again

    fireEvent.click(screen.getByRole("button", { name: "Start a new shell" }));
    await vi.waitFor(() => expect(tabs()).toEqual(["1: mae *"]));
    expect(posts.at(-1)?.path).toBe("/api/term/open");
    await vi.waitFor(() => expect(streams.at(-1)?.url).toContain("/api/term/stream?id=t1"));
    expect(screen.queryByRole("alert")).toBeNull();
  } finally { vi.useRealTimers(); }
});

test("while the camp is down it's asked again less and less often, and Try now asks at once", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await dropped();
    expect(RETRY_MS).toEqual([1000, 2000, 4000, 8000, 16000]);
    let elapsed = 0;
    for (const [i, pause] of [...RETRY_MS, RETRY_STEADY_MS, RETRY_STEADY_MS].entries()) {
      await vi.advanceTimersByTimeAsync(pause - 1);
      expect(asked).toBe(i); // not before its time
      await vi.advanceTimersByTimeAsync(1);
      expect(asked).toBe(i + 1); // (not vi.waitFor: under fake timers it moves the clock on)
      elapsed += pause;
    }
    expect(elapsed).toBe(91000); // seven asks in a minute and a half, not one a second
    expect(streams).toHaveLength(1); // nothing reopened while the camp is down

    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try now" }));
    await vi.waitFor(() => expect(streams[1]?.url).toContain("/api/term/stream?id=a"));
    streams[1].listeners.open({ data: "" });
    await vi.waitFor(() => expect(tabs()).toEqual(["1: mae *"]));
  } finally { vi.useRealTimers(); }
});

test("a browser tab in the background holds no stream; looked at again, it opens one and is sent what was printed meanwhile", async () => {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  render(<TerminalPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams[0]?.listeners.data).toBeTruthy());
  streams[0].listeners.open({ data: "" });
  streams[0].listeners.data({ data: JSON.stringify("$ npm test\r\n") });

  look("hidden");
  expect(streams[0].closed).toBe(true);
  expect(streams).toHaveLength(1);
  // Put down on purpose, not lost: nothing says the camp can't be reached, and nobody is asked.
  expect(tabs()).toEqual(["1: mae *"]);
  expect(screen.queryByRole("status")).toBeNull();
  expect(made[0].options.disableStdin).toBe(false);
  expect(asked).toBe(1);

  look("visible");
  expect(streams).toHaveLength(2);
  expect(streams[1].url).toContain("/api/term/stream?id=a");
  expect(streams[1].closed).toBe(false);
  // As after a dropped connection: the camp sends all the session printed, onto a cleared screen.
  streams[1].listeners.open({ data: "" });
  expect(made[0].resets).toBe(1);
  streams[1].listeners.data({ data: JSON.stringify("$ npm test\r\nok\r\n") });
  expect(made[0].written).toEqual(["$ npm test\r\nok\r\n"]);

  // Looked at twice over (another window moved off it, say): still the one stream.
  look("visible");
  expect(streams).toHaveLength(2);
});

test("a terminal that opens in a background tab waits until it's looked at to open its stream", async () => {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  look("hidden");
  render(<TerminalPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(made[0]?.opened).toBe(true));
  expect(streams).toHaveLength(0);
  look("visible");
  expect(streams).toHaveLength(1);
  expect(streams[0].closed).toBe(false);
  streams[0].listeners.open({ data: "" });
  expect(made[0].resets).toBe(0); // the first time it connects: nothing on screen to clear
});

test("in a background tab, a terminal that had lost the camp finds it again but opens no stream until it's looked at", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await dropped();
    look("hidden");
    down = false;
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    expect(asked).toBe(1);
    expect(streams).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(RETRY_STEADY_MS * 2);
    expect(asked).toBe(1); // the camp answered: it isn't asked over and over while nobody looks
    look("visible");
    expect(streams).toHaveLength(2);
    streams[1].listeners.open({ data: "" });
    await vi.waitFor(() => expect(tabs()).toEqual(["1: mae *"]));
  } finally { vi.useRealTimers(); }
});

test("a shell that has ended isn't asked for again each time its tab is looked at", async () => {
  sessions = [{ id: "a", title: "mae", cwd: "/a", exited: null }];
  render(<TerminalPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams[0]?.listeners.exit).toBeTruthy());
  streams[0].listeners.open({ data: "" });
  streams[0].listeners.exit({ data: JSON.stringify({ code: 0 }) });
  look("hidden");
  look("visible");
  expect(streams).toHaveLength(1);
});
