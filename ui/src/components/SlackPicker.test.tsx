// The + menu's Slack panel: your channels, a channel's messages, a thread, a search, and what it
// says when Slack can't be read, says to wait, or answers in a layout nobody knows.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { hear } from "../services/bus.service.ts";
import { SlackPicker } from "./SlackPicker.tsx";
import { slackWhen } from "../slack/rows.tsx";
import { AttachmentChip } from "./AttachmentChip.tsx";
import { CHANNELS, HARBOUR, HITS, MESSAGES, OLDER_REPLY, PERMALINK, RAW, THREAD } from "./SlackPicker.fixtures.ts";

const calls: string[] = [];
let answer: (url: string) => { status?: number; json: unknown } = () => ({ json: {} });
const usual = (url: string): { status?: number; json: unknown } =>
  url.startsWith("/api/slack/channels") ? { json: { rows: CHANNELS } }
  : url.startsWith("/api/slack/channel?") ? { json: { channel: HARBOUR, rows: MESSAGES } }
  : url.startsWith("/api/slack/thread") ? { json: { channel: HARBOUR, rows: THREAD, replies: 4 } }
  : { json: { rows: HITS } };
beforeEach(() => {
  calls.length = 0; answer = usual;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(url); const a = answer(url); return new Response(JSON.stringify(a.json), { status: a.status ?? 200 }); }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const settle = (ms = 10) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const ON = { state: "connected" as const, server: "slack" };
const show = (state: Parameters<typeof SlackPicker>[0]["state"] = ON) => {
  const onPick = vi.fn(), onConnect = vi.fn();
  render(<SlackPicker state={state} onPick={onPick} onConnect={onConnect} />);
  return { onPick, onConnect };
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });

test("your channels, a channel's messages with Slack's markup read, and a thread attached from its row or from inside it", async () => {
  const { onPick } = show();
  await settle();
  expect(calls).toEqual(["/api/slack/channels"]);
  expect(screen.getAllByRole("menuitem").map((r) => r.textContent)).toEqual(["#harbourTide tables and ferry times.", "#lamp-roomprivate · Keepers only."]);
  fireEvent.click(screen.getByRole("menuitem", { name: /#harbour/ }));
  await settle();
  expect(calls.at(-1)).toBe("/api/slack/channel?id=C01HARB0UR");
  const rows = within(screen.getByRole("list", { name: "Messages in #harbour" })).getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toContain("Ada Finch");
  expect(rows[0].textContent).toContain(slackWhen("1773504415.791319"));
  // Names for a channel and for everyone, a link by its label, the entities put back.
  expect(rows[1].querySelector(".slack-row-text")!.textContent).toBe("The #lamp-room rota is up: this week's rota & next week's too. @here");
  expect(within(rows[1]).getByRole("link", { name: "this week's rota" }).getAttribute("href")).toBe("https://quay.example/rota?week=11&view=all");
  // One message, with nothing under it.
  fireEvent.click(within(rows[1]).getByRole("button", { name: "Attach" }));
  expect(onPick).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: "1773326713.283929", name: "harbour", replies: 0 });
  // A thread, from its row.
  fireEvent.click(within(rows[0]).getByRole("button", { name: "Attach thread" }));
  expect(onPick).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", replies: 4 });
  // And from inside it: the message it hangs from, then its replies, a mention named from who's in it.
  fireEvent.click(within(rows[0]).getByRole("button", { name: "4 replies" }));
  await settle();
  expect(calls.at(-1)).toBe("/api/slack/thread?channel=C01HARB0UR&ts=1773504415.791319");
  expect(screen.getByText("Thread in #harbour").textContent).toBe("Thread in #harbour · 4 replies");
  const thread = within(screen.getByRole("list", { name: "Thread" })).getAllByRole("listitem");
  expect(thread.map((r) => r.querySelector("b")!.textContent)).toEqual(["Ada Finch", "Milo Trent", "Ines Vale"]);
  expect(thread[1].textContent).toContain("@Ines Vale do you know");
  expect(within(thread[0]).queryByRole("button")).toBeNull();
  fireEvent.click(button("Attach thread"));
  expect(onPick).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", replies: 4 });
  // Back goes to the channel.
  fireEvent.click(button("Back"));
  await settle();
  expect(screen.getByRole("list", { name: "Messages in #harbour" })).toBeTruthy();
});

test("Link ties a thread to the conversation without attaching it: from a message's row, a search result, or inside the thread", async () => {
  const onPick = vi.fn(), onLink = vi.fn();
  render(<SlackPicker state={ON} onPick={onPick} onLink={onLink} onConnect={() => {}} />);
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name: /#harbour/ }));
  await settle();
  const rows = within(screen.getByRole("list", { name: "Messages in #harbour" })).getAllByRole("listitem");
  // From a row: the thread, and the words of the message it hangs from (they title the link).
  fireEvent.click(within(rows[0]).getByRole("button", { name: "Link" }));
  expect(onLink).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", replies: 4, link: true, text: MESSAGES[0].text });
  expect(within(rows[0]).getByRole("button", { name: "Link" }).title).toMatch(/^Link to this conversation/);
  // From inside the thread.
  fireEvent.click(within(rows[0]).getByRole("button", { name: "4 replies" }));
  await settle();
  fireEvent.click(button("Link to this conversation"));
  expect(onLink).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", link: true, text: THREAD[0].text });
  // A search result that is a reply: its thread, with its address and no title (the reply's words aren't the thread's).
  fireEvent.click(button("Back"));
  await settle();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "tide" } });
  fireEvent.submit(screen.getByRole("searchbox").closest("form")!);
  await settle();
  const hits = within(screen.getByRole("list", { name: "Messages found" })).getAllByRole("listitem");
  fireEvent.click(within(hits[0]).getByRole("button", { name: "Link" }));
  expect(onLink).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", permalink: HITS[0].permalink, link: true });
  expect(onPick).not.toHaveBeenCalled();
});

test("the next page is asked for only when you ask: older messages under the list, a thread's older replies under its first message", async () => {
  answer = (url) => (url === "/api/slack/channel?id=C01HARB0UR" ? { json: { channel: HARBOUR, rows: [MESSAGES[0]], next: "page2" } }
    : url === "/api/slack/channel?id=C01HARB0UR&cursor=page2" ? { json: { channel: HARBOUR, rows: [MESSAGES[1]] } }
    : url.endsWith("&cursor=older") ? { json: { channel: HARBOUR, rows: [THREAD[0], OLDER_REPLY], replies: 4 } }
    : url.startsWith("/api/slack/thread") ? { json: { channel: HARBOUR, rows: THREAD, replies: 4, next: "older" } } : usual(url));
  show();
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name: /#harbour/ }));
  await settle();
  const before = calls.length;
  expect(within(screen.getByRole("list", { name: "Messages in #harbour" })).getAllByRole("listitem")).toHaveLength(1);
  await settle(5000);
  expect(calls.length).toBe(before); // nothing polls, nothing reads ahead
  fireEvent.click(button("Older messages"));
  await settle();
  expect(within(screen.getByRole("list", { name: "Messages in #harbour" })).getAllByRole("listitem")).toHaveLength(2);
  expect(screen.queryByRole("button", { name: "Older messages" })).toBeNull();
  fireEvent.click(button("4 replies"));
  await settle();
  fireEvent.click(button("Older replies"));
  await settle();
  expect(calls.at(-1)).toBe("/api/slack/thread?channel=C01HARB0UR&ts=1773504415.791319&cursor=older");
  const names = [...screen.getByRole("list", { name: "Thread" }).querySelectorAll(".slack-row-text")].map((r) => r.textContent!.slice(0, 16));
  expect(names).toEqual(["Do we still prin", "Let me ask the o", "The office stopp", "They do not, but"]);
});

test("typing narrows your channels; Enter searches messages, in the channel you're in when you're in one", async () => {
  const { onPick } = show();
  await settle();
  const box = screen.getByLabelText("Find a Slack channel, or search messages");
  fireEvent.change(box, { target: { value: "room" } });
  await settle(300);
  // All of your channels are already here (Slack sent no further page), so the name is looked for in the page and Slack is asked nothing.
  expect(calls).toEqual(["/api/slack/channels"]);
  expect(calls.some((c) => c.startsWith("/api/slack/search"))).toBe(false); // not as you type
  // A name is found by its middle too, from the channels already listed.
  expect(screen.getAllByRole("menuitem").map((r) => r.textContent)).toEqual(["#lamp-roomprivate · Keepers only."]);
  fireEvent.submit(box.closest("form")!);
  await settle();
  expect(calls.at(-1)).toBe("/api/slack/search?q=room");
  const hits = within(screen.getByRole("list", { name: "Messages found" })).getAllByRole("listitem");
  expect(hits[0].textContent).toContain("#harbour");
  // A reply that was found attaches the thread it's in, with its link.
  fireEvent.click(within(hits[0]).getByRole("button", { name: "Attach thread" }));
  expect(onPick).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", permalink: HITS[0].permalink });
  fireEvent.click(within(hits[1]).getByRole("button", { name: "Attach" }));
  expect(onPick).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: "1761666077.685399", name: "harbour", permalink: HITS[1].permalink });
  // In a channel the same box searches there.
  fireEvent.change(box, { target: { value: "" } });
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name: /#harbour/ }));
  await settle();
  const here = screen.getByLabelText("Search #harbour");
  fireEvent.change(here, { target: { value: "paper" } });
  fireEvent.submit(here.closest("form")!);
  await settle();
  expect(calls.at(-1)).toBe("/api/slack/search?q=paper&channel=C01HARB0UR");
});

const channelNames = () => screen.queryAllByRole("menuitem").map((r) => r.querySelector("b")!.textContent);

test("with all of your channels listed, a name typed is found in the page, and Slack isn't asked again at any pause in typing", async () => {
  const ROOMS = { id: "C03R00MS", name: "rooms", kind: "public" as const, archived: false };
  answer = (url) => (url.startsWith("/api/slack/channels") ? { json: { rows: [...CHANNELS, ROOMS] } } : usual(url));
  show();
  await settle();
  const box = screen.getByLabelText("Find a Slack channel, or search messages");
  for (const typed of ["r", "ro", "#Room", "roomy", "room"]) { fireEvent.change(box, { target: { value: typed } }); await settle(300); }
  expect(calls).toEqual(["/api/slack/channels"]);
  // What the picker showed when Slack was asked: the names that start with it, then the ones that only hold it.
  expect(channelNames()).toEqual(["#rooms", "#lamp-room"]);
  expect(screen.getByText("Channels")).toBeTruthy();
  fireEvent.change(box, { target: { value: "quay" } });
  await settle(300);
  expect(channelNames()).toEqual([]);
  expect(screen.getByText("No channel of yours starts with that. Press Enter to search messages.")).toBeTruthy();
  fireEvent.change(box, { target: { value: "" } });
  await settle();
  expect(channelNames()).toEqual(["#harbour", "#lamp-room", "#rooms"]);
  expect(screen.getByText("Your channels")).toBeTruthy();
  expect(calls).toEqual(["/api/slack/channels"]);
});

test("while Slack has more of your channels than are listed, a name typed is asked of Slack; once the rest is listed, it isn't", async () => {
  answer = (url) => (url === "/api/slack/channels" ? { json: { rows: [CHANNELS[0]], next: "page2" } }
    : url === "/api/slack/channels?cursor=page2" ? { json: { rows: [CHANNELS[1]] } }
    : url === "/api/slack/channels?prefix=lamp" ? { json: { rows: [CHANNELS[1]] } }
    : url.startsWith("/api/slack/channels?prefix=") ? { json: { rows: [] } } : usual(url));
  show();
  await settle();
  expect(channelNames()).toEqual(["#harbour"]);
  const box = screen.getByLabelText("Find a Slack channel, or search messages");
  // One of yours that the first page didn't have: only Slack can say.
  fireEvent.change(box, { target: { value: "lamp" } });
  await settle(300);
  expect(calls.at(-1)).toBe("/api/slack/channels?prefix=lamp");
  expect(channelNames()).toEqual(["#lamp-room"]);
  // A name is found by its middle too, from the channels already listed (Slack matches from the start).
  fireEvent.change(box, { target: { value: "arb" } });
  await settle(300);
  expect(calls.at(-1)).toBe("/api/slack/channels?prefix=arb");
  expect(channelNames()).toEqual(["#harbour"]);
  // The rest of the list, asked for: now all of your channels are here, and a name is looked for among them.
  fireEvent.change(box, { target: { value: "" } });
  await settle();
  fireEvent.click(button("More channels"));
  await settle();
  expect(calls.at(-1)).toBe("/api/slack/channels?cursor=page2");
  expect(channelNames()).toEqual(["#harbour", "#lamp-room"]);
  const before = calls.length;
  fireEvent.change(box, { target: { value: "room" } });
  await settle(300);
  expect(calls.length).toBe(before);
  expect(channelNames()).toEqual(["#lamp-room"]);
});

test("an answer that couldn't be read into rows is shown as it came, with nothing to attach on it", async () => {
  answer = (url) => (url.startsWith("/api/slack/channel?") ? { json: { raw: RAW, next: "page2" } } : usual(url));
  show();
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name: /#harbour/ }));
  await settle();
  expect(screen.getByLabelText("Slack's answer, as it came").textContent).toBe(RAW);
  expect(screen.queryByRole("button", { name: /^Attach/ })).toBeNull();
  expect(button("Older messages")).toBeTruthy();
});

test("when Slack says to wait, the wait is shown counting down and nothing is asked until you try again", async () => {
  answer = (url) => (url.startsWith("/api/slack/channel?") ? { status: 429, json: { error: "Slack is taking no more calls for a moment. Try again in 90 seconds.", wait: 90 } } : usual(url));
  show();
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name: /#harbour/ }));
  await settle();
  expect(screen.getByRole("status").textContent).toContain("Come back in 90 seconds");
  const before = calls.length;
  await settle(30_000);
  expect(screen.getByRole("status").textContent).toContain("Come back in 60 seconds"); // (the page's own clock)
  await settle(90_000);
  expect(screen.getByRole("status").textContent).toContain("the wait is over");
  expect(calls.length).toBe(before);
  answer = usual;
  fireEvent.click(button("Try again"));
  await settle();
  expect(calls.length).toBe(before + 1);
  expect(within(screen.getByRole("list", { name: "Messages in #harbour" })).getAllByRole("listitem")).toHaveLength(2);
});

test("what Slack refuses is said in its words; a sign-in that ran out mid-way points at Connectors", async () => {
  answer = (url) => (url.startsWith("/api/slack/channel?") ? { status: 502, json: { error: "slack answered slack_read_channel with an error: channel_not_found" } }
    : url.startsWith("/api/slack/channels") ? { json: { not: "signedIn", say: "Slack needs signing in to: press Sign in on its card in Settings → Connectors." } } : usual(url));
  const { onConnect, onPick } = show();
  await settle();
  expect(screen.getByRole("alert").textContent).toContain("Slack needs signing in to");
  fireEvent.click(button("Open Connectors"));
  expect(onConnect).toHaveBeenCalled();
  cleanup();
  answer = (url) => (url.startsWith("/api/slack/channel?") ? { status: 502, json: { error: "slack answered slack_read_channel with an error: channel_not_found" } } : usual(url));
  show();
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name: /#harbour/ }));
  await settle();
  expect(screen.getByRole("alert").textContent).toContain("channel_not_found");
  expect(onPick).not.toHaveBeenCalled();
});

test("the panel's first screen has the way to the Slack view, until you type", async () => {
  const asked: unknown[] = [];
  const off = hear((ask) => asked.push(ask));
  show();
  await settle();
  fireEvent.click(button("Open the Slack view"));
  off();
  expect(asked).toEqual([{ do: "command", name: "slack" }]);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lamp" } });
  await settle(300);
  expect(screen.queryByRole("button", { name: "Open the Slack view" })).toBeNull();
});

test("not signed in, not connected, or a project that takes nothing of Slack's: it says so and asks Slack nothing", async () => {
  const { onConnect } = show({ state: "signin", server: "slack", say: "Slack needs signing in to: press Sign in on its card in Settings → Connectors." });
  await settle(300);
  expect(screen.getByText(/Slack needs signing in to/)).toBeTruthy();
  fireEvent.click(button("Open Connectors"));
  expect(onConnect).toHaveBeenCalled();
  cleanup();
  show({ state: "none", say: "Slack isn't connected." });
  expect(screen.getByText("Slack isn't connected.")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  cleanup();
  show({ state: "connected", server: "slack", held: "This project's Web access is Off, so nothing from Slack goes into a message here." });
  await settle(300);
  expect(screen.getByText(/Web access is Off/)).toBeTruthy();
  expect(screen.queryByRole("searchbox")).toBeNull();
  cleanup();
  show(null); // not known yet
  await settle(300);
  expect(calls).toEqual([]);
});

test("a chip for a thread that's only linked, or brought in for its new replies, says so", () => {
  const { container, rerender } = render(<AttachmentChip a={{ kind: "slack", name: "#harbour", slack: { channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", replies: 4, link: true } }} status="ready" />);
  expect(container.textContent).toBe("#harbourlinked when sent");
  rerender(<AttachmentChip a={{ kind: "slack", name: "#harbour", slack: { channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", since: "1773509646.833009" } }} status="ready" />);
  expect(container.textContent).toBe("#harbournew replies");
});

test("the chip names the channel and says whether it's a thread, and how many replies", () => {
  const chip = (slack: object, status: "uploading" | "ready" = "ready") => { cleanup(); return render(<AttachmentChip a={{ kind: "slack", name: "Slack link", slack: { channel: "C01HARB0UR", ts: "1773504415.791319", ...slack } }} status={status} />).container; };
  const thread = chip({ name: "harbour", replies: 4, permalink: PERMALINK });
  expect(thread.textContent).toBe("#harbourthread · 4 replies");
  expect(thread.querySelector("a")!.getAttribute("href")).toBe(PERMALINK);
  expect(chip({ name: "harbour", replies: 1 }).textContent).toBe("#harbourthread · 1 reply");
  expect(chip({ name: "harbour", replies: 0 }).textContent).toBe("#harbourmessage");
  expect(chip({ name: "harbour" }).textContent).toBe("#harbour");
  // A pasted link while Slack is asked about it: nothing is uploading.
  expect(chip({ permalink: PERMALINK }, "uploading").textContent).toBe("Slack linkasking Slack…");
});
