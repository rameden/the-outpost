// The page's error reporter: what it sends, and that it stays quiet and safe.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { installErrorReporting, reportError, resetReporter, setErrorView } from "./report-error.service.ts";

let calls: { path: string; body: any }[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  resetReporter();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, body: JSON.parse(String(init?.body)) });
    return new Response(null, { status: 204 });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test("sends message, stack, source and view", () => {
  setErrorView(() => "conversation");
  const e = new Error("boom");
  reportError(e, "render");
  expect(calls).toHaveLength(1);
  expect(calls[0].path).toBe("/api/client-error");
  expect(calls[0].body).toMatchObject({ message: "boom", source: "render", view: "conversation" });
  expect(calls[0].body.stack).toContain("boom");
});

test("caps lengths, and accepts things that aren't errors", () => {
  reportError(new Error("x".repeat(5000)), "window");
  expect(calls[0].body.message).toHaveLength(2000);
  const e = new Error("y"); e.stack = "s".repeat(20000);
  reportError(e, "window");
  expect(calls[1].body.stack).toHaveLength(8000);
  reportError("plain string", "promise");
  reportError(undefined, "promise");
  expect(calls[2].body.message).toBe("plain string");
  expect(calls[3].body.message).toBe("Unknown error");
});

test("a browser's notice that a layout ran late isn't an error, and isn't sent", () => {
  reportError("ResizeObserver loop completed with undelivered notifications.", "window");
  reportError("ResizeObserver loop limit exceeded", "window");
  expect(calls).toHaveLength(0);
  reportError(new Error("ResizeObserver is not defined"), "window"); // a real one that names it still goes
  expect(calls).toHaveLength(1);
});

test("the same message is sent once a minute", () => {
  reportError(new Error("same"), "window");
  reportError(new Error("same"), "window");
  expect(calls).toHaveLength(1);
  vi.advanceTimersByTime(61_000);
  reportError(new Error("same"), "window");
  expect(calls).toHaveLength(2);
});

test("at most ten a minute", () => {
  for (let i = 0; i < 25; i++) reportError(new Error(`e${i}`), "window");
  expect(calls).toHaveLength(10);
});

test("never throws, even when fetch does or rejects, or the view lookup fails", async () => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("down"); }));
  setErrorView(() => { throw new Error("no view"); });
  expect(() => reportError(new Error("a"), "window")).not.toThrow();
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  expect(() => reportError(new Error("b"), "window")).not.toThrow();
  await Promise.resolve();
});

test("window errors and unhandled rejections are reported", () => {
  installErrorReporting();
  window.dispatchEvent(new ErrorEvent("error", { error: new Error("from window"), message: "from window" }));
  const rej = new Event("unhandledrejection") as Event & { reason: unknown };
  rej.reason = new Error("from promise");
  window.dispatchEvent(rej);
  expect(calls.map((c) => [c.body.message, c.body.source])).toEqual([["from window", "window"], ["from promise", "promise"]]);
});
