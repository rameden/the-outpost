// Settings → Memory's switches.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryPage } from "./MemoryPage.tsx";
import { state } from "./memory.fixtures.ts";

const posts: { path: string; body: any }[] = [];
let answer: (path: string) => Response = () => new Response(JSON.stringify({ ok: true }));
const asked: object[] = [];
const hear = (ev: Event) => asked.push((ev as CustomEvent).detail);
beforeEach(() => {
  posts.length = 0; asked.length = 0; answer = () => new Response(JSON.stringify({ ok: true }));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => { posts.push({ path, body: JSON.parse(String(init?.body ?? "{}")) }); return answer(path); }));
  window.addEventListener("camp:ask", hear);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.removeEventListener("camp:ask", hear); });

test("the two switches say what each costs, and the page for the lines is one click away", async () => {
  render(<MemoryPage S={state()} refresh={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Memory page" }));
  expect(asked.at(-1)).toEqual({ do: "command", name: "memory" });
  expect((screen.getByRole("checkbox", { name: /Offer a shorter version when a memory is nearly full/ }) as HTMLInputElement).checked).toBe(true);
  const suggest = screen.getByRole("checkbox", { name: /After each run, suggest what's worth keeping/ }) as HTMLInputElement;
  expect(suggest.checked).toBe(false);
  expect(screen.getByText(/one small call per run, so it uses a little of your plan each time/)).toBeTruthy();
  fireEvent.click(suggest);
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/care", body: { suggest: true } }));
});

test("finding by meaning has a switch that says the model's size, that it runs here, and where it stands", async () => {
  const meaning = { on: true, state: "ready", model: "all-MiniLM-L6-v2", megabytes: 24, fetched: true, kept: "/Users/me/Outposts/.models", vectors: 970, bytes: 1509399 };
  const S = state();
  (S.settings as any).meaning = meaning;
  const { rerender } = render(<MemoryPage S={S} refresh={vi.fn()} />);
  const sw = screen.getByRole("checkbox", { name: /Find memory by meaning as well as by words/ }) as HTMLInputElement;
  expect(sw.checked).toBe(true);
  expect(screen.getByText(/all-MiniLM-L6-v2, 24 MB\) does it on this machine: nothing the crew remembers is sent anywhere/)).toBeTruthy();
  expect(screen.getByText(/970 pieces of this outpost's memory can be found this way so far/)).toBeTruthy();
  fireEvent.click(sw);
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/meaning", body: { on: false } }));
  (S.settings as any).meaning = { ...meaning, state: "failed", reason: "the model couldn't be fetched (503 for tokenizer.json)" };
  rerender(<MemoryPage S={{ ...S }} refresh={vi.fn()} />);
  expect(screen.getByText(/It couldn't be loaded \(the model couldn't be fetched \(503 for tokenizer.json\)\), so memory is found by words for now/)).toBeTruthy();
  (S.settings as any).meaning = { ...meaning, state: "missing", fetched: false, vectors: 0 };
  rerender(<MemoryPage S={{ ...S }} refresh={vi.fn()} />);
  expect(screen.getByText(/isn't on this machine yet: it's fetched the first time it's needed/)).toBeTruthy();
});
