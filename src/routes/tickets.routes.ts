// Tickets: the outpost's own, their plans, drafting and attaching them, and ideas for what to do next.

import { emit } from "../services/run/events.service.js";
import { heldPlans } from "../services/run/quartermaster.service.js";
import { attachTicket } from "../services/run/attachments.service.js";
import { loadNotes } from "../stores/notes.store.js";
import { createTicket, createTickets, draftTickets, getTicket, loadTickets, OUTPOST_NOTE, outpostTicketMarkdown, removeTicket, updateTicket } from "../services/projects/tickets.service.js";
import { suggestIdeas } from "../services/projects/ideas.service.js";
import { getProject, GENERAL } from "../services/projects/conversations.service.js";
import { fixableOr, refuse, send } from "../utils/http.js";
import { isTrue, optionalText, sent, text, whole } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

export const ticketsRoutes: Route[] = [
  get("/api/tickets", ({ res }) => send(res, 200, { tickets: loadTickets() })),

  // What a new ticket can start from: the plans approved and waiting to start (Ready to start), each with its conversation.
  get("/api/tickets/plans", ({ res }) => {
    const plans = heldPlans().map((h) => ({ id: h.ask, body: h.plan.trim(), time: h.held, conversation: h.conversation, conversationTitle: h.title, ...(h.project !== GENERAL ? { project: h.project } : {}) }));
    return send(res, 200, { plans });
  }),

  // Outpost tickets (tickets.service.ts). { action: "create", title, criteria, description, status?, labels?, priority?, project?, from?, files? },
  // { action: "createMany", tickets: [...], project?, from? } (drafts you chose to keep, filed together),
  // { action: "update", key, ...fields }, { action: "remove", key }.
  post("/api/tickets", whole, ({ res, body }) => {
    const done = (out: object) => { emit({ type: "changed", what: "tickets" }); return send(res, 200, { ...out, tickets: loadTickets() }); };
    if (body.action === "create") return done({ ok: true, ticket: createTicket(body) });
    if (body.action === "createMany") {
      const list = Array.isArray(body.tickets) ? body.tickets.slice(0, 20) : [];
      if (!list.length) throw refuse(400, "Choose at least one ticket to file.");
      return done({ ok: true, made: createTickets(list.map((t: any) => ({ ...t, project: body.project, from: body.from }))) });
    }
    const key = String(body.key ?? "").trim().toUpperCase();
    if (body.action === "update") {
      const t = updateTicket(key, body);
      if (!t) throw refuse(404, "That ticket isn't there any more.");
      return done({ ok: true, ticket: t });
    }
    if (body.action === "remove") return done({ ok: removeTicket(key) });
    throw refuse(400, "Unknown action");
  }, { fails: fixableOr(500) }),

  // Draft tickets from a note or a plan ({ text, kind: "note" | "plan", title?, project? }): the
  // smallest model splits it into pieces of work. Nothing is filed: the page shows them to choose from.
  post("/api/tickets/draft", { text: text, kind: sent, title: optionalText, one: isTrue, project: text }, async ({ res, body }) => {
    const p = getProject(body.project);
    const drafts = await draftTickets(body.text, { kind: body.kind === "plan" ? "plan" : "note", title: body.title, one: body.one,
      ...(p && p.id !== "general" ? { project: p.id, projectName: p.name } : {}) }).catch((e: any) => { throw refuse(e.fixable ? 400 : 502, e.message); });
    return send(res, 200, { ok: true, drafts });
  }),

  // Attach an Outpost ticket to the message being written ({ key, batch? }), as it stands now.
  post("/api/tickets/attach", { key: text, batch: sent }, ({ res, body }) => {
    const t = getTicket(body.key);
    if (!t) throw refuse(404, "That ticket isn't there any more.");
    const projectName = t.project ? getProject(t.project)?.name : undefined;
    // images: the ticket's own files, which go beside it as attachments (the name is the trackers': theirs are screenshots).
    return send(res, 200, { ...attachTicket(t.key, `${OUTPOST_NOTE}\n\n${outpostTicketMarkdown(t, projectName)}`, body.batch), summary: t.title, ...(t.files?.length ? { images: t.files } : {}) });
  }),

  // Ideas for a project ({ project, replace? }): the camp asks the smallest model what the project's
  // record points at, and what comes back goes into your notes as suggestions (ideas.service.ts).
  post("/api/ideas", { project: text, replace: isTrue }, async ({ res, body }) => {
    const p = getProject(body.project);
    if (!p || p.id === "general") throw refuse(400, "Ideas are suggested for a project: open one first.");
    try {
      const r = await suggestIdeas(p, { replace: body.replace });
      return send(res, 200, { ok: true, added: r.added.length, cleared: r.cleared, notes: loadNotes() });
    } catch (e: any) { throw refuse(502, `Ideas couldn't be suggested: ${e.message}`); }
  }),
];
