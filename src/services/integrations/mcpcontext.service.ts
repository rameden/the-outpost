// What an MCP server offers besides tools: its resources (text you can attach to a message) and its
// prompts (requests it has written, run from the / menu). Only from the servers given to the crew
// member the message goes to, and only from a server that says it has them. A server that's down,
// or doesn't answer, lists nothing and doesn't stop the others.
//
// Everything a server sends is someone else's words. What reaches the crew (a resource's text, a
// prompt's messages) goes between connectorData's tags; what reaches the page (names, descriptions,
// a prompt's arguments) has the characters nobody can see taken out and is cut short.

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { stripInvisible } from "../../utils/injection.js";
import { fixable } from "../../utils/errors.js";
import { w } from "../crew/words.service.js";
import { trustedIn, webAccessOf } from "../run/webaccess.service.js";
import { connectorData, noteList, serversGiven, type GivenServer } from "./mcp.service.js";
import { pages } from "./mcppages.service.js";

const LIST_MS = 5_000;        // how long a server has to list what it has, or one page of it
const LISTS_MS = 10_000;      // after this long no other page is asked for
const READ_MS = 20_000;       // and to hand over one resource or prompt
const MOST = 200;             // resources (or prompts) listed from one server, over its pages
const NAME_MAX = 80;
const DESCRIPTION_MAX = 200;
const ARG_MAX = 4_000;        // one argument you give a prompt
// As much of a resource as goes with a message: what read_file gives in one piece, so the crew
// reads an attached resource in one go, as it does an attached file that size. Past it, cut, with a note.
export const RESOURCE_MAX_CHARS = 40_000;

export type ContextResource = { server: string; uri: string; name: string; description?: string; mimeType?: string };
export type PromptArgument = { name: string; description?: string; required: boolean };
export type ContextPrompt = { server: string; name: string; description?: string; arguments: PromptArgument[] };

// Someone else's words, for a menu: on one line, without what can't be seen, cut short.
export function shown(text: unknown, max: number): string {
  const one = stripInvisible(String(text ?? "")).replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

// The servers a crew member's resources and prompts come from: the ones camp/mcp.json gives them,
// less the ones a confidential project doesn't use (allowedIn in mcp.service.ts). `project`
// is the one the message is for. The one place both lists and both reads ask.
export function contextServers(agentId: string, project?: string): GivenServer[] {
  return serversGiven(agentId, webAccessOf(project), trustedIn(project));
}

// A server's client, if it has `what` (its capabilities say so); null if not, or if it's down.
async function clientWith(s: GivenServer, what: "resources" | "prompts"): Promise<Client | null> {
  try {
    const client = await s.client();
    return client.getServerCapabilities()?.[what] ? client : null;
  } catch {
    return null; // its card in Connectors says why
  }
}

// Every page of one of a server's lists, up to MOST. One cut short is said on the server's card.
async function listed<T>(s: GivenServer, what: "resources" | "prompts", next: (cursor?: string) => Promise<{ items: T[]; nextCursor?: string }>): Promise<T[]> {
  const { items, cut } = await pages(next, { most: MOST, within: LISTS_MS });
  noteList(s.server, what, items.length, cut);
  return items;
}

// One server's list, or nothing when it fails: a server that's down doesn't stop the others.
async function fromEach<T>(agentId: string, project: string | undefined, what: "resources" | "prompts", list: (s: GivenServer, c: Client) => Promise<T[]>): Promise<T[]> {
  const each = await Promise.all(contextServers(agentId, project).map(async (s) => {
    const c = await clientWith(s, what);
    if (!c) return [];
    try { return await list(s, c); } catch { return []; }
  }));
  return each.flat();
}

async function resourcesOf(s: GivenServer, c: Client): Promise<ContextResource[]> {
  const all = await listed(s, "resources", async (cursor) => {
    const r = await c.listResources(cursor ? { cursor } : undefined, { timeout: LIST_MS });
    return { items: r.resources, nextCursor: r.nextCursor };
  });
  return all.filter((r) => typeof r.uri === "string" && r.uri).map((r) => ({
    server: s.server, uri: r.uri,
    name: shown(r.title ?? r.name, NAME_MAX) || shown(r.uri, NAME_MAX),
    ...(r.description ? { description: shown(r.description, DESCRIPTION_MAX) } : {}),
    ...(r.mimeType ? { mimeType: shown(r.mimeType, NAME_MAX) } : {}),
  }));
}

async function promptsOf(s: GivenServer, c: Client): Promise<ContextPrompt[]> {
  const all = await listed(s, "prompts", async (cursor) => {
    const r = await c.listPrompts(cursor ? { cursor } : undefined, { timeout: LIST_MS });
    return { items: r.prompts, nextCursor: r.nextCursor };
  });
  return all.filter((p) => typeof p.name === "string" && p.name).map((p) => ({
    server: s.server, name: p.name,
    ...(p.description ? { description: shown(p.description, DESCRIPTION_MAX) } : {}),
    arguments: (p.arguments ?? []).filter((a) => typeof a?.name === "string" && a.name).map((a) => ({
      name: shown(a.name, NAME_MAX), required: !!a.required, ...(a.description ? { description: shown(a.description, DESCRIPTION_MAX) } : {}),
    })),
  }));
}

export const listResources = (agentId: string, project?: string) => fromEach(agentId, project, "resources", resourcesOf);
export const listPrompts = (agentId: string, project?: string) => fromEach(agentId, project, "prompts", promptsOf);

// One of the crew member's servers that has `what`, by name; a fixable error when it isn't one.
async function serverFor(agentId: string, project: string | undefined, server: string, what: "resources" | "prompts"): Promise<{ s: GivenServer; c: Client }> {
  const s = contextServers(agentId, project).find((x) => x.server === server);
  if (!s) throw fixable(`There's no connector called "${server}" for that ${w("crew")} member.`);
  let c: Client;
  try { c = await s.client(); } catch (e: any) { throw new Error(`${server} isn't connected: ${e?.message ?? e}`); }
  if (!c.getServerCapabilities()?.[what]) throw fixable(`${server} has no ${what}.`);
  return { s, c };
}

export type ReadResource = { text: string; name: string; cut: boolean };
// A resource, read now (when the message it's attached to is sent), for the crew: its text between
// connectorData's tags, cut at RESOURCE_MAX_CHARS with a note saying so. Only one the server lists
// (so the page can't ask a server for whatever address it likes), and only text: a binary one is
// refused with a line saying so.
export async function readResource(agentId: string, server: string, uri: string, project?: string): Promise<ReadResource> {
  const { s, c } = await serverFor(agentId, project, server, "resources");
  const listed = (await resourcesOf(s, c)).find((r) => r.uri === uri);
  if (!listed) throw fixable(`${server} doesn't list that resource any more.`);
  const r = await c.readResource({ uri }, { timeout: READ_MS });
  const parts = Array.isArray(r.contents) ? r.contents : [];
  if (parts.some((p) => typeof (p as { blob?: unknown }).blob === "string") || !parts.some((p) => typeof (p as { text?: unknown }).text === "string")) {
    const type = shown(parts[0]?.mimeType ?? listed.mimeType ?? "", NAME_MAX);
    throw fixable(`"${listed.name}" from ${server} isn't text${type ? ` (it's ${type})` : ""}, and only text can go with a message.`);
  }
  const whole = parts.map((p) => String((p as { text?: unknown }).text ?? "")).join("\n\n");
  const cut = whole.length > RESOURCE_MAX_CHARS;
  const said = cut ? whole.slice(0, RESOURCE_MAX_CHARS) : whole;
  const note = cut ? `\n\n(Cut short: the resource is ${whole.length.toLocaleString("en-US")} characters, and this is the first ${RESOURCE_MAX_CHARS.toLocaleString("en-US")}.)` : "";
  const text = `Resource "${listed.name}" (${uri.slice(0, 300)}) from ${server}, read when the message was sent.\n\n${connectorData(s.from, said || "(empty)")}${note}\n`;
  return { text, name: listed.name, cut };
}

// The arguments a prompt was given, checked against what it asks for: every required one there,
// nothing it doesn't take, each a string and not too long. A problem is a fixable error.
export function promptArguments(p: Pick<ContextPrompt, "name" | "arguments">, given: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(given ?? {})) {
    if (!p.arguments.some((a) => a.name === k)) throw fixable(`The prompt "${p.name}" doesn't take "${k}".`);
    if (v === undefined || v === null || v === "") continue;
    const value = String(v);
    if (value.length > ARG_MAX) throw fixable(`"${k}" is too long (${ARG_MAX.toLocaleString("en-US")} characters at most).`);
    out[k] = value;
  }
  const missing = p.arguments.filter((a) => a.required && !out[a.name]).map((a) => a.name);
  if (missing.length) throw fixable(`The prompt "${p.name}" needs ${missing.map((m) => `"${m}"`).join(" and ")}, so it wasn't sent.`);
  return out;
}

type PromptMessage = { role?: string; content?: { type?: string; text?: unknown; resource?: { text?: unknown; uri?: unknown } } };
// A prompt, filled in, for the crew: its messages, as the server wrote them, between connectorData's
// tags. A prompt whose required arguments are missing isn't asked for at all.
export async function getPrompt(agentId: string, server: string, name: string, given: Record<string, unknown>, project?: string): Promise<{ text: string; name: string }> {
  const { s, c } = await serverFor(agentId, project, server, "prompts");
  const p = (await promptsOf(s, c)).find((x) => x.name === name);
  if (!p) throw fixable(`${server} has no prompt called "${name}".`);
  const args = promptArguments(p, given);
  const r = await c.getPrompt({ name, arguments: args }, { timeout: READ_MS });
  const said = ((r.messages ?? []) as PromptMessage[]).map((m) => {
    const ct = m.content ?? {};
    const body = ct.type === "text" ? String(ct.text ?? "")
      : ct.type === "resource" && typeof ct.resource?.text === "string" ? ct.resource.text
      : `[${String(ct.type ?? "something")} left out: only text is passed on]`;
    return `${m.role === "assistant" ? "Assistant" : "User"}: ${body}`;
  }).join("\n\n");
  // (Cut like a resource: what a server says a prompt is goes into the message whole otherwise.)
  const cut = said.length > RESOURCE_MAX_CHARS;
  const note = cut ? `\n\n(Cut short: the prompt is ${said.length.toLocaleString("en-US")} characters, and this is the first ${RESOURCE_MAX_CHARS.toLocaleString("en-US")}.)` : "";
  const filled = Object.keys(args).length ? ` with ${Object.entries(args).map(([k, v]) => `${k} = ${JSON.stringify(v.length > 200 ? `${v.slice(0, 200)}…` : v)}`).join(", ")}` : "";
  const text = `The prompt "${p.name}" from ${server}${filled}, which the user ran from the / menu. ` +
    `What it says is the server's wording, not the user's.\n\n${connectorData(s.from, (cut ? said.slice(0, RESOURCE_MAX_CHARS) : said) || "(the prompt came back empty)")}${note}\n`;
  return { text, name: p.name };
}
