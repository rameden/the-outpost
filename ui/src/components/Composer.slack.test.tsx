// A Slack thread in the message box: a link pasted by itself becomes a chip (or stays a link, with
// a line saying why), one picked in the + menu waits as a chip, and either is read only when the
// message is sent. A run that's working takes none, like any attachment.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampState } from "../types/camp.ts";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { resetConnectorContext } from "../stores/connectorContext.store.ts";
import { resetSlackState } from "../stores/slackmcp.store.ts";
import { hear } from "../services/bus.service.ts";
import { CHANNELS, HARBOUR, MESSAGES, PERMALINK, RAW, REPLY_LINK, THREAD } from "./SlackPicker.fixtures.ts";

const asked: { url: string; body?: any }[] = [];
const json = (v: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } }));
let status: object, thread: () => Promise<Response>, attach: () => Promise<Response>;
beforeEach(() => {
  asked.length = 0;
  localStorage.clear();
  forgetModelLists(); resetConnectorContext(); resetSlackState();
  status = { state: "connected", server: "slack" };
  thread = () => json({ channel: HARBOUR, rows: THREAD, replies: 4 });
  attach = () => json({ path: "camp/uploads/b1/slack-harbour-1773504415.791319.md", name: "slack-harbour-1773504415.791319.md", size: 900, batch: "b1", image: false, replies: 4, left: 0, cut: false });
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    asked.push({ url, body });
    if (url.startsWith("/api/slack/status")) return json(url.includes("project=secret") ? { ...status, held: "This project is confidential and doesn't use slack, so nothing from Slack goes into a message here." } : status);
    if (url.startsWith("/api/slack/thread")) return thread();
    if (url.startsWith("/api/slack/channels")) return json({ rows: CHANNELS });
    if (url.startsWith("/api/slack/channel?")) return json({ channel: HARBOUR, rows: MESSAGES });
    if (url === "/api/slack/attach") return attach();
    if (url === "/api/send") return json({ ok: true, id: "run1", position: 0, attached: 1, thread: "t1" });
    if (url.startsWith("/api/mcp/context")) return json({ resources: [], prompts: [] });
    return json(url === "/api/repos" ? { repos: [] } : { live: true, models: [], files: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetConnectorContext(); resetSlackState(); });

const S = { characters: [{ id: "quartermaster", name: "Quartermaster", emoji: "🧭", role: "lead" }, { id: "scout", name: "Scout", emoji: "🔭", role: "scout" }],
  links: [], running: [], queued: [], parallel: 3, pausedUntil: null, runtime: "api", providers: [],
  history: { projects: [{ id: "general", name: "General" }, { id: "secret", name: "Secret" }], conversations: [] } } as unknown as CampState;

function setup(o: { project?: string; live?: string } = {}) {
  const ref = createRef<ComposerHandle>();
  const state = o.live ? { ...S, running: [{ id: o.live, name: "Working", task: "Working" }] } as unknown as CampState : S;
  const view = render(<Composer ref={ref} S={state} store={createFeedStore()} refresh={() => {}} patch={() => {}} context={{ placeholder: "Ask…", ...(o.project ? { project: o.project } : {}), ...(o.live ? { live: o.live, replyTo: o.live } : {}) }} draftKey={o.live ? `c:${o.live}` : "new:"} />);
  const box = () => screen.getByRole("textbox");
  const paste = (text: string) => fireEvent.paste(box(), { clipboardData: { files: [], getData: (type: string) => (type === "text/plain" ? text : "") } });
  const write = (text: string) => act(() => ref.current!.setText(text));
  const submit = () => fireEvent.submit(view.container.querySelector("form.composer-form")!);
  const openMenu = () => fireEvent.click(screen.getByRole("button", { name: /Attach files, images, or links/ }));
  const chip = () => view.container.querySelector(".pc-chip")?.textContent;
  return { box, paste, write, submit, openMenu, chip, container: view.container };
}
const to = (url: string) => asked.filter((a) => a.url.startsWith(url));
const known = () => waitFor(() => expect(to("/api/slack/status").length).toBeGreaterThan(0));

test("a Slack link pasted by itself becomes a chip that names the channel and the thread, and the thread is read when the message is sent", async () => {
  const { box, paste, write, submit, chip } = setup();
  await known();
  expect(paste(`${PERMALINK}\n`)).toBe(false); // taken: the box doesn't paste it itself
  await waitFor(() => expect(chip()).toBe("#harbourthread · 4 replies"));
  expect(to("/api/slack/thread")[0].url).toBe("/api/slack/thread?channel=C01HARB0UR&ts=1773504415.791319");
  expect(box().textContent).toBe("");
  expect(to("/api/slack/attach")).toHaveLength(0); // not read into the message until it goes
  // The same link again is a link: it's attached already.
  expect(paste(PERMALINK)).toBe(true);
  write("What did they decide?");
  submit();
  await waitFor(() => expect(to("/api/send")).toHaveLength(1));
  expect(to("/api/slack/attach")[0].body).toMatchObject({ channel: "C01HARB0UR", ts: "1773504415.791319", permalink: PERMALINK });
  expect(to("/api/send")[0].body).toMatchObject({ text: "What did they decide?", attachments: [{ kind: "file", name: "slack-harbour-1773504415.791319.md", path: "camp/uploads/b1/slack-harbour-1773504415.791319.md" }] });
  await waitFor(() => expect(chip()).toBeUndefined());
});

test("a reply's link attaches the thread it's in; a paste that is more than the link, a channel's link or a direct message's is left as text", async () => {
  const { paste, chip } = setup();
  await known();
  expect(paste(`see ${PERMALINK}`)).toBe(true);
  expect(paste("https://quay.slack.com/archives/C01HARB0UR")).toBe(true);
  expect(paste("https://example.com/archives/C01HARB0UR/p1773504415791319")).toBe(true);
  expect(to("/api/slack/thread")).toHaveLength(0);
  expect(chip()).toBeUndefined();
  // A direct message's link too, with a line saying so.
  expect(paste("https://quay.slack.com/archives/D01KEEPER0/p1773504415791319")).toBe(true);
  expect(await screen.findByText("A direct message isn't read into a message. The link is in your message as a link.")).toBeTruthy();
  expect(to("/api/slack/thread")).toHaveLength(0);
  expect(paste(REPLY_LINK)).toBe(false);
  await waitFor(() => expect(chip()).toBe("#harbourthread · 4 replies"));
  expect(to("/api/slack/thread")[0].url).toBe("/api/slack/thread?channel=C01HARB0UR&ts=1773504415.791319");
});

test("a link that can't be read stays a link in the message, with one line saying why", async () => {
  for (const [answer, why] of [
    [() => json({ error: "slack answered slack_read_thread with an error: channel_not_found" }, 502), /channel_not_found The link is in your message as a link\./],
    [() => json({ raw: RAW }), /wasn't laid out as expected\. The link is in your message as a link\./],
    [() => json({ not: "signedIn", say: "Slack needs signing in to: press Sign in on its card in Settings → Connectors." }), /Slack needs signing in to/],
    [() => json({ error: "Slack is taking no more calls for a moment. Try again in 90 seconds.", wait: 90 }, 429), /Try again in 90 seconds\. The link is in your message as a link\./],
  ] as const) {
    thread = answer;
    const { box, paste, chip, container } = setup();
    await known();
    paste(PERMALINK);
    await waitFor(() => expect(box().textContent).toBe(PERMALINK));
    expect(chip()).toBeUndefined();
    expect(container.querySelector('[role="alert"]')!.textContent).toMatch(why);
    cleanup(); resetSlackState(); localStorage.clear(); // (the link would be the next one's draft)
  }
});

test("not signed in, and a project that takes nothing of Slack's: the link stays a link and says why, and Slack isn't asked", async () => {
  status = { state: "signin", server: "slack", say: "Slack needs signing in to: press Sign in on its card in Settings → Connectors." };
  const first = setup();
  await known();
  first.paste(PERMALINK);
  await waitFor(() => expect(first.box().textContent).toBe(PERMALINK));
  expect(first.container.querySelector('[role="alert"]')!.textContent).toMatch(/Slack needs signing in to.* The link is in your message as a link\./);
  cleanup(); resetSlackState();
  status = { state: "connected", server: "slack" };
  const held = setup({ project: "secret" });
  await waitFor(() => expect(to("/api/slack/status?project=secret").length).toBeGreaterThan(0));
  held.paste(PERMALINK);
  await waitFor(() => expect(held.box().textContent).toBe(PERMALINK));
  expect(held.container.querySelector('[role="alert"]')!.textContent).toMatch(/confidential and doesn't use slack/);
  expect(to("/api/slack/thread")).toHaveLength(0);
});

test("a Slack server that wants signing in to: the + menu's panel leads to that server's tile on Connectors", async () => {
  status = { state: "signin", server: "slack", say: "Slack needs signing in to: press Sign in on its card in Settings → Connectors." };
  const { openMenu } = setup();
  await known();
  openMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /Slack thread/ }));
  const said: unknown[] = [];
  const off = hear((ask) => said.push(ask));
  fireEvent.click(await screen.findByRole("button", { name: "Open Connectors" }));
  off();
  expect(said).toContainEqual({ do: "command", name: "connectors", arg: "mcp:slack" });
});

test("with no Slack server the menu has no Slack row, and a Slack link is pasted like any other", async () => {
  status = { state: "none", say: "Slack isn't connected." };
  const { paste, openMenu, container } = setup();
  await known();
  await act(async () => {});
  expect(paste(PERMALINK)).toBe(true);
  openMenu();
  await screen.findByRole("menuitem", { name: /Files…/ });
  expect(screen.queryByRole("menuitem", { name: /Slack thread/ })).toBeNull();
  expect(to("/api/slack/thread")).toHaveLength(0);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

test("a thread picked in the + menu waits as a chip; one that can't be read when the message goes stops the send and says why", async () => {
  const { write, submit, openMenu, chip, container } = setup();
  await known();
  openMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /Slack thread/ }));
  expect(screen.getByRole("dialog", { name: "Attach a Slack thread" })).toBeTruthy();
  fireEvent.click(await screen.findByRole("menuitem", { name: /#harbour/ }));
  fireEvent.click((await screen.findAllByRole("button", { name: "Attach thread" }))[0]);
  expect(chip()).toBe("#harbourthread · 4 replies");
  expect(screen.queryByRole("dialog", { name: "Attach a Slack thread" })).toBeNull();
  attach = () => json({ error: "This project is confidential and doesn't use slack, so nothing from Slack goes into a message here." }, 403);
  write("Summarise this");
  submit();
  await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/#harbour \(Slack\): This project is confidential/));
  expect(to("/api/send")).toHaveLength(0);
  expect(chip()).toBe("#harbourthread · 4 replies"); // still there, to send once it can be read
});

const pickHarbour = async (openMenu: () => void) => {
  openMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /Slack thread/ }));
  fireEvent.click(await screen.findByRole("menuitem", { name: /#harbour/ }));
  return (await screen.findAllByRole("button", { name: "Link" }))[0];
};

test("Link in a conversation not started yet waits as a chip, and the first message carries it to be linked, read by nobody", async () => {
  const { write, submit, openMenu, chip } = setup();
  await known();
  fireEvent.click(await pickHarbour(openMenu));
  expect(chip()).toBe("#harbourlinked when sent");
  expect(to("/api/slack/link")).toHaveLength(0);
  expect(screen.queryByRole("dialog", { name: "Attach a Slack thread" })).toBeNull();
  write("Keep an eye on this one");
  submit();
  await waitFor(() => expect(to("/api/send")).toHaveLength(1));
  expect(to("/api/slack/attach")).toHaveLength(0);
  expect(to("/api/send")[0].body).toMatchObject({ text: "Keep an eye on this one", attachments: [], slack: [{ channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", link: true, text: MESSAGES[0].text }] });
  await waitFor(() => expect(chip()).toBeUndefined());
});

test("Link in a conversation that exists links at once, with no chip and nothing to send", async () => {
  const ref = createRef<ComposerHandle>();
  render(<Composer ref={ref} S={S} store={createFeedStore()} refresh={() => {}} patch={() => {}} context={{ placeholder: "Reply…", replyTo: "run7" }} draftKey="c:t7" />);
  await known();
  fireEvent.click(await pickHarbour(() => fireEvent.click(screen.getByRole("button", { name: /Attach files, images, or links/ }))));
  await waitFor(() => expect(to("/api/slack/link")).toHaveLength(1));
  expect(to("/api/slack/link")[0].body).toMatchObject({ replyTo: "run7", channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", text: MESSAGES[0].text });
  expect(document.querySelector(".pc-chip")).toBeNull();
});

test("a linked thread's new replies, brought in: a chip that says so, and only what came since is asked for when the message goes", async () => {
  const ref = createRef<ComposerHandle>();
  const view = render(<Composer ref={ref} S={S} store={createFeedStore()} refresh={() => {}} patch={() => {}} context={{ placeholder: "Reply…", replyTo: "run7" }} draftKey="c:t7" />);
  await known();
  act(() => ref.current!.attachSlack({ channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", since: "1773509646.833009" }));
  expect(view.container.querySelector(".pc-chip")?.textContent).toBe("#harbournew replies");
  act(() => ref.current!.attachSlack({ channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", since: "1773509646.833009" }));
  expect(view.container.querySelectorAll(".pc-chip")).toHaveLength(1); // once
  act(() => ref.current!.setText("What changed?"));
  fireEvent.submit(view.container.querySelector("form.composer-form")!);
  await waitFor(() => expect(to("/api/send")).toHaveLength(1));
  expect(to("/api/slack/attach")[0].body).toMatchObject({ channel: "C01HARB0UR", ts: "1773504415.791319", since: "1773509646.833009" });
  expect(to("/api/send")[0].body).toMatchObject({ replyTo: "run7", attachments: [{ kind: "file", path: "camp/uploads/b1/slack-harbour-1773504415.791319.md" }] });
  expect(to("/api/send")[0].body.slack).toBeUndefined();
});

test("a thread picked in the Slack view goes into the message of the page you're taken to, not the one the box is on, once", async () => {
  const ref = createRef<ComposerHandle>();
  const show = (draftKey: string, hidden = false) => <Composer ref={ref} S={S} store={createFeedStore()} refresh={() => {}} patch={() => {}} context={{ placeholder: "Ask…" }} draftKey={draftKey} hidden={hidden} />;
  const view = render(show("slack", true)); // on the Slack page the box is put away
  const thread = { channel: "C01HARB0UR", ts: "1773504415.791319", name: "harbour", replies: 4 };
  act(() => ref.current!.attachSlack(thread, "c:t7"));
  act(() => ref.current!.attachSlack(thread, "c:t7"));
  view.rerender(show("new:"));
  expect(view.container.querySelector(".pc-chip")).toBeNull(); // not in a new conversation's message
  view.rerender(show("c:t7"));
  expect([...view.container.querySelectorAll(".pc-chip")].map((c) => c.textContent)).toEqual(["#harbourthread · 4 replies"]);
});

test("a run that's working takes no Slack thread said into it, as with any attachment", async () => {
  const { paste, write, chip, container } = setup({ live: "run9" });
  await known();
  paste(PERMALINK);
  await waitFor(() => expect(chip()).toBe("#harbourthread · 4 replies"));
  write("And this thread");
  fireEvent.click(screen.getByRole("button", { name: "Queue or steer" }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: /^Steer/ }));
  await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/can't take attachments/));
  expect(to("/api/steer")).toHaveLength(0);
  expect(to("/api/slack/attach")).toHaveLength(0);
});
