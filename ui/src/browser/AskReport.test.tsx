// Reports from someone else, in the Browser panel: asking for one (an upload link made, shown once,
// taken back) and what an opened report says about where it came from.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BugReport } from "../../../src/shared/bugreport.ts";
import { AskReport } from "./AskReport.tsx";
import { ReportView } from "./ReportView.tsx";

const posts: { path: string; body: any }[] = [];
const waiting = [{ id: "abc123", name: "the save bug", made: "2026-12-02T15:00:00.000Z", expires: "2026-12-03T15:00:00.000Z" }];
const at = "https://app.example.com/orders";
const report: BugReport = {
  version: 1, id: "br-abcd1234", title: "Save does nothing", created: "2026-12-02T15:04:00.000Z", duration: 3000,
  start: { url: at, title: "Orders" }, end: { url: at, title: "Orders" }, viewport: { width: 1280, height: 800, scale: 1 }, scheme: "auto", userAgent: "Chrome",
  steps: [{ n: 1, at: 0, url: at, kind: "navigate", to: at, how: "start" }], console: [], network: [],
  from: { via: "link", at: "2026-12-02T16:00:00.000Z", name: "the save bug" },
};

beforeEach(() => {
  posts.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method === "POST") posts.push({ path, body });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (path === "/api/browser/report/links") return json({ links: [], addresses: ["https://mae.example.com"] });
    if (path === "/api/browser/report/link") return body.origin.startsWith("http") ? json({ link: `${body.origin}/api/report-inbox#tok-en_0123456789abcdefghijklmnop`, hours: 24, links: waiting }) : json({ error: "That address should start with https://" }, 400);
    if (path === "/api/browser/report/link/revoke") return json({ links: [] });
    if (path.startsWith("/api/browser/report?id=")) return json({ report });
    return json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("asking for a report makes a link for the address they reach the outpost at, shows it once, and can take it back", async () => {
  const errors: unknown[] = [];
  const wrote = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: wrote } });
  render(<AskReport onClose={() => {}} onError={(e) => errors.push(e)} />);
  const address = screen.getByLabelText(/The address they reach this outpost at/) as HTMLInputElement;
  await waitFor(() => expect(address.value).toBe("https://mae.example.com"), { timeout: 2000 });
  expect(screen.getByText(/The link doesn't open your relay's door/).textContent).toMatch(/on its sign-in list first.*scripts\/relay\/relay\.sh google.*save the report as a file/);
  fireEvent.change(screen.getByLabelText("What it's about"), { target: { value: "the save bug" } });
  fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
  const link = await screen.findByLabelText("The upload link") as HTMLInputElement;
  expect(link.value).toBe("https://mae.example.com/api/report-inbox#tok-en_0123456789abcdefghijklmnop");
  expect(posts[0]).toEqual({ path: "/api/browser/report/link", body: { name: "the save bug", origin: "https://mae.example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Copy" }));
  await waitFor(() => expect(wrote).toHaveBeenCalledWith(link.value));
  expect(screen.getByRole("list", { name: "Links waiting for a report" }).textContent).toContain("the save bug");
  fireEvent.click(screen.getByRole("button", { name: "Take back" }));
  await waitFor(() => expect(screen.queryByRole("list", { name: "Links waiting for a report" })).toBeNull());
  expect(posts[1]).toEqual({ path: "/api/browser/report/link/revoke", body: { id: "abc123" } });
  expect(screen.queryByLabelText("The upload link")).toBeNull();
  // An address the server won't have is said, not swallowed.
  fireEvent.change(address, { target: { value: "mae.example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
  await waitFor(() => expect(errors.length).toBe(1));
});

test("a report that came from outside says so where it's read", async () => {
  render(<ReportView id="br-abcd1234" onClose={() => {}} onDeleted={() => {}} onError={() => {}} />);
  const section = await screen.findByRole("region", { name: "Bug report: Save does nothing" });
  expect(section.textContent).toMatch(/Not recorded here: sent in through an upload link \(the save bug\) on .*someone else's account of a page/);
});
