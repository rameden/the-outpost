// Connectors: Google Calendar (with the address Google sends you back to), Jira, Linear, Figma and Slack.

import { w as word } from "../services/crew/words.service.js";
import { attachTicket } from "../services/run/attachments.service.js";
import { CALLBACK_PATH as GCAL_CALLBACK, CalendarError, finishCalendarLink, pickWeekCalendars, redirectFor, startCalendarLink, unlinkCalendar, weekCalendarChoices, weekEvents } from "../services/integrations/gcal.service.js";
import { connectJira, disconnectJira, findIssues, JIRA_NOTE, JiraError, pulledTickets, readIssue, saveJiraFilter, ticketDetail, ticketImage, saveWriteBack, uploadSaver } from "../services/integrations/jira.service.js";
import { LINEAR_NOTE, LinearError, checkLinear, connectLinear, disconnectLinear, findLinearIssues, linearDetail, linearImage, linearTeams, pulledIssues, readLinearIssue, saveLinearFilter, saveLinearWrite } from "../services/integrations/linear.service.js";
import { FigmaError, checkFigma, connectFigma, disconnectFigma } from "../services/integrations/figma.service.js";
import { SlackSetupError, saveSlack } from "../services/integrations/slack.service.js";
import { refuse, send } from "../utils/http.js";
import { sent, text, whole } from "../utils/body.js";
import { PORT, fromHere } from "../services/outposts/here.service.js";
import { get, post, type Route } from "./router.js";

// What Jira, Google Calendar and Slack's services throw: something you can put right is a 400,
// anything else is the other side's fault (502); Slack's set-up says its own status.
const jiraFault = (e: unknown) => (e instanceof JiraError && e.fixable ? 400 : 502);
const linearFault = (e: unknown) => (e instanceof LinearError && e.fixable ? 400 : 502);
const figmaFault = (e: unknown) => (e instanceof FigmaError && e.fixable ? 400 : 502);
const calendarFault = (e: unknown) => (e instanceof CalendarError && e.fixable ? 400 : 502);
const slackFault = (e: unknown) => (e instanceof SlackSetupError ? e.status : 500);

export const connectorsRoutes: Route[] = [
  // Google sends the browser back here after you allow Google Calendar (gcal.service.ts). It can't carry
  // the page's key, so what lets it in is the sign-in's own one-time state, which only a page
  // with the key could have started; and only on this machine, where Google sends it.
  get(GCAL_CALLBACK, async ({ req, res, url }) => {
    if (!fromHere(req)) return send(res, 403, `Google Calendar is linked from a browser on the ${word("camp")}'s own machine.`, "text/plain; charset=utf-8");
    let title = "Google Calendar is linked", line = "You can close this tab and go back to Settings → Connectors.";
    try { const st = await finishCalendarLink(url.searchParams); if (st.email) line = `Linked as ${st.email}. ${line}`; }
    catch (e: any) { title = "Google Calendar wasn't linked"; line = e instanceof CalendarError ? e.message : "Something went wrong talking to Google."; }
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    return send(res, 200, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><body style="font:15px system-ui;max-width:32em;margin:15vh auto;padding:0 16px"><h1 style="font-size:20px">${esc(title)}</h1><p>${esc(line)}</p><p><a href="/">Back to the ${esc(word("camp"))}</a></p>`, "text/html; charset=utf-8");
  }, { public: true }),

  // Your Google Calendar's week, for Home (?from= the week's first day, as the page counts it).
  get("/api/gcal/week", async ({ res, url }) => send(res, 200, await weekEvents({ from: url.searchParams.get("from") ?? undefined })), { fails: calendarFault }),

  // Which calendars the week shows, and the others you could tick (names only, never a token).
  get("/api/gcal/calendars", async ({ res }) => send(res, 200, await weekCalendarChoices()), { fails: calendarFault }),

  // Jira tickets for the attach menu: the ones you looked at last, or a search (?q=).
  get("/api/jira/issues", async ({ res, url }) => send(res, 200, { issues: await findIssues(url.searchParams.get("q") ?? "") }), { fails: jiraFault }),

  // The Jira page: the tickets your filter pulls in (?jql= tries another filter without keeping it), and one ticket in full (?key=).
  get("/api/jira/tickets", async ({ res, url }) => send(res, 200, await pulledTickets(url.searchParams.get("jql") ?? undefined)), { fails: jiraFault }),
  get("/api/jira/ticket", async ({ res, url }) => send(res, 200, await ticketDetail(url.searchParams.get("key") ?? "")), { fails: jiraFault }),
  // One of a ticket's images (?key=APP-1&id=…), for showing it in the ticket: only an image on that ticket.
  // Its type is the one Jira listed it with (png, jpg, gif, webp), never what the download says.
  get("/api/jira/image", async ({ res, url }) => {
    const img = await ticketImage(url.searchParams.get("key") ?? "", url.searchParams.get("id") ?? "");
    res.writeHead(200, { "content-type": img.type, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" });
    return res.end(img.bytes);
  }, { keyInAddress: true, fails: jiraFault }),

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
    return send(res, 200, startCalendarLink(body, redirectFor(body.origin, PORT)));
  }, { fails: calendarFault }),

  // Pick the calendars Home's week shows ({ ids }, or { ids: null } to follow Google Calendar's ticks again).
  post("/api/gcal/calendars", { ids: sent }, async ({ res, body }) => send(res, 200, await pickWeekCalendars(body.ids)), { fails: calendarFault }),

  // Which tickets are pulled in ({ jql }; empty goes back to "assigned to me, not done"). Jira runs it first: a filter it rejects isn't kept.
  post("/api/jira/filter", { jql: sent }, async ({ res, body }) => send(res, 200, await saveJiraFilter(body.jql)), { fails: jiraFault }),

  // Attach a ticket to the message being written ({ key, batch? }): saved as a file in this
  // message's uploads, so it's read like any other attachment and stays as it was when attached.
  // Its screenshots come too (images: each saved beside it, for the page to attach as well).
  post("/api/jira/attach", { key: text, batch: sent }, async ({ res, body }) => {
    const save = await uploadSaver(body.key, body.batch);
    const t = await readIssue(body.key, save);
    return send(res, 200, { ...attachTicket(t.key, `${JIRA_NOTE}\n\n${t.text}\n`, save.batch), summary: t.summary, url: t.url, images: t.images });
  }, { fails: jiraFault }),

  // What the camp may write to Jira ({ on, startStatus, reviewStatus, prStatus, doneStatus }): nothing unless on.
  post("/api/jira/write", whole, ({ res, body }) => send(res, 200, saveWriteBack(body))),

  // Linear (linear.service.ts), the same way as Jira. Your key: link it ({ apiKey }: checked with
  // Linear first), check it still works ({ check: true }), or unlink it ({ disconnect: true }).
  post("/api/linear", whole, async ({ res, body }) => send(res, 200, body.disconnect ? disconnectLinear() : body.check ? await checkLinear() : await connectLinear(body)), { fails: linearFault }),
  // Issues for a picker (?q=), what the filter pulls in, one issue in full (?key=), and the teams (for the filter).
  get("/api/linear/issues", async ({ res, url }) => send(res, 200, { issues: await findLinearIssues(url.searchParams.get("q") ?? "") }), { fails: linearFault }),
  get("/api/linear/tickets", async ({ res }) => send(res, 200, await pulledIssues()), { fails: linearFault }),
  get("/api/linear/ticket", async ({ res, url }) => send(res, 200, await linearDetail(url.searchParams.get("key") ?? "")), { fails: linearFault }),
  // One of an issue's images (?key=ENG-1&id=…), the way Jira's are: only one in that issue's text, on Linear's own upload address.
  get("/api/linear/image", async ({ res, url }) => {
    const img = await linearImage(url.searchParams.get("key") ?? "", url.searchParams.get("id") ?? "");
    res.writeHead(200, { "content-type": img.type, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" });
    return res.end(img.bytes);
  }, { keyInAddress: true, fails: linearFault }),
  get("/api/linear/teams", async ({ res }) => send(res, 200, { teams: await linearTeams() }), { fails: linearFault }),
  // Which issues are pulled in ({ team, state, assignee, label }). Linear runs it first: a filter it rejects isn't kept.
  post("/api/linear/filter", whole, async ({ res, body }) => send(res, 200, await saveLinearFilter(body)), { fails: linearFault }),
  // Attach an issue to the message being written ({ key, batch? }), with its images, as a Jira ticket is.
  post("/api/linear/attach", { key: text, batch: sent }, async ({ res, body }) => {
    const save = await uploadSaver(body.key, body.batch);
    const t = await readLinearIssue(body.key, save);
    return send(res, 200, { ...attachTicket(t.key, `${LINEAR_NOTE}\n\n${t.text}\n`, save.batch), summary: t.summary, url: t.url, images: t.images });
  }, { fails: linearFault }),
  // What the camp may write to Linear: the same as Jira's, nothing unless on.
  post("/api/linear/write", whole, ({ res, body }) => send(res, 200, saveLinearWrite(body))),

  // Figma (figma.service.ts): link a personal access token ({ token }: checked with Figma first),
  // check it still works ({ check: true }), or unlink it ({ disconnect: true }). The crew reads
  // designs with its own tools; nothing here reads a file.
  post("/api/figma", whole, async ({ res, body }) => send(res, 200, body.disconnect ? disconnectFigma() : body.check ? await checkFigma() : await connectFigma(body)), { fails: figmaFault }),
];
