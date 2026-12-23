// Sending from the message box: one send at a time, a Reply that doesn't follow you into another
// conversation, and what the page says back ("Queued…") shown by the box, not only in All runs.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampState } from "../types/camp.ts";
import { Composer, type ComposerHandle, type SendContext } from "./Composer.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { StatusLine } from "./StatusLine.tsx";

const sends: any[] = [];
const steers: any[] = [];
const zips: any[] = [];
let landing: ((r: Response) => void)[] = []; // each /api/send waits here until the test lets it land
let position = 0;
beforeEach(() => {
  sends.length = 0; steers.length = 0; zips.length = 0; landing = []; position = 0;
  localStorage.clear();
  forgetModelLists();
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url === "/api/send") {
      sends.push(JSON.parse(String(init?.body)));
      return new Promise<Response>((answer) => landing.push(answer));
    }
    if (url === "/api/upload/zip") {
      zips.push(JSON.parse(String(init?.body)));
      return Promise.resolve(new Response(JSON.stringify({ path: "camp/uploads/b1/site", name: "site", count: 3, batch: "b1" })));
    }
    if (url === "/api/steer" || url === "/api/stop") {
      steers.push({ path: url, ...JSON.parse(String(init?.body)) });
      return Promise.resolve(new Response(JSON.stringify({ ok: true })));
    }
    return Promise.resolve(new Response(JSON.stringify(url === "/api/repos" ? { repos: [] } : { live: true, models: [], files: [] })));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const S = { characters: [], links: [], running: [], queued: [], parallel: 3, pausedUntil: null, runtime: "api", providers: [],
  history: { projects: [{ id: "general", name: "General" }], conversations: [] } } as unknown as CampState;
const land = (n: number) => act(async () => { landing[n](new Response(JSON.stringify({ ok: true, id: `run${n}`, position, attached: 0, thread: `t${n}` }))); });

function setup(context: SendContext = { placeholder: "Ask…" }, draftKey = "new:", state: CampState = S) {
  const ref = createRef<ComposerHandle>();
  const store = createFeedStore();
  const onSent = vi.fn();
  const props = { S: state, store, refresh: () => {}, patch: () => {}, onSent };
  const view = render(<><StatusLine /><Composer ref={ref} {...props} context={context} draftKey={draftKey} /></>);
  const go = (context: SendContext, draftKey: string) => view.rerender(<><StatusLine /><Composer ref={ref} {...props} context={context} draftKey={draftKey} /></>);
  const write = (text: string) => act(() => ref.current!.setText(text));
  const submit = () => fireEvent.submit(view.container.querySelector("form.composer-form")!);
  const button = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
  return { ref, store, onSent, go, write, submit, button, container: view.container };
}

test("a second Enter while a message is still on its way doesn't send it twice", async () => {
  const { write, submit, button, onSent } = setup();
  write("Ship it");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(button().disabled).toBe(true);
  submit();
  submit();
  expect(sends.length).toBe(1);
  await land(0);
  await waitFor(() => expect(button().getAttribute("aria-busy")).toBeNull());
  expect(button().disabled).toBe(true); // the box is empty: nothing to send
  expect(onSent).toHaveBeenCalledTimes(1);
  // Once it has landed, the next one goes as usual.
  write("And the next");
  expect(button().disabled).toBe(false);
  submit();
  await waitFor(() => expect(sends.length).toBe(2));
  expect(sends.map((s) => s.text)).toEqual(["Ship it", "And the next"]);
  await land(1);
});

test("a send that fails says why and lets you send again", async () => {
  const { write, submit, button } = setup();
  write("Ship it");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  await act(async () => { landing[0](new Response(JSON.stringify({ error: "The camp is paused" }), { status: 409 })); });
  expect(await screen.findByText("The camp is paused")).toBeTruthy();
  expect(button().disabled).toBe(false);
  submit();
  await waitFor(() => expect(sends.length).toBe(2));
  await land(1);
});

test("Reply names a run where you pressed it: opening another conversation lets go of it", async () => {
  const { ref, go, write, submit } = setup({ replyTo: "run-a2", placeholder: "Reply…" }, "c:a");
  act(() => ref.current!.setReply("run-a1", "The first request"));
  expect(screen.getByText("Following up on")).toBeTruthy();
  expect(screen.getByText("The first request")).toBeTruthy();
  go({ replyTo: "run-b1", placeholder: "Reply…" }, "c:b");
  expect(screen.queryByText("Following up on")).toBeNull();
  write("About B");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0].replyTo).toBe("run-b1"); // conversation B's own latest run, not the one picked in A
  await land(0);
});

test("a Reply pressed here still goes to the run it names", async () => {
  const { ref, write, submit } = setup({ replyTo: "run-a2", placeholder: "Reply…" }, "c:a");
  act(() => ref.current!.setReply("run-a1", "The first request"));
  write("More on that");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0].replyTo).toBe("run-a1");
  await land(0);
  await waitFor(() => expect(screen.queryByText("Following up on")).toBeNull());
});

test("a queued message says so by the message box, and in the feed for All runs", async () => {
  position = 2;
  const { store, write, submit } = setup();
  write("One more");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  await land(0);
  const said = "Queued (#2): 3 expeditions are already running, so it starts when one finishes";
  expect((await screen.findByRole("status")).textContent).toContain(said);
  expect(store.getState().items.at(-1)).toMatchObject({ kind: "sys", text: said });
});

// While the conversation's run is working, the message box is how you talk to it.
const working = { ...S, running: [{ id: "run-1", label: "@quartermaster", task: "Plan the work" }] } as unknown as CampState;

test("while the conversation's run works, Send is a red Stop, and Enter queues behind the run", async () => {
  const { write, submit } = setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a", working);
  expect(screen.getByRole("textbox").getAttribute("aria-placeholder")).toBe("Queue a message for when they're done…");
  expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop" })); });
  expect(steers).toEqual([{ path: "/api/stop", id: "run-1" }]);
  expect((screen.getByRole("button", { name: "Stopping…" }) as HTMLButtonElement).disabled).toBe(true);

  steers.length = 0;
  write("Then write the docs");
  expect(screen.getByRole("button", { name: "Stopping…" }).closest(".pc-send--stop")).toBeTruthy(); // still Stop with text in the box
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0]).toMatchObject({ text: "Then write the docs", replyTo: "run-1", after: "run-1" });
  expect(steers).toEqual([]);
  await act(async () => { landing[0](new Response(JSON.stringify({ ok: true, id: "run2", position: 0, attached: 0, thread: "t", after: "run-1" }))); });
  expect((await screen.findByRole("status")).textContent).toContain("Queued: it goes once the expedition has finished.");
});

test("a second queued message waits behind the first, not beside it", async () => {
  const lined = { ...working, queued: [{ id: "q1", label: "@quartermaster", task: "Then write the docs", after: "run-1", held: null }] } as unknown as CampState;
  const { write, submit } = setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a", lined);
  write("And update the changelog");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0].after).toBe("q1");
  await land(0);
});

const menuBtn = () => screen.getByRole("button", { name: "Queue or steer" });
const pickOf = (name: string) => screen.getByRole("menuitemradio", { name: new RegExp(`^${name}`) });

test("the menu on Stop picks Queue or Steer, and sends what you've typed that way", async () => {
  const { write } = setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a", working);
  // Nothing typed: picking only sets what Enter does.
  fireEvent.click(menuBtn());
  expect(pickOf("Queue").getAttribute("aria-checked")).toBe("true");
  fireEvent.click(pickOf("Queue"));
  expect(screen.queryByRole("menu")).toBeNull();
  expect(sends.length).toBe(0);

  write("Then write the docs");
  fireEvent.click(menuBtn());
  fireEvent.click(pickOf("Queue"));
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0]).toMatchObject({ text: "Then write the docs", after: "run-1" });
  await land(0);

  write("Focus on the tests");
  fireEvent.click(menuBtn());
  fireEvent.click(pickOf("Steer"));
  await waitFor(() => expect(steers).toEqual([{ path: "/api/steer", id: "run-1", text: "Focus on the tests" }]));
  expect(sends.length).toBe(1);
  // …and Enter steers from now on.
  expect(screen.getByRole("textbox").getAttribute("aria-placeholder")).toContain("Steer");
});

// The row you're on is lit by focus (and the mouse by :hover, which jsdom doesn't draw).
test("the menu highlights the option you're on: the current one when it opens, then wherever the arrows go", () => {
  setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a", working);
  fireEvent.click(menuBtn());
  const queue = pickOf("Queue");
  const now = pickOf("Steer");
  expect(document.activeElement).toBe(queue);
  fireEvent.keyDown(queue, { key: "ArrowDown" });
  expect(document.activeElement).toBe(now);
  fireEvent.keyDown(now, { key: "ArrowDown" }); // round to the top
  expect(document.activeElement).toBe(queue);
});

test("while a run works, Enter does what the menu is on, and starts on Queue for each run", async () => {
  const { write, submit, go } = setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a", working);
  expect(screen.queryByRole("button", { name: "Steer" })).toBeNull(); // no switch beside the button
  fireEvent.click(menuBtn());
  fireEvent.click(pickOf("Steer"));
  expect(screen.getByRole("textbox").getAttribute("aria-placeholder")).toContain("Steer");
  write("Focus on the tests");
  submit();
  await waitFor(() => expect(steers).toEqual([{ path: "/api/steer", id: "run-1", text: "Focus on the tests" }]));
  expect(sends.length).toBe(0);
  // A message for someone else still starts their own work, whatever the menu is on.
  write("@scout look at the logs");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0].after).toBeUndefined();
  await land(0);
  // The menu opens on what Enter does.
  fireEvent.click(menuBtn());
  expect(document.activeElement).toBe(pickOf("Steer"));
  expect(pickOf("Steer").getAttribute("aria-checked")).toBe("true");
  fireEvent.click(menuBtn());
  // Once that run is over, the next one starts on Queue again.
  go({ replyTo: "run-1", placeholder: "Reply…" }, "c:a");
  go({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a");
  expect(screen.getByRole("textbox").getAttribute("aria-placeholder")).toBe("Queue a message for when they're done…");
});

test("with nothing running there's no Queue or Steer", () => {
  setup({ replyTo: "run-1", placeholder: "Reply…" }, "c:a");
  expect(screen.queryByRole("button", { name: "Queue or steer" })).toBeNull();
});

test("a message sent for you (a review's \"fix these\") goes to the working run now, and leaves what you've typed alone", async () => {
  const { ref, write } = setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a", working);
  write("my half-written note");
  let how: unknown;
  await act(async () => { how = await ref.current!.send("Fix these review findings."); });
  expect(how).toBe("now");
  expect(steers).toEqual([{ path: "/api/steer", id: "run-1", text: "Fix these review findings." }]);
  expect(sends).toEqual([]);
  expect((screen.getByRole("textbox") as HTMLElement).textContent).toContain("my half-written note");
});

test("with no run working, a message sent for you goes as a reply in the conversation", async () => {
  const { ref, write } = setup({ replyTo: "run-0", placeholder: "Reply…" }, "c:a");
  write("my half-written note");
  let done: Promise<unknown> | undefined;
  act(() => { done = ref.current!.send("Fix these review findings."); });
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0]).toEqual({ text: "Fix these review findings.", attachments: [], replyTo: "run-0" });
  await land(0);
  expect(await done).toBe("sent");
  expect(steers).toEqual([]);
  expect((screen.getByRole("textbox") as HTMLElement).textContent).toContain("my half-written note");
});

test("a message for someone else still starts their own work while a run is going", async () => {
  const { write, submit } = setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a", working);
  write("@scout look into caching");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(steers).toEqual([]);
  expect(sends[0].after).toBeUndefined();
  await land(0);
});

test("once the run has finished, Send is a plain reply with no Queue menu", () => {
  setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a"); // nothing running
  expect(screen.queryByRole("button", { name: "Queue or steer" })).toBeNull();
  expect(screen.queryByText("Enter to send")).toBeNull();
});

test("a .zip dropped on the box goes in as the folder it holds", async () => {
  const { write, submit, container } = setup();
  const file = new File(["PK..."], "site.zip", { type: "application/zip" });
  fireEvent.drop(container.querySelector(".composer")!, { dataTransfer: { files: [file], types: ["Files"] } });
  await waitFor(() => expect(zips.length).toBe(1));
  expect(zips[0].name).toBe("site.zip");
  await screen.findByText(/site/);
  write("Look at this site");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0].attachments).toEqual([expect.objectContaining({ kind: "folder", name: "site", path: "camp/uploads/b1/site" })]);
  await land(0);
});

// How /api/steer answers in the next tests: a refusal because the run finished, or a dropped connection.
const steerFails = (how: "finished" | "dropped") => {
  const was = vi.mocked(fetch).getMockImplementation()!;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url !== "/api/steer") return was(url, init);
    steers.push({ path: url, key: (init?.headers as Record<string, string>)["x-idempotency-key"], ...JSON.parse(String(init?.body)) });
    if (how === "dropped") return Promise.reject(new TypeError("Failed to fetch"));
    return Promise.resolve(new Response(JSON.stringify({ error: "That expedition isn't running any more." }), { status: 409 }));
  }));
};
const keyOfSend = () => (vi.mocked(fetch).mock.calls.find(([u]) => u === "/api/send")![1]!.headers as Record<string, string>)["x-idempotency-key"];

test("a steer lost on the way isn't also sent as a queued message; trying again repeats the same attempt", async () => {
  steerFails("dropped");
  const { write, submit } = setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a", working);
  write("Focus on the tests");
  fireEvent.click(menuBtn());
  fireEvent.click(pickOf("Steer"));
  await waitFor(() => expect(steers.length).toBe(1));
  expect((await screen.findByText(/won't be delivered twice/)).textContent).toContain("Failed to fetch");
  expect(sends.length).toBe(0);
  expect(screen.getByRole("textbox").textContent).toContain("Focus on the tests"); // kept, for another go
  submit(); // Enter steers from now on
  await waitFor(() => expect(steers.length).toBe(2));
  expect(steers[1].key).toBe(steers[0].key);
});

test("a steer refused because the run has finished goes as a reply, under the same key", async () => {
  steerFails("finished");
  const { write } = setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a", working);
  write("One more thing");
  fireEvent.click(menuBtn());
  fireEvent.click(pickOf("Steer"));
  await waitFor(() => expect(sends.length).toBe(1));
  expect(keyOfSend()).toBe(steers[0].key);
  await land(0);
});

test("a send whose answer was lost is sent again under the same key; edited, it's a new message", async () => {
  const { write, submit } = setup();
  write("Ship it");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  await act(async () => { landing[0](new Response(JSON.stringify({ error: "x" }), { status: 500 })); });
  await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false));
  const first = keyOfSend();
  submit();
  await waitFor(() => expect(sends.length).toBe(2));
  const calls = vi.mocked(fetch).mock.calls.filter(([u]) => u === "/api/send").map(([, i]) => (i!.headers as Record<string, string>)["x-idempotency-key"]);
  expect(calls[1]).toBe(first);
  await act(async () => { landing[1](new Response(JSON.stringify({ error: "x" }), { status: 500 })); });
  await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false));
  write("Ship it, please");
  submit();
  await waitFor(() => expect(sends.length).toBe(3));
  const third = vi.mocked(fetch).mock.calls.filter(([u]) => u === "/api/send")[2][1]!.headers as Record<string, string>;
  expect(third["x-idempotency-key"]).not.toBe(first);
});

test("a run's clear next step is offered in the empty box: Tab takes it, Esc waves it off", async () => {
  const { ref, store, container } = setup({ replyTo: "x1", placeholder: "Reply in this conversation…" }, "c:t1");
  const box = () => container.querySelector(".mi") as HTMLElement;
  const ev = (e: object, seq: number) => store.apply({ seq, time: "2026-12-07T09:00:00Z", ...e } as never);
  act(() => {
    ev({ type: "expedition_start", id: "x1", task: "Find the leak", source: "user", thread: "t1" }, 1);
    ev({ type: "text", who: "quartermaster", emoji: "🧭", text: "Found it.\n\n**Next step:** say the word and I'll send the Security Chief.", expeditionId: "x1" }, 2);
    ev({ type: "expedition_end", id: "x1", status: "done", seconds: 3, changed: 0, workspaces: {} }, 3);
  });
  await waitFor(() => expect(box().dataset.placeholder).toBe("Send the Security Chief."));
  expect(box().dataset.hint).toBe("Tab");
  // Something typed: the box is yours, and Tab does what it always did.
  act(() => ref.current!.setText("x"));
  fireEvent.keyDown(box(), { key: "Tab" });
  expect(box().textContent).toBe("x");
  act(() => ref.current!.setText(""));
  fireEvent.keyDown(box(), { key: "Tab" });
  await waitFor(() => expect(box().textContent).toBe("Send the Security Chief."));
  act(() => ref.current!.setText(""));
  fireEvent.keyDown(box(), { key: "Escape" });
  await waitFor(() => expect(box().dataset.hint).toBeUndefined());
  expect(box().dataset.placeholder).toBe("Reply in this conversation…");
});

test("a note the camp puts under the answer doesn't hide the answer's next step", async () => {
  const { store, container } = setup({ replyTo: "x1", placeholder: "Reply in this conversation…" }, "c:t1");
  const box = () => container.querySelector(".mi") as HTMLElement;
  const ev = (e: object, seq: number) => store.apply({ seq, time: "2026-12-07T09:00:00Z", ...e } as never);
  act(() => {
    ev({ type: "expedition_start", id: "x1", task: "Swap the tray", source: "user", thread: "t1" }, 1);
    ev({ type: "text", who: "quartermaster", emoji: "🧭", text: `Two decisions are open.\n\n**Next step:** answer the two decisions above. If you say "push", I'll have the Engineer push the branch.`, expeditionId: "x1" }, 2);
    ev({ type: "text", who: "quartermaster", emoji: "🧭", text: "No automatic checks ran in links/web: none are set up for that folder.", expeditionId: "x1" }, 3);
    ev({ type: "expedition_end", id: "x1", status: "done", seconds: 3, changed: 0, workspaces: {} }, 4);
  });
  await waitFor(() => expect(box().dataset.placeholder).toBe("push"));
});

test("under a theme pack, @ offers the crew by the names they go by there", async () => {
  const starship = { ...S, characters: [
    { id: "quartermaster", name: "Commander", emoji: "🚀" },
    { id: "wizard", name: "Test Pilot", emoji: "🛸" },
  ] } as unknown as CampState;
  Element.prototype.scrollIntoView ??= () => {}; // the list keeps its lit row in view; jsdom has no scrolling
  const { ref, container } = setup(undefined, "new:", starship);
  const box = container.querySelector<HTMLElement>(".mi")!;
  act(() => ref.current!.focus());
  act(() => { box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "@", bubbles: true, cancelable: true })); });
  const list = await screen.findByRole("listbox", { name: "Files and crew" });
  expect([...list.querySelectorAll("[role=option]")].map((o) => o.textContent)).toEqual([expect.stringContaining("Commander"), expect.stringContaining("Test Pilot")]);
  fireEvent.mouseDown(list.querySelectorAll("[role=option]")[1]);
  await waitFor(() => expect(box.textContent).toBe("@testpilot "));
});

test("@ never offers Velocity's crew member: nobody sends them a quest", async () => {
  const on = { ...S, characters: [
    { id: "quartermaster", name: "Quartermaster", emoji: "🧭" },
    { id: "scout", name: "Scout", emoji: "🏹" },
    { id: "outrider", name: "Outrider", emoji: "🐎", velocity: true },
  ] } as unknown as CampState;
  Element.prototype.scrollIntoView ??= () => {};
  const { ref, container } = setup(undefined, "new:", on);
  const box = container.querySelector<HTMLElement>(".mi")!;
  act(() => ref.current!.focus());
  act(() => { box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "@", bubbles: true, cancelable: true })); });
  const list = await screen.findByRole("listbox", { name: "Files and crew" });
  expect([...list.querySelectorAll("[role=option]")].map((o) => o.textContent)).toEqual([expect.stringContaining("Quartermaster"), expect.stringContaining("Scout")]);
});

// ---------- /parallel: one brief for several of the crew ----------

const crewed = { ...S, characters: [
  { id: "quartermaster", name: "Quartermaster", emoji: "🧭" },
  { id: "scout", name: "Scout", emoji: "🏹" },
  { id: "artificer", name: "Artificer", emoji: "🔧" },
  { id: "wizard", name: "Wizard", emoji: "🪄" },
] } as unknown as CampState;

test("/parallel sends the brief as the message, with the seats beside it", async () => {
  const { write, submit, container } = setup(undefined, "new:", crewed);
  write("/parallel @artificer @wizard @scout is the importer safe to ship?");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  // Never "@artificer …": a message that starts with a name is for that one member alone.
  expect(sends[0].text).toBe("is the importer safe to ship?");
  expect(sends[0].panel).toEqual([{ name: "artificer" }, { name: "wizard" }, { name: "scout" }]);
  expect(sends[0].goal).toBeUndefined();
  await land(0);
  await waitFor(() => expect(container.querySelector(".mi")!.textContent).toBe(""));
  // An ordinary message has no panel.
  write("Ship it");
  submit();
  await waitFor(() => expect(sends.length).toBe(2));
  expect("panel" in sends[1]).toBe(false);
  await land(1);
});

test("/parallel puts one member on several models: a seat each, with its model", async () => {
  const { write, submit } = setup(undefined, "new:", crewed);
  write("/parallel @wizard:claude-opus-5-6 @wizard:gpt-6.2-sol @artificer review this");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0].text).toBe("review this");
  expect(sends[0].panel).toEqual([{ name: "wizard", model: "claude-opus-5-6" }, { name: "wizard", model: "gpt-6.2-sol" }, { name: "artificer" }]);
  await land(0);
  // One member alone is enough when they're on two models.
  write("/parallel @wizard:claude-opus-5-6 @wizard:gpt-6.2-sol review this");
  submit();
  await waitFor(() => expect(sends.length).toBe(2));
  expect(sends[1].panel).toEqual([{ name: "wizard", model: "claude-opus-5-6" }, { name: "wizard", model: "gpt-6.2-sol" }]);
  await land(1);
});

test("/parallel takes names written into the sentence: the seats beside the text, which goes whole", async () => {
  const { write, submit } = setup(undefined, "new:", crewed);
  write("/parallel can we send @scout and @wizard to review this?");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0].text).toBe("can we send @scout and @wizard to review this?");
  expect(sends[0].panel).toEqual([{ name: "scout" }, { name: "wizard" }]);
  await land(0);
});

test("/parallel with fewer than two seats, or no brief, isn't sent: the box says what's missing", async () => {
  const { write, submit, container } = setup(undefined, "new:", crewed);
  for (const line of ["/parallel", "/parallel is the importer safe?", "/parallel @scout is the importer safe?", "/parallel @scout @scout is the importer safe?", "/parallel @wizard:gpt-6.2-sol @wizard:gpt-6.2-sol is the importer safe?"]) {
    write(line);
    submit();
    expect(await screen.findByText(/\/parallel is for at least two of the crew/)).toBeTruthy();
    expect(container.querySelector(".mi")!.textContent).toBe(line); // still there, to add a seat to
    write(""); // typing clears what was said
  }
  write("/parallel @scout @wizard");
  submit();
  expect(await screen.findByText("Say what they're to review, after the names.")).toBeTruthy();
  expect(sends.length).toBe(0);
});

test("a /parallel the outpost can't use: what it answers is shown, and the line is still there", async () => {
  const { write, submit, container, onSent } = setup(undefined, "new:", crewed);
  write("/parallel @scout @nobody is the importer safe?");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  await act(async () => { landing[0](new Response(JSON.stringify({ error: "Nobody here goes by @nobody." }), { status: 400 })); });
  expect(await screen.findByText("Nobody here goes by @nobody.")).toBeTruthy();
  expect(container.querySelector(".mi")!.textContent).toBe("/parallel @scout @nobody is the importer safe?");
  expect(onSent).not.toHaveBeenCalled();
});

test("while a run works, a /parallel waits its turn: it's never said into the run, whatever the menu is on", async () => {
  const { write, submit } = setup({ replyTo: "run-1", live: "run-1", placeholder: "Reply…" }, "c:a", working);
  fireEvent.click(menuBtn());
  fireEvent.click(pickOf("Steer"));
  write("/parallel @scout @wizard @src/importer.ts is it safe?");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(steers).toEqual([]);
  expect(sends[0]).toMatchObject({ text: "@src/importer.ts is it safe?", panel: [{ name: "scout" }, { name: "wizard" }], after: "run-1" });
  await land(0);
});

test("@ among /parallel's seats offers who can take the brief: anyone but the lead", async () => {
  Element.prototype.scrollIntoView ??= () => {};
  const { write, container } = setup(undefined, "new:", crewed);
  const box = container.querySelector<HTMLElement>(".mi")!;
  const type = (data: string) => act(() => { box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data, bubbles: true, cancelable: true })); });
  write("/parallel @scout ");
  act(() => { box.focus(); getSelection()!.selectAllChildren(box); getSelection()!.collapseToEnd(); }); // the cursor after what was typed
  type("@");
  const list = await screen.findByRole("listbox", { name: "Files and crew" });
  const rows = () => [...list.querySelectorAll("[role=option]")].map((o) => o.textContent);
  // The Scout is offered again: the same member on another model is a seat of their own.
  expect(rows()).toEqual([expect.stringContaining("Scout"), expect.stringContaining("Artificer"), expect.stringContaining("Wizard")]);
  expect(rows()[0]).toContain("add to the review");
  expect(rows()[0]).not.toContain("talk directly");
  fireEvent.mouseDown(list.querySelectorAll("[role=option]")[2]);
  await waitFor(() => expect(box.textContent).toBe("/parallel @scout @wizard "));
  // Once the brief has started, an @ is a file's, as anywhere else in a message.
  type("compare with ");
  type("@");
  await new Promise((r) => setTimeout(r, 150));
  expect(box.textContent).toBe("/parallel @scout @wizard compare with @");
  expect(screen.queryByRole("listbox", { name: "Files and crew" })).toBeNull();
});

test("after a seat's colon the list offers the models the picker has, and a pick goes in as the model's id", async () => {
  Element.prototype.scrollIntoView ??= () => {};
  const models = [
    { id: "claude-opus-5-6", name: "Claude Opus 5.6", efforts: [] },
    { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", efforts: [] },
    { id: "openai:gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: [], provider: "OpenAI" },
  ];
  const asked: string[] = [];
  const others = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(((url: string, init?: RequestInit) => {
    if (url !== "/api/models") return others(url, init);
    asked.push(url);
    return Promise.resolve(new Response(JSON.stringify({ live: true, models })));
  }) as typeof fetch);
  const { write, submit, container } = setup(undefined, "new:", crewed);
  const box = container.querySelector<HTMLElement>(".mi")!;
  const type = (data: string) => act(() => { box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data, bubbles: true, cancelable: true })); });
  write("/parallel @wizard:claude-opus-5-6 @wizard");
  act(() => { box.focus(); getSelection()!.selectAllChildren(box); getSelection()!.collapseToEnd(); });
  type(":");
  const list = await screen.findByRole("listbox", { name: "Models" });
  const rows = () => [...list.querySelectorAll("[role=option]")].map((o) => o.textContent);
  await waitFor(() => expect(rows().length).toBe(3));
  expect(rows()[2]).toContain("OpenAI");
  expect(rows()[2]).toContain("openai:gpt-6.2-sol");
  type("gpt");
  await waitFor(() => expect(rows().length).toBe(1));
  fireEvent.mouseDown(list.querySelectorAll("[role=option]")[0]);
  await waitFor(() => expect(box.textContent).toBe("/parallel @wizard:claude-opus-5-6 @wizard:openai:gpt-6.2-sol "));
  expect(asked.length).toBe(1); // the list the model picker loaded: nothing asked for twice
  type("review this");
  submit();
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0]).toMatchObject({ text: "review this", panel: [{ name: "wizard", model: "claude-opus-5-6" }, { name: "wizard", model: "openai:gpt-6.2-sol" }] });
  await land(0);
});
