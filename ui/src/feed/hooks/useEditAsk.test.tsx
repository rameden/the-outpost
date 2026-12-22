// Changing an earlier message and sending it again: the conversation is forked just before it, the
// changed message goes in the copy, and the files are put back only if you say so.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { hear, type Ask } from "../../services/bus.service.ts";
import { forgetEditForks, resendPlan, useEditAsk } from "./useEditAsk.tsx";
import { Resend, type ResendFrom } from "../context/Resend.tsx";
import type { ExpNode } from "../reducer.ts";

const calls: { path: string; body: any }[] = [];
let heard: Ask[] = [];
let unhear = () => {};
beforeEach(() => {
  calls.length = 0; heard = [];
  unhear = hear((a) => heard.push(a));
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    calls.push({ path: url, body });
    const r = url === "/api/fork" ? { ok: true, thread: "t-copy", expedition: "r1-fab", restored: [], skipped: [] }
      : { ok: true, id: "new", position: 0, attached: 0, thread: body.replyTo ? "t-copy" : "t-fresh" };
    return Promise.resolve(new Response(JSON.stringify(r)));
  }));
});
afterEach(() => { unhear(); cleanup(); vi.unstubAllGlobals(); forgetEditForks(); });

const run = (expId: string, more: Partial<ExpNode> = {}): ExpNode => ({ kind: "exp", id: `n-${expId}`, expId, task: `Asked in ${expId}`, source: "user", followUp: false,
  attachments: [], time: "", nodes: [], end: { status: "done", seconds: 1, changed: 0, workspaces: {} as any }, ...more });

function Harness({ exp }: { exp: ExpNode }) {
  const { button, editor } = useEditAsk(exp);
  return <div>{editor}{button}</div>;
}
// A whole conversation of three: the first has nothing before it, each of the others the one above.
const three = [{ id: "r1", prev: null, skipped: 0 }, { id: "r2", prev: "r1", skipped: 0 }, { id: "r3", prev: "r2", skipped: 0 }];
const draw = (exp: ExpNode, from: ResendFrom | null = { runs: three, project: "p1", busy: false }) =>
  render(<Resend.Provider value={from}><Harness exp={exp} /></Resend.Provider>);

test("resendPlan: the run before, and how many come after", () => {
  expect(resendPlan(three, "r2")).toEqual({ before: "r1", later: 1 });
  expect(resendPlan(three, "r1")).toEqual({ before: null, later: 2 });
  expect(resendPlan(three, "not-here")).toEqual({ before: undefined, later: 0 });
  // A long conversation, read a part at a time: the run before isn't always the one above, and runs lie between.
  const part = [{ id: "r40", prev: "r39", skipped: 40 }, { id: "r170", prev: "r169", skipped: 129 }, { id: "r171", prev: "r170", skipped: 0 }];
  expect(resendPlan(part, "r40")).toEqual({ before: "r39", later: 131 });
  expect(resendPlan(part, "r170")).toEqual({ before: "r169", later: 1 });
});

test("Edit is there for a finished message of yours in a conversation, and nowhere else", () => {
  draw(run("r2"));
  expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  cleanup();
  draw(run("r2"), null); // All runs: not a conversation
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  cleanup();
  draw(run("r2", { source: "job", job: "nightly" }));
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  cleanup();
  draw(run("r2"), { runs: three, busy: true }); // a run in the conversation is still going
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  cleanup();
  // The page can't say which run comes before it: nothing is forked from a guess, and it isn't taken for the first message.
  draw(run("r2"), { runs: [{ id: "r2", prev: undefined, skipped: 0 }, three[2]], busy: false });
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
});

test("a changed message is sent in a copy of the conversation up to the one before, files left as they are", async () => {
  draw(run("r2", { attachments: [{ kind: "file", name: "a.txt", path: "camp/uploads/a.txt" }, { kind: "note", name: "pasted" }] }));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const box = screen.getByRole("textbox", { name: "Your message, changed" }) as HTMLTextAreaElement;
  expect(box.value).toBe("Asked in r2");
  expect(screen.getByText(/This conversation stays as it is/)).toBeTruthy();
  expect((screen.getByRole("radio", { name: /Leave them as they are now/ }) as HTMLInputElement).checked).toBe(true);
  expect(screen.getByRole("radio", { name: /this run and the 1 after it changed/ })).toBeTruthy();
  fireEvent.change(box, { target: { value: "Asked better" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send" })); });
  await waitFor(() => expect(calls).toEqual([
    { path: "/api/fork", body: { id: "r1", rewind: false } },
    { path: "/api/send", body: { text: "Asked better", attachments: [{ kind: "file", name: "a.txt", path: "camp/uploads/a.txt" }], replyTo: "r1-fab" } },
  ]));
  expect(heard).toContainEqual({ do: "open-conversation", id: "t-copy" });
});

test("putting the files back asks first, then forks with them put back", async () => {
  draw(run("r2"));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.click(screen.getByRole("radio", { name: /this run and the 1 after it changed/ }));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(calls).toEqual([]); // not yet
  expect(screen.getByRole("alertdialog").textContent).toContain("this run and the 1 run after it");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Put back and send" })); });
  await waitFor(() => expect(calls[0]).toEqual({ path: "/api/fork", body: { id: "r1", rewind: true } }));
});

test("the first message has nothing before it: it starts a new conversation in the same project", async () => {
  draw(run("r1"));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByText(/This is the first message, so it starts a new conversation/)).toBeTruthy();
  expect(screen.queryByRole("radio")).toBeNull();
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", metaKey: true });
  await waitFor(() => expect(calls).toEqual([{ path: "/api/send", body: { text: "Asked in r1", attachments: [], project: "p1" } }]));
  expect(heard).toContainEqual({ do: "open-conversation", id: "t-fresh" });
});

test("a send that fails after the copy was made: the next try goes into the same copy, not a new one each time", async () => {
  const keys: (string | undefined)[] = [];
  let sends = 0;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    calls.push({ path: url, body });
    keys.push((init?.headers as Record<string, string>)["x-idempotency-key"]);
    if (url === "/api/fork") return Promise.resolve(new Response(JSON.stringify({ ok: true, thread: "t-copy", expedition: `fork-${calls.filter((c) => c.path === "/api/fork").length}`, restored: [], skipped: [] })));
    // The first send gets no answer; the second is turned down; the third goes.
    sends++;
    if (sends === 1) return Promise.reject(new TypeError("Failed to fetch"));
    if (sends === 2) return Promise.resolve(new Response(JSON.stringify({ error: "Everything is paused." }), { status: 409 }));
    return Promise.resolve(new Response(JSON.stringify({ ok: true, id: "new", position: 0, attached: 0, thread: "t-copy" })));
  }));
  draw(run("r2"));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Your message, changed" }), { target: { value: "Asked better" } });
  const send = async () => { await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send" })); }); };
  await send();
  expect((await screen.findByRole("alert")).textContent).toContain("Failed to fetch");
  await send();
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Everything is paused."));
  await send();
  await waitFor(() => expect(heard).toContainEqual({ do: "open-conversation", id: "t-copy" }));
  expect(calls.map((c) => c.path)).toEqual(["/api/fork", "/api/send", "/api/send", "/api/send"]);
  expect(calls.slice(1).map((c) => c.body.replyTo)).toEqual(["fork-1", "fork-1", "fork-1"]);
  // The try that got no answer and the one after it are one attempt to the camp; the one after a refusal is new.
  expect(keys[2]).toBe(keys[1]);
  expect(keys[3]).not.toBe(keys[2]);

  // Sent: the next edit of the same message is a new copy.
  cleanup();
  draw(run("r2"));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  await send();
  await waitFor(() => expect(calls.filter((c) => c.path === "/api/fork")).toHaveLength(2));
});

test("other words after a send that got no answer go into a copy of their own", async () => {
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    calls.push({ path: url, body: JSON.parse(String(init?.body ?? "{}")) });
    if (url === "/api/fork") return Promise.resolve(new Response(JSON.stringify({ ok: true, thread: "t-copy", expedition: `fork-${calls.filter((c) => c.path === "/api/fork").length}`, restored: [], skipped: [] })));
    return Promise.reject(new TypeError("Failed to fetch")); // (it may have been taken all the same)
  }));
  draw(run("r2"));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const say = async (text: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: "Your message, changed" }), { target: { value: text } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send" })); });
    await waitFor(() => expect(calls.at(-1)).toMatchObject({ path: "/api/send", body: { text } }));
  };
  await say("Asked better");
  await say("Asked better still");
  // Not after "Asked better" in the first copy, where that one may be waiting.
  expect(calls.filter((c) => c.path === "/api/send").map((c) => c.body.replyTo)).toEqual(["fork-1", "fork-2"]);
});

test("Esc or Cancel leaves it as it was", () => {
  draw(run("r2"));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(calls).toEqual([]);
});
