// The plan pilot's window while a run is going: a read that fails is asked again and says what
// went wrong (the lock only when it is the lock), and a request that got no answer isn't sent twice.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { unlockPlan } from "../services/api.service.ts";
import { PlanPilot } from "./PlanPilot.tsx";

const plan = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock("../services/chatgpt-plan.service.ts", () => ({ chatgptPlan: plan }));

const selection = { provider: "chatgpt_plan", registrationRef: "r1", model: "gpt-6" };
const record = (state: string) => [{ id: "1", question: "What changed?", state, text: "", selection }];
type Call = { path: string; method: string; body: any; key: string | undefined };
let calls: Call[] = [];
beforeAll(() => import("./PilotWindow.tsx")); // the window is fetched when it's opened: at once, here
let answer: (c: Call) => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const reads = () => calls.filter((c) => c.path === "/api/chatgpt-plan/runs").length;

beforeEach(async () => {
  calls = [];
  vi.useFakeTimers();
  answer = () => json(record("running"));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const c: Call = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, key: (init?.headers as Record<string, string>)["x-idempotency-key"] };
    if (path === "/api/chatgpt-plan/unlock") return json({ lease: "lease-1" });
    calls.push(c);
    return answer(c);
  }));
  plan.status.mockResolvedValue({ enabled: true, connection: { planPermission: "granted", tested: [selection] } });
  await unlockPlan("code1234");
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function open() {
  render(<PlanPilot />);
  await tick(0);
  fireEvent.click(screen.getByRole("button", { name: "Plan pilot" }));
  await tick(0);
}

test("a read of the runs that fails is asked again, says what went wrong, and the run's end still shows", async () => {
  await open();
  expect(reads()).toBe(1);
  expect(screen.getByText("running")).toBeTruthy();
  // The outpost restarts: reads fail for a while.
  answer = () => { throw new TypeError("Failed to fetch"); };
  await tick(2000);
  expect(reads()).toBe(2);
  expect(screen.getByRole("alert").textContent).toBe("The runs couldn't be read: Failed to fetch Trying again by itself.");
  expect(screen.getByRole("alert").textContent).not.toContain("Unlock");
  await tick(4000);
  expect(reads()).toBe(3); // asked again, a little later each time
  // It's back, and the run finished meanwhile.
  answer = () => json(record("completed"));
  await tick(8000);
  expect(reads()).toBe(4);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("completed")).toBeTruthy();
  await tick(2000);
  expect(reads()).toBe(5); // and back to every two seconds
});

test("only a locked plan is told to unlock", async () => {
  await open();
  answer = () => json({ error: "Only the local owner can manage this plan." }, 403);
  await tick(2000);
  expect(screen.getByRole("alert").textContent).toBe("Unlock ChatGPT plan in Settings → Models, then reopen the pilot.");
});

test("a request that got no answer says it may have gone through, and pressed again it's the same attempt", async () => {
  await open();
  fireEvent.change(screen.getByRole("textbox", { name: "Ask Navigator" }), { target: { value: "Summarise it" } });
  answer = (c) => { if (c.method === "POST") throw new TypeError("Failed to fetch"); return json(record("running")); };
  fireEvent.click(screen.getByRole("button", { name: "Send on plan" }));
  await tick(0);
  expect(screen.getByRole("alert").textContent).toContain("it may have gone through all the same");
  expect((screen.getByRole("textbox", { name: "Ask Navigator" }) as HTMLTextAreaElement).value).toBe("Summarise it"); // what you typed is kept
  answer = (c) => (c.method === "POST" ? json({ ok: true }) : json(record("running")));
  fireEvent.click(screen.getByRole("button", { name: "Send on plan" }));
  await tick(0);
  const posts = calls.filter((c) => c.method === "POST");
  expect(posts).toHaveLength(2);
  expect(posts[0].key).toBeTruthy();
  expect(posts[1].key).toBe(posts[0].key);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a request the camp turns down says why, in its words", async () => {
  await open();
  fireEvent.change(screen.getByRole("textbox", { name: "Ask Navigator" }), { target: { value: "Summarise it" } });
  answer = (c) => (c.method === "POST" ? json({ error: "That file isn't in the project's top folder." }, 400) : json(record("running")));
  fireEvent.click(screen.getByRole("button", { name: "Send on plan" }));
  await tick(0);
  expect(screen.getByRole("alert").textContent).toBe("That file isn't in the project's top folder. Use only a top-level .txt or .md file.");
});
