// Opened with an out-of-date ?t= link: it's said once, on the line above the message box when
// this browser's own key still works, else on the sign-in page.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { signIn } from "../services/api.service.ts";
import { SignIn } from "./SignIn.tsx";
import { StatusLine } from "./StatusLine.tsx";

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); history.replaceState(null, "", "/"); });
const open = (good: string) => {
  vi.stubGlobal("fetch", vi.fn(async (_: string, init?: RequestInit) => new Response("{}", { status: (init?.headers as Record<string, string>)["x-camp-token"] === good ? 200 : 401 })));
  return signIn();
};

test("no key kept: the sign-in page says the link was out of date, and only then", async () => {
  history.replaceState(null, "", "/?t=stale");
  expect(await open("other")).toBe(false);
  render(<SignIn />);
  expect(screen.getByRole("status").textContent).toContain("That link was out of date");
  cleanup();
  await open("other"); // the plain address, next time
  render(<SignIn />);
  expect(screen.queryByRole("status")).toBeNull();
});

test("signed in all the same: the line says so, once", async () => {
  history.replaceState(null, "", "/?t=good"); // the camp's key gets kept
  expect(await open("good")).toBe(true);
  history.replaceState(null, "", "/?t=stale");
  expect(await open("good")).toBe(true);
  render(<StatusLine />);
  expect(screen.getByRole("status").textContent).toContain("That link was out of date, so the key in it wasn't used. You're still signed in");
  cleanup();
  render(<StatusLine />);
  expect(screen.getByRole("status").textContent).toBe("");
});
