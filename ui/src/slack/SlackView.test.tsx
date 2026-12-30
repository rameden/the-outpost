// The Slack view: your channels, a channel's messages, a thread beside them and a search, each read
// once when it's opened and again only when you ask; what can be done with a message or a thread;
// and what it says when Slack can't be read, can't list your channels, says to wait, or the
// conversation's project takes nothing of Slack's.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadSlackState } from "../stores/slackmcp.store.ts";
import type { View } from "../feed/conversation.ts";
import { hear } from "../services/bus.service.ts";
import type { CampState, SlackLinked } from "../types/camp.ts";
import { CHANNELS, HARBOUR, HITS, MESSAGES, PERMALINK, RAW, THREAD } from "../components/SlackPicker.fixtures.ts";
import { SlackView, readAt } from "./SlackView.tsx";

vi.mock("../components/SlackPost.tsx", () => ({ SlackPost: (p: { conversation: string; thread: SlackLinked; onClose: () => void }) => <div data-testid="post">{p.conversation} {p.thread.channel} {p.thread.ts}</div> }));

const TS = MESSAGES[0].ts, LAMP = { id: "C02LAMPR00M", name: "lamp-room" };
type Answer = { status?: number; json: unknown };
const calls: { url: string; body?: any }[] = [];
let status: object;
let answer: (url: string, body?: any) => Answer;
const usual = (url: string): Answer =>
  url.startsWith("/api/slack/channels") ? { json: { rows: CHANNELS, at: Date.now() } }
  : url.startsWith("/api/slack/channel?") ? { json: { channel: HARBOUR, rows: MESSAGES } }
  : url.startsWith("/api/slack/thread") ? { json: { channel: HARBOUR, rows: THREAD, replies: 4 } }
  : url.startsWith("/api/slack/search") ? { json: { rows: HITS } }
  : { json: {} };
beforeEach(() => {
  calls.length = 0; answer = usual; status = { state: "connected", server: "slack" };
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 2, 14, 15, 4));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.startsWith("/api/slack/status")) return new Response(JSON.stringify(status));
    calls.push({ url, body });
    const a = answer(url, body);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200 });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const settle = (ms = 10) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const urls = () => calls.map((c) => c.url);

const CONVERSATION = { id: "c1", title: "Tide tables", project: "quay", expeditions: [], status: "done" };
const camp = (slack?: SlackLinked[]) => ({ history: { conversations: [{ ...CONVERSATION, ...(slack ? { slack } : {}) }], projects: [] } }) as unknown as CampState;
const IN: View = { kind: "conversation", id: "c1" };
async function show(from: View = IN, S = camp()) {
  const onAttach = vi.fn();
  const view = render(<SlackView S={S} from={from} onAttach={onAttach} />);
  await settle();
  return { onAttach, ...view };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const column = (name: string | RegExp) => screen.getByRole("region", { name });
const pick = async (name = "harbour") => { fireEvent.click(within(column("Your channels")).getByRole("button", { name: new RegExp(`#${name}`) })); await settle(); };
const rowsIn = (list: string) => within(screen.getByRole("list", { name: list })).getAllByRole("listitem");
// A row's (or the thread's) actions, by name, from its Use menu.
async function use(row: HTMLElement) { fireEvent.click(within(row).getByRole("button", { name: "Use" })); await settle(); return screen.getAllByRole("menuitem"); }

test("opened: one call for your channels and nothing else until you pick one; then that channel's messages, newest first", async () => {
  await show();
  expect(urls()).toEqual(["/api/slack/channels"]);
  const channels = column("Your channels");
  expect(within(channels).getAllByRole("button", { name: /^Open #|#/ }).map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("#harbour"), expect.stringContaining("#lamp-room")]));
  expect(within(channels).getByText(/private · Keepers only\./)).toBeTruthy();
  expect(within(channels).getByRole("status").textContent).toBe(`Read ${readAt(Date.now())}`);
  expect(screen.getByText("No channel is open")).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: /message/i })).toBeNull(); // read-only: no message box of its own
  await pick();
  expect(urls().at(-1)).toBe("/api/slack/channel?id=C01HARB0UR");
  expect(rowsIn("Messages in #harbour").map((r) => r.querySelector("b")!.textContent)).toEqual(["Ada Finch", "Milo Trent"]);
  expect(within(column("Your channels")).getByRole("button", { name: /#harbour/ }).getAttribute("aria-current")).toBe("page");
  const before = calls.length;
  await settle(10 * 60_000);
  expect(calls.length).toBe(before); // nothing is read on a timer
});

test("finding a channel narrows what's listed and asks Slack nothing; more channels are a page you ask for", async () => {
  answer = (url) => (url === "/api/slack/channels" ? { json: { rows: CHANNELS, next: "more", at: Date.now() } }
    : url === "/api/slack/channels?cursor=more" ? { json: { rows: [{ id: "C06FERRY0FF", name: "ferry-office", kind: "public", archived: false }], at: Date.now() } } : usual(url));
  await show();
  fireEvent.change(screen.getByRole("searchbox", { name: "Find a channel" }), { target: { value: "#LAMP" } });
  await settle(500);
  const listed = () => within(column("Your channels")).getAllByRole("listitem").map((li) => li.querySelector("b")!.textContent);
  expect(listed()).toEqual(["#lamp-room"]);
  fireEvent.change(screen.getByRole("searchbox", { name: "Find a channel" }), { target: { value: "zz" } });
  await settle(500);
  expect(screen.getByText("None of the channels listed so far has that in its name.")).toBeTruthy();
  expect(calls.length).toBe(1);
  fireEvent.change(screen.getByRole("searchbox", { name: "Find a channel" }), { target: { value: "" } });
  fireEvent.click(button("More channels"));
  await settle();
  expect(urls().at(-1)).toBe("/api/slack/channels?cursor=more");
  expect(listed()).toEqual(["#harbour", "#lamp-room", "#ferry-office"]);
  expect(screen.queryByRole("button", { name: "More channels" })).toBeNull();
});

test("Older messages pages back by the cursor Slack gave, under what's there", async () => {
  answer = (url) => (url === "/api/slack/channel?id=C01HARB0UR" ? { json: { channel: HARBOUR, rows: [MESSAGES[0]], next: "page2" } }
    : url === "/api/slack/channel?id=C01HARB0UR&cursor=page2" ? { json: { channel: HARBOUR, rows: [MESSAGES[1]] } } : usual(url));
  await show();
  await pick();
  expect(rowsIn("Messages in #harbour")).toHaveLength(1);
  fireEvent.click(button("Older messages"));
  await settle();
  expect(rowsIn("Messages in #harbour").map((r) => r.querySelector("b")!.textContent)).toEqual(["Ada Finch", "Milo Trent"]);
  expect(screen.queryByRole("button", { name: "Older messages" })).toBeNull();
});

test("a message with replies opens its thread beside the channel, read once; the message is marked, and closing it asks nothing", async () => {
  await show();
  await pick();
  const [first, second] = rowsIn("Messages in #harbour");
  expect(within(second).queryByRole("button", { name: /repl/ })).toBeNull(); // no thread under it
  fireEvent.click(within(first).getByRole("button", { name: "4 replies" }));
  await settle();
  expect(urls().at(-1)).toBe(`/api/slack/thread?channel=C01HARB0UR&ts=${TS}`);
  const thread = column("Thread in #harbour");
  expect(within(thread).getByRole("heading").textContent).toBe("Thread in #harbour · 4 replies");
  expect(within(within(thread).getByRole("list", { name: "Thread" })).getAllByRole("listitem")).toHaveLength(3);
  expect(rowsIn("Messages in #harbour")[0].getAttribute("aria-current")).toBe("true");
  expect(column("#harbour")).toBeTruthy(); // the channel stays beside it
  const before = calls.length;
  fireEvent.click(button("Close the thread"));
  await settle();
  expect(screen.queryByRole("region", { name: "Thread in #harbour" })).toBeNull();
  expect(rowsIn("Messages in #harbour")[0].getAttribute("aria-current")).toBeNull();
  expect(calls.length).toBe(before);
});

test("a search runs on Enter, across channels; a result opens its thread or its channel, and closing the search brings the channel back", async () => {
  await show();
  await pick("lamp-room");
  const box = screen.getByRole("searchbox", { name: "Search messages" });
  fireEvent.change(box, { target: { value: "tide tables" } });
  await settle(2000);
  expect(urls().some((u) => u.startsWith("/api/slack/search"))).toBe(false); // not as you type
  fireEvent.submit(box.closest("form")!);
  await settle();
  expect(urls().at(-1)).toBe("/api/slack/search?q=tide%20tables");
  const found = rowsIn("Messages found");
  expect(found.map((r) => r.querySelector("small")!.textContent!.split(" · ")[0])).toEqual(["#harbour", "#harbour"]);
  expect(within(found[1]).queryByRole("button", { name: /thread|repl/i })).toBeNull(); // not in a thread
  fireEvent.click(within(found[0]).getByRole("button", { name: "Open thread" }));
  await settle();
  expect(urls().at(-1)).toBe(`/api/slack/thread?channel=C01HARB0UR&ts=${TS}`); // the thread the reply is in
  expect(column("Thread in #harbour")).toBeTruthy();
  fireEvent.click(within(rowsIn("Messages found")[1]).getByRole("button", { name: "Open #harbour" }));
  await settle();
  expect(urls().at(-1)).toBe("/api/slack/channel?id=C01HARB0UR");
  expect(screen.queryByRole("list", { name: "Messages found" })).toBeNull();
  expect((box as HTMLInputElement).value).toBe("");
  // Closing a search goes back to the channel that was open.
  fireEvent.change(box, { target: { value: "lamp" } });
  fireEvent.submit(box.closest("form")!);
  await settle();
  fireEvent.click(button("Close the search"));
  await settle();
  expect(column("#harbour")).toBeTruthy();
});

test("Refresh reads a column again, keeping what was there meanwhile: your channels past the outpost's memory, a channel from its newest", async () => {
  await show();
  await pick();
  vi.setSystemTime(new Date(2026, 2, 14, 15, 30));
  let let_go!: () => void;
  const held = new Promise<void>((ok) => { let_go = ok; });
  vi.mocked(fetch).mockImplementationOnce(async (url) => { calls.push({ url: String(url) }); await held; return new Response(JSON.stringify({ channel: HARBOUR, rows: [MESSAGES[1]] })); });
  const head = within(column("#harbour"));
  fireEvent.click(head.getByRole("button", { name: "Refresh" }));
  await settle();
  expect(head.getByRole("status").textContent).toBe("Asking Slack…");
  expect(rowsIn("Messages in #harbour")).toHaveLength(2); // what it last read stays
  expect((head.getByRole("button", { name: "Refresh" }) as HTMLButtonElement).disabled).toBe(true);
  let_go();
  await settle();
  expect(rowsIn("Messages in #harbour")).toHaveLength(1);
  expect(head.getByRole("status").textContent).toBe("Read 3:30 PM");
  expect(urls().at(-1)).toBe("/api/slack/channel?id=C01HARB0UR");
  fireEvent.click(within(column("Your channels")).getByRole("button", { name: "Refresh" }));
  await settle();
  expect(urls().at(-1)).toBe("/api/slack/channels?now=1");
});

test("your channels say when Slack was asked, not when the page was opened", async () => {
  const asked = new Date(2026, 2, 14, 15, 1).getTime();
  answer = (url) => (url.startsWith("/api/slack/channels") ? { json: { rows: CHANNELS, at: asked } } : usual(url));
  await show();
  expect(within(column("Your channels")).getByRole("status").textContent).toBe("Read 3:01 PM");
  expect(readAt(new Date(2026, 2, 13, 9, 5).getTime())).toBe("03/13, 9:05 AM"); // another day: the day too, month first
});

test("when Slack says to wait: the column says for how long, its Refresh counts down, and nothing is asked until you ask", async () => {
  await show();
  await pick();
  answer = (url) => (url.startsWith("/api/slack/channel?") ? { status: 429, json: { error: "Slack is taking no more calls for a moment. Try again in 90 seconds.", wait: 90 } } : usual(url));
  const col = within(column("#harbour"));
  fireEvent.click(col.getByRole("button", { name: "Refresh" }));
  await settle();
  expect(col.getByText("Slack is taking no more calls for a moment. Come back in 90 seconds.")).toBeTruthy();
  expect((col.getByRole("button", { name: "Refresh in 90s" }) as HTMLButtonElement).disabled).toBe(true);
  expect(rowsIn("Messages in #harbour")).toHaveLength(2); // what was read before the wait is still there
  const before = calls.length;
  await settle(30_000);
  expect(col.getByRole("button", { name: "Refresh in 60s" })).toBeTruthy();
  await settle(61_000);
  expect(calls.length).toBe(before);
  answer = usual;
  fireEvent.click(col.getByRole("button", { name: "Refresh" }));
  await settle();
  expect(calls.length).toBe(before + 1);
  expect(col.queryByText(/Come back in/)).toBeNull();
});

test("Attach to message hands the thread to the conversation you came from; Start a conversation hands it to a new one in its project", async () => {
  const { onAttach } = await show();
  expect(screen.getByText("For “Tide tables”")).toBeTruthy();
  await pick();
  const items = await use(rowsIn("Messages in #harbour")[0]);
  expect(items.map((i) => i.textContent)).toEqual(["Attach to message", "Start a conversation about this", "Link to this conversation"]); // no address known, and not linked: no Open in Slack, no Post
  fireEvent.click(items[0]);
  expect(onAttach).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: TS, name: "harbour", replies: 4 }, IN);
  // A message with no thread goes as one message.
  fireEvent.click((await use(rowsIn("Messages in #harbour")[1]))[1]);
  expect(onAttach).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: MESSAGES[1].ts, name: "harbour", replies: 0 }, { kind: "new", project: "quay" });
  expect(calls.some((c) => c.url.startsWith("/api/slack/attach") || c.url === "/api/slack/link")).toBe(false); // read when the message is sent, linked by the send
});

test("with no conversation open there's nothing to attach or link to: only Start a conversation", async () => {
  const { onAttach } = await show({ kind: "new" });
  expect(screen.getByText("No conversation is open")).toBeTruthy();
  await pick();
  const items = await use(rowsIn("Messages in #harbour")[0]);
  expect(items.map((i) => i.textContent)).toEqual(["Start a conversation about this"]);
  fireEvent.click(items[0]);
  expect(onAttach).toHaveBeenLastCalledWith({ channel: "C01HARB0UR", ts: TS, name: "harbour", replies: 4 }, { kind: "new" });
});

test("the view asks about Slack for itself: what the message box knows for the project it's in doesn't leave it waiting", async () => {
  await show({ kind: "new" });
  await act(async () => { await loadSlackState("general"); }); // the message box, asking after it for a project the view isn't for
  expect(within(column("Your channels")).getByText("#harbour")).toBeTruthy();
});

test("Link ties the thread to the open conversation without reading it; only then is Post to Slack offered, and it opens the dialog for that thread", async () => {
  const link: SlackLinked = { channel: "C01HARB0UR", ts: TS, name: "harbour", title: "Do we still print the tide tables", linked: "2026-03-14T15:04:00.000Z" };
  answer = (url) => (url === "/api/slack/link" ? { json: { threads: [link] } } : usual(url));
  await show();
  await pick();
  fireEvent.click(within(rowsIn("Messages in #harbour")[0]).getByRole("button", { name: "4 replies" }));
  await settle();
  const acts = () => within(screen.getByRole("group", { name: "What to do with this thread" })).getAllByRole("button").map((b) => b.textContent);
  expect(acts()).toEqual(["Attach to message", "Start a conversation about this", "Link to this conversation"]);
  const before = calls.length;
  fireEvent.click(button("Link to this conversation"));
  await settle();
  expect(calls.slice(before)).toEqual([{ url: "/api/slack/link", body: { conversation: "c1", channel: "C01HARB0UR", ts: TS, name: "harbour", text: MESSAGES[0].text } }]); // Slack isn't asked
  expect(acts()).toEqual(["Attach to message", "Start a conversation about this", "Linked to this conversation", "Post to Slack…"]);
  expect((button("Linked to this conversation") as HTMLButtonElement).disabled).toBe(true);
  // The other message in the channel isn't linked: no Post on it.
  expect((await use(rowsIn("Messages in #harbour")[1])).map((i) => i.textContent)).not.toContain("Post to Slack…");
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  fireEvent.click(button("Post to Slack…"));
  await settle(); await settle();
  expect(screen.getByTestId("post").textContent).toBe(`c1 C01HARB0UR ${TS}`);
});

test("a thread the conversation already has linked says so and offers Post; what Link was refused with is said", async () => {
  const link: SlackLinked = { channel: "C01HARB0UR", ts: TS, name: "harbour", linked: "2026-03-14T12:00:00.000Z" };
  await show(IN, camp([link]));
  await pick();
  expect((await use(rowsIn("Messages in #harbour")[0])).map((i) => i.textContent)).toEqual(["Attach to message", "Start a conversation about this", "Linked to this conversation", "Post to Slack…"]);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  cleanup();
  answer = (url) => (url === "/api/slack/link" ? { status: 409, json: { error: "This conversation has as many linked Slack threads as it can hold. Unlink one first." } } : usual(url));
  const said: string[] = [];
  const off = hear((ask) => { if (ask.do === "tell") said.push(ask.text); });
  await show();
  await pick();
  fireEvent.click((await use(rowsIn("Messages in #harbour")[0]))[2]);
  await settle();
  off();
  expect(said.join(" ")).toContain("as many linked Slack threads as it can hold");
  expect(screen.queryByText("Linked to this conversation")).toBeNull();
});

test("Open in Slack is there once a message's address is known, and opens it in a tab of its own", async () => {
  answer = (url) => (url.startsWith("/api/slack/channel?") ? { json: { channel: HARBOUR, rows: [{ ...MESSAGES[0], permalink: PERMALINK }, MESSAGES[1]] } } : usual(url));
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  const { onAttach } = await show();
  await pick();
  const items = await use(rowsIn("Messages in #harbour")[0]);
  expect(items.map((i) => i.textContent)).toContain("Open in Slack");
  fireEvent.click(items.find((i) => i.textContent === "Open in Slack")!);
  expect(opened).toHaveBeenCalledWith(PERMALINK, "_blank", "noopener,noreferrer");
  fireEvent.click((await use(rowsIn("Messages in #harbour")[0]))[0]);
  expect(onAttach.mock.calls[0][0].permalink).toBe(PERMALINK); // the chip links to it
  // A search's result carries its own.
  const box = screen.getByRole("searchbox", { name: "Search messages" });
  fireEvent.change(box, { target: { value: "paper" } });
  fireEvent.submit(box.closest("form")!);
  await settle();
  expect((await use(rowsIn("Messages found")[1])).map((i) => i.textContent)).toContain("Open in Slack");
});

test("no Slack server, or one that wants signing in to: the view says so, points at Connectors and asks Slack nothing", async () => {
  status = { state: "none", say: "Slack isn't connected. Add Slack's MCP server to camp/mcp.json." };
  await show();
  expect(screen.getByText("Slack isn't connected")).toBeTruthy();
  expect(screen.getByText(/Add Slack's MCP server/)).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  cleanup();
  status = { state: "signin", server: "slack", say: "Slack needs signing in to: press Sign in on its card in Settings → Connectors." };
  const asked: unknown[] = [];
  const off = hear((ask) => asked.push(ask));
  await show();
  expect(screen.getByText("Slack needs signing in to")).toBeTruthy();
  fireEvent.click(button("Open Connectors"));
  off();
  expect(asked).toEqual([{ do: "command", name: "connectors", arg: "mcp:slack" }]); // Connectors, on its server's tile
  expect(calls).toEqual([]);
});

test("a sign-in that isn't offered the list of your channels: the view says what it lacks and where to add it, asks for no list, and search still opens a channel", async () => {
  status = { state: "connected", server: "slack", noChannels: "Slack doesn't offer this sign-in the list of your channels (slack_list_user_channels). It needs channels:read, groups:read, im:read and mpim:read: add the ones missing to the Slack app's User Token Scopes." };
  await show();
  const channels = within(column("Your channels"));
  expect(channels.getByText("Your channels can't be listed")).toBeTruthy();
  expect(channels.getByText(/im:read and mpim:read: add the ones missing to the Slack app's User Token Scopes/)).toBeTruthy();
  expect(channels.getByRole("button", { name: "Open Connectors" })).toBeTruthy();
  expect(channels.queryByRole("button", { name: "Refresh" })).toBeNull();
  expect(calls).toEqual([]);
  const box = screen.getByRole("searchbox", { name: "Search messages" });
  fireEvent.change(box, { target: { value: "tide" } });
  fireEvent.submit(box.closest("form")!);
  await settle();
  fireEvent.click(within(rowsIn("Messages found")[0]).getByRole("button", { name: "Open #harbour" }));
  await settle();
  expect(rowsIn("Messages in #harbour")).toHaveLength(2);
  expect(urls()).toEqual(["/api/slack/search?q=tide", "/api/slack/channel?id=C01HARB0UR"]);
});

test("an empty channel says so, and an answer nobody could read into rows is shown as it came with nothing to do on it", async () => {
  answer = (url) => (url === "/api/slack/channel?id=C02LAMPR00M" ? { json: { channel: LAMP, rows: [] } } : url.startsWith("/api/slack/channel?") ? { json: { raw: RAW } } : usual(url));
  await show();
  await pick("lamp-room");
  expect(within(column("#lamp-room")).getByText("Nothing has been written in this channel.")).toBeTruthy();
  expect(within(column("#lamp-room")).getByRole("status").textContent).toMatch(/^Read /);
  await pick();
  expect(screen.getByLabelText("Slack's answer, as it came").textContent).toBe(RAW);
  expect(within(column("#harbour")).queryByRole("button", { name: "Use" })).toBeNull();
});

test("a project that takes nothing of Slack's: the view still reads, and Attach, Start and Link are off with the reason", async () => {
  const why = "This project is confidential and doesn't use slack, so nothing from Slack goes into a message here.";
  status = { state: "connected", server: "slack", held: why };
  const { onAttach } = await show();
  expect(vi.mocked(fetch).mock.calls[0][0]).toBe("/api/slack/status?project=quay"); // asked for the project of the conversation you came from
  expect(screen.getByText("Nothing from Slack goes to this conversation")).toBeTruthy();
  expect(screen.getByText(new RegExp(`${why.slice(0, 40)}.*You can still read Slack here`))).toBeTruthy();
  await pick();
  expect(rowsIn("Messages in #harbour")).toHaveLength(2); // it reads
  fireEvent.click(within(rowsIn("Messages in #harbour")[0]).getByRole("button", { name: "4 replies" }));
  await settle();
  const acts = within(screen.getByRole("group", { name: "What to do with this thread" })).getAllByRole("button") as HTMLButtonElement[];
  expect(acts.map((b) => [b.textContent, b.disabled, b.title])).toEqual([["Attach to message", true, why], ["Start a conversation about this", true, why], ["Link to this conversation", true, why]]);
  for (const b of acts) fireEvent.click(b);
  expect(onAttach).not.toHaveBeenCalled();
  expect(calls.some((c) => c.url === "/api/slack/link")).toBe(false);
});
