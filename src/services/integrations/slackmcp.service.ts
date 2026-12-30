// Slack as the page reads it: your channels, a channel's messages, a thread, a search, a person.
// Each is one call to a read tool of Slack's hosted MCP server (the entry in camp/mcp.json reached
// at mcp.slack.com, signed in as you: slackServer and readFrom in mcp.service.ts) and one parse of
// what it said. This is not the gateway (slack.service.ts), the bot you talk to the outpost through.
//
// Slack's server answers in text laid out for a model, not in rows, so each answer is parsed here,
// against the shapes kept in slackmcp.fixtures.ts. A read answers one of:
//   { rows, next? }   the rows, and the cursor of the next page when there is one
//   { raw, next? }    the text as it came, when it isn't laid out the way the parser knows: a parse
//                     never guesses, and never answers half of what was there
//   { not, say }      Slack isn't connected ("connected"), wants signing in to ("signedIn"), or
//                     said to come back later ("yet", with `wait` in seconds). Not an error.
// Anything else (Slack refusing a channel, the server not answering) is thrown, in its words.
//
// Always `detailed`: only that carries a message's ts and whose it is. The text of a message is
// Slack's own markup, as it came (<@U…|Name>, <#C…|name>, <https://…|label>, &amp;): whoever
// draws it reads that.
//
// What somebody typed can't pass for a row of its own in a channel, a thread or a search: Slack's
// server puts "> " before every such line. It can still dress up as Slack's own last lines about
// a message ("Thread: 3 replies", "Reactions: …"), and a channel's topic or purpose, which Slack
// sends as it is, can hold a line that reads like the next field. A list that says how many it
// holds is held to that count; past that, a topic written to mislead can put its words in the
// wrong field of its own channel.
//
// Slack counts these calls against the limits of its Web API, search more tightly, and ends one
// that takes over a minute. So nothing here asks twice, pages ahead or polls: one call when the
// page asks. When Slack says to wait (HTTP 429), nothing more is asked until the wait is over.
// Lists of channels and people's profiles are kept in memory for five minutes; messages, threads
// and searches are read afresh. Nothing is kept on disk.
//
// A row carries no address: Slack's answers name a channel by its id, never by the workspace it's
// in. So the workspace's address is learned once (from a link you pasted that Slack then read, or a
// permalink in a search's answer) and kept in memory while the outpost is up: slackPermalink
// writes a message's address from it, and without one there is none to give.

import { isSlackChannel, parseSlackLink } from "../../shared/slacklinks.js";
import { ComeBackLater, connectorTrouble, readFrom, slackServer, statusOf, writeFrom, type ReadAnswer, type WriteAnswer } from "./mcp.service.js";
import { needsSignIn } from "./mcpauth.service.js";

export type SlackChannel = { id: string; name: string; kind: "public" | "private" | "dm" | "group"; archived: boolean; topic?: string; purpose?: string };
export type SlackPerson = { id: string; name: string; username?: string; title?: string };
// replies: how many a thread under it has. also: lines Slack added about it that aren't its text
// (none seen yet: a file's line would land here).
// permalink: its address in Slack, which the routes add once the workspace's is known.
export type SlackMessage = { ts: string; user: { id: string; name: string }; text: string; replies?: number; reactions?: { name: string; count: number }[]; also?: string[]; permalink?: string };
// A search result: threadTs when it's in a thread (its own ts, when the thread hangs from it).
export type SlackHit = SlackMessage & { channel: { id: string; name: string }; permalink?: string; threadTs?: string };
type Named = { id: string; name: string };

export type NotNow = { not: "connected" | "signedIn" | "yet"; say: string; wait?: number };
export type Read<R> = (R & { next?: string }) | { raw: string; next?: string } | NotNow;

// ---------- What an answer is wrapped in ----------
// An answer is a JSON object ({ result } or { results | messages, pagination_info }), handed over
// as structured content or as its text; a bare text is taken as the body itself.
type Said = { body: string; paging: string };
export function unwrap(a: ReadAnswer): Said {
  let o: unknown = a.data;
  if (!o) { try { o = JSON.parse(a.text); } catch { /* bare text */ } }
  if (o && typeof o === "object" && !Array.isArray(o)) {
    const r = o as Record<string, unknown>;
    const body = [r.result, r.results, r.messages].find((v) => typeof v === "string") as string | undefined;
    if (body !== undefined) return { body: body.replace(/\r\n/g, "\n"), paging: typeof r.pagination_info === "string" ? r.pagination_info : "" };
  }
  return { body: a.text.replace(/\r\n/g, "\n"), paging: "" };
}
// The next page's cursor: beside the body, or (the channel list) on the body's own last line,
// which is then no part of what's parsed.
const CURSOR = /\bcursor:?\s*[`"]([^`"\s]{1,400})[`"]/i;
export function paged({ body, paging }: Said): { body: string; next?: string } {
  const beside = CURSOR.exec(paging);
  if (beside) return { body, next: beside[1] };
  const last = /\n(?:---\n)?Pagination: ([^\n]*)\n*$/.exec(body);
  if (!last) return { body };
  const within = CURSOR.exec(last[1]);
  return { body: body.slice(0, last.index), ...(within ? { next: within[1] } : {}) };
}

// ---------- The parsers ----------
// Each takes a body and gives its rows, or null when the body isn't laid out as it knows.

const USER = /^[UWB][A-Z0-9]{2,}$/;
const kindOf = (type: string): SlackChannel["kind"] =>
  /private/i.test(type) ? "private" : /group|mpim/i.test(type) ? "group" : /direct|\bdm\b|\bim\b/i.test(type) ? "dm" : "public";
const hashless = (name: string) => name.trim().replace(/^#/, "");
const filled = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;

// slack_list_user_channels ("full"): a "### #name" heading for each, its fields as "- **Key:** value"
// lines under it, a value running on over the lines after it.
export function parseMyChannels(body: string): { rows: SlackChannel[] } | null {
  const text = body.trim();
  if (/^You are not a member of any channels\b/.test(text)) return { rows: [] };
  const lines = text.split("\n");
  const head = /^## My Channels\b(?:.*\(showing (\d+)\b)?/.exec(lines[0] ?? "");
  if (!head) return null;
  const found: { name: string; fields: Map<string, string[]> }[] = [];
  let field: string[] | null = null;
  for (const line of lines.slice(1)) {
    const title = /^### (.+)$/.exec(line), key = /^- \*\*([A-Za-z][A-Za-z ]*):\*\* ?(.*)$/.exec(line);
    if (title) { found.push({ name: title[1], fields: new Map() }); field = null; }
    else if (key && found.length) { field = [key[2]]; found.at(-1)!.fields.set(key[1].toLowerCase(), field); }
    else if (line === "---" || /^## /.test(line)) field = null; // (the archived ones have a heading of their own)
    else if (field) field.push(line);
    else if (line.trim()) return null;
  }
  const rows: SlackChannel[] = [];
  for (const { name, fields } of found) {
    const of = (k: string) => fields.get(k)?.join("\n").trim();
    const id = of("id"), archived = of("archived");
    if (!isSlackChannel(id) || !/^(yes|no)$/i.test(archived ?? "")) return null;
    rows.push(filled({ id, name: hashless(name), kind: kindOf(of("type") ?? ""), archived: /^yes$/i.test(archived!), topic: of("topic"), purpose: of("purpose") }));
  }
  if (head[1] !== undefined && Number(head[1]) !== rows.length) return null;
  return { rows };
}

// A line somebody typed, without the "> " Slack's server put before it; undefined for any other.
const typed = (line: string): string | undefined => (line === ">" ? "" : line.startsWith("> ") ? line.slice(2) : undefined);
// A message's typed lines as its text, less Slack's own last lines about it: "Thread: 4 replies
// (latest: …)" and "Reactions: name (2), other (1)", one of each at most, in either order.
function textOf(quoted: string[]): Pick<SlackMessage, "text" | "replies" | "reactions"> {
  const lines = [...quoted];
  let replies: number | undefined, reactions: SlackMessage["reactions"];
  for (let i = 0; i < 2 && lines.length; i++) {
    const last = lines.at(-1)!, thread = /^Thread: (\d+) repl(?:y|ies)\b/.exec(last), acts = /^Reactions: (.+)$/.exec(last);
    const each = acts?.[1].split(", ").map((r) => /^(\S+) \((\d+)\)$/.exec(r));
    if (thread && replies === undefined) replies = Number(thread[1]);
    else if (each?.every(Boolean) && !reactions) reactions = each.map((r) => ({ name: r![1], count: Number(r![2]) }));
    else break;
    lines.pop();
  }
  return { text: lines.join("\n").trim(), ...(replies !== undefined ? { replies } : {}), ...(reactions ? { reactions } : {}) };
}

const CHANNEL_LINE = /^Channel: (.+) \(([A-Z0-9]+)\)\s*$/;
const WHO = String.raw`(.+?)(?: <[^<>]*>)? \(([A-Z0-9]+)\)`; // Name <address> (U…): the address isn't always there
const WHO_ID = new RegExp(String.raw`^(.+?)(?: <[^<>]*>)? \(ID: ([A-Z0-9]+)\)$`); // a search's: Name <address> (ID: U…)
const MESSAGE_LINE = new RegExp(`^=== Message from ${WHO} at .+ ===\\s*$`);
const FROM_LINE = new RegExp(`^From: ${WHO}\\s*$`);
type Open = { user?: Named; ts?: string; quoted: string[]; also: string[] };
const closed = (m: Open): SlackMessage | null =>
  m.user && USER.test(m.user.id) && m.ts ? { ts: m.ts, user: m.user, ...textOf(m.quoted), ...(m.also.length ? { also: m.also } : {}) } : null;

// slack_read_channel and slack_read_thread (detailed): "Channel: #name (C…)", then each message
// under a heading of Slack's own, its ts on a "Message TS:" line and its text on "> " lines. A
// channel's are newest first; a thread's are the one it hangs from, then its replies oldest first.
// starts: whether a line opens a message, and whose it says it is (a channel's heading does).
function messagesIn(body: string, starts: (line: string) => Open | null | undefined, heading?: (line: string) => boolean): { channel: Named; rows: SlackMessage[] } | null {
  const lines = body.split("\n");
  const head = CHANNEL_LINE.exec(lines[0] ?? "");
  if (!head) return null;
  const all: Open[] = [];
  let cur: Open | undefined;
  for (const line of lines.slice(1)) {
    const next = starts(line);
    if (next) { all.push(cur = next); continue; }
    if (heading?.(line)) { cur = undefined; continue; }
    const mine = typed(line);
    if (!cur) { if (line.trim()) return null; continue; } // (text before the first message: not laid out as known)
    const from = !cur.user && !cur.quoted.length ? FROM_LINE.exec(line) : null, ts = !cur.ts && !cur.quoted.length ? /^Message TS: (\d{10}\.\d{6})\s*$/.exec(line) : null;
    if (mine !== undefined) cur.quoted.push(mine);
    else if (from) cur.user = { name: from[1].trim(), id: from[2] };
    else if (ts) cur.ts = ts[1];
    else if (/^Time: /.test(line) && !cur.quoted.length) continue; // (the ts says when)
    else if (line.trim()) cur.also.push(line.trim());
  }
  const rows = all.map(closed);
  return rows.every((r): r is SlackMessage => !!r) ? { channel: { id: head[2], name: hashless(head[1]) }, rows } : null;
}

// (An empty channel's answer hasn't been seen. The guess: its "Channel:" line with nothing under
// it, or one line of Slack's own saying there are none, as a thread with no replies ends.)
export const parseChannel = (body: string) => messagesIn(body, (line) => {
  const m = MESSAGE_LINE.exec(line);
  return m && { user: { name: m[1].trim(), id: m[2] }, quoted: [], also: [] };
}, (line) => /^No (?:more )?mess+ages\b/i.test(line));

// replies: how many the thread has in all, which may be more than this page of them.
export function parseThread(body: string): { channel: Named; rows: SlackMessage[]; replies: number } | null {
  let parents = 0, total: number | undefined;
  const got = messagesIn(body,
    (line) => {
      const parent = /^=== THREAD PARENT MESSAGE ===\s*$/.test(line);
      if (parent) parents++;
      return parent || /^--- Reply \d+ of \d+ ---\s*$/.test(line) ? { quoted: [], also: [] } : null;
    },
    (line) => {
      const m = /^=== THREAD REPLIES \(\d+ of (\d+) repl(?:y|ies)\) ===\s*$/.exec(line);
      if (m) total = Number(m[1]);
      return !!m || /^No thread mess+ages\s*$/.test(line); // (a message nobody replied to ends with that, in Slack's spelling)
    });
  if (!got || parents !== 1 || !got.rows.length) return null;
  return { ...got, replies: total ?? got.rows[0].replies ?? got.rows.length - 1 };
}

// The results of a search (detailed), one under each "### Result 1 of 2" as far as its "---".
// counted: the heading that says how many ("## Messages (2 results)"). Null when it isn't a search's
// answer, or doesn't hold as many as it says.
function resultsIn(body: string, counted: RegExp): string[][] | null {
  const lines = body.split("\n");
  if (!/^# Search Results\b/.test(lines[0] ?? "")) return null;
  const at = lines.findIndex((l) => counted.test(l));
  if (at < 0) return lines.some((l) => /^No results found\b/.test(l)) ? [] : null;
  const blocks: string[][] = [];
  let cur: string[] | null = null;
  for (const line of lines.slice(at + 1)) {
    if (/^### Result \d+ of \d+\s*$/.test(line)) blocks.push(cur = []);
    else if (line === "---") cur = null;
    else if (/^## /.test(line)) break; // (another kind of result: files)
    else if (cur) cur.push(line);
    else if (line.trim()) return null;
  }
  return Number(counted.exec(lines[at])![1]) === blocks.length ? blocks : null;
}
const linkIn = (line: string | undefined) => /^\[[^\]]*\]\((https:\/\/[^\s)]+)\)\s*$/.exec(line ?? "")?.[1];

// slack_search_public and slack_search_public_and_private. A result's fields are Slack's own
// lines, as far as "Text:"; its text is the "> " lines after that; the messages round it
// ("Context before:", "Context after:"), when they were asked for, are left out.
export function parseSearch(body: string): { rows: SlackHit[] } | null {
  const blocks = resultsIn(body, /^## Messages \((\d+) results?\)\s*$/);
  if (!blocks) return null;
  const rows: SlackHit[] = [];
  for (const block of blocks) {
    const fields = new Map<string, string>(), quoted: string[] = [];
    let part: "fields" | "text" | "context" = "fields";
    for (const line of block) {
      if (/^Context (before|after):/.test(line)) part = "context";
      else if (part === "fields") {
        const m = /^(Channel|From|Time|Message_ts|Reply count|Permalink|Text):\s?(.*)$/.exec(line);
        if (m?.[1] === "Text") part = "text"; else if (m) fields.set(m[1], m[2].trim()); else if (line.trim()) return null;
      } else if (part === "text") {
        const mine = typed(line);
        if (mine !== undefined) quoted.push(mine); else if (line.trim()) return null;
      }
    }
    const channel = /^(.+) \(ID: ([A-Z0-9]+)\)$/.exec(fields.get("Channel") ?? ""), from = WHO_ID.exec(fields.get("From") ?? "");
    const ts = fields.get("Message_ts") ?? "", permalink = linkIn(fields.get("Permalink")), replies = fields.get("Reply count");
    if (!channel || !from || !USER.test(from[2]) || !/^\d{10}\.\d{6}$/.test(ts) || part === "fields") return null;
    const link = permalink ? parseSlackLink(permalink) : null;
    rows.push({
      ts, user: { id: from[2], name: from[1].trim() }, text: quoted.join("\n").trim(), channel: { id: channel[2], name: hashless(channel[1]) },
      ...(replies && /^\d+$/.test(replies) ? { replies: Number(replies) } : {}), ...(permalink ? { permalink } : {}),
      ...(link?.threadTs ? { threadTs: link.threadTs } : replies && Number(replies) > 0 ? { threadTs: ts } : {}),
    });
  }
  return { rows };
}

// slack_search_channels. A channel's id is only in its permalink. Its first lines (name, who made
// it, when) and its last three (permalink, archived, type) are Slack's own; the topic and the
// purpose between them are as written, over as many lines as they take.
export function parseFoundChannels(body: string): { rows: SlackChannel[] } | null {
  const blocks = resultsIn(body, /^## Channels \((\d+) results?\)\s*$/);
  if (!blocks) return null;
  const rows: SlackChannel[] = [];
  for (const raw of blocks) {
    const block = raw.join("\n").trimEnd().split("\n"), end = block.length;
    const name = /^Name: (.+)$/.exec(block[0] ?? ""), type = /^Channel Type: (\S+)\s*$/.exec(block[end - 1] ?? ""), archived = /^Is Archived: (true|false)\s*$/.exec(block[end - 2] ?? "");
    const link = /^Permalink: (.+)$/.exec(block[end - 3] ?? ""), id = link && parseSlackLink(linkIn(link[1]) ?? "")?.channel;
    if (!name || !type || !archived || !id) return null;
    const between = block.slice(1, end - 3), topicAt = between.findIndex((l) => l.startsWith("Topic:")), purposeAt = between.findIndex((l, i) => i > topicAt && l.startsWith("Purpose:"));
    const said = (from: number, to: number, label: string) => (from < 0 ? undefined : between.slice(from, to < 0 ? undefined : to).join("\n").slice(label.length).trim());
    rows.push(filled({ id, name: hashless(name[1]), kind: kindOf(type[1]), archived: archived[1] === "true", topic: said(topicAt, purposeAt, "Topic:"), purpose: said(purposeAt, -1, "Purpose:") }));
  }
  return { rows };
}

// slack_read_user_profile (detailed): a "Key: value" line for each thing known of them.
export function parseProfile(body: string): { rows: SlackPerson[] } | null {
  const fields = new Map<string, string>();
  for (const line of body.split("\n")) {
    const m = /^([A-Za-z][A-Za-z ]*): ?(.*)$/.exec(line);
    if (m && !fields.has(m[1])) fields.set(m[1], m[2].trim()); else if (!m && line.trim()) return null;
  }
  const id = fields.get("User ID") ?? "";
  if (!USER.test(id)) return null;
  const name = fields.get("Display Name") || fields.get("Real Name") || fields.get("Username") || id;
  return { rows: [filled({ id, name, username: fields.get("Username"), title: fields.get("Title") })] };
}

// ---------- The workspace's address ----------
let workspace: string | undefined;
// From a message's link: its host, unless it's the app's own (app.slack.com names no workspace).
export function learnWorkspace(link: string | undefined) {
  const at = link ? parseSlackLink(link) : null;
  if (at && at.host !== "app.slack.com") workspace = at.host;
}
// A message's address in the workspace that was learned, a reply's with its thread; none before then.
export const slackPermalink = (channel: string, ts: string, threadTs?: string): string | undefined =>
  workspace ? `https://${workspace}/archives/${channel}/p${ts.replace(".", "")}${threadTs && threadTs !== ts ? `?thread_ts=${threadTs}&cid=${channel}` : ""}` : undefined;
export const forgetWorkspace = () => { workspace = undefined; }; // for tests

// ---------- Asking ----------
const NOT_CONNECTED: NotNow = { not: "connected", say: "Slack isn't connected. Add Slack's MCP server (https://mcp.slack.com/mcp, with \"auth\": \"oauth\") to camp/mcp.json, then sign in on its card in Settings → Connectors." };
const SIGN_IN: NotNow = { not: "signedIn", say: "Slack needs signing in to: press Sign in on its card in Settings → Connectors." };
const WAIT_MS = 30_000, WAIT_MOST = 15 * 60_000; // how long to leave Slack alone when it didn't say, and at most
let quietUntil = 0;
const later = (ms: number): NotNow => { const wait = Math.max(1, Math.ceil(ms / 1000)); return { not: "yet", wait, say: `Slack is taking no more calls for a moment. Try again in ${wait} second${wait === 1 ? "" : "s"}.` }; };
function quiet(ms = WAIT_MS): NotNow {
  const wait = Math.min(Math.max(ms, 1000), WAIT_MOST);
  quietUntil = Date.now() + wait;
  return later(wait);
}

const KEEP_MS = 5 * 60_000, KEEP_MOST = 200;
const kept = new Map<string, { at: number; value: unknown }>(); // answers kept a while, by what was asked
const seen = new Map<string, { at: number; name: string }>(); // people's names, as messages gave them
const fresh = (at: number) => Date.now() - at < KEEP_MS;
function note(people: Named[]) {
  for (const p of people) { seen.delete(p.id); seen.set(p.id, { at: Date.now(), name: p.name }); }
  for (const id of seen.keys()) { if (seen.size <= KEEP_MOST * 5) break; seen.delete(id); }
}

type Opts = { signal?: AbortSignal };
// One call and one parse. A cursor is passed on as it was given.
async function ask<R extends object>(tool: string, args: Record<string, unknown>, o: Opts, parse: (body: string) => R | null): Promise<Read<R>> {
  const server = slackServer();
  if (!server) { kept.clear(); return NOT_CONNECTED; }
  if (quietUntil > Date.now()) return later(quietUntil - Date.now());
  let answer: ReadAnswer;
  try { answer = await readFrom(server, tool, filled(args), o); }
  catch (e) {
    if (e instanceof ComeBackLater) return quiet(e.waitMs);
    if (needsSignIn(e)) { kept.clear(); return SIGN_IN; }
    // (How Slack's server words a limit inside an answer hasn't been seen: this is a guess at it.)
    if (/rate.?limit|too many requests/i.test(String((e as Error)?.message ?? ""))) return quiet();
    throw e;
  }
  const { body, next } = paged(unwrap(answer));
  const rows = parse(body);
  return { ...(rows ?? { raw: body }), ...(next ? { next } : {}) } as Read<R>;
}
// One change made as you (slackpost.service.ts), through the same door: not made while Slack has
// said to wait, and a wait it asks for now holds the reads off too. What Slack answered comes back
// as it came; what it refused is thrown in its words.
export async function change(tool: string, args: Record<string, unknown>, o: Opts & { key?: string } = {}): Promise<WriteAnswer | NotNow> {
  const server = slackServer();
  if (!server) return NOT_CONNECTED;
  if (quietUntil > Date.now()) return later(quietUntil - Date.now());
  try { return await writeFrom(server, tool, filled(args), o); }
  catch (e) {
    if (e instanceof ComeBackLater) return quiet(e.waitMs);
    if (needsSignIn(e)) { kept.clear(); return SIGN_IN; }
    throw e;
  }
}
// The same, answered from memory when it was asked in the last five minutes. Only rows are kept.
// (Not once the server is gone from the file, another has its place, or it wants signing in to.)
// now: you asked (a Refresh), so Slack is asked whatever is in memory.
async function keeping<R extends object>(what: string, read: () => Promise<Read<R>>, now = false): Promise<Read<R>> {
  const server = slackServer(), key = `${server}\n${what}`;
  const had = kept.get(key);
  if (!now && had && fresh(had.at) && server && !connectorTrouble(server)) return had.value as Read<R>;
  const value = await read();
  if ("rows" in value) {
    kept.delete(key); kept.set(key, { at: Date.now(), value });
    if (kept.size > KEEP_MOST) kept.delete(kept.keys().next().value!);
  }
  return value;
}

// A search box's words as Slack's search takes them: each word or "quoted phrase" a keyword, and
// its own modifiers (in:, from:, has:, before:…) kept apart as filters.
const MODIFIER = /^(in|from|with|creator|has|hasmy|is|before|after|on|during):\S/i;
export function termsOf(words: string): { keywords: string[]; filters: string[] } {
  const all = String(words ?? "").match(/"[^"]*"|\S+/g) ?? [];
  return { keywords: all.filter((w) => !MODIFIER.test(w) && w !== '""'), filters: all.filter((w) => MODIFIER.test(w)) };
}

// ---------- The reads ----------
const CHANNEL_TYPES = "public_channel,private_channel"; // (direct messages are for a setting, later)
const LIST_TOOL = "slack_list_user_channels";

// The channels you're in, public and private, archived ones left out. prefix: only those whose
// name starts with it.
// at: when Slack was asked (ms), which may be up to five minutes ago; now: ask it again regardless.
const stamped = (rows: { rows: SlackChannel[] } | null) => rows && { ...rows, at: Date.now() };
export const myChannels = (o: { prefix?: string; cursor?: string; now?: boolean } & Opts = {}): Promise<Read<{ rows: SlackChannel[]; at?: number }>> =>
  keeping(`mine\n${o.prefix ?? ""}\n${o.cursor ?? ""}`, () => ask(LIST_TOOL, { types: CHANNEL_TYPES, exclude_archived: true, limit: 100, name_prefix: o.prefix, cursor: o.cursor }, o, (body) => stamped(parseMyChannels(body))), o.now);

// Channels by name or what they're about, the ones you aren't in too.
export const findChannels = (words: string, o: { cursor?: string } & Opts = {}): Promise<Read<{ rows: SlackChannel[] }>> => {
  const { keywords } = termsOf(words);
  if (!keywords.length) return Promise.resolve({ rows: [] });
  return keeping(`find\n${words}\n${o.cursor ?? ""}`, () => ask("slack_search_channels", { keywords, natural_language_query: words.trim(), channel_types: CHANNEL_TYPES, limit: 20, response_format: "detailed", cursor: o.cursor }, o, parseFoundChannels));
};

const noted = <R extends { rows: SlackMessage[] }>(got: Read<R>): Read<R> => { if ("rows" in got) note(got.rows.map((m) => m.user)); return got; };

// A channel's messages, newest first, a page at a time.
export const channelMessages = async (channel: string, o: { cursor?: string } & Opts = {}) =>
  noted(await ask("slack_read_channel", { channel_id: channel, limit: 30, response_format: "detailed", cursor: o.cursor }, o, parseChannel));

// A thread: the message it hangs from (ts), then its newest replies, oldest first. `next` has the older ones.
// oldest: only the replies after that ts (not the one at it), read the other way: the message it
// hangs from still comes first, then the earliest of those replies, and `next` has the later ones.
// `replies` is the thread's total either way (seen 12/29/2026: THREAD_SINCE in the fixtures).
export const thread = async (channel: string, ts: string, o: { cursor?: string; oldest?: string } & Opts = {}) =>
  noted(await ask("slack_read_thread", { channel_id: channel, message_ts: ts, limit: 100, response_format: "detailed", cursor: o.cursor, oldest: o.oldest }, o, parseThread));

// Messages by their words, in public and private channels (public alone, when that's all the
// sign-in was granted). channel: only in that one.
export async function search(words: string, o: { channel?: string; cursor?: string } & Opts = {}): Promise<Read<{ rows: SlackHit[] }>> {
  const { keywords, filters } = termsOf(words);
  if (o.channel) filters.push(`in:<#${o.channel}>`);
  if (!keywords.length && !filters.length) return { rows: [] };
  const server = slackServer();
  const all = !!server && !!(await statusOf(server))?.tools.some((t) => t.name === "slack_search_public_and_private");
  const got = noted(await ask(all ? "slack_search_public_and_private" : "slack_search_public", {
    keywords, filters: filters.join(" "), natural_language_query: "", content_types: "messages", include_context: false, limit: 20, response_format: "detailed",
    cursor: o.cursor, ...(all ? { channel_types: CHANNEL_TYPES } : {}),
  }, o, parseSearch));
  if ("rows" in got) learnWorkspace(got.rows.find((h) => h.permalink)?.permalink);
  return got;
}

// One person's profile; with no id, yours.
const profile = (id: string | undefined, o: Opts) =>
  keeping(`person\n${id ?? ""}`, () => ask("slack_read_user_profile", { user_id: id, response_format: "detailed" }, o, parseProfile));
export const me = (o: Opts = {}) => profile(undefined, o);

// People by id: a name a message gave in the last five minutes is answered from memory, any other
// is one call each (so at most ten at a time). One whose profile can't be read is left out.
const PEOPLE_MOST = 10;
export async function people(ids: string[], o: Opts = {}): Promise<{ rows: SlackPerson[] } | NotNow> {
  const rows: SlackPerson[] = [];
  for (const id of [...new Set(ids)].filter((i) => USER.test(i)).slice(0, PEOPLE_MOST)) {
    const known = seen.get(id);
    if (known && fresh(known.at)) { rows.push({ id, name: known.name }); continue; }
    const got = await profile(id, o);
    if ("not" in got) return got;
    if ("rows" in got) rows.push(...got.rows);
  }
  return { rows };
}

// Whether Slack can be read from here, for the page to say before it offers anything of Slack's.
// noChannels: connected, but your channels can't be listed, and what to change. Slack's server
// offers a tool only to a sign-in that has every access the tool needs, and a tool that's new is
// held until it's accepted on the server's card. The rest (a channel, a thread, a search) still reads.
export type SlackStatus = { state: "none" | "signin" | "error" | "connected"; server?: string; say?: string; noChannels?: string };
export const LIST_SCOPES = "channels:read, groups:read, im:read and mpim:read";
export async function slackStatus(): Promise<SlackStatus> {
  const server = slackServer();
  if (!server) return { state: "none", say: NOT_CONNECTED.say };
  const s = await statusOf(server);
  if (s?.state === "connected") {
    const noChannels = s.changes?.some((c) => c.name === LIST_TOOL) ? `The list of your channels (${LIST_TOOL}) is waiting to be accepted: accept it on Slack's card in Settings → Connectors.`
      : s.tools.some((t) => t.name === LIST_TOOL) ? undefined
      : `Slack doesn't offer this sign-in the list of your channels (${LIST_TOOL}). It needs ${LIST_SCOPES}: add the ones missing to the Slack app's User Token Scopes and to "oauth": { "scope" } on Slack's entry in camp/mcp.json, then sign in again on its card in Settings → Connectors.`;
    return { state: "connected", server, ...(noChannels ? { noChannels } : {}) };
  }
  return s?.state === "signin" ? { state: "signin", server, say: SIGN_IN.say } : { state: "error", server, ...(s?.error ? { say: s.error } : {}) };
}
