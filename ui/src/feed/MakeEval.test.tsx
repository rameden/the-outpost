// "Make this an eval" under a finished run: the form, what it posts, and what it says back.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampEvent } from "../types/camp.ts";
import { Feed } from "./Feed.tsx";
import { createFeedStore } from "./store.ts";

let posts: { path: string; body: any }[] = [];
let reply: () => Response;
beforeEach(() => {
  posts = [];
  reply = () => new Response(JSON.stringify({ ok: true, id: "ev-1", dir: "camp/evals/ev-1", files: [], warnings: ["Removed a token"] }), { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return path === "/api/evals/promote" ? reply() : new Response("{}", { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

let seq = 5000;
function finished(extra: object[] = [], end = true) {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  act(() => {
    for (const b of [
      { type: "expedition_start", id: "m1", task: "Tidy the notes", source: "user", expeditionId: "m1" },
      ...(end ? [{ type: "expedition_end", id: "m1", status: "done", text: "ok", expeditionId: "m1" }] : []),
      ...extra,
    ]) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent);
  });
}

test("not offered while the run is going", async () => {
  finished([], false);
  await screen.findByRole("heading", { name: "Tidy the notes" });
  expect(screen.queryByRole("button", { name: "Make this an eval" })).toBeNull();
});

test("posts the expedition and what should have happened, then confirms with warnings", async () => {
  finished();
  fireEvent.click(await screen.findByRole("button", { name: "Make this an eval" }));
  fireEvent.change(screen.getByRole("textbox", { name: "What should have happened?" }), { target: { value: "  Group by topic  " } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saved as an eval in camp/evals/ev-1");
  expect(posts.at(-1)).toEqual({ path: "/api/evals/promote", body: { expedition: "m1", expect: "Group by topic" } });
  expect(screen.getByText("Removed a token")).toBeTruthy();
});

test("leaves expect out when empty, and starts from a thumbs-down note", async () => {
  finished([{ type: "feedback", id: "m1", rating: "down", note: "Lost two files", expeditionId: "m1" }]);
  fireEvent.click(await screen.findByRole("button", { name: "Make this an eval" }));
  const box = screen.getByRole("textbox", { name: "What should have happened?" }) as HTMLTextAreaElement;
  expect(box.value).toBe("Lost two files");
  fireEvent.change(box, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saved as an eval in camp/evals/ev-1");
  expect(posts.at(-1)!.body).toEqual({ expedition: "m1" });
});

test("shows the error in place and lets them try again; Cancel closes", async () => {
  reply = () => new Response(JSON.stringify({ ok: false, error: "No such run" }), { status: 400 });
  finished();
  fireEvent.click(await screen.findByRole("button", { name: "Make this an eval" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("No such run");
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("textbox", { name: "What should have happened?" })).toBeNull();
});
