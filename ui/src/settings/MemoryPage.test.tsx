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
