// The Scheduled jobs page's line on the background watcher: on, or how to turn it on.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { BackgroundJobs } from "./BackgroundJobs.tsx";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function camp(answer: unknown) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(String(url)); return new Response(JSON.stringify(answer), { status: 200 }); }));
  return asked;
}

test("with a watcher installed, it says the watcher runs the jobs while the outpost is closed", async () => {
  const asked = camp({ on: true, command: null });
  render(<BackgroundJobs />);
  expect((await screen.findByTestId("background-jobs")).textContent).toBe("A background watcher runs the jobs while this outpost is closed.");
  expect(asked).toEqual(["/api/jobs/background"]);
});

test("without one, it says nothing runs them while it's closed, and gives the command that installs a watcher", async () => {
  camp({ on: false, command: "cd /code && npm run watch:install -- Work" });
  render(<BackgroundJobs />);
  const line = await screen.findByTestId("background-jobs");
  expect(line.textContent).toBe("Nothing runs the jobs while this outpost is closed. To install a background watcher that does, run: cd /code && npm run watch:install -- Work");
  expect(line.querySelector("code")?.textContent).toBe("cd /code && npm run watch:install -- Work");
});

test("where there's no installer (not macOS), it says so without a command; if the camp can't say, nothing shows", async () => {
  camp({ on: false, command: null });
  render(<BackgroundJobs />);
  expect((await screen.findByTestId("background-jobs")).textContent).toBe("Nothing runs the jobs while this outpost is closed.");
  cleanup();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "no" }), { status: 500 })));
  render(<BackgroundJobs />);
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByTestId("background-jobs")).toBeNull();
});
