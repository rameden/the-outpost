// A connector's resources and prompts in the message box: a resource from the attach menu, read
// only when the message is sent (and one that can't be stops the send), and a prompt run as a
// /command, filled in by its server, or refused when it's missing what it needs.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampState } from "../types/camp.ts";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { StatusLine } from "./StatusLine.tsx";
import { pageCommands } from "../services/bus.service.ts";
import { resetConnectorContext } from "../stores/connectorContext.store.ts";

const asked: { url: string; body?: any }[] = [];
const RESOURCES = [
  { server: "things", uri: "things://readme", name: "Readme", description: "How the things work", mimeType: "text/plain" },
  { server: "things", uri: "things://logo", name: "logo", mimeType: "image/png" },
];
const PROMPTS = [{ server: "things", name: "summarize", description: "Summarize a thing", arguments: [{ name: "topic", required: true }, { name: "style", required: false }] }];
const SCRIBES = [{ server: "wiki", name: "digest", description: "Digest a page", arguments: [{ name: "page", required: true }] }];
const json = (v: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } }));

beforeEach(() => {
  asked.length = 0;
  localStorage.clear();
  forgetModelLists();
  resetConnectorContext();
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    asked.push({ url, body });
    if (url.startsWith("/api/mcp/context")) return json(/agent=quartermaster(&|$)/.test(url) ? { resources: RESOURCES, prompts: PROMPTS } : /agent=scribe(&|$)/.test(url) ? { resources: [], prompts: SCRIBES } : { resources: [], prompts: [] });
    if (url === "/api/mcp/resource") {
      if (body.uri === "things://logo") return json({ error: `"logo" from things isn't text (it's image/png), and only text can go with a message.` }, 400);
      return json({ path: "/camp/uploads/b1/things-Readme.md", name: "things-Readme.md", size: 10, batch: "b1", image: false, cut: false });
    }
    if (url === "/api/mcp/prompt") return json({ path: "/camp/uploads/b1/things-summarize-prompt.md", name: "things-summarize-prompt.md", size: 10, batch: "b1", image: false });
    if (url === "/api/send") return json({ ok: true, id: "run1", position: 0, attached: 1, thread: "t1" });
    return json(url === "/api/repos" ? { repos: [] } : { live: true, models: [], files: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetConnectorContext(); });

const S = { characters: [{ id: "quartermaster", name: "Quartermaster", emoji: "🧭", role: "lead" }, { id: "scout", name: "Scout", emoji: "🔭", role: "scout" }, { id: "scribe", name: "Scribe", emoji: "🪶", role: "scribe" }],
  links: [], running: [], queued: [], parallel: 3, pausedUntil: null, runtime: "api", providers: [],
  history: { projects: [{ id: "general", name: "General" }], conversations: [] } } as unknown as CampState;

function setup(project?: string) {
  const ref = createRef<ComposerHandle>();
  const view = render(<><StatusLine /><Composer ref={ref} S={S} store={createFeedStore()} refresh={() => {}} patch={() => {}} context={{ placeholder: "Ask…", ...(project ? { project } : {}) }} draftKey="new:" /></>);
  const write = (text: string) => act(() => ref.current!.setText(text));
  const submit = () => fireEvent.submit(view.container.querySelector("form.composer-form")!);
  const openMenu = () => fireEvent.click(screen.getByRole("button", { name: /Attach files, images, or links/ }));
  return { write, submit, openMenu, container: view.container };
}
const sends = () => asked.filter((a) => a.url === "/api/send").map((a) => a.body);

test("the attach menu has the lead's connector resources; one picked is read only when the message is sent", async () => {
  const { write, submit, openMenu, container } = setup();
  await waitFor(() => expect(asked.some((a) => a.url === "/api/mcp/context?agent=quartermaster")).toBe(true));
  openMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /From a connector/ }));
  const dialog = screen.getByRole("dialog", { name: "Attach from a connector" });
  expect(dialog.textContent).toContain("things · How the things work");
  fireEvent.click(screen.getByRole("menuitem", { name: /Readme/ }));
  expect(container.querySelector(".pc-chip")?.textContent).toContain("Readme");
  expect(asked.some((a) => a.url === "/api/mcp/resource")).toBe(false); // not read when picked
  write("What does this say?");
  submit();
  await waitFor(() => expect(sends()).toHaveLength(1));
  expect(asked.find((a) => a.url === "/api/mcp/resource")?.body).toMatchObject({ agent: "quartermaster", server: "things", uri: "things://readme" });
  expect(sends()[0].attachments).toEqual([{ kind: "file", name: "things-Readme.md", path: "/camp/uploads/b1/things-Readme.md" }]);
});

test("a binary resource is refused when the message goes, with a line saying so, and nothing is sent", async () => {
  const { write, submit, openMenu, container } = setup();
  await waitFor(() => expect(asked.some((a) => a.url.startsWith("/api/mcp/context"))).toBe(true));
  openMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /From a connector/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: /logo/ }));
  write("Look at this");
  submit();
  await waitFor(() => expect(container.textContent).toContain("isn't text (it's image/png)"));
  expect(sends()).toHaveLength(0);
});

test("a message to someone without connectors has no connector row", async () => {
  const { write, openMenu } = setup();
  write("@scout look");
  await waitFor(() => expect(asked.some((a) => a.url === "/api/mcp/context?agent=scout")).toBe(true));
  openMenu();
  await screen.findByRole("menuitem", { name: /Files…/ });
  expect(screen.queryByRole("menuitem", { name: /From a connector/ })).toBeNull();
});

test("a connector's prompt is a / entry, filled in by its server and sent with it attached", async () => {
  const { write, submit } = setup();
  await waitFor(() => expect(pageCommands().some((c) => c.name === "things:summarize")).toBe(true));
  const entry = pageCommands().find((c) => c.name === "things:summarize")!;
  expect(entry.arg).toBe("<topic> [style=…]");
  expect(entry.category).toBe("Connectors");
  write("/things:summarize the week style=briefly");
  submit();
  await waitFor(() => expect(sends()).toHaveLength(1));
  expect(asked.find((a) => a.url === "/api/mcp/prompt")?.body).toMatchObject({ agent: "quartermaster", server: "things", name: "summarize", args: { topic: "the week", style: "briefly" } });
  expect(sends()[0].text).toBe("Run the things prompt /things:summarize, attached.");
  expect(sends()[0].attachments).toEqual([{ kind: "file", name: "things-summarize-prompt.md", path: "/camp/uploads/b1/things-summarize-prompt.md" }]);
});

test("a prompt missing a required argument isn't sent: the box says how to use it", async () => {
  const { write, submit, container } = setup();
  await waitFor(() => expect(pageCommands().some((c) => c.name === "things:summarize")).toBe(true));
  write("/things:summarize");
  submit();
  await waitFor(() => expect(container.textContent).toContain("Usage: /things:summarize <topic> [style=…] (it needs topic)"));
  expect(asked.some((a) => a.url === "/api/mcp/prompt")).toBe(false);
  expect(sends()).toHaveLength(0);
});

test("a crew member's own connector prompt follows their @name, and goes to them", async () => {
  const { write, submit } = setup();
  write("@scribe /wiki:digest home");
  await waitFor(() => expect(pageCommands().some((c) => c.name === "wiki:digest")).toBe(true));
  submit();
  await waitFor(() => expect(sends()).toHaveLength(1));
  expect(asked.find((a) => a.url === "/api/mcp/prompt")?.body).toMatchObject({ agent: "scribe", server: "wiki", name: "digest", args: { page: "home" } });
  expect(sends()[0].text).toBe("@scribe Run the wiki prompt /wiki:digest, attached.");
});

test("after an @name the / list is their connectors' prompts alone", async () => {
  const { write } = setup();
  write("@scribe /");
  await waitFor(() => expect(pageCommands().some((c) => c.name === "wiki:digest")).toBe(true));
  Element.prototype.scrollIntoView ??= () => {}; // not in jsdom: the list scrolls its first entry into view
  const box = screen.getByRole("textbox");
  act(() => { box.focus(); getSelection()!.selectAllChildren(box); getSelection()!.collapseToEnd(); }); // the cursor after what was typed
  fireEvent.click(box);
  const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
  expect(options).toHaveLength(1);
  expect(options[0]).toContain("/wiki:digest <page>");
});

test("a page command after an @name is said to them as it is", async () => {
  const { write, submit } = setup();
  write("@scout /new");
  submit();
  await waitFor(() => expect(sends()).toHaveLength(1));
  expect(sends()[0].text).toBe("@scout /new");
});

test("in a project, the connectors are asked for that project's, and a resource is read for it", async () => {
  const { write, submit, openMenu } = setup("secret-work");
  await waitFor(() => expect(asked.some((a) => a.url === "/api/mcp/context?agent=quartermaster&project=secret-work")).toBe(true));
  openMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /From a connector/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Readme/ }));
  write("What does this say?");
  submit();
  await waitFor(() => expect(sends()).toHaveLength(1));
  expect(asked.find((a) => a.url === "/api/mcp/resource")?.body).toMatchObject({ agent: "quartermaster", server: "things", uri: "things://readme", project: "secret-work" });
});
