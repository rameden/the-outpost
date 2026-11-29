// The terminal pane: a shell on the outpost's own machine, so every route here is for that machine only.
// Your own shell sessions (term.service.ts). No agent has a tool that reaches these.
// And no other machine does: a shell on this one isn't handed out over the network (access.service.ts).

import { setTermActions } from "../services/outposts/settings.service.js";
import { listTerminals, openTerminal, streamTerminal, writeTerminal, resizeTerminal, closeTerminal, lockTerminal } from "../services/outposts/term.service.js";
import { send } from "../utils/http.js";
import { get, post, guard, type Route } from "./router.js";

export const terminalRoutes: Route[] = [
  get("/api/term", ({ res }) => send(res, 200, { terminals: listTerminals() }), { localOnly: true }),

  get("/api/term/stream", ({ req, res, url }) => {
    if (!streamTerminal(String(url.searchParams.get("id") ?? ""), res, (fn) => req.on("close", fn))) return send(res, 404, { error: "No such terminal" });
    return;
  }, { keyInAddress: true, localOnly: true }),

  post("/api/term/open", ({ res, body }) => {
    // { folder, sub, title, action, type }: a quick action's new terminal (see openTerminal).
    const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    try { return send(res, 200, openTerminal({ project: str(body.project), cols: body.cols, rows: body.rows, folder: str(body.folder), sub: str(body.sub), title: str(body.title), action: str(body.action), type: str(body.type), locked: body.locked === true })); }
    catch (e: any) { return send(res, 400, { error: e.message }); }
  }, { localOnly: true }),

  // The terminal's quick actions ({ actions: [...] }, at most five): your own commands, kept in camp/settings.json.
  post("/api/term/actions", ({ res, body }) => {
    try { return send(res, 200, { ok: true, termActions: setTermActions(body.actions) }); }
    catch (e: any) { return send(res, 400, { error: e.message }); }
  }, { localOnly: true }),

  post("/api/term/lock", ({ res, body }) => {
    const t = lockTerminal(String(body.id), body.on === true); return send(res, t ? 200 : 404, t ?? { error: "That terminal has closed." });
  }, { localOnly: true }),

  post("/api/term/input", ({ res, body }) => send(res, writeTerminal(String(body.id), body.data) ? 200 : 404, { ok: true }), { localOnly: true }),
  post("/api/term/resize", ({ res, body }) => send(res, resizeTerminal(String(body.id), body.cols, body.rows) ? 200 : 404, { ok: true }), { localOnly: true }),
  post("/api/term/close", ({ res, body }) => send(res, closeTerminal(String(body.id)) ? 200 : 404, { ok: true }), { localOnly: true }),
  // Whatever else is asked of the terminal, by any method, is refused from another machine before it is not found.
  guard("/api/term"),
  guard("/api/term/", { match: "prefix" }),
];
