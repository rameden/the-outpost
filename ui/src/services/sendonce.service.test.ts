// sendOnce: one key for one attempt, kept until it's answered, so a second press is the same
// attempt and not a second piece of work.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CAMP_SAYS, MaybeSent, SURE_FOR_MS, sendOnce } from "./sendonce.service.ts";

type Call = { path: string; body: unknown; key: string | undefined; answer: (r: Response) => void; fail: (e: Error) => void };
let calls: Call[] = [];
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  calls = [];
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) => new Promise<Response>((answer, fail) => {
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined, key: (init?.headers as Record<string, string>)["x-idempotency-key"], answer, fail });
    init?.signal?.addEventListener("abort", () => fail(new DOMException("Aborted", "AbortError"))); // (as fetch does when the page gives up)
  })));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const dropped = () => new TypeError("Failed to fetch");

test("pressed again while the first is on its way: one request, and both get its answer", async () => {
  const first = sendOnce<{ id: string }>("/api/send", { resume: "e1" });
  const second = sendOnce<{ id: string }>("/api/send", { resume: "e1" });
  expect(calls).toHaveLength(1);
  expect(calls[0].key).toMatch(/^[\w-]{8,80}$/);
  calls[0].answer(json({ id: "e2" }));
  expect(await first).toEqual({ id: "e2" });
  expect(await second).toEqual({ id: "e2" });
  // Answered: the next press is a new attempt, with a key of its own.
  void sendOnce("/api/send", { resume: "e1" });
  expect(calls).toHaveLength(2);
  expect(calls[1].key).not.toBe(calls[0].key);
});

test("no answer: the next press is the same attempt, with the same key", async () => {
  const first = sendOnce("/api/send", { text: "Go", replyTo: "e1" });
  calls[0].fail(dropped());
  await expect(first).rejects.toThrow("Failed to fetch");
  const again = sendOnce("/api/send", { text: "Go", replyTo: "e1" });
  expect(calls[1].key).toBe(calls[0].key);
  // Something else sent meanwhile is its own attempt.
  void sendOnce("/api/send", { text: "Stop", replyTo: "e1" });
  expect(calls[2].key).not.toBe(calls[0].key);
  calls[1].answer(json({ id: "e2" }));
  await again;
});

test("it took too long, or the answer was cut off, or the camp failed part-way: the key is kept too", async () => {
  const slow = sendOnce("/api/pulls/address", { url: "u" });
  const failed = expect(slow).rejects.toThrow("didn't answer in time");
  await vi.advanceTimersByTimeAsync(300_000);
  await failed;
  const cut = sendOnce("/api/pulls/address", { url: "u" });
  expect(calls[1].key).toBe(calls[0].key);
  calls[1].answer(new Response("{\"thread\":", { status: 200 }));
  await expect(cut).rejects.toThrow("cut off");
  const fault = sendOnce("/api/pulls/address", { url: "u" });
  expect(calls[2].key).toBe(calls[0].key);
  calls[2].answer(json({ error: "It broke." }, 500));
  await expect(fault).rejects.toThrow("It broke.");
  void sendOnce("/api/pulls/address", { url: "u" });
  expect(calls[3].key).toBe(calls[0].key);
});

test("refused: nothing was done, so the next press is a new attempt", async () => {
  const first = sendOnce("/api/send", { resume: "e1" });
  calls[0].answer(json({ error: "Something has already carried that run on." }, 409));
  await expect(first).rejects.toThrow("already carried");
  void sendOnce("/api/send", { resume: "e1" });
  expect(calls[1].key).not.toBe(calls[0].key);
});

test("a try that got no answer longer ago than the camp remembers: the next press says so instead of sending, once", async () => {
  const first = sendOnce("/api/send", { resume: "e1" });
  calls[0].fail(dropped());
  await expect(first).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(SURE_FOR_MS + 1000);
  const late = sendOnce("/api/send", { resume: "e1" });
  await expect(late).rejects.toBeInstanceOf(MaybeSent);
  await expect(late).rejects.toThrow("may have gone through");
  expect(calls).toHaveLength(1);
  // Pressed again after being told: a new attempt.
  void sendOnce("/api/send", { resume: "e1" });
  expect(calls).toHaveLength(2);
  expect(calls[1].key).not.toBe(calls[0].key);
});

test("tried again in time, the count starts from that try", async () => {
  const first = sendOnce("/api/send", { resume: "e1" });
  calls[0].fail(dropped());
  await expect(first).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(SURE_FOR_MS - 1000);
  const second = sendOnce("/api/send", { resume: "e1" });
  calls[1].fail(dropped());
  await expect(second).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(SURE_FOR_MS - 1000);
  void sendOnce("/api/send", { resume: "e1" });
  expect(calls.map((c) => c.key)).toEqual([calls[0].key, calls[0].key, calls[0].key]);
});

test("one of several for the same slot: another choice after one that got no answer is asked about first", async () => {
  const a = sendOnce("/api/send", { text: "A", replyTo: "e1" }, { slot: "choices:e1" });
  calls[0].fail(dropped());
  await expect(a).rejects.toThrow();
  await expect(sendOnce("/api/send", { text: "B", replyTo: "e1" }, { slot: "choices:e1" })).rejects.toBeInstanceOf(MaybeSent);
  expect(calls).toHaveLength(1);
  // Chosen again all the same: it goes, as a new attempt.
  const b = sendOnce("/api/send", { text: "B", replyTo: "e1" }, { slot: "choices:e1" });
  expect(calls).toHaveLength(2);
  calls[1].answer(json({ id: "e2" }));
  await b;
  // The same choice again after no answer is the same attempt, with nothing asked.
  const c = sendOnce("/api/send", { text: "C", replyTo: "e9" }, { slot: "choices:e9" });
  calls[2].fail(dropped());
  await expect(c).rejects.toThrow();
  void sendOnce("/api/send", { text: "C", replyTo: "e9" }, { slot: "choices:e9" });
  expect(calls[3].key).toBe(calls[2].key);
});

test("a refused choice leaves the slot free for another", async () => {
  const a = sendOnce("/api/send", { text: "A", replyTo: "e1" }, { slot: "choices:e1" });
  calls[0].answer(json({ error: "No." }, 409));
  await expect(a).rejects.toThrow("No.");
  void sendOnce("/api/send", { text: "B", replyTo: "e1" }, { slot: "choices:e1" });
  expect(calls).toHaveLength(2);
});

test("what the camp itself refuses twice (a card's answer, a Resume, a Stop) is sent however late, as a new attempt", async () => {
  const first = sendOnce("/api/answer", { id: "q1", answer: "y" }, CAMP_SAYS);
  calls[0].fail(dropped());
  await expect(first).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(SURE_FOR_MS + 1000);
  const late = sendOnce("/api/answer", { id: "q1", answer: "y" }, CAMP_SAYS);
  expect(calls).toHaveLength(2);
  expect(calls[1].key).not.toBe(calls[0].key);
  calls[1].answer(json({ error: "That question was already answered" }, 404));
  await expect(late).rejects.toThrow("already answered");
});
