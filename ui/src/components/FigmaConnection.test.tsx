// Figma on the page: linking with an access token, checking it, and unlinking.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState, FigmaStatus } from "../types/camp.ts";
import { ConfirmHost } from "./Confirm.tsx";
import { FigmaConnection } from "./FigmaConnection.tsx";

const calls: { url: string; body?: any }[] = [];
let answer: (url: string, body?: any) => { status?: number; json: unknown } = () => ({ json: {} });
beforeEach(() => {
  calls.length = 0;
  answer = () => ({ json: {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    const a = answer(url, body);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const state = (figma: Partial<FigmaStatus>) => ({ figma: { connected: false, source: null, who: null, tokenStore: "keychain", tokenPlace: "the macOS keychain", ...figma } }) as unknown as CampState;
const LINKED = { connected: true, source: "saved", who: { id: "u1", handle: "Ryley", email: "me@team.com", connected: "2026-11-30T09:00:00.000Z" } } as const;

test("not linked: a password field for the token, the scopes it needs, and Link sends it once", async () => {
  const refresh = vi.fn();
  render(<FigmaConnection S={state({})} refresh={refresh} />);
  const input = screen.getByLabelText("Figma access token") as HTMLInputElement;
  expect(input.type).toBe("password");
  expect(input.closest(".pc-field")!.textContent).toMatch(/File content: read.*Comments: write.*kept in the macOS keychain/);
  fireEvent.change(input, { target: { value: "figd_abc" } });
  fireEvent.click(screen.getByRole("button", { name: "Link Figma" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(calls[0]).toEqual({ url: "/api/figma", body: { token: "figd_abc" } });
  expect(input.value).toBe("");
});

test("a token Figma refuses says why, and keeps what was typed", async () => {
  answer = () => ({ status: 400, json: { error: "Figma didn't accept that access token." } });
  render(<FigmaConnection S={state({})} refresh={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Figma access token"), { target: { value: "figd_wrong" } });
  fireEvent.click(screen.getByRole("button", { name: "Link Figma" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/didn't accept that access token/);
});

test("linked: who, where the token is; Check says what Figma says; Unlink asks first", async () => {
  const refresh = vi.fn();
  const { rerender } = render(<><FigmaConnection S={state(LINKED)} refresh={refresh} /><ConfirmHost /></>);
  expect(screen.getByText(/kept in the macOS keychain/)).toBeTruthy();
  answer = () => ({ json: { ...LINKED, checked: "Figma knows this token as Ryley." } });
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  expect((await screen.findByRole("status")).textContent).toBe("Figma knows this token as Ryley.");
  expect(calls.at(-1)).toEqual({ url: "/api/figma", body: { check: true } });
  fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Unlink" }));
  await waitFor(() => expect(calls.at(-1)).toEqual({ url: "/api/figma", body: { disconnect: true } }));
  rerender(<><FigmaConnection S={state({ ...LINKED, source: "environment" })} refresh={refresh} /><ConfirmHost /></>);
  expect(screen.queryByRole("button", { name: "Unlink" })).toBeNull();
  expect(screen.getByText(/FIGMA_TOKEN/)).toBeTruthy();
});
