// The Post to Slack dialog: the exact text, the channel, the thread's first line and that it
// posts as you; Post and Save as a draft in Slack, each off with why when it can't be done; a
// post that closes the dialog and says so, with Open in Slack when the address is known; and a
// failure that stays in the dialog in Slack's words with the text kept.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { forgetSends } from "../services/sendonce.service.ts";
import type { SlackLinked, SlackPosting } from "../types/camp.ts";
import { forSlack, SlackPost } from "./SlackPost.tsx";

const TS = "1773504415.791319";
const harbour = (o: Partial<SlackLinked> = {}): SlackLinked => ({ channel: "C01HARB0UR", ts: TS, name: "harbour", title: "Do we still print the tide tables?", readTo: "1773509646.833009", linked: "2026-03-14T12:00:00.000Z", ...o });
const lamp: SlackLinked = { channel: "C02LAMPR00M", ts: "1773326713.283929", name: "lamp-room", title: "The rota is up", linked: "2026-03-14T12:00:00.000Z" };
const OK: SlackPosting = { post: { ok: true }, draft: { ok: true } };

const asked: { url: string; body?: any; key?: string }[] = [];
let linked: { threads: SlackLinked[]; held?: string };
let can: SlackPosting;
let answer: (url: string, body: any) => { status?: number; json: unknown };
beforeEach(() => {
  asked.length = 0; forgetSends();
  linked = { threads: [harbour()] };
  can = OK;
  answer = (url) => (url === "/api/slack/post" ? { json: { posted: true, ts: "1773520000.000101", threads: linked.threads } } : { json: { drafted: true } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    asked.push({ url, body, key: (init?.headers as Record<string, string> | undefined)?.["x-idempotency-key"] });
    const a = url.startsWith("/api/slack/linked") ? { json: linked }
      : url.startsWith("/api/slack/status") ? { json: { state: "connected", server: "slack", ...can } }
      : answer(url, body);
    return new Response(JSON.stringify(a.json), { status: (a as { status?: number }).status ?? 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const to = (url: string) => asked.filter((a) => a.url.startsWith(url));
function show(o: Partial<Parameters<typeof SlackPost>[0]> = {}) {
  const onPosted = vi.fn(), onClose = vi.fn();
  render(<SlackPost conversation="c1" threads={linked.threads} onPosted={onPosted} onClose={onClose} {...o} />);
  return { onPosted, onClose };
}
const box = () => screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement;
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const ready = () => waitFor(() => expect(to("/api/slack/status")).toHaveLength(1));
const facts = () => [...document.querySelectorAll(".pc-facts dt")].map((dt) => `${dt.textContent}: ${dt.nextElementSibling?.textContent}`);

test("opened from an answer: the answer is the text, with the channel, the thread's first line and that it posts as you; nothing is sent until Post", async () => {
  show({ from: "Printed one.\n\n**It is on the board** by the slip. See [the notes](docs/notes.md)." });
  expect(screen.getByRole("dialog", { name: "Post to Slack" })).toBeTruthy();
  expect(box().value).toBe("Printed one.\n\n**It is on the board** by the slip. See the notes.");
  expect(facts()).toEqual(["Channel: #harbour", "Thread: Do we still print the tide tables?", "Posts as: You, through your Slack sign-in. Not the outpost's Slack app."]);
  expect(button("Post").disabled).toBe(true); // until the outpost has said it can be
  await ready();
  expect(to("/api/slack/status")[0].url).toBe("/api/slack/status?conversation=c1");
  await waitFor(() => expect(button("Post").disabled).toBe(false));
  expect(button("Save as a draft in Slack").disabled).toBe(false);
  expect(to("/api/slack/post").concat(to("/api/slack/draft"))).toEqual([]);
});

test("opened from a chip: empty, and the buttons wait for something to say", async () => {
  show({ thread: harbour() });
  await ready();
  expect(box().value).toBe("");
  await waitFor(() => expect(screen.queryByText(/can't be posted/)).toBeNull());
  expect([button("Post").disabled, button("Save as a draft in Slack").disabled]).toEqual([true, true]);
  fireEvent.change(box(), { target: { value: "  Thanks, all.  " } });
  expect([button("Post").disabled, button("Save as a draft in Slack").disabled]).toEqual([false, false]);
});

test("Post sends the text as edited, once for a double click; the dialog closes, a notice says so with Open in Slack, and the chips are told", async () => {
  answer = () => ({ json: { posted: true, ts: "1773520000.000101", permalink: "https://quay.slack.com/archives/C01HARB0UR/p1773520000000101?thread_ts=1773504415.791319&cid=C01HARB0UR", threads: linked.threads } });
  const { onPosted, onClose } = show({ from: "Printed one." });
  await waitFor(() => expect(button("Post").disabled).toBe(false));
  fireEvent.change(box(), { target: { value: "Printed one. It's on the board." } });
  fireEvent.click(button("Post"));
  fireEvent.click(button(/Post/));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(to("/api/slack/post")).toHaveLength(1);
  expect(to("/api/slack/post")[0].body).toEqual({ conversation: "c1", channel: "C01HARB0UR", ts: TS, text: "Printed one. It's on the board." });
  expect(to("/api/slack/post")[0].key).toMatch(/^[\w-]{8,80}$/);
  expect(onPosted).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled(); // the notice is still up
  const note = screen.getByRole("status");
  expect(note.textContent).toContain("Posted to #harbour, as you.");
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  fireEvent.click(within(note).getByRole("button", { name: "Open in Slack" }));
  expect(opened).toHaveBeenCalledWith("https://quay.slack.com/archives/C01HARB0UR/p1773520000000101?thread_ts=1773504415.791319&cid=C01HARB0UR", "_blank", "noopener,noreferrer");
  fireEvent.click(within(note).getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("posted with no address known: no Open in Slack; replies before yours that the crew hasn't read are said", async () => {
  answer = () => ({ json: { posted: true, unread: 2, threads: linked.threads } });
  show({ from: "Thanks." });
  await waitFor(() => expect(button("Post").disabled).toBe(false));
  fireEvent.click(button("Post"));
  const note = await screen.findByRole("status");
  expect(note.textContent).toMatch(/Posted to #harbour, as you\.2 replies written before yours haven't been brought into this conversation yet/);
  expect(within(note).queryByRole("button", { name: "Open in Slack" })).toBeNull();
});

test("a failure stays in the dialog in Slack's words, with the text kept and the buttons back", async () => {
  answer = () => ({ status: 400, json: { error: "Slack didn't post it. It said: Cannot post to externally shared (Slack Connect) channels." } });
  const { onPosted, onClose } = show({ from: "Hello over there." });
  await waitFor(() => expect(button("Post").disabled).toBe(false));
  fireEvent.click(button("Post"));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("✕It wasn't posted. Slack didn't post it. It said: Cannot post to externally shared (Slack Connect) channels.");
  expect(screen.getByRole("dialog", { name: "Post to Slack" })).toBeTruthy();
  expect(box().value).toBe("Hello over there.");
  expect([button("Post").disabled, onPosted.mock.calls.length, onClose.mock.calls.length]).toEqual([false, 0, 0]);
  // Pressed again after a no: a new attempt, with a new key.
  fireEvent.click(button("Post"));
  await waitFor(() => expect(to("/api/slack/post")).toHaveLength(2));
  expect(to("/api/slack/post")[1].key).not.toBe(to("/api/slack/post")[0].key);
});

test("no answer from Slack in time: the dialog says it may have been posted, and Post again is the same attempt, not a new one", async () => {
  const MAYBE = "Slack didn't answer in time, so this reply may have been posted all the same: look at the thread in #harbour before posting it again.";
  const ONCE = "This reply was sent to Slack once already and no answer from Slack is on record, so it may have been posted: look at the thread in #harbour before posting it again.";
  answer = () => ({ status: 504, json: { error: MAYBE } });
  show({ from: "Hello, once." });
  await waitFor(() => expect(button("Post").disabled).toBe(false));
  fireEvent.click(button("Post"));
  expect((await screen.findByRole("alert")).textContent).toBe(`✕It may have been posted. ${MAYBE}`);
  expect(box().value).toBe("Hello, once.");
  // Pressed again: the same key, which the outpost has on record as sent, and it says so without posting.
  answer = () => ({ status: 409, json: { error: ONCE } });
  await waitFor(() => expect(button("Post").disabled).toBe(false));
  fireEvent.click(button("Post"));
  await waitFor(() => expect(to("/api/slack/post")).toHaveLength(2));
  expect(to("/api/slack/post")[1].key).toBe(to("/api/slack/post")[0].key);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(`✕It may have been posted. ${ONCE}`));
});

test("Save as a draft in Slack posts nothing and says where the draft is; a second draft in the channel is said in plain words", async () => {
  answer = (url) => (url === "/api/slack/draft" ? { json: { drafted: true, link: "https://app.slack.com/client/T01QUAY0000/C01HARB0UR" } } : { json: {} });
  const { onPosted } = show({ from: "For later." });
  await waitFor(() => expect(button("Save as a draft in Slack").disabled).toBe(false));
  fireEvent.click(button("Save as a draft in Slack"));
  const note = await screen.findByRole("status");
  expect(note.textContent).toContain("Saved as a draft in #harbour. Nothing was posted.");
  expect(within(note).getByRole("button", { name: "Open in Slack" })).toBeTruthy();
  expect(to("/api/slack/draft")[0].body).toEqual({ conversation: "c1", channel: "C01HARB0UR", ts: TS, text: "For later." });
  expect([to("/api/slack/post").length, onPosted.mock.calls.length]).toEqual([0, 0]);
  cleanup();

  answer = () => ({ status: 400, json: { error: "Slack keeps one draft for each channel, and #harbour already has one. Send or delete that draft in Slack (Drafts & sent), then save this one again. Slack said: attached_draft_exists" } });
  show({ from: "Another." });
  await waitFor(() => expect(button("Save as a draft in Slack").disabled).toBe(false));
  fireEvent.click(button("Save as a draft in Slack"));
  expect((await screen.findByRole("alert")).textContent).toMatch(/^✕The draft wasn't saved\. Slack keeps one draft for each channel, and #harbour already has one\./);
  expect(box().value).toBe("Another.");
});

test("while posting isn't possible the dialog says why and both buttons are off; a confidential project's text is yours to copy", async () => {
  const why = "slack's entry in camp/mcp.json doesn't have \"allowWrite\": true, so nothing is posted from here. Add it to the entry, then accept slack_send_message on slack's card in Settings → Connectors.";
  can = { post: { ok: false, lacks: "allowWrite", why }, draft: { ok: false, lacks: "allowWrite", why: why.replace("posted", "saved as a draft") } };
  show({ from: "Ready to go." });
  expect((await screen.findByText(why)).closest(".pc-banner")!.textContent).toContain("A reply can't be posted from here yet");
  expect([button("Post").disabled, button("Save as a draft in Slack").disabled]).toEqual([true, true]);
  expect(screen.queryByRole("button", { name: "Copy the text" })).toBeNull();
  cleanup();

  const held = "This project is confidential and doesn't use slack, so nothing from this conversation is posted to Slack from here. To post it, copy the text and post it in Slack yourself.";
  can = { post: { ok: false, lacks: "project", why: held }, draft: { ok: false, lacks: "project", why: held } };
  show({ from: "By hand, then." });
  expect((await screen.findByText(held)).closest(".pc-banner")!.textContent).toContain("Nothing from this conversation is posted from here.");
  expect([button("Post").disabled, button("Save as a draft in Slack").disabled]).toEqual([true, true]);
  expect(button("Copy the text")).toBeTruthy();
  expect(to("/api/slack/post").concat(to("/api/slack/draft"))).toEqual([]);
});

test("only the draft tool is missing: Post still works, and the draft button says why it's off", async () => {
  can = { post: { ok: true }, draft: { ok: false, lacks: "tool", why: "Slack's server isn't offering slack_send_message_draft to your sign-in." } };
  show({ from: "Post it." });
  await waitFor(() => expect(button("Post").disabled).toBe(false));
  expect(button("Save as a draft in Slack").disabled).toBe(true);
  expect(button("Save as a draft in Slack").title).toBe("Slack's server isn't offering slack_send_message_draft to your sign-in.");
  expect(screen.getByText("It can be posted, not saved as a draft.")).toBeTruthy();
});

test("with several linked threads the dialog picks which: the chip's own when opened from one, and the reply goes to the one picked", async () => {
  linked = { threads: [harbour(), lamp] };
  show({ from: "Rota looks right.", thread: lamp });
  await waitFor(() => expect(button("Post").disabled).toBe(false));
  const pick = screen.getByRole("combobox", { name: "Thread" }) as HTMLSelectElement;
  expect([...pick.options].map((o) => o.textContent)).toEqual(["#harbour · Do we still print the tide tables?", "#lamp-room · The rota is up"]);
  expect(pick.value).toBe(`${lamp.channel} ${lamp.ts}`);
  expect(facts().slice(0, 2)).toEqual(["Channel: #lamp-room", "Thread: The rota is up"]);
  fireEvent.change(pick, { target: { value: `C01HARB0UR ${TS}` } });
  expect(facts()[0]).toBe("Channel: #harbour");
  fireEvent.click(button("Post"));
  await waitFor(() => expect(to("/api/slack/post")).toHaveLength(1));
  expect(to("/api/slack/post")[0].body.channel).toBe("C01HARB0UR");
});

test("a reply longer than Slack takes in one piece of text says so, and can still be tried", async () => {
  show({ from: "tide ".repeat(1_100) });
  await waitFor(() => expect(button("Post").disabled).toBe(false));
  expect(screen.getByText(/^5,499 characters\. Slack's server takes 5,000 in one piece of text/)).toBeTruthy();
});

test("an answer as the reply starts out: Markdown kept, and what Slack has no use for written plainly", () => {
  expect(forSlack("  **Done.**\n\n\n\n- one\n- `two`\n")).toBe("**Done.**\n\n- one\n- `two`");
  expect(forSlack("See [the plan](notes/plan.md) and [the docs](https://docs.example/page).")).toBe("See the plan and [the docs](https://docs.example/page).");
  expect(forSlack("Before ![the board](camp/uploads/board.png) and ![chart](https://img.example/c.png) after <!-- hidden -->.")).toBe("Before the board and chart (https://img.example/c.png) after .");
});
