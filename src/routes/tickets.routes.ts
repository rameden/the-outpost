// Tickets: the outpost's own, their plans, drafting and attaching them, and ideas for what to do next.

import { emit } from "../services/run/events.service.js";
import { heldPlans } from "../services/run/quartermaster.service.js";
import { attachTicket } from "../services/run/attachments.service.js";
import { loadNotes } from "../stores/notes.store.js";
import { createTicket, createTickets, draftTickets, getTicket, loadTickets, MAE_NOTE, maeTicketMarkdown, removeTicket, updateTicket } from "../services/projects/tickets.service.js";
import { suggestIdeas } from "../services/projects/ideas.service.js";
import { getProject, GENERAL } from "../services/projects/conversations.service.js";
import { send } from "../utils/http.js";
import { get, post, type Route } from "./router.js";

export const ticketsRoutes: Route[] = [
  get("/api/tickets", ({ res }) => send(res, 200, { tickets: loadTickets() })),

  // What a new ticket can start from: the plans approved and waiting to start (Ready to start), each with its conversation.
  get("/api/tickets/plans", ({ res }) => {
    const plans = heldPlans().map((h) => ({ id: h.ask, body: h.plan.trim(), time: h.held, conversation: h.conversation, conversationTitle: h.title, ...(h.project !== GENERAL ? { project: h.project } : {}) }));
    return send(res, 200, { plans });
  }),

  // Outpost tickets (tickets.service.ts). { action: "create", title, criteria, description, status?, labels?, priority?, project?, from? },
  // { action: "createMany", tickets: [...], project?, from? } (drafts you chose to keep, filed together),
  // { action: "update", key, ...fields }, { action: "remove", key }.
  post("/api/tickets", ({ res, body }) => {
    try {
      const done = (status: number, out: object) => { emit({ type: "changed", what: "tickets" }); return send(res, status, { ...out, tickets: loadTickets() }); };
      if (body.action === "create") return done(200, { ok: true, ticket: createTicket(body) });
      if (body.action === "createMany") {
        const list = Array.isArray(body.tickets) ? body.tickets.slice(0, 20) : [];
        if (!list.length) return send(res, 400, { error: "Choose at least one ticket to file." });
        return done(200, { ok: true, made: createTickets(list.map((t: any) => ({ ...t, project: body.project, from: body.from }))) });
      }
      const key = String(body.key ?? "").trim().toUpperCase();
      if (body.action === "update") {
        const t = updateTicket(key, body);
        return t ? done(200, { ok: true, ticket: t }) : send(res, 404, { error: "That ticket isn't there any more." });
      }
      if (body.action === "remove") return done(200, { ok: removeTicket(key) });
      return send(res, 400, { error: "Unknown action" });
    } catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
  }),

  // Draft tickets from a note or a plan ({ text, kind: "note" | "plan", title?, project? }): the
  // smallest model splits it into pieces of work. Nothing is filed: the page shows them to choose from.
  post("/api/tickets/draft", async ({ res, body }) => {
    const p = getProject(String(body.project ?? ""));
    try {
      const drafts = await draftTickets(String(body.text ?? ""), { kind: body.kind === "plan" ? "plan" : "note", title: typeof body.title === "string" ? body.title : undefined, one: body.one === true,
        ...(p && p.id !== "general" ? { project: p.id, projectName: p.name } : {}) });
      return send(res, 200, { ok: true, drafts });
    } catch (e: any) { return send(res, e.fixable ? 400 : 502, { error: e.message }); }
  }),

  // Attach an Outpost ticket to the message being written ({ key, batch? }), as it stands now.
  post("/api/tickets/attach", ({ res, body }) => {
    const t = getTicket(String(body.key ?? ""));
    if (!t) return send(res, 404, { error: "That ticket isn't there any more." });
    const projectName = t.project ? getProject(t.project)?.name : undefined;
    return send(res, 200, { ...attachTicket(t.key, `${MAE_NOTE}\n\n${maeTicketMarkdown(t, projectName)}`, body.batch), summary: t.title });
  }),

  // Ideas for a project ({ project, replace? }): the camp asks the smallest model what the project's
  // record points at, and what comes back goes into your notes as suggestions (ideas.service.ts).
  post("/api/ideas", async ({ res, body }) => {
    const p = getProject(String(body.project ?? ""));
    if (!p || p.id === "general") return send(res, 400, { error: "Ideas are suggested for a project: open one first." });
    try {
      const r = await suggestIdeas(p, { replace: body.replace === true });
      return send(res, 200, { ok: true, added: r.added.length, cleared: r.cleared, notes: loadNotes() });
    } catch (e: any) { return send(res, 502, { error: `Ideas couldn't be suggested: ${e.message}` }); }
  }),
];
