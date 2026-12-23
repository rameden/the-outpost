// The terminal pane: a shell on the outpost's own machine, so every route here is for that machine only.
// Your own shell sessions (term.service.ts). No agent has a tool that reaches these.
// And no other machine does: a shell on this one isn't handed out over the network (access.service.ts).

import { setTermActions } from "../services/outposts/settings.service.js";
import { listTerminals, openTerminal, streamTerminal, writeTerminal, resizeTerminal, closeTerminal, lockTerminal, type ShellAccount } from "../services/outposts/term.service.js";
import { githubShellEnv } from "../services/integrations/github.service.js";
import { describeLeft, dismissLeft, forgottenProc, getProc, listProcs, readOutput, stopProc, stillLeft } from "../services/run/procs.service.js";
import { refuse, send } from "../utils/http.js";
import { isTrue, sent } from "../utils/body.js";
import { get, post, guard, type Route } from "./router.js";

// A word, or nothing: a string that says something.
const word = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export const terminalRoutes: Route[] = [
  get("/api/term", ({ res }) => send(res, 200, { terminals: listTerminals() }), { localOnly: true }),

  get("/api/term/stream", ({ req, res, url }) => {
    if (!streamTerminal(String(url.searchParams.get("id") ?? ""), res, (fn) => req.on("close", fn))) throw refuse(404, "No such terminal");
  }, { keyInAddress: true, localOnly: true }),

  post("/api/term/open", { project: word, cols: sent, rows: sent, folder: word, sub: word, title: word, action: word, type: word, locked: isTrue }, async ({ res, body }) => {
    // { folder, sub, title, action, type }: a quick action's new terminal (see openTerminal).
    // The shell works as this outpost's GitHub account, like its pushes and pull requests.
    let account: ShellAccount;
    try { account = await githubShellEnv(); }
    catch (e: any) { account = { notice: `${e?.code === "ENOENT" ? "gh isn't installed" : e?.message ?? "gh couldn't be asked for this outpost's GitHub account"}. This terminal uses gh's active account.` }; }
    return send(res, 200, openTerminal(body, account));
  }, { localOnly: true, fails: 400 }),

  // The terminal's quick actions ({ actions: [...] }, at most five): your own commands, kept in camp/settings.json.
  post("/api/term/actions", { actions: sent }, ({ res, body }) => send(res, 200, { ok: true, termActions: setTermActions(body.actions) }), { localOnly: true, fails: 400 }),

  post("/api/term/lock", { id: sent, on: isTrue }, ({ res, body }) => {
    const t = lockTerminal(String(body.id), body.on);
    if (!t) throw refuse(404, "That terminal has closed.");
    return send(res, 200, t);
  }, { localOnly: true }),

  post("/api/term/input", { id: sent, data: sent }, ({ res, body }) => send(res, writeTerminal(String(body.id), body.data) ? 200 : 404, { ok: true }), { localOnly: true }),
  post("/api/term/resize", { id: sent, cols: sent, rows: sent }, ({ res, body }) => send(res, resizeTerminal(String(body.id), body.cols, body.rows) ? 200 : 404, { ok: true }), { localOnly: true }),
  post("/api/term/close", { id: sent }, ({ res, body }) => send(res, closeTerminal(String(body.id)) ? 200 : 404, { ok: true }), { localOnly: true }),

  // The crew's background processes (procs.service.ts), for the Terminal pane's "Crew processes" tabs
  // and the feed's chips: what's there, what one printed (all that's kept of it), and stopping one.
  // Read-only otherwise: nothing here types into one. left: what an outpost that went down left
  // that isn't known to have gone, for you to see to, and to take off the list once you have.
  get("/api/term/procs", ({ res }) => send(res, 200, { procs: listProcs(), left: stillLeft().map((k) => ({ id: k.id, command: k.command, agent: k.owner.agent, note: describeLeft(k) })) }), { localOnly: true }),
  // from: only what's kept from that offset on (the page's tab asks for what's new since what it
  // has); the answer's start says where its text begins, total where it ends.
  get("/api/term/procs/output", ({ res, url }) => {
    const id = String(url.searchParams.get("id") ?? "");
    const from = Number(url.searchParams.get("from"));
    const out = readOutput(id, "page", url.searchParams.has("from") && Number.isFinite(from) ? { from } : { since: "all" });
    const old = out ? undefined : forgottenProc(id);
    if (old) throw refuse(410, `That process has ended and its output is no longer kept here; all of it is in ${old.log}.`);
    if (!out) throw refuse(404, "That process has gone: the outpost restarted since it ran.");
    return send(res, 200, { proc: getProc(id), ...out });
  }, { localOnly: true }),
  post("/api/term/procs/stop", { id: sent }, async ({ res, body }) => {
    const p = await stopProc(String(body.id), "stopped by you");
    if (!p && forgottenProc(String(body.id))) throw refuse(410, "That process has already ended.");
    if (!p) throw refuse(404, "That process has gone: the outpost restarted since it ran.");
    return send(res, 200, { proc: p });
  }, { localOnly: true }),
  post("/api/term/procs/seen", { id: sent }, ({ res, body }) => {
    if (!dismissLeft(String(body.id))) throw refuse(404, "That process isn't on the list any more.");
    return send(res, 200, { ok: true });
  }, { localOnly: true }),
  // Whatever else is asked of the terminal, by any method, is refused from another machine before it is not found.
  guard("/api/term"),
  guard("/api/term/", { match: "prefix" }),
];
