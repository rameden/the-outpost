// A conversation's linked Slack threads in its heading: a chip for each, one folded chip past
// three, "N new" when Slack says so, and a menu that opens the thread, opens it in Slack when its
// address is known, brings its new replies in, asks again and unlinks. Slack is asked when the
// conversation is opened and when you ask, and a failed ask leaves the chip as it was.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SlackLinked } from "../types/camp.ts";
import { HARBOUR, THREAD } from "./SlackPicker.fixtures.ts";
import { CHECK_MOST, SlackLinks } from "./SlackLinks.tsx";

const TS = "1773504415.791319", READ = "1773509646.833009";
const harbour = (o: Partial<SlackLinked> = {}): SlackLinked => ({ channel: "C01HARB0UR", ts: TS, name: "harbour", title: "Do we still print the tide tables?", readTo: READ, linked: "2026-03-14T12:00:00.000Z", ...o });
const other = (i: number, o: Partial<SlackLinked> = {}): SlackLinked => ({ channel: "C02LAMPR00M", ts: `177350000${i}.000100`, name: "lamp-room", title: `Rota ${i}`, readTo: `177350000${i}.000100`, linked: "2026-03-14T12:00:00.000Z", ...o });

const asked: { url: string; body?: any }[] = [];
let linked: { threads: SlackLinked[]; held?: string };
let news: (url: string) => { status?: number; json: unknown };
beforeEach(() => {
  asked.length = 0;
  linked = { threads: [harbour()] };
  news = () => ({ json: { new: 0, at: 1 } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    asked.push({ url, body });
    const a = url.startsWith("/api/slack/linked") ? { json: linked }
      : url.startsWith("/api/slack/new") ? news(url)
      : url === "/api/slack/unlink" ? { json: { threads: linked.threads.filter((l) => !(l.channel === body.channel && l.ts === body.ts)) } }
      : url.startsWith("/api/slack/thread") ? { json: { channel: HARBOUR, rows: THREAD, replies: 4 } }
      : { json: {} };
    return new Response(JSON.stringify(a.json), { status: (a as { status?: number }).status ?? 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const to = (url: string) => asked.filter((a) => a.url.startsWith(url));
function show(o: { slack?: SlackLinked[] } = {}) {
  const onBring = vi.fn();
  const view = render(<SlackLinks conversation={{ id: "c1", slack: o.slack ?? linked.threads }} onBring={onBring} />);
  return { onBring, ...view };
}
const chips = () => screen.queryAllByRole("button").filter((b) => b.className.includes("pc-topchip")).map((b) => b.textContent);
const openMenu = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const items = () => screen.getAllByRole("menuitem").map((r) => r.textContent);
const checked = (n: number) => waitFor(() => expect(to("/api/slack/new")).toHaveLength(n));

test("one linked thread: a chip with its channel and first line, asked about once on opening, and a menu of what can be done with it", async () => {
  linked = { threads: [harbour({ permalink: "https://quay.slack.com/archives/C01HARB0UR/p1773504415791319" })] };
  const { onBring } = show();
  expect(chips()).toEqual(["#harbour · Do we still print the tide tables?"]); // drawn from what came with the conversation
  await checked(1);
  expect(to("/api/slack/new")[0].url).toBe(`/api/slack/new?conversation=c1&channel=C01HARB0UR&ts=${TS}`);
  expect(chips()).toEqual(["#harbour · Do we still print the tide tables?"]);
  openMenu(/#harbour/);
  expect(items()).toEqual(["Open the thread", "Open in Slack", "Bring in new replies", "Check for new replies", "Unlink"]);
  // Open in Slack goes to the address that's known, and nowhere else.
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  fireEvent.click(screen.getByRole("menuitem", { name: "Open in Slack" }));
  expect(opened).toHaveBeenCalledWith("https://quay.slack.com/archives/C01HARB0UR/p1773504415791319", "_blank", "noopener,noreferrer");
  // Bring in: the thread, from where the crew last read it.
  openMenu(/#harbour/);
  fireEvent.click(screen.getByRole("menuitem", { name: "Bring in new replies" }));
  expect(onBring).toHaveBeenCalledWith({ channel: "C01HARB0UR", ts: TS, name: "harbour", permalink: "https://quay.slack.com/archives/C01HARB0UR/p1773504415791319", since: READ });
  await act(async () => {});
  expect(to("/api/slack/new")).toHaveLength(1); // nothing asked again meanwhile
});

test("with new replies the chip says how many; asking from the menu asks Slack now", async () => {
  news = (url) => ({ json: url.includes("now=1") ? { new: 100, more: true, at: 2 } : { new: 3, at: 1 } });
  show();
  await waitFor(() => expect(chips()).toEqual(["#harbour · Do we still print the tide tables? · 3 new"]));
  expect(screen.getByRole("button", { name: /#harbour/ }).className).toContain("pc-topchip--news");
  openMenu(/#harbour/);
  fireEvent.click(screen.getByRole("menuitem", { name: "Check for new replies" }));
  await waitFor(() => expect(chips()).toEqual(["#harbour · Do we still print the tide tables? · 100+ new"]));
  expect(to("/api/slack/new").at(-1)!.url).toContain("&now=1");
});

test("no address known: no Open in Slack; linked only: nothing is asked on opening, and the whole thread is what's brought in", async () => {
  linked = { threads: [harbour({ readTo: undefined })] };
  const { onBring } = show();
  await waitFor(() => expect(to("/api/slack/linked")).toHaveLength(1));
  await act(async () => {});
  expect(to("/api/slack/new")).toHaveLength(0);
  openMenu(/#harbour/);
  expect(items()).toEqual(["Open the thread", "Bring in the thread", "Unlink"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Bring in the thread" }));
  expect(onBring).toHaveBeenCalledWith({ channel: "C01HARB0UR", ts: TS, name: "harbour" });
});

test("a failed ask, or Slack saying to wait, leaves the chip as it was and says why in its menu; after a wait the rest aren't asked", async () => {
  let n = 0;
  news = () => (++n === 1 ? { json: { new: 2, at: 1 } } : { status: 429, json: { error: "Slack is taking no more calls for a moment. Try again in 30 seconds.", wait: 30 } });
  linked = { threads: [harbour(), other(1), other(2)] };
  show();
  await checked(2);
  await waitFor(() => expect(chips()).toEqual(["#harbour · Do we still print the tide tables? · 2 new", "#lamp-room · Rota 1", "#lamp-room · Rota 2"]));
  await act(async () => {});
  expect(to("/api/slack/new")).toHaveLength(2); // the third wasn't asked
  openMenu(/Rota 1/);
  expect(screen.getByText("Slack is taking no more calls for a moment. Try again in 30 seconds.")).toBeTruthy();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  // Asked again from the menu, and it fails: the count it had stays.
  news = () => ({ status: 502, json: { error: "slack answered slack_read_thread with an error: channel_not_found" } });
  openMenu(/#harbour/);
  fireEvent.click(screen.getByRole("menuitem", { name: "Check for new replies" }));
  await checked(3);
  await waitFor(() => { openMenu(/#harbour/); expect(screen.getByText(/channel_not_found/)).toBeTruthy(); });
  expect(chips()[0]).toBe("#harbour · Do we still print the tide tables? · 2 new");
});

test("more than three fold into one chip with a list; a thread picked from it has the same menu, and a way back", async () => {
  news = (url) => ({ json: { new: url.includes("C01HARB0UR") ? 4 : 0, at: 1 } });
  linked = { threads: [harbour(), other(1), other(2), other(3), other(4), other(5)] };
  show();
  expect(chips()).toEqual(["6 Slack threads"]);
  await checked(CHECK_MOST); // at most five are asked about, one at a time
  await waitFor(() => expect(chips()).toEqual(["6 Slack threads · 1 with new replies"]));
  openMenu(/6 Slack threads/);
  expect(items()).toEqual(["#harbour · Do we still print the tide tables? · 4 new", "#lamp-room · Rota 1", "#lamp-room · Rota 2", "#lamp-room · Rota 3", "#lamp-room · Rota 4", "#lamp-room · Rota 5"]);
  fireEvent.click(screen.getByRole("menuitem", { name: /Rota 2/ }));
  expect(items()).toEqual(["All 6 threads", "Open the thread", "Bring in new replies", "Check for new replies", "Unlink"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "All 6 threads" }));
  expect(items()).toHaveLength(6);
});

test("Unlink takes the chip off; Open the thread reads it afresh in a dialog", async () => {
  linked = { threads: [harbour(), other(1)] };
  show();
  await checked(2);
  openMenu(/#harbour/);
  fireEvent.click(screen.getByRole("menuitem", { name: "Open the thread" }));
  const dialog = await screen.findByRole("dialog", { name: /Thread in #harbour/ });
  await waitFor(() => expect(within(dialog).getAllByRole("listitem").map((r) => r.querySelector("b")!.textContent)).toEqual(["Ada Finch", "Milo Trent", "Ines Vale"]));
  expect(to("/api/slack/thread")[0].url).toBe(`/api/slack/thread?channel=C01HARB0UR&ts=${TS}`);
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  openMenu(/#harbour/);
  fireEvent.click(screen.getByRole("menuitem", { name: "Unlink" }));
  await waitFor(() => expect(chips()).toEqual(["#lamp-room · Rota 1"]));
  expect(to("/api/slack/unlink")[0].body).toEqual({ conversation: "c1", channel: "C01HARB0UR", ts: TS });
});

test("under a project that doesn't use Slack's server: nothing is asked, the menu says why, and Unlink is still there", async () => {
  linked = { threads: [harbour()], held: "This project is confidential and doesn't use slack, so nothing from Slack goes into a message here." };
  show();
  await waitFor(() => expect(to("/api/slack/linked")).toHaveLength(1));
  await act(async () => {});
  expect(to("/api/slack/new")).toHaveLength(0);
  openMenu(/#harbour/);
  expect(screen.getByText(/confidential and doesn't use slack/)).toBeTruthy();
  expect(items()).toEqual(["Unlink"]);
});

test("a conversation that began in Slack: its own thread comes from the outpost's list, is named once Slack is asked, and says what it is", async () => {
  linked = { threads: [{ channel: "C01HARB0UR", ts: TS, linked: "2026-03-14T12:00:00.000Z", gateway: true }] };
  news = () => ({ status: 400, json: { error: "This is the thread the conversation began in, as the outpost's Slack app sees it. Slack's server, signed in as you, couldn't read it: channel_not_found" } });
  show({ slack: [] });
  expect(chips()).toEqual([]);
  await waitFor(() => expect(chips()).toEqual(["#C01HARB0UR · thread"]));
  await checked(1); // (it has no title yet: asked for once)
  openMenu(/#C01HARB0UR/);
  expect(screen.getByText("This conversation began in this thread.")).toBeTruthy();
  expect(screen.getByText(/signed in as you, couldn't read it: channel_not_found/)).toBeTruthy();
});

test("Post to Slack… is in a thread's menu when the page can open its dialog, and names the thread; a reply posted has the links read afresh", async () => {
  const onPost = vi.fn();
  const view = render(<SlackLinks conversation={{ id: "c1", slack: linked.threads }} onBring={() => {}} onPost={onPost} looks={0} />);
  await checked(1);
  openMenu(/#harbour/);
  expect(items()).toEqual(["Open the thread", "Bring in new replies", "Post to Slack…", "Check for new replies", "Unlink"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Post to Slack…" }));
  expect(onPost.mock.calls.map(([l]) => [l.channel, l.ts])).toEqual([["C01HARB0UR", TS]]);
  // Posted: readTo has moved past your reply, the list is read again, and Slack isn't asked what's new a second time.
  news = () => ({ json: { new: 3, at: 1 } });
  linked = { threads: [harbour({ readTo: "1773520000.000101" })] };
  view.rerender(<SlackLinks conversation={{ id: "c1", slack: [harbour()] }} onBring={() => {}} onPost={onPost} looks={1} />);
  await waitFor(() => expect(to("/api/slack/linked")).toHaveLength(2));
  expect(to("/api/slack/new")).toHaveLength(1);
  expect(chips()).toEqual(["#harbour · Do we still print the tide tables?"]);
});
