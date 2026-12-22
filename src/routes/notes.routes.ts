// Notes: what you jot down on the page, and a note turned into a ticket.

import { emit } from "../services/run/events.service.js";
import { runDirect } from "../services/run/quartermaster.service.js";
import { loadNotes, saveNote, removeNote, patchNote } from "../stores/notes.store.js";
import { noteName, parseTicket, ticketRequest } from "../services/projects/ticket.service.js";
import { passIdea } from "../services/projects/ideas.service.js";
import { renameConversation, fileConversation, getProject } from "../services/projects/conversations.service.js";
import { enqueue, ledBy, queuedWork } from "../services/run/queue.service.js";
import { fixableOr, refuse, send } from "../utils/http.js";
import { sent, text, whole } from "../utils/body.js";
import { drive } from "../services/outposts/settings.service.js";
import { get, post, type Route } from "./router.js";

export const notesRoutes: Route[] = [
  // Your notes (notes.store.ts): all of them. The Notes panel asks when it opens, and when you come back to the window.
  // nightShift: whether the night shift is on, the one that unchecks the checklists you've asked it to.
  get("/api/notes", ({ res }) => send(res, 200, { notes: loadNotes(), nightShift: drive().night === true })),

  // Keep a note ({ action: "save", id, title, text, from?, nightly? }: new, or a change to one that's there), delete one ({ action: "remove", id }),
  // or say a suggestion of the camp's is yours to keep ({ action: "keep", id }).
  post("/api/notes", whole, ({ res, body }) => {
    if (body.action === "save") return send(res, 200, { ok: true, note: saveNote(body) });
    if (body.action === "remove") {
      // A suggestion you never kept: its title is remembered, so it isn't suggested again (ideas.service.ts).
      const going = loadNotes().find((n) => n.id === String(body.id ?? ""));
      if (going) passIdea(going);
      return send(res, 200, { ok: removeNote(String(body.id ?? "")) });
    }
    if (body.action === "keep") {
      const note = patchNote(String(body.id ?? ""), (n) => (n.idea ? { ...n, idea: { ...n.idea, kept: true } } : n));
      if (!note) throw refuse(404, "That note isn't there any more.");
      return send(res, 200, { ok: true, note });
    }
    throw refuse(400, "Unknown action");
  }, { fails: fixableOr(500) }),

  // Write a note up as a ticket ({ id, project? }): the Scout reads the project's code and writes
  // it, as a conversation you can open, and the ticket is kept on the note (ticket.service.ts).
  post("/api/notes/ticket", { id: text, project: sent }, async ({ res, body }) => {
    const note = loadNotes().find((n) => n.id === body.id);
    if (!note) throw refuse(404, "That note isn't there any more.");
    if (!note.title.trim() && !note.text.trim()) throw refuse(400, "Write something in the note first: there's nothing to write up.");
    const found = getProject(String(body.project ?? note.idea?.project ?? ""));
    const p = found && found.id !== "general" ? found : undefined;
    const name = noteName(note);
    const w = enqueue({ label: "@scout", task: `Ticket: ${name}`, model: ledBy("scout", p?.id), run: async (signal, id, steering) => {
      let ticket: ReturnType<typeof parseTicket> = null;
      try {
        const r = await runDirect("scout", ticketRequest(note, p), "direct", undefined, signal, id, undefined, { steering, ...(p ? { project: p.id } : {}), links: [] });
        if (r?.status === "done") ticket = parseTicket(r.text);
        return r;
      } finally {
        // Kept on the note; if its words changed while this was being written, the ticket is already older than it.
        patchNote(note.id, (n) => {
          const { writing: _done, ...rest } = n;
          return ticket ? { ...rest, ticket: { ...ticket, written: new Date().toISOString(), conversation: id, ...(n.title !== note.title || n.text !== note.text ? { stale: true } : {}) } } : rest;
        });
        emit({ type: "changed", what: "notes" });
      }
    } });
    patchNote(note.id, (n) => ({ ...n, writing: { run: w.id, started: new Date().toISOString() } }));
    if (p) fileConversation(w.id, p.id);
    renameConversation(w.id, `Ticket: ${name}`);
    return send(res, 200, { ok: true, id: w.id, thread: w.id, position: queuedWork().indexOf(w) + 1, notes: loadNotes() });
  }),
];
