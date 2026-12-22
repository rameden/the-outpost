// Whose tickets count when nobody is watching. GitHub says how each author stands to a repository
// (isReviewer in github.service.ts); Jira and Linear say no such thing, so the rule here is a list
// you keep, per tracker: the people whose tickets and comments may start work by themselves and be
// handed to a run nobody reads first. Your own account always counts. With nobody listed, only
// yours do.
//
// A person is the tracker's own id for them (Jira's accountId, Linear's user id), which they can't
// change, kept with the name they had when you added them. Someone a tracker doesn't name (an
// integration, a deleted account, a field it left out) never counts.
//
// The rule, for one ticket (standing):
//  - the person who created it counts (not its reporter, which anyone who can edit it can change);
//  - everyone who has edited its title or description counts, since after an edit the words are
//    partly theirs and nothing says which. An edit by one of your people after an outsider's
//    doesn't put that right: the outsider's words may still be in it;
//  - for a trigger, which starts work when a ticket comes to match its filter: everyone who changed
//    the ticket since the trigger last looked counts too (one of those changes made it match), and
//    there is such a change, or the ticket was made since then. A ticket that came to match with no
//    change on record (a filter that goes by the date, a sprint that started) has nobody to answer
//    for it, and doesn't start;
//  - and all of that could be read: a history too long to read to its end is taken for an outsider's.
// A ticket that doesn't stand is left alone by triggers, and a run nobody is watching is shown its
// key and nothing anyone wrote in it. Of one that stands, such a run is given what your people
// wrote: the title and description, their comments, the files they attached. Everyone else's
// comments and files are counted and left out.
//
// (This file imports neither tracker's service, so both can import it.)

import { setTicketPeople, ticketPeople, TICKET_PEOPLE_MAX, type TicketPerson } from "../outposts/settings.service.js";
import type { TrackerId } from "./tracker.service.js";

// (email, kind: what the tracker said of the account when you added it, shown beside the name,
// which is the account's own to choose. kind: "app" for an integration or automation, "customer"
// or "guest" for someone from outside the organisation; none for an ordinary member.)
export type Person = TicketPerson;
// Who a tracker says did something: its id for them and their name, either of which it may leave out.
export type By = { id?: string | null; name?: string | null } | null | undefined;
// Whether someone is you or on your list.
export type Counts = (who: By) => boolean;

const TRACKER = { jira: "Jira", linear: "Linear" } as const;
export const peopleOf = (tracker: TrackerId): Person[] => ticketPeople(tracker);
// me: your own id in that tracker; with none known, nobody is taken for you.
export function countsFor(tracker: TrackerId, me: string | null | undefined): Counts {
  const ids = new Set(peopleOf(tracker).map((p) => p.id));
  return (who) => !!who?.id && ((!!me && who.id === me) || ids.has(who.id));
}
// A name for the page and the feed, where you read it: never put in front of the crew, since
// whoever it names chose it.
export const nameOf = (who: By, tracker: TrackerId): string =>
  (who?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || `someone ${TRACKER[tracker]} doesn't name`;

// ---------- Keeping the list ----------
export class PeopleError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
// Adding someone lets what they write start work by itself, so it's done on the outpost's own
// machine, as opening Slack to someone is (here). Taking someone off is done from anywhere.
export function addPerson(tracker: TrackerId, person: unknown, opts: { here: boolean }): Person[] {
  if (!opts.here) throw new PeopleError("Someone is added to the people whose tickets count only on the outpost's own machine: open Settings in a browser there. From here you can take people off the list.", 403);
  const id = String((person as { id?: unknown })?.id ?? "").trim(), name = String((person as { name?: unknown })?.name ?? "").trim();
  if (!id || id.length > 128 || /\s/.test(id)) throw new PeopleError(`Pick someone ${TRACKER[tracker]} lists: a person is added by ${TRACKER[tracker]}'s own id for them.`);
  const list = peopleOf(tracker);
  if (list.some((p) => p.id === id)) return list;
  if (list.length >= TICKET_PEOPLE_MAX) throw new PeopleError(`At most ${TICKET_PEOPLE_MAX} people.`);
  const { email, kind } = (person ?? {}) as { email?: unknown; kind?: unknown };
  return setTicketPeople(tracker, [...list, { id, name: name || id, email, kind }]);
}
export const removePerson = (tracker: TrackerId, id: unknown): Person[] =>
  setTicketPeople(tracker, peopleOf(tracker).filter((p) => p.id !== String(id ?? "").trim()));

// ---------- One ticket's past ----------
// What a tracker has on record of who made a ticket what it is. changes: every change to it, each
// with who made it and when; words: it changed the title or the description; labels: it changed the
// labels; what: the change in a word or two ("status", "assignee"), for telling you and for nothing
// else: it's a tracker's display names, cut short, so nothing is ever decided from it. A change the
// tracker doesn't say the field of is taken for one to the words and the labels both.
// whole: the record was read to its end.
export type Change = { by: By; at?: string | null; words: boolean; labels: boolean; what: string };
export type TicketPast = { creator: By; created?: string | null; changes: Change[]; whole: boolean };

export type Standing =
  | { counts: true }
  // creator: someone who doesn't count made it. editor: one edited its title or description.
  // changer: one changed it as it came to match a trigger's filter. nobody: it came to match and
  // nothing says who made it. unread: its history couldn't be read to the end.
  | { counts: false; why: "creator" | "editor" | "changer" | "nobody" | "unread"; who?: string; whoId?: string; what?: string };

const WINDOW_MARGIN_MS = 5 * 60_000; // the tracker's clock and this machine's needn't agree: a look's worth of leeway, which only ever asks more people to count
const at = (iso: string | null | undefined) => Date.parse(iso ?? "");
// since: for a trigger, when it last looked and the ticket wasn't yet there to start (see above).
export function standing(tracker: TrackerId, past: TicketPast, counts: Counts, window?: { since: string | undefined }): Standing {
  const no = (why: "creator" | "editor" | "changer", by: By, what?: string): Standing =>
    ({ counts: false, why, who: nameOf(by, tracker), ...(by?.id ? { whoId: by.id } : {}), ...(what ? { what } : {}) });
  if (!counts(past.creator)) return no("creator", past.creator);
  if (!past.whole) return { counts: false, why: "unread" };
  const edit = past.changes.find((c) => c.words && !counts(c.by));
  if (edit) return no("editor", edit.by);
  if (!window) return { counts: true };
  // A time that can't be read is taken as inside the window, and a ticket whose making can't be dated as made before it.
  const from = at(window.since) - WINDOW_MARGIN_MS;
  const lately = past.changes.filter((c) => !(at(c.at) < from));
  const stranger = lately.find((c) => !counts(c.by));
  if (stranger) return no("changer", stranger.by, stranger.what);
  if (!lately.length && !(at(past.created) >= from)) return { counts: false, why: "nobody" };
  return { counts: true };
}

// Whether the labels on a ticket are your people's: nobody else has changed them.
export const labelsTheirs = (past: TicketPast, counts: Counts): boolean => !past.changes.some((c) => c.labels && !counts(c.by));

// Why a ticket was left alone, for you: after "… left APP-1 alone: ".
export function whyWords(s: Standing & { counts: false }, tracker: TrackerId): string {
  if (s.why === "creator") return `${s.who} created it`;
  if (s.why === "editor") return `${s.who} edited its title or description`;
  if (s.why === "changer") return `${s.who} changed it${s.what ? ` (${s.what})` : ""} as it came to match`;
  if (s.why === "nobody") return `it came to match with no change on record, so ${TRACKER[tracker]} doesn't say who made it match`;
  return "its history is too long to read to the end";
}
// The same for the crew, in a run nobody is watching: no name, since the name is the outsider's own words too.
export const NOBODY_WATCHING = "nobody is watching this run, so it works only from what the user and the people they've listed for this tracker wrote";
export function notShown(key: string, s: Standing & { counts: false }): string {
  const why = s.why === "creator" ? "it was created by someone who isn't one of those people"
    : s.why === "editor" ? "its title or description was edited by someone who isn't one of those people"
    : s.why === "unread" ? "its history is too long to tell who wrote what"
    : "it was last changed by someone who isn't one of those people";
  return `Not shown: ${NOBODY_WATCHING}, and ${key} isn't theirs alone (${why}). Say so in your report; the user can bring it to you when they're at the page.`;
}
// Put after a name in a ticket you brought to the crew yourself, where everyone's words are in it.
export const NOT_LISTED = " (not one of the people whose tickets the user has said count)";
