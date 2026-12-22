// Settings → Phone: the topic is read from the camp on its own machine (it isn't in the page's
// state), and from another machine phone approvals are only shown and turned off.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { Phone } from "./PhonePage.tsx";
import { camp, posts, stubPosts } from "./settings.fixtures.tsx";

const TOPIC = "camp-0123456789abcdef";
const on = { phone: { topicSet: true, server: "https://ntfy.example.com", approve: ["plan"], on: true } } as unknown as Partial<CampState["settings"]>;
let reads = 0;

beforeEach(() => {
  stubPosts();
  reads = 0;
  const posting = fetch;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/phone" && !init?.body) {
      reads++;
      return new Response(JSON.stringify({ topic: TOPIC, server: "https://ntfy.example.com", approve: ["plan"], on: true }), { status: 200 });
    }
    return posting(path, init);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("on the camp's own machine the topic is read from the camp, for subscribing to it, and saved with the rest", async () => {
  render(<Phone S={{ ...camp(on), here: true } as CampState} refresh={() => {}} />);
  const topic = screen.getByLabelText("ntfy topic") as HTMLInputElement;
  await waitFor(() => expect(topic.value).toBe(TOPIC));
  expect(reads).toBe(1);
  expect(topic.disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/phone", body: { topic: TOPIC, server: "https://ntfy.example.com", approve: ["plan"] } }));
});

test("from another machine the topic isn't asked for, nothing can be changed, and phone approvals can be turned off", async () => {
  render(<Phone S={{ ...camp(on), here: false } as CampState} refresh={() => {}} />);
  expect(reads).toBe(0);
  expect(screen.getByRole("note").textContent).toMatch(/only on the .+'s own machine/);
  expect((screen.getByLabelText("ntfy topic") as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText("ntfy topic") as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByLabelText("ntfy server") as HTMLInputElement).disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/phone", body: { topic: "", server: "", approve: [] } }));
});

test("notifications that aren't getting through say so, with why, how many were given up on and how many wait", () => {
  const failing = { since: new Date(Date.now() - 3_600_000).toISOString(), why: "the ntfy server answered 403 (forbidden)", lost: 2, waiting: 1 };
  const S = { ...camp({ phone: { ...(on.phone as object), failing } } as unknown as Partial<CampState["settings"]>), here: false } as CampState;
  render(<Phone S={S} refresh={() => {}} />);
  expect(screen.getByText("Not getting through")).toBeTruthy();
  expect(screen.getByText("Notifications aren't reaching your phone.")).toBeTruthy();
  expect(document.body.textContent).toMatch(/the ntfy server answered 403 \(forbidden\)\. 2 were given up on; the feed names each\. 1 is waiting to be tried again\. Check the topic and the server below/);
});

test("with nothing failing the status is plain On, and off is Off whatever was failing", () => {
  render(<Phone S={{ ...camp(on), here: false } as CampState} refresh={() => {}} />);
  expect(screen.getByText("On")).toBeTruthy();
  expect(screen.queryByText("Notifications aren't reaching your phone.")).toBeNull();
});
