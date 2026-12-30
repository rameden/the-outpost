// sendOnce: one key for one attempt, kept until it's answered, so a second press is the same
// attempt and not a second piece of work.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CAMP_SAYS, FORGOTTEN_MS, MaybeSent, RETRY_FOR_MS, SAME_TWICE, SURE_FOR_MS, fromRepeat, maybeDone, sendOnce } from "./sendonce.service.ts";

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

test("it took too long, or the answer was cut off, or something in between failed: the key is kept too", async () => {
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
  calls[2].answer(new Response("<html>Bad Gateway</html>", { status: 502, statusText: "Bad Gateway" })); // not the camp's words
  await expect(fault).rejects.toThrow("Bad Gateway");
  void sendOnce("/api/pulls/address", { url: "u" });
  expect(calls[3].key).toBe(calls[0].key);
});

test("a fault the camp answered with itself: it keeps nothing of that, so the next press is a new attempt", async () => {
  const first = sendOnce("/api/ideas", { project: "p1" });
  calls[0].answer(json({ error: "The model didn't answer." }, 502));
  await expect(first).rejects.toThrow("The model didn't answer.");
  // Long after, it's simply sent: nothing says "it may have gone through" of a try the camp said had failed.
  await vi.advanceTimersByTimeAsync(SURE_FOR_MS * 2);
  void sendOnce("/api/ideas", { project: "p1" });
  expect(calls).toHaveLength(2);
  expect(calls[1].key).not.toBe(calls[0].key);
});

test("the camp says what it asked gave no answer in time (a 504): held on to like no answer, so the next press is the same attempt", async () => {
  const first = sendOnce("/api/slack/post", { text: "hello" });
  calls[0].answer(json({ error: "Slack didn't answer in time, so this reply may have been posted all the same." }, 504));
  const failed = await first.then(() => null, (e: unknown) => e);
  expect(String(failed)).toContain("may have been posted");
  expect(maybeDone(failed)).toBe(true);
  void sendOnce("/api/slack/post", { text: "hello" });
  expect(calls[1].key).toBe(calls[0].key);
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

test("a press a few minutes after the failure was shown isn't taken for a retry: it says so, once", async () => {
  const first = sendOnce("/api/repo/push", { link: "web" });
  calls[0].fail(dropped());
  await expect(first).rejects.toThrow();
  // Soon after: the same attempt.
  await vi.advanceTimersByTimeAsync(RETRY_FOR_MS - 1000);
  const second = sendOnce("/api/repo/push", { link: "web" });
  expect(calls[1].key).toBe(calls[0].key);
  calls[1].fail(dropped());
  await expect(second).rejects.toThrow();
  // Later it may be meant afresh (there may be new commits to push): asked about, then sent as a new attempt.
  await vi.advanceTimersByTimeAsync(RETRY_FOR_MS + 1000);
  await expect(sendOnce("/api/repo/push", { link: "web" })).rejects.toBeInstanceOf(MaybeSent);
  expect(calls).toHaveLength(2);
  void sendOnce("/api/repo/push", { link: "web" });
  expect(calls).toHaveLength(3);
  expect(calls[2].key).not.toBe(calls[0].key);
});

test("tries that keep failing don't stretch what the camp remembers: it counts from the first one sent", async () => {
  let n = 0;
  // A try every two minutes, each soon after the last failure, none of them answered.
  for (let at = 0; at < SURE_FOR_MS; at += 2 * 60_000) {
    const p = sendOnce("/api/send", { resume: "e1" });
    expect(calls[n].key).toBe(calls[0].key);
    calls[n++].fail(dropped());
    await expect(p).rejects.toThrow("Failed to fetch");
    await vi.advanceTimersByTimeAsync(2 * 60_000);
  }
  // Past what the camp keeps from the first: the key could be forgotten there, so it isn't sent as that try.
  await vi.advanceTimersByTimeAsync(1000);
  await expect(sendOnce("/api/send", { resume: "e1" })).rejects.toBeInstanceOf(MaybeSent);
  expect(calls).toHaveLength(n);
});

test("a try that got no answer is forgotten once the camp would have forgotten it: a press days later is simply sent", async () => {
  const first = sendOnce("/api/jobs", { name: "nightly", action: "run" });
  calls[0].fail(dropped());
  await expect(first).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(FORGOTTEN_MS + 1000);
  const later = sendOnce("/api/jobs", { name: "nightly", action: "run" });
  expect(calls).toHaveLength(2); // sent, with nothing said of the old one
  expect(calls[1].key).not.toBe(calls[0].key);
  calls[1].answer(json({ ok: true }));
  expect(fromRepeat(await later)).toBe(false);

  // The same for a choice: one that got no answer long ago doesn't have the next pick asked about.
  const a = sendOnce("/api/send", { text: "A", replyTo: "e1" }, { slot: "choices:e1" });
  calls[2].fail(dropped());
  await expect(a).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(3 * 24 * 60 * 60_000);
  void sendOnce("/api/send", { text: "B", replyTo: "e1" }, { slot: "choices:e1" });
  expect(calls).toHaveLength(4);
});

test("what only reads or drafts is asked again after a lost answer, however long after, with nothing said", async () => {
  const draft = () => sendOnce<{ message: string }>("/api/repo/commit/draft", { link: "web" }, SAME_TWICE);
  const first = draft();
  calls[0].fail(dropped());
  await expect(first).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(RETRY_FOR_MS + 1000); // where a held try would be asked about
  const again = draft();
  expect(calls).toHaveLength(2);
  expect(calls[1].key).not.toBe(calls[0].key);
  calls[1].answer(json({ message: "Fix the date test" }));
  expect(await again).toEqual({ message: "Fix the date test" });
});

test("an answer to a try sent again is marked: it may be the first one's, with a list as it was then", async () => {
  const first = sendOnce<{ tickets: string[] }>("/api/tickets", { action: "create", title: "A" });
  calls[0].fail(dropped());
  await expect(first).rejects.toThrow();
  const again = sendOnce<{ tickets: string[] }>("/api/tickets", { action: "create", title: "A" });
  calls[1].answer(json({ tickets: ["A"] }));
  expect(fromRepeat(await again)).toBe(true);
  const fresh = sendOnce<{ tickets: string[] }>("/api/tickets", { action: "create", title: "A" });
  calls[2].answer(json({ tickets: ["A", "A"] }));
  expect(fromRepeat(await fresh)).toBe(false);
});

test("what comes to the same done twice (a switch set, a goal cleared) isn't held on to after a lost answer", async () => {
  const on = sendOnce("/api/project/pr-study", { id: "p1", weekly: "on" }, { twice: "same" });
  expect(sendOnce("/api/project/pr-study", { id: "p1", weekly: "on" }, { twice: "same" })).toBe(on); // a double press is still one
  calls[0].fail(dropped());
  await expect(on).rejects.toThrow();
  // Off, then on again: the second "on" is sent as itself, not answered with the first one's answer.
  void sendOnce("/api/project/pr-study", { id: "p1", weekly: "on" }, { twice: "same" });
  expect(calls).toHaveLength(2);
  expect(calls[1].key).not.toBe(calls[0].key);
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

test("asked about another choice, the first one pressed again after all is still its own attempt", async () => {
  const a = sendOnce("/api/send", { text: "A", replyTo: "e1" }, { slot: "choices:e1" });
  calls[0].fail(dropped());
  await expect(a).rejects.toThrow();
  await expect(sendOnce("/api/send", { text: "B", replyTo: "e1" }, { slot: "choices:e1" })).rejects.toBeInstanceOf(MaybeSent);
  // A again: the key it went with the first time, so the camp answers it once if that one got through.
  void sendOnce("/api/send", { text: "A", replyTo: "e1" }, { slot: "choices:e1" });
  expect(calls).toHaveLength(2);
  expect(calls[1].key).toBe(calls[0].key);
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
