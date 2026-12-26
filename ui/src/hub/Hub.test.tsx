import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BRANCH_OK, Hub, TOUR, tourOf, type HubOutpost } from "./Hub.tsx";
import { ago } from "./ago.ts";

const outpost = (over: Partial<HubOutpost>): HubOutpost => ({
  id: "_here", name: "Mae", port: 4747, dir: "/code/mae", here: true, running: false, starting: false, ours: false, crew: 6, lastActive: Date.now() - 3 * 3_600_000, since: null, ...over,
});

const AWAY = { clientX: 900, clientY: 600 }; // far from the outpost just picked: two quick clicks in one place launch it

function serve(outposts: HubOutpost[], more: Record<string, (body: any) => { status?: number; json: object }> = {}) {
  const calls: { path: string; body?: any }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body });
    const answer = more[path]?.(body) ?? (path === "/api/outposts" ? { json: { outposts } } : path === "/api/releases" ? { json: { checked: "", repo: "", releases: [] } } : { status: 404, json: { error: "Not found" } });
    return { ok: (answer.status ?? 200) < 400, status: answer.status ?? 200, json: async () => answer.json } as Response;
  }));
  return calls;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("the star chart page", () => {
  it("has the release notes down its left side, closed at first, and its rail opens and folds them", async () => {
    serve([outpost({})]);
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: "Show the release notes" }));
    expect(await screen.findByText(/No release notes yet/)).toBeTruthy();
    expect(document.querySelector("main.hub")!.classList.contains("notes-open")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Hide the release notes" }));
    expect(screen.queryByRole("region", { name: "Release notes" })).toBeNull();
    expect(document.querySelector("main.hub")!.classList.contains("notes-open")).toBe(false);
  });

  it("shows a star for each outpost, and says which are running", async () => {
    serve([outpost({}), outpost({ id: "work", name: "Work", port: 4748, here: false, running: true })]);
    render(<Hub />);
    expect(await screen.findByRole("button", { name: "Outpost Mae, stopped" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Outpost Work, running" })).toBeTruthy();
    expect(screen.getByText("2 outposts · 1 running")).toBeTruthy();
  });

  it("tells about the outpost you pick, then launches it and goes there", async () => {
    const calls = serve([outpost({}), outpost({ id: "work", name: "Work", port: 4748, dir: "/home/me/Outposts/work", here: false, crew: 8 })], {
      "/api/launch": () => ({ json: { url: "http://127.0.0.1:4748/#k=abc" } }),
    });
    const go = vi.fn();
    render(<Hub go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Work, stopped" }));
    expect(screen.getByRole("heading", { name: "Outpost Work" })).toBeTruthy();
    expect(screen.getByText("8 members")).toBeTruthy();
    expect(screen.getByText("3 hours ago")).toBeTruthy();
    expect(screen.getByText("localhost:4748")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/127\.0\.0\.1:4748\/\?arrive=\d+%2C\d+%2C[\d.]+#k=abc$/)));
    expect(calls.find((c) => c.path === "/api/launch")?.body).toEqual({ id: "work" });
  });

  it("launches an outpost on a branch picked in its panel only once its box is ticked, at the commit it shows", async () => {
    const calls = serve([outpost({ id: "work", name: "Work", port: 4748, here: false })], {
      "/api/branches": () => ({ json: { branches: [{ name: "claude/voice-key-card", when: Date.now(), commit: "aaaa1111bbbb2222", subject: "Voice settings", pulled: { commit: "cccc3333dddd4444", subject: "Older voice settings" } }, { name: "claude/other", when: 0, commit: "eeee5555", subject: "Other", pulled: null }] } }),
      "/api/launch": () => ({ json: { url: "http://127.0.0.1:4748/#k=abc" } }),
    });
    const go = vi.fn();
    render(<Hub go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Work, stopped" }));
    // It opens on main, with no picker and no box, and asks for no branches until a feature branch is wanted.
    expect(screen.getByText("Runs on")).toBeTruthy();
    expect(screen.queryByLabelText("Feature branch")).toBeNull();
    expect(screen.queryByLabelText(BRANCH_OK)).toBeNull();
    expect(screen.getByRole("button", { name: "Launch" })).toBeTruthy();
    expect(calls.some((c) => c.path === "/api/branches")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Use a feature branch" }), { clientX: 300, clientY: 300 }); // away from the planet: not the second click of a double-click
    const runOn = screen.getByLabelText("Feature branch") as HTMLSelectElement;
    expect(runOn.value).toBe("");
    await waitFor(() => expect(within(runOn).getAllByRole("option").map((o) => o.textContent)).toEqual(["Pick a branch", "claude/voice-key-card", "claude/other"]));
    fireEvent.change(runOn, { target: { value: "claude/voice-key-card" } });
    expect(screen.getByText(/real data: what it writes stays when it goes back to main/)).toBeTruthy();
    expect(screen.getByText(/once the outpost stops, it starts on this checkout's code again/)).toBeTruthy();
    // It runs what was last pulled, not the branch's newest, and says there's more.
    expect(screen.getByText("cccc333")).toBeTruthy();
    expect(screen.getByText(/newer commits on this branch/)).toBeTruthy();
    const launchOn = screen.getByRole("button", { name: "Launch on claude/voice-key-card" }) as HTMLButtonElement;
    expect(launchOn.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(BRANCH_OK), { clientX: 300, clientY: 300 }); // away from the planet: not the second click of a double-click
    expect(launchOn.disabled).toBe(false);
    // Another branch picked: the box is ticked again, for it.
    fireEvent.change(runOn, { target: { value: "claude/other" } });
    expect((screen.getByLabelText(BRANCH_OK) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/its newest, pulled as it starts/)).toBeTruthy();
    fireEvent.change(runOn, { target: { value: "claude/voice-key-card" } });
    fireEvent.click(screen.getByLabelText(BRANCH_OK), { clientX: 300, clientY: 300 }); // away from the planet: not the second click of a double-click
    fireEvent.click(screen.getByRole("button", { name: "Launch on claude/voice-key-card" }), { clientX: 300, clientY: 300 }); // away from the planet: not the second click of a double-click
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(calls.find((c) => c.path === "/api/launch")?.body).toEqual({ id: "work", branch: "claude/voice-key-card", confirmed: true, commit: "cccc3333dddd4444" });
  });

  it("pulls a branch's newest commits only when Pull newest is pressed", async () => {
    const fresh = { name: "claude/voice-key-card", when: Date.now(), commit: "aaaa1111bbbb2222", subject: "Voice settings" };
    const calls = serve([outpost({ id: "work", name: "Work", port: 4748, here: false })], {
      "/api/branches": () => ({ json: { branches: [{ ...fresh, pulled: { commit: "cccc3333dddd4444", subject: "Older voice settings" } }] } }),
      "/api/branches/pull": () => ({ json: { pulled: { commit: fresh.commit, subject: fresh.subject }, branches: [{ ...fresh, pulled: { commit: fresh.commit, subject: fresh.subject } }] } }),
    });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Work, stopped" }));
    fireEvent.click(screen.getByRole("button", { name: "Use a feature branch" }), { clientX: 300, clientY: 300 }); // away from the planet
    const runOn = screen.getByLabelText("Feature branch") as HTMLSelectElement;
    await waitFor(() => expect(within(runOn).getAllByRole("option")).toHaveLength(2));
    fireEvent.change(runOn, { target: { value: "claude/voice-key-card" } });
    expect(calls.some((c) => c.path === "/api/branches/pull")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Pull newest" }), { clientX: 300, clientY: 300 }); // away from the planet
    await waitFor(() => expect(screen.getByText("aaaa111")).toBeTruthy());
    expect(calls.find((c) => c.path === "/api/branches/pull")?.body).toEqual({ branch: "claude/voice-key-card" });
    expect(screen.queryByRole("button", { name: "Pull newest" })).toBeNull(); // nothing newer now
  });

  it("removes a branch's worktree here only once the question that says what goes with it is answered", async () => {
    const mine = { name: "claude/voice-key-card", when: Date.now(), commit: "aaaa1111bbbb2222", subject: "Voice settings" };
    const other = { name: "claude/other", when: 0, commit: "eeee5555ffff6666", subject: "Other" };
    const calls = serve([outpost({ id: "work", name: "Work", port: 4748, here: false })], {
      "/api/branches": () => ({ json: { branches: [{ ...mine, pulled: { commit: mine.commit, subject: mine.subject } }, other] } }),
      "/api/branches/drop": () => ({ json: { dropped: "/home/me/Outposts/.branches/claude-voice-key-card", branches: [mine, other] } }),
    });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Work, stopped" }));
    fireEvent.click(screen.getByRole("button", { name: "Use a feature branch" }), { clientX: 300, clientY: 300 }); // away from the planet
    const runOn = screen.getByLabelText("Feature branch") as HTMLSelectElement;
    await waitFor(() => expect(within(runOn).getAllByRole("option")).toHaveLength(3));
    // One with no worktree here has nothing to remove.
    fireEvent.change(runOn, { target: { value: "claude/other" } });
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    fireEvent.change(runOn, { target: { value: "claude/voice-key-card" } });
    expect(screen.queryByRole("button", { name: "Pull newest" })).toBeNull(); // nothing newer, and still it can be removed
    // Asked first, in its place, and Cancel leaves it.
    fireEvent.click(screen.getByRole("button", { name: "Remove" }), { clientX: 300, clientY: 300 });
    expect(screen.getByText(/Remove its worktree from this machine\? The packages installed and the page built in it go too/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }), { clientX: 300, clientY: 300 });
    expect(screen.queryByRole("button", { name: "Remove worktree" })).toBeNull();
    // Another branch picked, and back: it's asked again, not left half answered.
    fireEvent.click(screen.getByRole("button", { name: "Remove" }), { clientX: 300, clientY: 300 });
    fireEvent.change(runOn, { target: { value: "claude/other" } });
    fireEvent.change(runOn, { target: { value: "claude/voice-key-card" } });
    expect(screen.queryByRole("button", { name: "Remove worktree" })).toBeNull();
    expect(calls.some((c) => c.path === "/api/branches/drop")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }), { clientX: 300, clientY: 300 });
    fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }), { clientX: 300, clientY: 300 });
    await waitFor(() => expect(screen.queryByText(/Remove its worktree from this machine/)).toBeNull());
    expect(calls.find((c) => c.path === "/api/branches/drop")?.body).toEqual({ branch: "claude/voice-key-card" });
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull(); // gone from here now
    expect((screen.getByLabelText("Feature branch") as HTMLSelectElement).value).toBe("claude/voice-key-card"); // the panel stays as it was
  });

  it("shows the branch an outpost runs, and Back to main starts it again on main, here on the chart", async () => {
    const calls = serve([outpost({ id: "work", name: "Work", port: 4748, here: false, running: true, ours: true, branch: { name: "claude/voice-key-card", commit: "cdc80198abcd", subject: "Voice settings" } })], {
      "/api/branches": () => ({ json: { branches: [] } }),
      "/api/launch": () => ({ json: { url: "http://127.0.0.1:4748/#k=abc" } }),
    });
    const go = vi.fn();
    render(<Hub go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Work, running" }));
    expect(screen.getByText("claude/voice-key-card · cdc8019")).toBeTruthy();
    const runOn = screen.getByLabelText("Feature branch") as HTMLSelectElement; // open already: it's on one
    expect(runOn.value).toBe("claude/voice-key-card"); // what it runs now, though it's not on the list
    expect(screen.getByRole("button", { name: "Enter" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to main" }), { clientX: 300, clientY: 300 }); // away from the planet: not the second click of a double-click
    await waitFor(() => expect(calls.find((c) => c.path === "/api/launch")?.body).toEqual({ id: "work", branch: null }));
    expect(screen.queryByLabelText("Feature branch")).toBeNull(); // the panel as it opens
    expect(screen.getByRole("button", { name: "Use a feature branch" })).toBeTruthy();
    expect(go).not.toHaveBeenCalled(); // it stays on the chart
  });

  it("Back to main on one that runs on main puts the panel back as it opens, and starts nothing", async () => {
    const calls = serve([outpost({ id: "work", name: "Work", port: 4748, here: false })], {
      "/api/branches": () => ({ json: { branches: [{ name: "claude/x", when: 0, subject: "X" }] } }),
    });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Work, stopped" }));
    fireEvent.click(screen.getByRole("button", { name: "Use a feature branch" }), { clientX: 300, clientY: 300 }); // away from the planet
    const runOn = screen.getByLabelText("Feature branch") as HTMLSelectElement;
    await waitFor(() => expect(within(runOn).getAllByRole("option")).toHaveLength(2));
    fireEvent.change(runOn, { target: { value: "claude/x" } });
    fireEvent.click(screen.getByLabelText(BRANCH_OK), { clientX: 300, clientY: 300 });
    fireEvent.click(screen.getByRole("button", { name: "Back to main" }), { clientX: 300, clientY: 300 });
    expect(screen.queryByLabelText("Feature branch")).toBeNull();
    expect(screen.queryByLabelText(BRANCH_OK)).toBeNull();
    expect(screen.getByRole("button", { name: "Launch" })).toBeTruthy();
    expect(calls.some((c) => c.path === "/api/launch")).toBe(false);
  });

  it("won't put one started outside the chart on a branch", async () => {
    serve([outpost({ id: "work", name: "Work", port: 4748, here: false, running: true, ours: false })], {
      "/api/branches": () => ({ json: { branches: [{ name: "claude/x", when: 0, subject: "X" }] } }),
    });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Work, running" }));
    fireEvent.click(screen.getByRole("button", { name: "Use a feature branch" }), { clientX: 300, clientY: 300 }); // away from the planet
    const runOn = screen.getByLabelText("Feature branch") as HTMLSelectElement;
    await waitFor(() => expect(within(runOn).getAllByRole("option")).toHaveLength(2));
    fireEvent.change(runOn, { target: { value: "claude/x" } });
    fireEvent.click(screen.getByLabelText(BRANCH_OK), { clientX: 300, clientY: 300 }); // away from the planet: not the second click of a double-click
    expect((screen.getByRole("button", { name: "Restart on claude/x" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("folds the chart away before the star loop comes up, and back out when the launch fails", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
    let fail: () => void = () => {};
    serve([outpost({}), outpost({ id: "work", name: "Work", port: 4748, here: false })], {
      "/api/launch": () => ({ status: 500, json: { error: "Outpost Work didn't start." } }),
    });
    const launched = new Promise<void>((r) => { fail = r; });
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => { if (path === "/api/launch") await launched; return answer(path, init); });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Work, stopped" }));
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));
    const main = document.querySelector("main.hub")!;
    await waitFor(() => expect(main.getAttribute("data-fold")).toBe("going"));
    expect(document.querySelector(".hub-fall.chosen [data-outpost='work']")).toBeTruthy(); // the one launched falls into the sun
    expect(screen.queryByText("Launching Work…")).toBeNull(); // not yet: the chart is still folding
    expect(await screen.findByText("Launching Work…", undefined, { timeout: 2500 })).toBeTruthy();
    expect(main.getAttribute("data-fold")).toBe("gone");
    fail();
    expect(within(await screen.findByRole("alert")).getByText("Outpost Work didn't start.")).toBeTruthy();
    expect(screen.queryByText("Launching Work…")).toBeNull();
    await waitFor(() => expect(main.getAttribute("data-fold")).toBe("back")); // the panel slides back with what went wrong
    await waitFor(() => expect(main.hasAttribute("data-fold")).toBe(false), { timeout: 1500 });
  });

  it("launches an outpost on a double-click, though the chart moves under the second click", async () => {
    const calls = serve([outpost({}), outpost({ id: "work", name: "Work", port: 4748, here: false })], {
      "/api/launch": () => ({ json: { url: "http://127.0.0.1:4748/#k=abc" } }),
    });
    const go = vi.fn();
    render(<Hub go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Work, stopped" }), { clientX: 300, clientY: 200 });
    // The panel opened and the chart moved over: the second click lands on the sky where Work was.
    fireEvent.click(screen.getByRole("main"), { clientX: 302, clientY: 201 });
    await waitFor(() => expect(go).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/127\.0\.0\.1:4748\/\?arrive=\d+%2C\d+%2C[\d.]+#k=abc$/)));
    expect(calls.find((c) => c.path === "/api/launch")?.body).toEqual({ id: "work" });
  });

  it("doesn't launch when two clicks are far apart", async () => {
    const calls = serve([outpost({})]);
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Mae, stopped" }), { clientX: 300, clientY: 200 });
    fireEvent.click(screen.getByRole("main"), { clientX: 500, clientY: 400 });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.find((c) => c.path === "/api/launch")).toBeUndefined();
  });

  it("offers Enter for one that's running, and Stop only when the chart started it", async () => {
    serve([outpost({ running: true }), outpost({ id: "work", name: "Work", here: false, running: true, ours: true })]);
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Mae, running" }));
    expect(screen.getByRole("button", { name: "Enter" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Outpost Work, running" }));
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });

  it("says why when an outpost doesn't start", async () => {
    serve([outpost({})], { "/api/launch": () => ({ status: 500, json: { error: "Outpost Mae didn't start." } }) });
    const go = vi.fn();
    render(<Hub go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Mae, stopped" }));
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));
    expect(within(await screen.findByRole("alert")).getByText("Outpost Mae didn't start.")).toBeTruthy();
    expect(go).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Launch" })).toBeTruthy();
  });

  it("charts a new outpost and picks it", async () => {
    const work = outpost({ id: "work", name: "Work", port: 4748, here: false, crew: null, lastActive: null });
    const calls = serve([outpost({})], { "/api/new": () => ({ json: { id: "work", outposts: [outpost({}), work] } }) });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: "New outpost" }));
    fireEvent.change(screen.getByLabelText("Name the new outpost"), { target: { value: "Work" } });
    fireEvent.click(screen.getByRole("button", { name: "Make" }));
    expect(await screen.findByRole("heading", { name: "Outpost Work" })).toBeTruthy();
    expect(calls.find((c) => c.path === "/api/new")?.body).toEqual({ name: "Work" });
    expect(screen.getByText(/A new outpost: it starts empty/)).toBeTruthy();
  });

  it("can say what a new outpost is for, and shows it on the outpost's card", async () => {
    const about = "The payments team at Acme.";
    const work = outpost({ id: "work", name: "Work", port: 4748, here: false, crew: null, lastActive: null, description: about });
    const calls = serve([outpost({})], { "/api/new": () => ({ json: { id: "work", outposts: [outpost({}), work] } }) });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: "New outpost" }));
    fireEvent.change(screen.getByLabelText("Name the new outpost"), { target: { value: "Work" } });
    fireEvent.change(screen.getByLabelText(/What it's for/), { target: { value: about } });
    fireEvent.click(screen.getByRole("button", { name: "Make" }));
    expect(await screen.findByRole("heading", { name: "Outpost Work" })).toBeTruthy();
    expect(calls.find((c) => c.path === "/api/new")?.body).toEqual({ name: "Work", description: about });
    expect(screen.getByText(about)).toBeTruthy();
  });

  it("signs in with a link pasted into the notice, and then shows the chart", async () => {
    const code = "0123456789abcdef0123456789abcdef";
    let signedIn = false;
    const calls = serve([outpost({ name: "Mae" })], {
      "/api/outposts": () => (signedIn ? { json: { outposts: [outpost({ name: "Mae" })] } } : { status: 401, json: { error: "Sign in to the star chart with a link made on its machine: npm start -- --link", signIn: true } }),
      "/api/login": (body) => (body.code === code ? ((signedIn = true), { json: { key: "the-key" } }) : { status: 401, json: { error: "That sign-in link has been used or has lapsed." } }),
    });
    render(<Hub />);
    const field = await screen.findByLabelText("Or paste the link it prints here");
    const button = screen.getByRole("button", { name: "Sign in" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    // Not a link: said, and nothing asked of the server.
    fireEvent.change(field, { target: { value: "npm start -- --link" } });
    fireEvent.click(button);
    expect(await screen.findByText(/isn't a sign-in link/)).toBeTruthy();
    expect(calls.some((c) => c.path === "/api/login")).toBe(false);
    // One that's been used: what the server says.
    fireEvent.change(field, { target: { value: "http://localhost:4700/#k=ffffffffffffffffffffffffffffffff" } });
    fireEvent.click(button);
    expect(await screen.findByText("That sign-in link has been used or has lapsed.")).toBeTruthy();
    // A good one: the notice goes and the chart is read.
    fireEvent.change(field, { target: { value: `http://localhost:4700/#k=${code}` } });
    fireEvent.click(button);
    expect(await screen.findByRole("region", { name: "About The Outpost" })).toBeTruthy();
    expect(screen.queryByText("Sign in to the star chart")).toBeNull();
    expect(calls.filter((c) => c.path === "/api/login").map((c) => c.body.code)).toEqual(["ffffffffffffffffffffffffffffffff", code]);
    (await import("./key.ts")).forgetChartKey();
  });

  it("asks to be signed in when the chart wants its key, and forgets a key it no longer takes", async () => {
    localStorage.setItem("chart-key", "old");
    serve([outpost({})], { "/api/outposts": () => ({ status: 401, json: { error: "Sign in to the star chart with a link made on its machine: npm start -- --link", signIn: true } }) });
    render(<Hub />);
    expect(await screen.findByText("Sign in to the star chart")).toBeTruthy();
    expect(screen.getByText(/npm start -- --link/)).toBeTruthy(); // (what the server says, as it says it)
    expect(screen.queryByText(/isn't answering/)).toBeNull();
    expect(screen.queryByRole("region", { name: "About The Outpost" })).toBeNull();
    expect(localStorage.getItem("chart-key")).toBeNull();
  });

  it("from another machine, shows and enters each outpost at the address the chart gives for it", async () => {
    const calls = serve([outpost({ running: true, address: "https://mae.example.app/" }), outpost({ id: "work", name: "Work", port: 4748, here: false, address: null })], {
      "/api/launch": () => ({ json: { url: "https://mae.example.app/#k=abc" } }),
    });
    const go = vi.fn();
    render(<Hub go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Work, stopped" }));
    expect(screen.getByText("none from here")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Outpost Mae, running" }));
    expect(screen.getByText("mae.example.app")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "About The Outpost" })).getByRole("link", { name: "Take the Tour" }).getAttribute("href")).toBe("https://mae.example.app/splash");
    fireEvent.click(screen.getByRole("button", { name: "Enter" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/mae\.example\.app\/\?arrive=\d+%2C\d+%2C[\d.]+#k=abc$/)));
    expect(calls.find((c) => c.path === "/api/launch")?.body).toEqual({ id: "_here" });
  });

  it("across the network, shows and enters each outpost at its port on the name the page came in on", async () => {
    serve([outpost({ running: true, address: "http://nuc.local:4747/" })], { "/api/launch": () => ({ json: { url: "http://nuc.local:4747/#k=abc" } }) });
    const go = vi.fn();
    render(<Hub go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Outpost Mae, running" }));
    expect(screen.getByText("nuc.local:4747")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Enter" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/nuc\.local:4747\/\?arrive=\d+%2C\d+%2C[\d.]+#k=abc$/)));
  });

  it("says how long ago in plain words", () => {
    const now = Date.UTC(2026, 10, 23, 12);
    expect(ago(now - 30_000, now)).toBe("just now");
    expect(ago(now - 5 * 60_000, now)).toBe("5 minutes ago");
    expect(ago(now - 3_600_000, now)).toBe("1 hour ago");
    expect(ago(now - 3 * 86_400_000, now)).toBe("3 days ago");
  });
});

describe("the star chart's first words: what The Outpost is, and what to do next", () => {
  const about = () => within(screen.getByRole("region", { name: "About The Outpost" }));
  // The line under the sentence, once the chart has been read ("Reading the chart…" is a status too).
  const nextStep = async () => within(await waitFor(() => {
    const line = within(screen.getByRole("region", { name: "About The Outpost" })).getByRole("status");
    return line;
  }));

  it("says what The Outpost is in a sentence, with the Tour a click away", async () => {
    serve([outpost({})]);
    render(<Hub />);
    await screen.findByRole("button", { name: "Outpost Mae, stopped" });
    expect(about().getByText(/^The Outpost is a team of AI agents that works on your own machine: you ask, a lead plans the work and hands it to the team, and anything that matters waits for your OK\./)).toBeTruthy();
    const tour = about().getByRole("link", { name: "Take the Tour" });
    expect(tour.getAttribute("href")).toBe("https://outpostmae.app/about"); // nothing is running to serve it, so the public one
    expect(tour.getAttribute("target")).toBe("_blank");
  });

  it("the Tour is the running outpost's own page when one is running, and the public one otherwise", async () => {
    const stopped = outpost({}), running = outpost({ id: "work", name: "Work", port: 4748, here: false, running: true });
    expect(TOUR).toBe("https://outpostmae.app/about");
    expect(tourOf(null)).toBe(TOUR);
    expect(tourOf([])).toBe(TOUR);
    expect(tourOf([stopped])).toBe(TOUR);
    expect(tourOf([stopped, running], "mae.local")).toBe("http://mae.local:4748/splash");
    serve([stopped, running]);
    render(<Hub />);
    await screen.findByRole("button", { name: "Outpost Work, running" });
    expect(about().getByRole("link", { name: "Take the Tour" }).getAttribute("href")).toBe(`http://${location.hostname}:4748/splash`);
  });

  it("with no outposts yet, it says so and Make an outpost opens the naming panel", async () => {
    serve([]);
    render(<Hub />);
    const next = await nextStep();
    expect(next.getByText("There are no outposts yet.")).toBeTruthy();
    expect(next.getByText("Make your first one: it starts empty, with a team, memory and settings of its own.")).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "A new outpost" })).toBeNull();
    fireEvent.click(next.getByRole("button", { name: "Make an outpost" }));
    expect(screen.getByRole("complementary", { name: "A new outpost" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("Name the new outpost"));
    // While you're naming one, the line steps aside; the sentence about The Outpost stays.
    expect(screen.queryByText("There are no outposts yet.")).toBeNull();
    expect(about().getByRole("link", { name: "Take the Tour" })).toBeTruthy();
  });

  it("with none running, it offers to launch the one you were in last", async () => {
    const calls = serve([outpost({ lastActive: Date.now() - 5 * 3_600_000 }), outpost({ id: "work", name: "Work", port: 4748, here: false, lastActive: Date.now() - 3_600_000 })], {
      "/api/launch": () => ({ json: { url: "http://127.0.0.1:4748/#k=abc" } }),
    });
    const go = vi.fn();
    render(<Hub go={go} />);
    const next = await nextStep();
    expect(next.getByText("No outpost is running.")).toBeTruthy();
    expect(next.getByText("Launch one to go in: it starts, and this page takes you to it, signed in. Or pick another on the chart.")).toBeTruthy();
    expect(next.queryByRole("button", { name: /^Enter/ })).toBeNull();
    fireEvent.click(next.getByRole("button", { name: "Launch Work" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/127\.0\.0\.1:4748\/\?arrive=\d+%2C\d+%2C[\d.]+#k=abc$/)));
    expect(calls.find((c) => c.path === "/api/launch")?.body).toEqual({ id: "work" });
  });

  it("with only one outpost and it stopped, there's no other to pick; while one is starting it says that and offers nothing", async () => {
    serve([outpost({})]);
    const { unmount } = render(<Hub />);
    const next = await nextStep();
    expect(next.getByText("Launch one to go in: it starts, and this page takes you to it, signed in.")).toBeTruthy();
    expect(next.getByRole("button", { name: "Launch Mae" })).toBeTruthy();
    unmount();
    serve([outpost({ starting: true })]);
    render(<Hub />);
    const wait = await nextStep();
    expect(wait.getByText("An outpost is starting…")).toBeTruthy();
    expect(wait.queryByRole("button")).toBeNull();
  });

  it("with some running, it says how many and offers to enter the running one you were in last", async () => {
    const calls = serve([
      outpost({ lastActive: Date.now() - 60_000 }), // the latest of all, but stopped
      outpost({ id: "work", name: "Work", port: 4748, here: false, running: true, lastActive: Date.now() - 2 * 3_600_000 }),
      outpost({ id: "play", name: "Play", port: 4749, here: false, running: true, lastActive: Date.now() - 3_600_000 }),
    ], { "/api/launch": () => ({ json: { url: "http://127.0.0.1:4749/#k=abc" } }) });
    const go = vi.fn();
    render(<Hub go={go} />);
    const next = await nextStep();
    expect(next.getByText("2 of 3 are running.")).toBeTruthy();
    expect(next.getByText("Go into one that's running, or pick another on the chart to launch it.")).toBeTruthy();
    expect(next.queryByRole("button", { name: /^Launch/ })).toBeNull();
    fireEvent.click(next.getByRole("button", { name: "Enter Play" }));
    // In a browser, entering one that's running goes through the star loop's burst too, with the mark on the address
    await waitFor(() => expect(go).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/127\.0\.0\.1:4749\/\?arrive=\d+%2C\d+%2C[\d.]+#k=abc$/)));
    expect(calls.find((c) => c.path === "/api/launch")?.body).toEqual({ id: "play" });
  });

  it("in the desktop app, entering one that's running goes straight to its window, with no star loop", async () => {
    vi.stubGlobal("navigator", { ...navigator, userAgent: `${navigator.userAgent} Electron/39.0.0` });
    serve([outpost({ id: "work", name: "Work", port: 4748, here: false, running: true })], { "/api/launch": () => ({ json: { url: "http://127.0.0.1:4748/#k=abc" } }) });
    const go = vi.fn();
    render(<Hub go={go} />);
    fireEvent.click((await nextStep()).getByRole("button", { name: "Enter Work" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("http://127.0.0.1:4748/#k=abc"));
    expect(document.querySelector("main.hub")!.hasAttribute("data-fold")).toBe(false);
  });

  it("one of one running reads in the singular", async () => {
    serve([outpost({ running: true })]);
    render(<Hub />);
    const next = await nextStep();
    expect(next.getByText("1 of 1 is running.")).toBeTruthy();
    expect(next.getByRole("button", { name: "Enter Mae" })).toBeTruthy();
  });
});

describe("the star chart's Updates", () => {
  const status = (over: object = {}) => ({ branch: "main", upstream: "origin/main", head: "aaaaaaaaaaaa", running: "aaaaaaaaaaaa", behind: 0, ahead: 0, commits: [], checked: new Date().toISOString(), restart: false, canRestart: true, ...over });

  it("says how many updates are waiting, lists them, and updates, then asks for a restart", async () => {
    const calls = serve([outpost({ running: true, ours: true })], {
      "/api/update": (body) => body
        ? { json: { did: ["Moved main forward 2 commits, to origin/main."], status: status({ head: "bbbbbbbbbbbb", restart: true }) } }
        : { json: status({ behind: 2, commits: [{ sha: "bbbbbbb", subject: "Adds b", when: new Date().toISOString() }, { sha: "ccccccc", subject: "Adds a", when: new Date().toISOString() }] }) },
      "/api/update?fresh=1": () => ({ json: status({ behind: 2, commits: [{ sha: "bbbbbbb", subject: "Adds b", when: new Date().toISOString() }] }) }),
      "/api/quitting": () => ({ json: { stops: [{ name: "Mae", runs: 1 }] } }),
      "/api/restart": () => ({ json: { restarting: true } }),
    });
    render(<Hub />);
    const button = await screen.findByRole("button", { name: /^Updates/ });
    await waitFor(() => expect(button.textContent).toBe("Updates2"));
    fireEvent.click(button);
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    expect(await within(panel).findByText("Adds b")).toBeTruthy();
    expect(calls.some((c) => c.path === "/api/update?fresh=1")).toBe(true);

    fireEvent.click(within(panel).getByRole("button", { name: "Update" }));
    expect(await within(panel).findByText("Moved main forward 2 commits, to origin/main.")).toBeTruthy();
    expect(within(panel).getByText(/Restart Outpost to use the new code/)).toBeTruthy();
    expect(await within(panel).findByText(/1 run is going/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Restart anyway" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/restart")).toBe(true));
    expect(within(panel).getByRole("button", { name: "Restarting…" })).toBeTruthy();
    expect(within(document.body).getByText("Restarting Outpost…").closest(".starloop")).toBeTruthy(); // the star loop covers the wait
  });

  it("offers a restart at any time when something will start the chart again, and says what it stops", async () => {
    const calls = serve([outpost({ running: true, ours: true })], {
      "/api/update": () => ({ json: status() }),
      "/api/update?fresh=1": () => ({ json: status() }),
      "/api/quitting": () => ({ json: { stops: [{ name: "Mae", runs: 0 }] } }),
      "/api/restart": () => ({ json: { restarting: true, boot: "aaaaaaaaaaaa" } }),
    });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: /^Updates/ }));
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    expect(await within(panel).findByText(/up to date/)).toBeTruthy();
    expect(await within(panel).findByText(/then starts them all again: Mae/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Restart" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/restart")).toBe(true));
    expect(within(panel).getByRole("button", { name: "Restarting…" })).toBeTruthy();
  });

  it("explains why a checkout on another branch can't be updated, and offers no Update", async () => {
    serve([outpost({})], {
      "/api/update": () => ({ json: status({ branch: "feature", behind: 1, blocked: "This checkout is on the branch feature, not main." }) }),
      "/api/update?fresh=1": () => ({ json: status({ branch: "feature", behind: 1, blocked: "This checkout is on the branch feature, not main." }) }),
    });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: /^Updates/ }));
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    expect(await within(panel).findByText(/on the branch feature/)).toBeTruthy();
    expect((within(panel).getByRole("button", { name: "Update" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("with what's built behind the code here, says so and offers a restart, though the commit is the one running", async () => {
    const stale = () => ({ json: status({ restart: true, builds: { needed: ["page", "server"], says: "The page and server aren't built from the code here now." } }) });
    serve([outpost({})], { "/api/update": stale, "/api/update?fresh=1": stale, "/api/quitting": () => ({ json: { stops: [] } }) });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: /^Updates/ }));
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    expect(await within(panel).findByText(/The page and server aren't built from the code here now/)).toBeTruthy();
    expect(within(panel).getByText("Restart Outpost to use the new code.")).toBeTruthy();
    expect(within(panel).queryByText(/up to date/)).toBeNull();
    expect(within(panel).getByRole("button", { name: "Restart" })).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "Update" })).toBeNull();
  });

  it("with a restart due, still updates past code that isn't built, and otherwise waits for the restart", async () => {
    for (const needed of [["page"], []]) {
      const due = () => ({ json: status({ head: "bbbbbbbbbbbb", restart: true, behind: 1, commits: [{ sha: "ccccccc", subject: "Mends the page", when: new Date().toISOString() }], builds: { needed, says: "What the builds say." } }) });
      serve([outpost({})], { "/api/update": due, "/api/update?fresh=1": due, "/api/quitting": () => ({ json: { stops: [] } }) });
      const { unmount } = render(<Hub />);
      fireEvent.click(await screen.findByRole("button", { name: /^Updates/ }));
      const panel = await screen.findByRole("complementary", { name: "Updates" });
      expect(await within(panel).findByText(/What the builds say\./)).toBeTruthy();
      expect(within(panel).getByRole("button", { name: "Restart" })).toBeTruthy();
      expect(!!within(panel).queryByRole("button", { name: "Update" })).toBe(needed.length > 0);
      expect(!!within(panel).queryByText("Mends the page")).toBe(needed.length > 0);
      unmount();
    }
  });

  it("the Updates button says why a restart is due, and still how many updates are waiting", async () => {
    for (const [due, why] of [
      [{ head: "bbbbbbbbbbbb" }, /^The code here has moved on since Outpost started/],
      [{ builds: { needed: ["page"], says: "The page isn't built from the code here now." } }, /^Outpost isn't running a build of the code here now/],
      [{}, /^Packages were installed after Outpost started/],
    ] as const) for (const behind of [0, 2]) {
      const now = () => ({ json: status({ restart: true, behind, ...due }) });
      serve([outpost({})], { "/api/update": now, "/api/update?fresh=1": now, "/api/quitting": () => ({ json: { stops: [] } }) });
      const { unmount } = render(<Hub />);
      const button = await screen.findByRole("button", { name: /^Updates/ });
      await waitFor(() => expect(button.textContent).toBe(`Updatesrestart${behind || ""}`));
      expect(button.title).toMatch(why);
      expect(/2 updates to Outpost waiting$/.test(button.title)).toBe(behind > 0);
      unmount();
    }
  });

  it("under npm start, says how to restart instead of offering to", async () => {
    serve([outpost({})], {
      "/api/update": () => ({ json: status({ head: "bbbbbbbbbbbb", restart: true, canRestart: false }) }),
      "/api/update?fresh=1": () => ({ json: status({ head: "bbbbbbbbbbbb", restart: true, canRestart: false }) }),
      "/api/quitting": () => ({ json: { stops: [] } }),
    });
    render(<Hub />);
    const button = await screen.findByRole("button", { name: /^Updates/ });
    await waitFor(() => expect(button.textContent).toBe("Updatesrestart"));
    fireEvent.click(button);
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    expect(await within(panel).findByText(/run npm start again|npm start/)).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: /^Restart/ })).toBeNull();
  });

  it("when the app that kept the chart has gone, says what the chart says instead of pointing at a terminal", async () => {
    const cantRestart = "The desktop app that started the star chart has gone, so nothing would start it and its outposts again. Open Outpost: it takes this chart over, and Restart works from there.";
    const orphan = () => ({ json: status({ head: "bbbbbbbbbbbb", restart: true, canRestart: false, cantRestart }) });
    serve([outpost({})], { "/api/update": orphan, "/api/update?fresh=1": orphan, "/api/quitting": () => ({ json: { stops: [] } }) });
    render(<Hub />);
    const button = await screen.findByRole("button", { name: /^Updates/ });
    await waitFor(() => expect(button.textContent).toBe("Updatesrestart"));
    fireEvent.click(button);
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    expect(await within(panel).findByText(cantRestart)).toBeTruthy();
    expect(within(panel).getAllByText(cantRestart).length).toBe(1);
    expect(within(panel).queryByText(/started in a terminal/)).toBeNull();
    expect(within(panel).queryByRole("button", { name: /^Restart/ })).toBeNull();
  });

  it("says why there's no Restart when the app has gone, with no update waiting on one too", async () => {
    const cantRestart = "The desktop app that started the star chart has gone, so nothing would start it and its outposts again. Open Outpost: it takes this chart over, and Restart works from there.";
    const orphan = () => ({ json: status({ canRestart: false, cantRestart }) });
    serve([outpost({})], { "/api/update": orphan, "/api/update?fresh=1": orphan, "/api/quitting": () => ({ json: { stops: [] } }) });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: /^Updates/ }));
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    expect(await within(panel).findByText(cantRestart)).toBeTruthy();
    expect(within(panel).getAllByText(cantRestart).length).toBe(1);
    expect(within(panel).queryByRole("button", { name: /^Restart/ })).toBeNull();
  });

  it("says when a stopped outpost is on the list to start again, and takes it off", async () => {
    let listed = true;
    const now = () => ({ json: { outposts: [outpost({ listed })] } });
    const calls = serve([], { "/api/outposts": now, "/api/stop": () => { listed = false; return now(); } });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: /^Outpost Mae/ }));
    expect(await screen.findByText(/on the star chart's list/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Don't start it again" }), AWAY);
    await waitFor(() => expect(screen.queryByText(/on the star chart's list/)).toBeNull());
    expect(calls.find((c) => c.path === "/api/stop")?.body).toEqual({ id: "_here" });
    expect(screen.queryByRole("button", { name: "Don't start it again" })).toBeNull();
  });

  it("offers Stop for an outpost that's starting, and nothing about the list for one that's up", async () => {
    const calls = serve([outpost({ starting: true, listed: true }), outpost({ id: "work", name: "Work", running: true, ours: true, listed: true })], { "/api/stop": () => ({ json: { outposts: [outpost({})] } }) });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: /^Outpost Work/ }));
    expect(await screen.findByRole("button", { name: "Stop" })).toBeTruthy();
    expect(screen.queryByText(/on the star chart's list/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Outpost Mae/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }), AWAY);
    await waitFor(() => expect(calls.find((c) => c.path === "/api/stop")?.body).toEqual({ id: "_here" }));
  });

  it("lets what an update left be finished offline, but not while an update is still going", async () => {
    let more: object = { unfinished: "The last update didn't finish: npm install failed.", error: "offline" };
    const now = () => ({ json: status(more) });
    serve([outpost({})], { "/api/update": now, "/api/update?fresh=1": now, "/api/quitting": () => ({ json: { stops: [] } }) });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: /^Updates/ }));
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    const again = await within(panel).findByRole("button", { name: "Update again" });
    await waitFor(() => expect((again as HTMLButtonElement).disabled).toBe(false));
    more = { unfinished: "An update is under way.", underway: true };
    fireEvent.click(within(panel).getByRole("button", { name: "Look again" }));
    expect(((await within(panel).findByRole("button", { name: "Updating…" })) as HTMLButtonElement).disabled).toBe(true);
    expect(within(panel).queryByRole("button", { name: /^Restart/ })).toBeNull();
  });

  it("with work going in an outpost, says what's going and updates only once told to", async () => {
    const waiting = () => ({ json: status({ behind: 1, commits: [{ sha: "bbbbbbb", subject: "Adds b", when: new Date().toISOString() }] }) });
    const calls = serve([outpost({ running: true, ours: true })], {
      "/api/update": (body) => !body ? waiting()
        : (body as { anyway?: boolean }).anyway ? { json: { did: ["Moved main forward 1 commit, to origin/main."], status: status({ head: "bbbbbbbbbbbb", restart: true }) } }
        : { status: 409, json: { error: "A run is going in Mae. Nothing was updated.", going: [{ name: "Mae", running: 1, queued: 0 }, { name: "Lab", running: 0, queued: 0, unsure: true }] } },
      "/api/update?fresh=1": waiting,
      "/api/quitting": () => ({ json: { stops: [{ name: "Mae", runs: 1 }] } }),
    });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: /^Updates/ }));
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    const asked = () => calls.filter((c) => c.path === "/api/update" && c.body).map((c) => c.body);
    const update = await within(panel).findByRole("button", { name: "Update" });
    await waitFor(() => expect((update as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(update);
    expect(await within(panel).findByText("A run is going in Mae. What's going in Lab can't be told.")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Not now" }));
    expect(within(panel).queryByText(/can't be told/)).toBeNull();
    expect(asked()).toEqual([{}]);

    fireEvent.click(within(panel).getByRole("button", { name: "Update" }));
    fireEvent.click(await within(panel).findByRole("button", { name: "Update anyway" }));
    expect(await within(panel).findByText("Moved main forward 1 commit, to origin/main.")).toBeTruthy();
    expect(asked()).toEqual([{}, {}, { anyway: true }]);
  });

  it("asks before an update on a chart whose app has gone too, and offers no restart before or after it", async () => {
    const cantRestart = "The desktop app that started the star chart has gone. Open Outpost: it takes this chart over, and Restart works from there.";
    const orphan = { canRestart: false, cantRestart };
    let done = false;
    const now = () => ({ json: done ? status({ ...orphan, head: "bbbbbbbbbbbb", restart: true }) : status({ ...orphan, behind: 1 }) });
    serve([outpost({ running: true, ours: true })], {
      "/api/update": (body) => {
        if (!body) return now();
        if (!(body as { anyway?: boolean }).anyway) return { status: 409, json: { error: "A run is going in Mae. Nothing was updated.", going: [{ name: "Mae", running: 1, queued: 0 }], status: now().json } };
        done = true;
        return { json: { did: ["Moved main forward 1 commit, to origin/main."], status: now().json } };
      },
      "/api/update?fresh=1": now,
      "/api/quitting": () => ({ json: { stops: [{ name: "Mae", runs: 1 }] } }),
    });
    render(<Hub />);
    fireEvent.click(await screen.findByRole("button", { name: /^Updates/ }));
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    const noRestart = () => {
      expect(within(panel).getAllByText(cantRestart).length).toBe(1);
      expect(within(panel).queryByText(/starts them all again/)).toBeNull();
      expect(within(panel).queryByRole("button", { name: /^Restart/ })).toBeNull();
    };
    const update = await within(panel).findByRole("button", { name: "Update" });
    await waitFor(() => expect((update as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(update);
    expect(await within(panel).findByText("A run is going in Mae.")).toBeTruthy();
    noRestart();
    fireEvent.click(within(panel).getByRole("button", { name: "Update anyway" }));
    expect(await within(panel).findByText("Moved main forward 1 commit, to origin/main.")).toBeTruthy();
    noRestart();
  });

  it("after an update that didn't finish, offers it again and holds the restart back until it has", async () => {
    const unfinished = "The last update didn't finish: npm install failed. Update again to finish it, before Outpost restarts.";
    let left: string | undefined = unfinished;
    const now = () => ({ json: status({ head: "bbbbbbbbbbbb", restart: true, unfinished: left }) });
    serve([outpost({ running: true, ours: true })], {
      "/api/update": (body) => {
        if (!body) return now();
        left = undefined;
        return { json: { did: ["Installed packages: package.json changed."], status: now().json } };
      },
      "/api/update?fresh=1": now,
      "/api/quitting": () => ({ json: { stops: [] } }),
    });
    render(<Hub />);
    const button = await screen.findByRole("button", { name: /^Updates/ });
    await waitFor(() => expect(button.textContent).toBe("Updatesunfinished"));
    fireEvent.click(button);
    const panel = await screen.findByRole("complementary", { name: "Updates" });
    expect(await within(panel).findByText(unfinished)).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: /^Restart/ })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Update again" }));
    expect(await within(panel).findByText("Installed packages: package.json changed.")).toBeTruthy();
    expect(await within(panel).findByRole("button", { name: "Restart" })).toBeTruthy();
  });
});
