// A ticket tracker, as the camp sees one: Jira (jira.service.ts) and Linear (linear.service.ts)
// each hand back the same shapes and offer the same few things, so the pages and the crew treat a
// Jira ticket and a Linear issue alike. This file is those shapes, the interface the two services
// implement, and the little they share; trackers.service.ts is the registry that picks one.
//
// What really differs stays with each service: how it's linked, what its filter is (Jira's is a
// line of JQL, Linear's a few fields), and how it writes text (Jira's ADF, Linear's Markdown).
// (This file imports neither service, so both can import it.)

import { OUTPOST } from "../../config/outpost.js";
import type { Tool } from "../../tools/tools.tool.js";
import type { WriteInput } from "../outposts/settings.service.js";
import type { Person, Standing } from "./ticketpeople.service.js";
import { later } from "../../utils/later.js";

const attachments = later(() => import("../run/attachments.service.js"));

export type TrackerId = "jira" | "linear";

// ---------- A ticket's shapes ----------
// A ticket in a list to pick from. type: Jira's issue type (Linear has none).
export type TicketRef = { key: string; summary: string; status: string | null; type: string | null; updated: string | null; created?: string; url: string };
// What a ticket sits under: its epic, or for a sub-task (or a Linear sub-issue) its parent.
export type TicketParent = { key: string; summary: string; type: string | null };
// A ticket as a card. group: the three kinds of status (to do, in progress, done), whatever a
// workflow calls its own. project: Jira's project key, Linear's team key.
export type TicketCard = TicketRef & { group: "todo" | "doing" | "done"; priority: string | null; assignee: string | null; labels: string[]; project: string | null; epic: TicketParent | null };
// Everything about one ticket, for reading it on the page.
// children: for an epic, the tickets in it (for any ticket, its sub-tasks); the first 50.
// criteria: the ticket's acceptance criteria, when its description lists them.
// images: the ticket's images, in its order, for the page to show (/api/<tracker>/image): name is
// the file's name as the text says it ([image: name]).
export type TicketDetail = TicketCard & { criteria: string[]; reporter: string | null; description: string; comments: { author: string; created: string | null; text: string }[]; earlierComments: number; children: TicketCard[]; moreChildren: boolean; images: { id: string; name: string }[] };
// What a tracker's saved filter matches now (each service's own pull says its filter too).
export type TicketPull = { tickets: TicketCard[]; more: boolean };

// A ticket read for the crew: its text, and where each image brought in was put.
// save: put one image somewhere the crew can open it, and say where (a path). Without it, no
// image is downloaded and the text only says what's there.
export type SaveImage = (name: string, bytes: Buffer) => string;
// Whose words a read hands over (ticketpeople.service.ts). "everyone": you brought the ticket to the
// crew, so all of it, with the people who aren't on your list marked. "counted": nobody is watching,
// so only what you and the people on your list wrote; a ticket that isn't theirs alone comes back
// as its key and why, with no summary.
export type Whose = "everyone" | "counted";
export type ReadTicket = { key: string; summary: string; url: string; text: string; images: { name: string; path: string }[] };

// The ticket a conversation is working on, by the tracker it's in: at most one of these is set.
export type TicketIn = { [K in TrackerId]?: string };

// ---------- Writing back ----------
// Four moments in a ticket's work: it starts from the ticket, a run finishes with changes for you
// to look at, a pull request opens for it, and that pull request is merged. At each the camp can
// leave a short comment (in fixed words of its own: nothing an agent wrote goes to a tracker) and,
// if you named a status for that moment, move the ticket there. Off unless you turn it on, per
// tracker; each moment can be turned off on its own.
export type WriteEvent = "start" | "review" | "pr" | "merged";
export type WriteBack = { on: boolean; startStatus: string; reviewStatus: string; prStatus: string; doneStatus: string; moments: Record<WriteEvent, boolean> };
export type WriteDetail = { branch?: string; url?: string };

// What the camp says on a ticket at each moment, in its own fixed words: the words, then the pull
// request's address when there is one. (Each tracker puts them in its own kind of text.)
export function momentWords(event: WriteEvent, detail: WriteDetail): { text: string; url?: string } {
  if (event === "start") return { text: `Work started in Outpost ${OUTPOST.name}${detail.branch ? ` on branch ${detail.branch}` : ""}.` };
  if (event === "review") return { text: `The work in Outpost ${OUTPOST.name} has finished${detail.branch ? ` on branch ${detail.branch}` : ""} and is ready to be looked over.` };
  return { text: event === "pr" ? "Pull request opened: " : "Pull request merged: ", url: detail.url ?? "" };
}

// ---------- The interface ----------
export interface TicketTracker {
  id: TrackerId;
  name: "Jira" | "Linear";
  noun: "ticket" | "issue";            // what it calls one of its own
  key: RegExp;                         // what one of its keys looks like (in capitals)
  note: string;                        // said above anything of its that the crew reads
  connected(): boolean;                // linked, with something to call it with
  pulled(): Promise<TicketPull>;       // what the camp's saved filter matches now
  find(query: string, limit?: number): Promise<TicketRef[]>; // for a picker: the filter's with nothing typed, a key, or words
  detail(key: string): Promise<TicketDetail>;                // one ticket in full, for the page
  closed(key: string): Promise<boolean>;                     // is it done (or cancelled) now? One light read, for the done-chat watch
  image(key: string, id: string): Promise<{ type: string; bytes: Buffer }>; // one of that ticket's images, for the page
  read(key: string, save?: SaveImage, whose?: Whose): Promise<ReadTicket>;  // one ticket as text, for the crew
  // Whether a ticket is yours or your listed people's alone (ticketpeople.service.ts). since: asked by
  // a trigger, when it last looked: whoever changed the ticket after that must count too.
  standing(key: string, window?: { since: string | undefined }): Promise<Standing>;
  me(): Promise<Person | null>;                              // your own account there, which always counts; it throws when the tracker won't say
  people(query: string): Promise<Person[]>;                  // people to offer for that list: its own, by its own ids
  person(id: string): Promise<Person | null>;                // one account by the tracker's id for it, as the tracker describes it now; null when it knows none
  tool(): Tool;                        // the crew's own tool for it (read-only)
  writeSettings(): WriteBack;          // what it may write, and when
  saveWriteSettings(input: WriteInput): WriteBack;
  writesAt(event: WriteEvent): boolean; // write-back on, and that moment of it
  // What was written, in a line for you, or null when nothing was tried. It never throws.
  writeBack(event: WriteEvent, key: string | undefined, detail?: WriteDetail): Promise<string | null>;
  fixable(e: unknown): boolean;        // one of its own errors that you can put right yourself
}

// ---------- What both use ----------
// The list under an "Acceptance criteria" heading in a ticket's description (a heading, a bold
// line, or "Acceptance criteria:"), in order: what the work is judged against. None if there's no such list.
const CRITERIA_HEADING = /^(?:#{1,6}\s*)?(?:\*\*)?\s*acceptance\s+criteria\s*:?\s*(?:\*\*)?\s*:?\s*$/i;
const CRITERIA_ITEM = /^\s*(?:[-*•]|\d+[.)]|\[[ xX]\])\s+(.*\S)\s*$/;
export function extractCriteria(text: string): string[] {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => CRITERIA_HEADING.test(l.trim()));
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) continue;
    if (/^#{1,6}\s/.test(line.trim())) break;
    const m = CRITERIA_ITEM.exec(line);
    if (m) { out.push(m[1].replace(/^\[[ xX]\]\s+/, "").trim()); continue; }
    if (/^\s{2,}\S/.test(line) && out.length) { out[out.length - 1] += ` ${line.trim()}`; continue; } // an item carried onto the next line
    break;
  }
  return out.filter(Boolean).slice(0, 25).map((c) => c.slice(0, 500));
}

// A ticket's images, saved in a message's uploads (batch: that message's; none, a new one) under
// the ticket's key. (Imported when it's used: the uploads' module reaches much of the camp.)
export async function uploadSaver(key: string, batch?: unknown): Promise<SaveImage & { batch: string }> {
  const { saveUpload, newBatch } = await attachments();
  const into = typeof batch === "string" && /^[\w-]{6,40}$/.test(batch) ? batch : newBatch(), folder = key.trim().toUpperCase().replace(/[^\w-]/g, "_");
  return Object.assign((name: string, bytes: Buffer) => saveUpload({ name, relPath: `${folder}/${name}`, data: bytes.toString("base64"), batch: into }).path, { batch: into });
}
