// Connectors: Google Calendar (with the address Google sends you back to), Jira, Linear, Figma, Slack and MCP servers
// (with the address a remote one's sign-in sends you back to).

import { w as word } from "../services/crew/words.service.js";
import { attachTicket } from "../services/run/attachments.service.js";
import { CALLBACK_PATH as GCAL_CALLBACK, CalendarError, finishCalendarLink, pickWeekCalendars, redirectFor as calendarRedirect, startCalendarLink, unlinkCalendar, weekCalendarChoices, weekEvents } from "../services/integrations/gcal.service.js";
import { connectJira, disconnectJira, pulledTickets, saveJiraFilter } from "../services/integrations/jira.service.js";
import { StandupConflict, assignStandupTicket, loadStandup, saveStandupSettings, standupAssignable, standupBoards } from "../services/integrations/standup.service.js";
import { checkLinear, connectLinear, disconnectLinear, linearTeams, pulledIssues, saveLinearFilter } from "../services/integrations/linear.service.js";
import { uploadSaver, type TicketTracker } from "../services/integrations/tracker.service.js";
import { TRACKERS, trackerNamed } from "../services/integrations/trackers.service.js";
import { PeopleError, addPerson, peopleOf, removePerson } from "../services/integrations/ticketpeople.service.js";
import { FigmaError, checkFigma, connectFigma, disconnectFigma } from "../services/integrations/figma.service.js";
import { SlackSetupError, saveSlack } from "../services/integrations/slack.service.js";
import { acceptTools as acceptMcpTools, reconnect as reconnectMcp, remoteServers, toolChanges as mcpToolChanges } from "../services/integrations/mcp.service.js";
import { CALLBACK_PATH as MCP_CALLBACK, McpAuthError, finishSignIn as finishMcpSignIn, signOut as signOutMcp, startSignIn as startMcpSignIn } from "../services/integrations/mcpauth.service.js";
import { refuse, send } from "../utils/http.js";
import { sent, text, whole } from "../utils/body.js";
import { jiraCrewWrite, setJiraCrewWrite } from "../services/outposts/settings.service.js";
import { createOnce, keyOf } from "../utils/once.js";
import { PORT, fromHere, onlyHere, redirectFor } from "../services/outposts/here.service.js";
import { get, post, type Route } from "./router.js";

const standupAssignOnce = createOnce();

// What Jira, Google Calendar and Slack's services throw: something you can put right is a 400,
// anything else is the other side's fault (502); Slack's set-up says its own status.
const trackerFault = (t: TicketTracker) => (e: unknown) => (e instanceof PeopleError ? e.status : t.fixable(e) ? 400 : 502);
const jiraFault = trackerFault(trackerNamed("jira")), linearFault = trackerFault(trackerNamed("linear"));
const figmaFault = (e: unknown) => (e instanceof FigmaError && e.fixable ? 400 : 502);
const calendarFault = (e: unknown) => (e instanceof CalendarError && e.fixable ? 400 : 502);
const slackFault = (e: unknown) => (e instanceof SlackSetupError ? e.status : 500);
const mcpFault = (e: unknown) => (e instanceof McpAuthError ? e.status : 502);

// The page a sign-in elsewhere brings the browser back to: what happened, and the way back.
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const cameBack = (title: string, line: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><body style="font:15px system-ui;max-width:32em;margin:15vh auto;padding:0 16px"><h1 style="font-size:20px">${esc(title)}</h1><p>${esc(line)}</p><p><a href="/">Back to the ${esc(word("camp"))}</a></p>`;

// What every tracker's page asks the same way (/api/jira/…, /api/linear/…). What differs (linking
// it, and its filter) is in the list below, by hand.
const ticketRoutes = (t: TicketTracker): Route[] => {
  const at = `/api/${t.id}`, fails = trackerFault(t);
  return [
    // Tickets for the attach menu: the ones your filter pulls in, or a search (?q=).
    get(`${at}/issues`, async ({ res, url }) => send(res, 200, { issues: await t.find(url.searchParams.get("q") ?? "") }), { fails }),
    // One ticket in full (?key=).
    get(`${at}/ticket`, async ({ res, url }) => send(res, 200, await t.detail(url.searchParams.get("key") ?? "")), { fails }),
    // One of a ticket's images (?key=APP-1&id=…), for showing it in the ticket: only an image of that
    // ticket's. Its type is one the tracker's service allows (png, jpg, gif, webp).
    get(`${at}/image`, async ({ res, url }) => {
      const img = await t.image(url.searchParams.get("key") ?? "", url.searchParams.get("id") ?? "");
      res.writeHead(200, { "content-type": img.type, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" });
      return res.end(img.bytes);
    }, { keyInAddress: true, fails }),
    // Attach a ticket to the message being written ({ key, batch? }): saved as a file in this
    // message's uploads, so it's read like any other attachment and stays as it was when attached.
    // Its screenshots come too (images: each saved beside it, for the page to attach as well).
    post(`${at}/attach`, { key: text, batch: sent }, async ({ res, body }) => {
      const save = await uploadSaver(body.key, body.batch);
      const ticket = await t.read(body.key, save);
      return send(res, 200, { ...attachTicket(ticket.key, `${t.note}\n\n${ticket.text}\n`, save.batch), summary: ticket.summary, url: ticket.url, images: ticket.images });
    }, { fails }),
    // Whose tickets count when nobody is watching (ticketpeople.service.ts): the list you keep, your own
    // account there, and people of the tracker's own to add (?q= part of a name). The list comes even
    // when the tracker can't be asked for the other two.
    get(`${at}/people`, async ({ res, url }) => {
      // ?id=: one account as the tracker describes it now (its name there, its email, whether it's an
      // app or a guest), for checking who's behind a name before they're added. null when it can't say.
      const id = url.searchParams.get("id");
      if (id !== null) return send(res, 200, { person: await t.person(id).catch(() => null) });
      const [me, found] = await Promise.all([t.me().catch(() => null), t.people(url.searchParams.get("q") ?? "").then((list) => ({ list }), (e: any) => ({ list: [], problem: String(e?.message ?? e).slice(0, 300) }))]);
      return send(res, 200, { people: peopleOf(t.id), me, found: found.list, ...("problem" in found ? { problem: found.problem } : {}) });
    }, { fails }),
    // Add someone ({ add: { id, name } }: on this machine only, since it lets what they write start
    // work by itself) or take someone off ({ remove: id }: from anywhere).
    post(`${at}/people`, { add: sent, remove: sent }, ({ req, res, body }) =>
      send(res, 200, { people: body.add ? addPerson(t.id, body.add, { here: fromHere(req) }) : removePerson(t.id, body.remove) }), { fails }),
    // What the camp may write to it ({ on, startStatus, reviewStatus, prStatus, doneStatus }): nothing unless on.
    post(`${at}/write`, whole, ({ res, body }) => send(res, 200, t.saveWriteSettings(body))),
  ];
};

export const connectorsRoutes: Route[] = [
  // Google sends the browser back here after you allow Google Calendar (gcal.service.ts). It can't carry
  // the page's key, so what lets it in is the sign-in's own one-time state, which only a page
  // with the key could have started; and only on this machine, where Google sends it.
  get(GCAL_CALLBACK, async ({ req, res, url }) => {
    if (!fromHere(req)) return send(res, 403, `Google Calendar is linked from a browser on the ${word("camp")}'s own machine.`, "text/plain; charset=utf-8");
    let title = "Google Calendar is linked", line = "You can close this tab and go back to Settings → Connectors.";
    try { const st = await finishCalendarLink(url.searchParams); if (st.email) line = `Linked as ${st.email}. ${line}`; }
    catch (e: any) { title = "Google Calendar wasn't linked"; line = e instanceof CalendarError ? e.message : "Something went wrong talking to Google."; }
    return send(res, 200, cameBack(title, line), "text/html; charset=utf-8");
  }, { public: true }),

  // A remote MCP server's authorization server sends the browser back here after you sign in
  // (mcpauth.service.ts). Let in the same way as Google's: by the sign-in's own one-time state,
  // and only on this machine. Signed in, the server is connected again, which tells the page.
  get(MCP_CALLBACK, async ({ req, res, url }) => {
    if (!fromHere(req)) return send(res, 403, `An MCP server is signed in to from a browser on the ${word("camp")}'s own machine.`, "text/plain; charset=utf-8");
    let title = "Signed in", line = "You can close this tab and go back to Settings → Connectors.";
    try {
      const { name } = await finishMcpSignIn(url.searchParams);
      title = `Signed in to ${name}`;
      const st = await reconnectMcp(name);
      if (st && st.state !== "connected") line = `It didn't connect, though: ${st.error ?? "see its card in Settings → Connectors"}`;
    } catch (e: any) { title = "Not signed in"; line = e instanceof McpAuthError ? e.message : "Something went wrong finishing the sign-in."; }
    return send(res, 200, cameBack(title, line), "text/html; charset=utf-8");
  }, { public: true }),

  // Your Google Calendar's week, for Home (?from= the week's first day, as the page counts it).
  get("/api/gcal/week", async ({ res, url }) => send(res, 200, await weekEvents({ from: url.searchParams.get("from") ?? undefined })), { fails: calendarFault }),

  // Which calendars the week shows, and the others you could tick (names only, never a token).
  get("/api/gcal/calendars", async ({ res }) => send(res, 200, await weekCalendarChoices()), { fails: calendarFault }),

  // The Jira page: the tickets your filter pulls in (?jql= tries another filter without keeping it).
  get("/api/jira/tickets", async ({ res, url }) => send(res, 200, await pulledTickets(url.searchParams.get("jql") ?? undefined)), { fails: jiraFault }),

  // Your own git actions on an expedition's worktree. Nothing here is ever triggered by an agent.
  // Your Jira account: link it ({ siteUrl, email, apiToken }: checked with Jira first), or unlink it ({ disconnect: true }).
  post("/api/jira", whole, async ({ res, body }) => send(res, 200, body.disconnect ? disconnectJira() : await connectJira(body)), { fails: jiraFault }),

  // Slack (slack.service.ts): { appToken?, botToken?, users?, channel?, project?, on? }, or { disconnect: true }.
  // Turning it on, a new token or someone new on the list: only from this machine.
  post("/api/slack", whole, ({ req, res, body }) => send(res, 200, saveSlack(body, { here: fromHere(req) })), { fails: slackFault }),

  // Your Google Calendar: start linking it ({ clientId, clientSecret, write, origin }: gives back
  // Google's sign-in address, which comes back to GET /oauth/google), or unlink it ({ disconnect: true }).
  post("/api/gcal", whole, async ({ req, res, body }) => {
    if (body.disconnect) return send(res, 200, await unlinkCalendar());
    if (!fromHere(req)) throw refuse(400, `Google sends you back to the ${word("camp")}'s own machine after you sign in, so link Google Calendar from a browser there.`);
    return send(res, 200, startCalendarLink(body, calendarRedirect(body.origin, PORT)));
  }, { fails: calendarFault }),

  // Pick the calendars Home's week shows ({ ids }, or { ids: null } to follow Google Calendar's ticks again).
  post("/api/gcal/calendars", { ids: sent }, async ({ res, body }) => send(res, 200, await pickWeekCalendars(body.ids)), { fails: calendarFault }),

  // Whether the crew may write to Jira, each write on a card you approve ({ on }): jirawrite.tool.ts.
  // Turned on from this machine only; off from anywhere.
  post("/api/jira/crew-write", { on: sent }, ({ req, res, body }) => {
    if (body.on === true && !jiraCrewWrite() && !fromHere(req)) throw refuse(403, onlyHere(`Writing to Jira is turned on for the ${word("crew")}`, "From here you can turn it off."));
    return send(res, 200, { on: setJiraCrewWrite(body.on) });
  }),
  // Which tickets are pulled in ({ jql }; empty goes back to "assigned to me, not done"). Jira runs it first: a filter it rejects isn't kept.
  post("/api/jira/filter", { jql: sent }, async ({ res, body }) => send(res, 200, await saveJiraFilter(body.jql)), { fails: jiraFault }),

  // Standup (standup.service.ts): active sprint of the chosen board, boards to pick from,
  // saved route settings ({ boardId?, people?, hidden? }), assignable people in the board's project,
  // and assigning a ticket in the active sprint ({ key, to }) with idempotency key deduplication.
  get("/api/jira/standup", async ({ res }) => send(res, 200, await loadStandup()), { fails: jiraFault }),
  get("/api/jira/boards", async ({ res, url }) => send(res, 200, { boards: await standupBoards(url.searchParams.get("q") ?? undefined) }), { fails: jiraFault }),
  post("/api/jira/standup/settings", whole, ({ res, body }) => send(res, 200, saveStandupSettings(body)), { fails: jiraFault }),
  get("/api/jira/standup/people", async ({ res, url }) => send(res, 200, { people: await standupAssignable(url.searchParams.get("q") ?? "") }), { fails: jiraFault }),
  // An Undo also sends { expected }: who must have the ticket now. When someone else does, it's a
  // 409 with { error, current, ticket } and nothing written.
  post("/api/jira/standup/assign", { key: sent, to: sent, expected: sent }, async ({ req, res, body }) => {
    const answer = await standupAssignOnce.run(
      keyOf(req.headers["x-idempotency-key"]),
      "standup-assign",
      async () => {
        try {
          return { status: 200, body: await assignStandupTicket(body.key, body.to, body.expected) };
        } catch (e) {
          if (e instanceof StandupConflict) return { status: 409, body: e.answer };
          throw e;
        }
      },
    );
    return send(res, answer.status, answer.body);
  }, { fails: jiraFault, ownKey: true }),

  // Linear (linear.service.ts), the same way as Jira. Your key: link it ({ apiKey }: checked with
  // Linear first), check it still works ({ check: true }), or unlink it ({ disconnect: true }).
  post("/api/linear", whole, async ({ res, body }) => send(res, 200, body.disconnect ? disconnectLinear() : body.check ? await checkLinear() : await connectLinear(body)), { fails: linearFault }),
  // What the filter pulls in, and the teams (for the filter).
  get("/api/linear/tickets", async ({ res }) => send(res, 200, await pulledIssues()), { fails: linearFault }),
  get("/api/linear/teams", async ({ res }) => send(res, 200, { teams: await linearTeams() }), { fails: linearFault }),
  // Which issues are pulled in ({ team, state, assignee, label }). Linear runs it first: a filter it rejects isn't kept.
  post("/api/linear/filter", whole, async ({ res, body }) => send(res, 200, await saveLinearFilter(body)), { fails: linearFault }),
  // The rest of what a tracker's page asks, the same for each.
  ...TRACKERS.flatMap(ticketRoutes),

  // Figma (figma.service.ts): link a personal access token ({ token }: checked with Figma first),
  // check it still works ({ check: true }), or unlink it ({ disconnect: true }). The crew reads
  // designs with its own tools; nothing here reads a file.
  post("/api/figma", whole, async ({ res, body }) => send(res, 200, body.disconnect ? disconnectFigma() : body.check ? await checkFigma() : await connectFigma(body)), { fails: figmaFault }),

  // An MCP server (camp/mcp.json, mcp.service.ts) started again ({ name }): after you change its
  // entry, or when it's stuck. Gives back its status, connected or with the error.
  post("/api/mcp/reconnect", { name: text }, async ({ res, body }) => {
    const st = await reconnectMcp(body.name);
    if (!st) throw refuse(404, `There's no MCP server called "${body.name}" in camp/mcp.json.`);
    return send(res, 200, st);
  }),

  // The remote MCP servers the crew is given (name, host, whether its entry lets every confidential
  // project use it), for a project's settings, where each has a switch. Read from camp/mcp.json
  // alone: asking connects to nothing.
  get("/api/mcp/remote", ({ res }) => send(res, 200, { servers: remoteServers() })),

  // What changed in an MCP server's held tools (?name=): each as it was when you accepted it and as
  // it is now, for the look before you accept. The server's own text, which the page shows as text.
  get("/api/mcp/changes", async ({ res, url }) => {
    const name = url.searchParams.get("name") ?? "";
    const changes = await mcpToolChanges(name);
    if (!changes) throw refuse(404, `There's no MCP server called "${name.slice(0, 80)}" in camp/mcp.json.`);
    return send(res, 200, { name, changes });
  }),

  // Some of an MCP server's changed tools, accepted ({ name, tools: [{ name, hash }] }, each with the
  // hash you were shown): as they are now, they're what's kept (mcppins.service.ts), and the crew is
  // offered them; one that changed again since stays held. Gives back its status. Only on this
  // machine: what a tool says, and whether it asks before each call, is what the crew acts on, so a
  // key that has left the machine can't widen it.
  post("/api/mcp/accept", { name: text, tools: sent }, async ({ req, res, body }) => {
    if (!fromHere(req)) throw refuse(403, onlyHere("A connector's changed tools are accepted", "From here you can see what changed."));
    const picks = Array.isArray(body.tools) ? body.tools.filter((t): t is { name: string; hash: string } => typeof t?.name === "string" && typeof t?.hash === "string") : [];
    if (!picks.length || picks.length !== (body.tools as unknown[]).length) throw refuse(400, "Say which tools to accept: { name, hash } for each, as GET /api/mcp/changes gave them.");
    const st = await acceptMcpTools(body.name, picks);
    if (!st) throw refuse(404, `There's no MCP server called "${body.name}" in camp/mcp.json.`);
    return send(res, 200, st);
  }),

  // Sign in to a remote MCP server that uses OAuth ({ name, origin }): gives back the address of
  // its sign-in page for the page to open, which comes back to GET /oauth/mcp. Only from this
  // machine, where that address leads.
  post("/api/mcp/signin", { name: text, origin: sent }, async ({ req, res, body }) => {
    if (!fromHere(req)) throw refuse(400, `The server sends you back to the ${word("camp")}'s own machine after you sign in, so sign in from a browser there.`);
    return send(res, 200, await startMcpSignIn(body.name, redirectFor(body.origin, MCP_CALLBACK)));
  }, { fails: mcpFault }),

  // Sign out of one ({ name }): its tokens are revoked where the server can, and deleted here.
  // Gives back its status, which now asks for a sign-in.
  post("/api/mcp/signout", { name: text }, async ({ res, body }) => {
    await signOutMcp(body.name);
    const st = await reconnectMcp(body.name);
    if (!st) throw refuse(404, `There's no MCP server called "${body.name}" in camp/mcp.json.`);
    return send(res, 200, st);
  }, { fails: mcpFault }),
];
