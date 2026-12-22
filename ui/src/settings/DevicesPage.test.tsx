// Settings → Devices & uploads: a count of the uploads that couldn't be read is said to be unknown,
// not "nothing to delete", and is read again.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TRY_AGAIN_FIRST_MS } from "../hooks/useRead.ts";
import type { CampState } from "../types/camp.ts";
import { Uploads } from "./DevicesPage.tsx";
import { camp } from "./settings.fixtures.tsx";

let answer: () => Response;
let asked = 0;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
beforeEach(() => {
  asked = 0;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => { asked++; return answer(); }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

test("a failed count says it couldn't be counted, never that there's nothing to delete, and is read again", async () => {
  answer = () => json({ error: "The uploads folder couldn't be read." }, 500);
  render(<Uploads S={camp() as unknown as CampState} refresh={() => {}} />);
  expect(screen.getByRole("button", { name: "Counting unused files…" })).toHaveProperty("disabled", true);
  await tick(0);
  expect(screen.queryByRole("button", { name: "Nothing unused to delete" })).toBeNull();
  expect(screen.getByRole("button", { name: "Unused files not counted" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("alert").textContent).toContain("Your uploads couldn't be counted: The uploads folder couldn't be read.");
  // By itself, a little later.
  answer = () => json({ files: 9, bytes: 4096, clearable: { batches: 1, files: 3, bytes: 2048 } });
  await tick(TRY_AGAIN_FIRST_MS);
  expect(asked).toBe(2);
  expect(screen.getByRole("button", { name: "Delete 3 unused now…" })).toHaveProperty("disabled", false);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("Try again counts at once; a count of none is the only thing that says nothing is unused", async () => {
  answer = () => json({ error: "No." }, 500);
  render(<Uploads S={camp() as unknown as CampState} refresh={() => {}} />);
  await tick(0);
  answer = () => json({ files: 2, bytes: 10, clearable: { batches: 0, files: 0, bytes: 0 } });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await tick(0);
  expect(asked).toBe(2);
  expect(screen.getByRole("button", { name: "Nothing unused to delete" })).toBeTruthy();
});

const WHY = "Outpost can't tell whether some uploads are unused, so it keeps them: camp/archive/feed/2026.jsonl.gz can't be read right: it's damaged, or was only half written. Put a good copy of it back.";

test("uploads it can't tell are unused are counted apart, with why, and there's nothing to press", async () => {
  answer = () => json({ files: 9, bytes: 4096, clearable: { batches: 0, files: 0, bytes: 0 }, unsure: { batches: 2, files: 4, bytes: 2048, why: WHY } });
  render(<Uploads S={camp() as unknown as CampState} refresh={() => {}} />);
  await tick(0);
  expect(screen.getByRole("button", { name: "Nothing it can tell is unused" })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("button", { name: "Nothing unused to delete" })).toBeNull();
  expect(document.body.textContent).toContain(`${WHY} That's 4 files, `);
});

test("deleting says first how many go and how big they are; one that turns out not to be tellable by then says nothing was deleted", async () => {
  answer = () => json({ files: 9, bytes: 4e6, clearable: { batches: 1, files: 3, bytes: 2e6 } });
  render(<Uploads S={camp() as unknown as CampState} refresh={() => {}} />);
  await tick(0);
  fireEvent.click(screen.getByRole("button", { name: "Delete 3 unused now…" }));
  await tick(0);
  const box = screen.getByRole("alertdialog");
  expect(box.textContent).toMatch(/3 files/);
  expect(box.textContent).toMatch(/1\.9 MB/);
  answer = () => json({ ok: true, cleared: { batches: 0, files: 0, bytes: 0, unsure: WHY } });
  fireEvent.click(within(box).getByRole("button", { name: /^Delete/ }));
  await tick(0);
  expect(screen.getByRole("status").textContent).toContain(`Nothing was deleted. ${WHY}`);
});
