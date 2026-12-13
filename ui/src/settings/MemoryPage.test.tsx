// Settings → Memory's switches.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryPage } from "./MemoryPage.tsx";
import { state } from "./memory.fixtures.ts";

const posts: { path: string; body: any }[] = [];
const gets: string[] = [];
let answer: (path: string) => Response = () => new Response(JSON.stringify({ ok: true }));
const asked: object[] = [];
const hear = (ev: Event) => asked.push((ev as CustomEvent).detail);
beforeEach(() => {
  posts.length = 0; gets.length = 0; asked.length = 0; answer = () => new Response(JSON.stringify({ ok: true }));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") posts.push({ path, body: JSON.parse(String(init?.body ?? "{}")) });
    else gets.push(path);
    return answer(path);
  }));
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

test("an outpost made before the change shows general feedback shared, and can switch it off", async () => {
  render(<MemoryPage S={state([], { tidy: true, suggest: false, generalFeedback: true })} refresh={vi.fn()} />);
  const general = screen.getByRole("checkbox", { name: /Show feedback given outside a project in every project/ }) as HTMLInputElement;
  expect(general.checked).toBe(true);
  expect(screen.getByText(/each project keeps to its own feedback; a new outpost starts with it off/)).toBeTruthy();
  fireEvent.click(general);
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/care", body: { generalFeedback: false } }));
});

test("a new outpost shows feedback kept to each project, and can switch sharing on", async () => {
  render(<MemoryPage S={state([], { tidy: true, suggest: false, generalFeedback: false })} refresh={vi.fn()} />);
  const general = screen.getByRole("checkbox", { name: /Show feedback given outside a project in every project/ }) as HTMLInputElement;
  expect(general.checked).toBe(false);
  fireEvent.click(general);
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/care", body: { generalFeedback: true } }));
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

test("maintenance buttons rebuild index and vectors, and Recall misses loads and renders logged misses", async () => {
  const meaning = { on: true, state: "ready", model: "all-MiniLM-L6-v2", megabytes: 24, fetched: true, kept: "/Users/me/Outposts/.models", vectors: 42, bytes: 1024 };
  const S = state();
  (S.settings as any).meaning = meaning;
  const refresh = vi.fn();
  answer = (path) => {
    if (path === "/api/memory/rebuild-index") return new Response(JSON.stringify({ ok: true, docs: 120 }));
    if (path === "/api/memory/rebuild-vectors") return new Response(JSON.stringify({ ok: true, embedded: 42 }));
    if (path === "/api/memory/misses") {
      return new Response(JSON.stringify({
        total: 1,
        misses: [{ time: "2026-12-03T15:00:00Z", who: "scout", query: "staging redis url", terms: ["staging", "redis"], where: ["memory", "wiki"], project: "general" }],
      }));
    }
    return new Response(JSON.stringify({ ok: true }));
  };
  const { rerender } = render(<MemoryPage S={S} refresh={refresh} />);
  // Clicking Rebuild index opens a confirm saying pruned sessions keep their text; cancelling does not post.
  fireEvent.click(screen.getByRole("button", { name: "Rebuild index" }));
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  expect(screen.getByText(/pruned keep the text the current index has/)).toBeTruthy();
  expect(posts).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(posts).toEqual([]);

  // Confirming runs the rebuild and updates status.
  fireEvent.click(screen.getByRole("button", { name: "Rebuild index" }));
  fireEvent.click(screen.getByRole("button", { name: "Rebuild the index" }));
  expect((await screen.findByRole("status")).textContent).toBe("Search index rebuilt (120 pieces).");
  expect(posts.at(-1)).toEqual({ path: "/api/memory/rebuild-index", body: {} });
  expect(refresh).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Rebuild vectors" }));
  expect((await screen.findByRole("status")).textContent).toBe("Vectors rebuilt (42 embedded).");
  expect(posts.at(-1)).toEqual({ path: "/api/memory/rebuild-vectors", body: {} });
  expect(refresh).toHaveBeenCalledTimes(2);

  // Recall misses expands on click and renders the logged misses.
  fireEvent.click(screen.getByRole("button", { name: /^Recall misses/ }));
  expect(await screen.findByText("staging redis url")).toBeTruthy();
  expect(gets).toContain("/api/memory/misses");
  expect(screen.getByText("in memory, wiki")).toBeTruthy();

  // When semantic recall is off, Rebuild vectors is disabled.
  (S.settings as any).meaning = { ...meaning, on: false };
  rerender(<MemoryPage S={{ ...S }} refresh={refresh} />);
  expect((screen.getByRole("button", { name: "Rebuild vectors" }) as HTMLButtonElement).disabled).toBe(true);
});
