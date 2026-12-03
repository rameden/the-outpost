// Bug reports in the Browser panel, against a stand-in server: the bar while recording (a note,
// the mark, stopping into a saved report or a discarded one) and a report opened to read (its
// steps and pictures, what failed, and a ticket drafted from it into the ticket's own form).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BugReport } from "../../../src/shared/bugreport.ts";
import { ticketsNow, closeTicket } from "../stores/tickets.store.ts";
import { LookbackMenu } from "./LookbackMenu.tsx";
import { RecordBar } from "./RecordBar.tsx";
import { ReportForm } from "./ReportForm.tsx";
import { ReportView } from "./ReportView.tsx";

const at = "http://localhost:5173/app";
const report: BugReport = {
  version: 1, id: "br-abcd1234", title: "Save does nothing", created: "2026-12-02T15:04:00.000Z", duration: 9500,
  start: { url: at, title: "App" }, end: { url: at, title: "App" }, viewport: { width: 1280, height: 800, scale: 2 }, scheme: "auto", userAgent: "Chrome",
  actual: "Nothing is saved", expected: "The name is saved",
  steps: [
    { n: 1, at: 0, url: at, kind: "navigate", to: at, how: "start", shot: "1.jpg" },
    { n: 2, at: 1200, url: at, kind: "type", target: { tag: "input", role: "textbox", name: "Name", css: "#name" }, text: "Ada", shot: "2.jpg" },
    { n: 3, at: 2000, url: at, kind: "type", target: { tag: "input", label: "Passcode", css: "#pass" }, text: "", masked: true },
    { n: 4, at: 4000, url: at, kind: "click", target: { tag: "button", role: "button", name: "Save", css: "#save" }, x: 1, y: 1, shot: "4.jpg" },
    { n: 5, at: 6000, url: at, kind: "note", text: "Right here", wrong: true, shot: "5.jpg" },
  ],
  console: [{ at: 4300, level: "error", text: "Save failed with 500" }, { at: 100, level: "log", text: "ready" }],
  network: [{ at: 4200, method: "POST", url: `${at.replace("/app", "")}/api/save`, type: "Fetch", status: 500, statusText: "Internal Server Error", requestBody: '{"name":"Ada","passcode":"[masked]"}', responseBody: '{"error":"no table"}' },
    { at: 50, method: "GET", url: at, type: "Document", status: 200 }],
  endShot: "end.jpg",
};
const posts: { path: string; body: any }[] = [];
let answers: Record<string, { status: number; body: unknown }>;

beforeEach(() => {
  posts.length = 0; answers = {};
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method === "POST") posts.push({ path, body });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (answers[path]) return json(answers[path].body, answers[path].status);
    if (path.startsWith("/api/browser/report?id=")) return json({ report });
    if (path === "/api/browser/report/draft") return json({ draft: { title: "Fix save", criteria: ["It saves"], description: "Bug report `br-abcd1234`", labels: ["bug"], priority: "medium", from: { kind: "report", id: "br-abcd1234", title: report.title } } });
    if (path === "/api/browser/record/stop") return json({ report: body.discard ? null : { id: "br-abcd1234", title: body.title || "Bug on localhost", created: report.created, url: at, steps: 3, errors: 0, failed: 0 } });
    if (path.startsWith("/api/browser/record/")) return json({ recording: { tab: "t1", since: 1, steps: 4 } });
    return json({});
  }));
});
afterEach(() => { cleanup(); closeTicket(); vi.unstubAllGlobals(); });

const bar = (over: { front?: string; onSaved?: (r: any) => void; onError?: (e: unknown) => void; onShow?: (t: string) => void } = {}) =>
  render(<RecordBar recording={{ tab: "t1", since: 1, steps: 3 }} front={over.front ?? "t1"} onShow={over.onShow ?? (() => {})} onSaved={over.onSaved ?? (() => {})} onError={over.onError ?? (() => {})} />);

test("while recording: a note goes in where you are, and Went wrong here marks the moment with it", async () => {
  bar();
  expect(screen.getByRole("status", { name: "Recording a bug report, 3 steps" })).toBeTruthy();
  const note = screen.getByLabelText("A note for the recording") as HTMLInputElement;
  expect((screen.getByRole("button", { name: "Add note" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(note, { target: { value: "the list is empty" } });
  fireEvent.keyDown(note, { key: "Enter" });
  await waitFor(() => expect(posts).toEqual([{ path: "/api/browser/record/note", body: { tab: "t1", text: "the list is empty", wrong: false } }]));
  await waitFor(() => expect(note.value).toBe(""));
  fireEvent.click(screen.getByRole("button", { name: /Went wrong here/ }));
  await waitFor(() => expect(posts[1]).toEqual({ path: "/api/browser/record/note", body: { tab: "t1", text: "", wrong: true } }));
});

test("stopping asks what happened and what you expected, then saves the report; or keeps recording, or discards", async () => {
  const saved = vi.fn();
  bar({ onSaved: saved });
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  const form = screen.getByRole("form", { name: "Save the bug report" });
  fireEvent.click(within(form).getByRole("button", { name: "Keep recording" }));
  expect(posts).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  fireEvent.change(screen.getByLabelText("What happened"), { target: { value: "Nothing is saved" } });
  fireEvent.change(screen.getByLabelText("What you expected"), { target: { value: "The name is saved" } });
  fireEvent.click(screen.getByRole("button", { name: "Save report" }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.objectContaining({ id: "br-abcd1234" })));
  expect(posts).toEqual([{ path: "/api/browser/record/stop", body: { tab: "t1", title: "", actual: "Nothing is saved", expected: "The name is saved" } }]);

  cleanup(); posts.length = 0; saved.mockClear();
  bar({ onSaved: saved });
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(posts).toEqual([{ path: "/api/browser/record/stop", body: { tab: "t1", discard: true } }]));
  expect(saved).not.toHaveBeenCalled();
});

test("on another tab the bar says a recording is under way and shows its tab; what the server turns down is said", async () => {
  const show = vi.fn(), failed = vi.fn();
  bar({ front: "t2", onShow: show });
  expect(screen.getByText("Recording another tab (3 steps).")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show" }));
  expect(show).toHaveBeenCalledWith("t1");
  cleanup();
  answers["/api/browser/record/note"] = { status: 409, body: { error: "That tab isn't being recorded." } };
  bar({ onError: failed });
  fireEvent.click(screen.getByRole("button", { name: /Went wrong here/ }));
  await waitFor(() => expect(failed).toHaveBeenCalled());
});

test("a report opens on where it went wrong: its steps in words, a masked step said as one, and each step's picture a click away", async () => {
  render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} />);
  const view = await screen.findByRole("region", { name: "Bug report: Save does nothing" });
  expect(within(view).getByText("Nothing is saved")).toBeTruthy();
  expect(within(view).getByText("The name is saved")).toBeTruthy();
  const shot = () => within(view).getByRole("img") as HTMLImageElement;
  expect(shot().alt).toBe("The page after step 5");
  expect(shot().getAttribute("src")).toContain("/api/browser/report/shot?id=br-abcd1234&name=5.jpg");
  const lines = within(view).getAllByRole("listitem").map((li) => li.querySelector(".browser-report-line")?.textContent);
  expect(lines).toEqual([`Open ${at}`, 'Type "Ada" into textbox "Name"', 'Type into the field labelled "Passcode" (masked: a password or card field)', 'Click button "Save"', "This is where it went wrong: Right here", "Stopped on /app"]);
  expect((within(view).getByRole("button", { name: /Type into the field labelled/ }) as HTMLButtonElement).disabled).toBe(true); // (no picture was taken of it)
  fireEvent.click(within(view).getByRole("button", { name: /Click button "Save"/ }));
  expect(shot().alt).toBe("The page after step 4");
  fireEvent.click(within(view).getByRole("button", { name: /Stopped on/ }));
  expect(shot().alt).toBe("The page as you left it");
});

test("a report's console and network say what failed and after which step, with what was sent and answered", async () => {
  render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} />);
  const view = await screen.findByRole("region", { name: /Bug report/ });
  expect(within(view).getByRole("tab", { name: /Console/ }).textContent).toBe("Console1");
  fireEvent.click(within(view).getByRole("tab", { name: /Console/ }));
  const error = within(view).getByText("Save failed with 500").closest("li")!;
  expect(error.className).toBe("error");
  expect(error.textContent).toContain("after step 4");
  fireEvent.click(within(view).getByRole("tab", { name: /Network/ }));
  const post = within(view).getByText("POST /api/save → 500 Internal Server Error").closest("li")!;
  expect(post.className).toBe("error");
  expect(post.textContent).toContain('{"name":"Ada","passcode":"[masked]"}');
  expect(post.textContent).toContain('{"error":"no table"}');
});

test("Draft a ticket opens the ticket's own form with the draft, and files nothing itself", async () => {
  render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Draft a ticket" }));
  await waitFor(() => expect(ticketsNow().showing).toEqual({ fresh: expect.objectContaining({ title: "Fix save", labels: ["bug"], from: { kind: "report", id: "br-abcd1234", title: "Save does nothing" } }) }));
  expect(posts.map((p) => p.path)).toEqual(["/api/browser/report/draft"]);
});

test("a report that has gone says so", async () => {
  answers["/api/browser/report?id=br-abcd1234"] = { status: 404, body: { error: "That report isn't there any more." } };
  render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} />);
  expect((await screen.findByRole("alert")).textContent).toContain("isn't there any more");
});

test("the last five minutes: off, the clock's menu turns it on; on, it's lit and offers Report, Pause and Turn off", async () => {
  const onReport = vi.fn();
  const { rerender } = render(<LookbackMenu canReport onReport={onReport} onError={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "The last five minutes: off" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Keep the last five minutes" }));
  await waitFor(() => expect(posts).toEqual([{ path: "/api/browser/lookback", body: { on: true } }]));

  rerender(<LookbackMenu lookback={{ since: 1 }} canReport onReport={onReport} onError={() => {}} />);
  const clock = screen.getByRole("button", { name: "The last five minutes: keeping the last five minutes" });
  expect(clock.className).toContain("on");
  fireEvent.click(clock);
  fireEvent.click(screen.getByRole("menuitem", { name: "Report what just happened…" }));
  expect(onReport).toHaveBeenCalled();
  fireEvent.click(clock);
  fireEvent.click(screen.getByRole("menuitem", { name: /Pause/ }));
  await waitFor(() => expect(posts[1]).toEqual({ path: "/api/browser/lookback", body: { paused: true } }));

  rerender(<LookbackMenu lookback={{ since: 1, held: true }} canReport onReport={onReport} onError={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "The last five minutes: held while recording" }));
  expect((screen.getByRole("menuitem", { name: "Report what just happened…" }) as HTMLButtonElement).disabled).toBe(true);
});

test("Report what just happened asks where it went wrong too", () => {
  const onSave = vi.fn();
  render(<ReportForm label="Report what just happened" busy={false} wrong back="Cancel" onBack={() => {}} onSave={onSave} />);
  fireEvent.change(screen.getByLabelText("What happened"), { target: { value: "Save did nothing" } });
  fireEvent.change(screen.getByLabelText("Where it went wrong"), { target: { value: "after Save" } });
  fireEvent.click(screen.getByRole("button", { name: "Save report" }));
  expect(onSave).toHaveBeenCalledWith({ title: "", actual: "Save did nothing", expected: "", wrong: "after Save" });
  expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
});
