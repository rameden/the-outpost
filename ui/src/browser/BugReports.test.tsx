// Bug reports in the browser, against a stand-in server: the bar while recording (a note,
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
import { ConfirmHost } from "../components/Confirm.tsx";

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
    if (path === "/api/browser/report/draft") return json({ kept: !!body?.keep, draft: { title: "Fix save", criteria: ["It saves"], description: "Bug report `br-abcd1234`", labels: ["bug"], priority: "medium", from: { kind: "report", id: "br-abcd1234", title: report.title } } });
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

const NOTHING_OUT = { shots: [], requests: [], bodies: [], console: [], stacks: [], typed: [], notes: [], said: [], boxes: {} };

test("Draft a ticket shows what would leave this machine first and sends nothing; its own button drafts, and the ticket's form opens with the draft", async () => {
  render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Draft a ticket" }));
  const leaving = screen.getByLabelText("What leaves this machine");
  expect(posts).toEqual([]);
  expect(ticketsNow().showing).toBeNull();
  // Each part, with where it goes: the failed request and the console error (the rest stays here), every picture.
  expect(within(leaving).getByText(/POST http:\/\/localhost:5173\/api\/save → 500 Internal Server Error/).closest("li")!.textContent).toContain("Ticket · Crew's reading");
  expect(within(leaving).getByText("Save failed with 500")).toBeTruthy();
  expect(within(leaving).queryByText("ready")).toBeNull();
  expect(within(leaving).getByText(/1 other request and 1 other console line stay here/)).toBeTruthy();
  expect(within(leaving).getAllByRole("img").map((i) => i.getAttribute("alt"))).toEqual([
    "After step 1: Open http://localhost:5173/app", 'After step 2: Type "Ada" into textbox "Name"', 'After step 4: Click button "Save"', "After step 5: This is where it went wrong: Right here", "The page as it was left",
  ]);
  fireEvent.click(within(leaving).getByRole("button", { name: "Draft the ticket" }));
  await waitFor(() => expect(ticketsNow().showing).toEqual({ fresh: expect.objectContaining({ title: "Fix save", labels: ["bug"], from: { kind: "report", id: "br-abcd1234", title: "Save does nothing" } }) }));
  expect(posts).toEqual([{ path: "/api/browser/report/draft", body: { id: "br-abcd1234", cut: NOTHING_OUT, keep: true } }]);
  expect(screen.queryByLabelText("What leaves this machine")).toBeNull();
});

test("what's unticked, and the boxes drawn on a picture (in its own pixels), are exactly what's sent; Back sends nothing", async () => {
  const natural = (w: number, h: number) => [vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(w), vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(h)];
  const spies = [...natural(2560, 1600), vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 100, top: 50, width: 640, height: 400, right: 740, bottom: 450, x: 100, y: 50, toJSON: () => ({}) } as DOMRect)];
  try {
    render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Draft a ticket" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByLabelText("What leaves this machine")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Draft a ticket" }));
    const leaving = screen.getByLabelText("What leaves this machine");
    fireEvent.click(within(leaving).getByRole("checkbox", { name: /^Send what POST .*\/api\/save sent and was answered$/ }));
    fireEvent.click(within(leaving).getByRole("checkbox", { name: "Send the console line Save failed with 500" }));
    fireEvent.click(within(leaving).getByRole("checkbox", { name: 'Send the picture: After step 2: Type "Ada" into textbox "Name"' }));
    expect(within(leaving).getByText(/Save failed with 500/).closest("li")!.className).toBe("out");
    // Two boxes on step 1's picture, the first taken away again.
    // (jsdom has no pointer capture; the catalog's Redactor asks for it as a drag starts)
    (Element.prototype as unknown as { setPointerCapture?: () => void }).setPointerCapture ??= () => {};
    const canvas = within(leaving).getByAltText("After step 1: Open http://localhost:5173/app").parentElement!;
    const drag = (x0: number, y0: number, x1: number, y1: number) => {
      fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: x0, clientY: y0 });
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: x1, clientY: y1 });
      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: x1, clientY: y1 });
    };
    drag(110, 60, 120, 70);
    drag(260, 150, 164, 90); // (dragged up and to the left: the box is the same)
    const step1 = within(canvas.closest("li")!).getByRole("region", { name: "Block out" });
    expect(within(step1).getByText("2 hidden")).toBeTruthy();
    fireEvent.click(within(step1).getByRole("button", { name: "Show block 1 again" }));
    expect(within(leaving).getAllByRole("button", { name: /^Show block/ })).toHaveLength(1);
    // Typed text, what happened, and a note can be left out too.
    fireEvent.click(within(leaving).getByRole("checkbox", { name: "Send what was typed at step 2" }));
    fireEvent.click(within(leaving).getByRole("checkbox", { name: "Send what happened" }));
    fireEvent.click(within(leaving).getByRole("checkbox", { name: "Send the note at step 5" }));
    // And a whole picture blocked out from the keyboard.
    within(leaving).getByRole("button", { name: "Block out the whole picture: The page as it was left" }).focus();
    fireEvent.click(within(leaving).getByRole("button", { name: "Block out the whole picture: The page as it was left" }));
    fireEvent.click(within(leaving).getByRole("button", { name: "Draft the ticket" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ path: "/api/browser/report/draft", body: { id: "br-abcd1234", keep: true, cut: {
      ...NOTHING_OUT, shots: ["2.jpg"], bodies: [0], console: [0], typed: [1], notes: [4], said: ["actual"],
      boxes: { "1.jpg": [{ x: 256, y: 160, w: 384, h: 240 }], "end.jpg": [{ x: 0, y: 0, w: 2560, h: 1600 }] },
    } } });
  } finally { for (const s of spies) s.mockRestore(); }
});

test("a request left out goes whole, body and all; a box on a picture left out isn't sent", async () => {
  const spies = [vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) } as DOMRect)];
  try {
    render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Draft a ticket" }));
    const leaving = screen.getByLabelText("What leaves this machine");
    // Not kept with the report, whatever is left out, a body alone included, is said to be still in the crew's reading.
    fireEvent.click(within(leaving).getByRole("checkbox", { name: /^Keep with the report/ }));
    expect(within(leaving).getByRole("status").textContent).toBe("Not kept: only the ticket leaves these out. The crew will still be able to read the whole report.");
    fireEvent.click(within(leaving).getByRole("checkbox", { name: /^Send what POST .* sent and was answered$/ }));
    const post = within(leaving).getByRole("checkbox", { name: /^Send POST / }).closest("li")!;
    expect(post.textContent).toContain("Left out of the ticket; the crew can still read it in the report.");
    fireEvent.click(within(leaving).getByRole("checkbox", { name: /^Send POST / }));
    expect(within(leaving).queryByRole("checkbox", { name: /sent and was answered$/ })).toBeNull();
    expect(post.textContent).toContain("Left out of the ticket; the crew can still read it in the report.");
    (Element.prototype as unknown as { setPointerCapture?: () => void }).setPointerCapture ??= () => {};
    const canvas = within(leaving).getByAltText("The page as it was left").parentElement!;
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.click(within(leaving).getByRole("checkbox", { name: "Send the picture: The page as it was left" }));
    fireEvent.click(within(leaving).getByRole("button", { name: "Draft the ticket" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({ id: "br-abcd1234", keep: false, cut: { ...NOTHING_OUT, shots: ["end.jpg"], requests: [0] } });
  } finally { for (const s of spies) s.mockRestore(); }
});

test("what was kept with the report is where the next draft starts, Keep ticked; a report from outside says where it came from first", async () => {
  answers["/api/browser/report?id=br-abcd1234"] = { status: 200, body: { report: { ...report, from: { via: "link", at: "2026-12-03T09:00:00.000Z", name: "the save bug" } }, cut: { ...NOTHING_OUT, console: [0], shots: ["4.jpg"] } } };
  render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Draft a ticket" }));
  const leaving = screen.getByLabelText("What leaves this machine");
  expect(leaving.querySelector(".browser-leave-intro")!.textContent).toMatch(/Not recorded here: sent in through an upload link \(the save bug\) on 12\/03\/2026/);
  expect((within(leaving).getByRole("checkbox", { name: "Send the console line Save failed with 500" }) as HTMLInputElement).checked).toBe(false);
  expect((within(leaving).getByRole("checkbox", { name: 'Send the picture: After step 4: Click button "Save"' }) as HTMLInputElement).checked).toBe(false);
  expect((within(leaving).getByRole("checkbox", { name: /^Keep with the report/ }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(within(leaving).getByRole("button", { name: "Draft the ticket" }));
  await waitFor(() => expect(posts[0]?.body).toEqual({ id: "br-abcd1234", keep: true, cut: { ...NOTHING_OUT, console: [0], shots: ["4.jpg"] } }));
});

test("a draft the server refuses says why, and the preview stays open", async () => {
  const onError = vi.fn();
  answers["/api/browser/report/draft"] = { status: 400, body: { error: "Step 1's picture can't have parts blocked out here: leave it out instead." } };
  render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={onError} />);
  fireEvent.click(await screen.findByRole("button", { name: "Draft a ticket" }));
  fireEvent.click(screen.getByRole("button", { name: "Draft the ticket" }));
  await waitFor(() => expect(onError).toHaveBeenCalled());
  expect(String(onError.mock.calls[0][0]?.message ?? onError.mock.calls[0][0])).toContain("leave it out instead");
  expect(screen.getByLabelText("What leaves this machine")).toBeTruthy();
  expect(ticketsNow().showing).toBeNull();
});

test("everything that would leave is on the page: every piece of text of what goes, bodies, stacks and what the test finds an element by included", async () => {
  const { leavingOf, leavingText, noCut } = await import("../../../src/shared/reportcut.ts");
  const rich: BugReport = { ...report, from: { via: "file", at: "2026-12-03T09:00:00.000Z", name: "save-bug.zip" },
    steps: [...report.steps,
      { n: 90, at: 4500, url: at, kind: "click", target: { tag: "button", role: "button", name: "Pay now", testId: "pay-btn", css: "#pay" }, x: 1, y: 1 },
      { n: 91, at: 4600, url: at, kind: "select", target: { tag: "select", label: "Meal plan", css: "#meal" }, value: "veg-555", option: "Vegetarian dinner" }],
    console: [...report.console, { at: 4400, level: "error", text: "boom at checkout", source: "https://cdn.example/app.js", stack: "at payWith (app.js:10)" }] };
  answers["/api/browser/report?id=br-abcd1234"] = { status: 200, body: { report: rich } };
  render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Draft a ticket" }));
  const text = screen.getByLabelText("What leaves this machine").textContent!.replace(/\s+/g, " ");
  const model = leavingOf(rich, noCut(), true);
  expect(model.steps.flatMap((s) => s.finds ?? [])).toEqual(['data-testid "pay-btn"', 'value "veg-555"']);
  for (const s of leavingText(model)) if (s !== model.head.created) expect(text, s).toContain(s.replace(/\s+/g, " "));
});

test("putting back what the kept cut left out asks first, and says so to the server; adding to it asks nothing", async () => {
  answers["/api/browser/report?id=br-abcd1234"] = { status: 200, body: { report, cut: { ...NOTHING_OUT, console: [0], typed: [1] } } };
  render(<><ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} /><ConfirmHost /></>);
  fireEvent.click(await screen.findByRole("button", { name: "Draft a ticket" }));
  const leaving = screen.getByLabelText("What leaves this machine");
  // Adding to it asks nothing.
  fireEvent.click(within(leaving).getByRole("checkbox", { name: "Send what happened" }));
  fireEvent.click(within(leaving).getByRole("button", { name: "Draft the ticket" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].body).toEqual({ id: "br-abcd1234", keep: true, cut: { ...NOTHING_OUT, console: [0], typed: [1], said: ["actual"] } });
  posts.length = 0;
  fireEvent.click(await screen.findByRole("button", { name: "Draft a ticket" })); // (it now starts from what was just kept)
  const again = screen.getByLabelText("What leaves this machine");
  fireEvent.click(within(again).getByRole("checkbox", { name: "Send what was typed at step 2" })); // put back
  fireEvent.click(within(again).getByRole("button", { name: "Draft the ticket" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Put back what was left out?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(posts).toEqual([]);
  fireEvent.click(within(again).getByRole("button", { name: "Draft the ticket" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Put it back" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].body).toEqual({ id: "br-abcd1234", keep: true, replace: true, cut: { ...NOTHING_OUT, console: [0], said: ["actual"] } });
});

test("a kept cut that couldn't be read is said so, and drafting starts over only once you say to", async () => {
  answers["/api/browser/report?id=br-abcd1234"] = { status: 200, body: { report, cutBroken: true } };
  render(<><ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} /><ConfirmHost /></>);
  fireEvent.click(await screen.findByRole("button", { name: "Draft a ticket" }));
  const leaving = screen.getByLabelText("What leaves this machine");
  expect(within(leaving).getByRole("alert").textContent).toMatch(/couldn't be read\. Until you draft again, the crew is shown none of what could be left out/);
  fireEvent.click(within(leaving).getByRole("button", { name: "Draft the ticket" }));
  fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Start over?" })).getByRole("button", { name: "Start over" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].body).toEqual({ id: "br-abcd1234", keep: true, replace: true, cut: NOTHING_OUT });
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
