// Projects and their conversations: a project's page, payoff and chronicle, its links, and the history of what was said.

import { emit } from "../services/run/events.service.js";
import { workspaceStatus } from "../services/projects/repos.service.js";
import { runDirect } from "../services/run/quartermaster.service.js";
import { CAMP_ROOT } from "../tools/tools.tool.js";
import { w as word } from "../services/crew/words.service.js";
import { weekRange } from "../shared/dates.js";
import { threadStats } from "../services/reports/threadstats.service.js";
import { allTurns } from "../stores/threads.store.js";
import { projectPayoff } from "../services/reports/reports.service.js";
import { addLink, cleanCommands, findLink, removeLink, setLinkCommands, setLinkHooks, setLinkLsp, setTrustedHooks } from "../services/projects/links.service.js";
import { cleanHooks, REPO_HOOKS_PATH, repoHooksOf } from "../services/run/hooks.service.js";
import { CLAUDE_SETTINGS_PATH, claudeHooksOf } from "../services/run/claudehooks.service.js";
import { listening, moveChoices, moveOut } from "../services/outposts/handover.service.js";
import { history, webSetting, conversationEvents, conversationPart, addProject, updateProject, renameProject, removeProject, setDefaultProject, orderProjects, renameConversation, moveConversation, removeConversation, markDone, addCategory, renameCategory, removeCategory, fileInCategory, fileConversation, projectOf, getProject, searchConversations, forkConversation, cleanSettings, connectorHosts, GENERAL } from "../services/projects/conversations.service.js";
import { indexBuilding, indexTrouble } from "../services/memory/searchindex.service.js";
import { approvalLevel, budgetUsd, loosensApproval, loosensBudget } from "../services/outposts/settings.service.js";
import { footprintOf, clearFootprint } from "../services/projects/cleanup.service.js";
import { projectPage, setProjectNotes, setProjectBrief, surveyRequest } from "../services/projects/projects.service.js";
import { chroniclePage, chronicleRequest, saveChronicle, weekFacts, weekOf } from "../services/reports/reports.service.js";
import { feedbackFor } from "../services/memory/feedback.service.js";
import { retireProjectRules } from "../services/memory/ruleopt.service.js";
import { recordSignal } from "../stores/signals.store.js";
import { pickFolder } from "../services/projects/picker.service.js";
import { forgetRuns } from "../services/run/livefeed.service.js";
import { busyToMove, enqueue, ledBy, queuedWork, runningWork } from "../services/run/queue.service.js";
import { fixableOr, refuse, send } from "../utils/http.js";
import { studyPullRequests, weeklyStudy } from "../services/projects/prstudy.service.js";
import { flag, optionalText, sent, text, whole } from "../utils/body.js";
import { fromHere, onlyHere } from "../services/outposts/here.service.js";
import { get, post, type Route } from "./router.js";
import { warmLinked } from "../services/code/repomap.service.js";
import { lspOn, lspTryAgain } from "../services/code/lsp.service.js";
import { remoteServers } from "../services/integrations/mcp.service.js";
import { trustedIn } from "../services/run/webaccess.service.js";


// A project archived: its rules go to the rule archive with it, at once (ruleopt.service.ts).
function removeWithRules(id: string): boolean {
  const name = getProject(id)?.name;
  if (!removeProject(id)) return false;
  try { retireProjectRules(id, name); } catch (e) { console.error(`💥 retiring the rules of project ${id}: ${(e as Error)?.message ?? e}`); }
  return true;
}
// A project saved from another machine (here.service.ts): its folders are linked for reading
// only, and its approval level and its budget only go down, the same rule as /api/approvals and
// /api/budget. What a project's runs work at is its own if it set one, else the camp's (approvalNow,
// placeOf), so that's what the new one is measured against; settings sent without fall back to the camp's.
function remoteSaveCheck(body: Record<string, any>, id: string) {
  if (Array.isArray(body.folders) && body.folders.some((f: any) => f?.access === "write")) {
    throw refuse(403, onlyHere("A folder is linked for writing", "From here you can link it for reading."));
  }
  if (body.settings === undefined) return;
  const before = body.action === "project.update" ? getProject(id)?.settings : undefined;
  const after = cleanSettings(body.settings);
  const was = before?.approval;
  const to = after?.approval ?? approvalLevel();
  if (loosensApproval(to, was ?? approvalLevel())) throw refuse(403, onlyHere("A project's approval level is raised", "From here you can lower it."));
  if (loosensBudget(after?.budgetUsd ?? budgetUsd(), before?.budgetUsd ?? budgetUsd())) throw refuse(403, onlyHere("A project's budget is raised or removed", "From here you can lower it."));
  // Web access only gets stricter too: "off" keeps the most out, then "careful", then none. Settings
  // sent without it (or null) drop it, so they count as loosening it.
  if (WEB_RANK[webSetting(after?.web) ?? "none"] < WEB_RANK[webSetting(before?.web) ?? "none"]) throw refuse(403, onlyHere("A project's web access is loosened", "From here you can make it stricter."));
  // Nor is a remote connector switched on in a project that was already confidential: what the
  // crew sends one leaves this machine. (One that had the web on had every connector.)
  const had = trustedIn(before ? id : undefined);
  if (webSetting(before?.web) && Object.entries(after?.connectors ?? {}).some(([n, host]) => had[n] !== host)) throw refuse(403, onlyHere("A connector is switched on in a confidential project", "From here you can switch one off."));
}
// A project's settings as they were sent, with only the connectors that are remote servers in
// camp/mcp.json now, reached where the page said they were when they were switched on: a name left
// over from one that's gone, or that's reached somewhere else since, switches nothing on.
function knownConnectors(settings: unknown): unknown {
  const s = settings as { connectors?: unknown } | null;
  if (!s || typeof s !== "object" || s.connectors === undefined) return settings;
  const hosts = new Map(remoteServers().map((r) => [r.name, r.host]));
  return { ...s, connectors: Object.fromEntries(connectorHosts(s.connectors).filter(([n, host]) => hosts.get(n) === host)) };
}
const WEB_RANK: Record<string, number> = { none: 0, careful: 1, off: 2 };

export const projectsRoutes: Route[] = [
  // A project's page: its notes and survey, usage, worktrees, recently changed files, and jobs.
  get("/api/project", async ({ res, url }) => {
    const page = projectPage(String(url.searchParams.get("id") ?? ""));
    if (!page) throw refuse(404, "No such project");
    const workspaces = (await Promise.all(page.workspaces.map((w) => workspaceStatus(w).catch(() => null)))).filter((w) => w?.exists);
    return send(res, 200, { ...page, workspaces });
  }),

  get("/api/project/payoff", ({ res, url }) => {
    const p = projectPayoff(String(url.searchParams.get("id") ?? ""));
    if (!p) throw refuse(404, "No such project");
    return send(res, 200, p);
  }),

  // A project's weekly chronicles, and whether this week and last have anything to write up.
  get("/api/project/chronicle", ({ res, url }) => {
    const page = chroniclePage(String(url.searchParams.get("id") ?? ""));
    if (!page) throw refuse(404, "No such project");
    return send(res, 200, page);
  }),

  // Conversations that mention the words, in their title, requests, or answers.
  get("/api/history/search", ({ res, url }) => {
    const results = searchConversations(String(url.searchParams.get("q") ?? ""));
    // building: these are from reading the runs as they are, so ones that hold the words in another order may be missing.
    // trouble: so are these, because the index couldn't be built or used, and why.
    const trouble = indexTrouble();
    return send(res, 200, { results, ...(indexBuilding() ? { building: true } : trouble ? { trouble } : {}) });
  }),

  // A conversation, read back as the feed's events. Whole when nothing more is asked (the Markdown
  // export, and a page from before parts). ?last=<n>: its newest n runs, with any earlier run that's
  // still going or waiting on you; &before=<run>: the n runs before that one ("Load older"). A
  // part also says where each run sits and how many the conversation has (conversationPart).
  get("/api/conversation", ({ res, url }) => {
    const id = String(url.searchParams.get("id") ?? "");
    const before = url.searchParams.get("before") || undefined;
    if (!url.searchParams.has("last") && !before) return send(res, 200, { events: conversationEvents(id, feedbackFor) });
    const part = conversationPart(id, { last: Number(url.searchParams.get("last")) || undefined, before }, feedbackFor);
    if (!part) throw refuse(404, "That run isn't in this conversation.");
    return send(res, 200, part);
  }),

  // A conversation's Status tab: cost, time, who did the work, and what fills its latest run's context.
  get("/api/conversation/stats", ({ res, url }) => send(res, 200, threadStats(String(url.searchParams.get("id") ?? "")))),

  // The other outposts this conversation could move to (names and whether each is running, nothing
  // of what's in them), and why it can't go now, if it can't.
  get("/api/conversation/outposts", async ({ res, url }) => send(res, 200, await moveChoices(String(url.searchParams.get("id") ?? ""), { busy: busyToMove }))),

  // History: projects and conversations ({ action, ... }).
  // What deleting a conversation would take with it (cleanup.service.ts), for the confirmation.
  get("/api/conversation/footprint", async ({ res, url }) => send(res, 200, await footprintOf(String(url.searchParams.get("id") ?? "")))),

  post("/api/history", whole, async ({ req, res, body }) => {
    const id = String(body.id ?? "");
    // { folders: [{ path, access }] }: link those folders first, and add them to the project's own.
    let links: unknown = body.links;
    const saving = body.action === "project.add" || body.action === "project.update";
    if (saving) body.settings = knownConnectors(body.settings);
    if (saving && !fromHere(req)) remoteSaveCheck(body, id);
    if (saving && Array.isArray(body.folders) && body.folders.length) {
      try {
        const added = body.folders.map((f: any) => addLink(String(f?.path ?? ""), f?.access === "write" ? "write" : "read", CAMP_ROOT).name);
        links = [...(Array.isArray(body.links) ? body.links : []), ...added];
        emit({ type: "changed", what: "links" });
        warmLinked(added); // the code map, ready for the crew's first run
      } catch (e: any) {
        throw refuse(400, e.message);
      }
    }
    const details = { name: body.name, description: body.description, links, pins: body.pins, pinned: body.pinned, settings: body.settings };
    let project: string | undefined, category: string | undefined;
    const done =
      body.action === "project.add" ? !!(project = addProject(details).id)
      : body.action === "project.update" ? updateProject(id, details)
      : body.action === "project.pin" ? updateProject(id, { pinned: !!body.pinned })
      : body.action === "project.notes" ? (id !== GENERAL && !!getProject(id) ? (setProjectNotes(id, String(body.notes ?? "")), true) : false)
      : body.action === "project.brief" ? (id !== GENERAL && !!getProject(id) ? (setProjectBrief(id, String(body.brief ?? "")), true) : false)
      : body.action === "project.rename" ? renameProject(id, body.name)
      : body.action === "project.remove" ? removeWithRules(id)
      : body.action === "project.default" ? setDefaultProject(id || undefined)
      : body.action === "project.order" ? orderProjects(body.ids)
      : body.action === "conversation.rename" ? (renameConversation(id, body.title), true)
      : body.action === "conversation.move" ? moveConversation(id, String(body.project ?? ""))
      : body.action === "conversation.done" ? (body.done !== false && runningWork().has(id) ? false : markDone(id, body.done !== false))
      : body.action === "category.add" ? !!(category = addCategory(id, body.name)?.id)
      : body.action === "category.rename" ? renameCategory(id, String(body.category ?? ""), body.name)
      : body.action === "category.remove" ? removeCategory(id, String(body.category ?? ""))
      : body.action === "conversation.category" ? fileInCategory(id, body.category)
      : body.action === "conversation.remove" ? (runningWork().has(id) ? false : (removeConversation(id), true))
      : null;
    if (done === null) throw refuse(400, "Unknown action");
    if (!done) throw refuse(404, "That didn't work: it may be gone already, or still running.");
    // { clean: true }: what the conversation left behind goes too (the list its confirmation showed).
    const cleaned = body.action === "conversation.remove" && body.clean ? await clearFootprint(id) : undefined;
    return send(res, 200, { ok: true, history: history(), project, ...(category ? { category } : {}), ...(cleaned ? { cleaned } : {}) });
  }),

  // Move a conversation to another outpost on this machine, by the id moveChoices gave (handover.service.ts).
  post("/api/conversation/move-outpost", { id: text, to: sent }, async ({ res, body }) => {
    const id = body.id;
    const runs = new Set(history().conversations.find((c) => c.id === id)?.expeditions ?? []);
    const moved = await moveOut(id, body.to, { busy: busyToMove });
    if (!moved.ok) throw refuse(409, moved.error);
    // Its events leave this outpost's live feed too.
    forgetRuns(runs);
    return send(res, 200, { ok: true, history: history(), to: moved.to.name, running: await listening(moved.to.port) });
  }),

  post("/api/links", { path: text, access: sent }, ({ req, res, body }) => {
    // A folder the crew may write in is more of this machine handed to it: done on this machine
    // only, like the other settings that widen what it reaches (here.service.ts). Linking one to
    // read, and taking a link's writing away, work from anywhere.
    if (body.access === "write" && !fromHere(req)) throw refuse(403, onlyHere("A folder is linked for writing", "From here you can link it for reading."));
    const link = addLink(body.path, body.access === "write" ? "write" : "read", CAMP_ROOT);
    emit({ type: "changed", what: "links" });
    warmLinked([link.name]); // the code map, ready for the crew's first run
    return send(res, 200, link);
  }, { fails: 400 }),

  // Open the system's folder dialog on this machine and return the chosen path (not linked yet).
  post("/api/links/pick", async ({ req, res }) => {
    // The dialog opens on the camp's machine: no use to someone sitting at another one.
    if (!fromHere(req)) return send(res, 200, { unsupported: `The folder dialog opens on the ${word("camp")}'s own machine, not this one. Paste the folder's full path (as it is on the ${word("camp")}'s machine) instead.` });
    const picked = await pickFolder().catch((e: any) => { throw refuse(500, `The folder dialog didn't open: ${e.message}`); });
    return send(res, 200, picked);
  }),

  // Survey a project's folders ({ id }): the Scout reads through them and saves a brief to the project.
  post("/api/project/survey", { id: text }, ({ res, body }) => {
    const p = getProject(body.id);
    if (!p || !p.links?.length) throw refuse(400, "Give the project a folder first: there's nothing to survey.");
    const request = surveyRequest(p);
    const w = enqueue({ label: "@scout", model: ledBy("scout", p.id), run: (signal, id, steering) => runDirect("scout", request, "direct", undefined, signal, id, undefined, { steering, project: p.id, links: [] }) });
    fileConversation(w.id, p.id);
    renameConversation(w.id, `Survey of ${p.name}`);
    return send(res, 200, { ok: true, id: w.id, thread: w.id, position: queuedWork().indexOf(w) + 1 });
  }),

  // PR study (prstudy.service.ts): read the review comments on the project's merged pull requests and
  // propose what keeps coming back as notes ({ id }), or study them every Monday ({ id, weekly: "on" | "off" }).
  post("/api/project/pr-study", { id: text, weekly: optionalText }, async ({ res, body }) => {
    if (body.weekly === "on" || body.weekly === "off") return send(res, 200, { ok: true, says: await weeklyStudy(body.id, body.weekly === "on") });
    const r = await studyPullRequests(body.id);
    return send(res, 200, { ok: true, says: r.says, read: r.read, proposed: r.proposed.length });
  }, { fails: fixableOr(500) }),

  // Write a week's chronicle for a project ({ id, week? }): the camp gathers the week's record,
  // the Scribe writes it up from that alone, and the result is kept with the project.
  post("/api/project/chronicle", { id: text, week: optionalText }, async ({ res, body }) => {
    const p = getProject(body.id);
    if (!p) throw refuse(404, "No such project");
    let week: string, facts: string, conversations: number;
    try { ({ week, facts, conversations } = weekFacts(p, body.week || weekOf())); }
    catch (e: any) { throw refuse(400, e.message); }
    if (!conversations) throw refuse(400, `Nothing happened in ${p.name} in the week of ${weekRange(week)}, so there's nothing to write up.`);
    const w = enqueue({ label: "@scribe", task: `Chronicle of ${p.name}`, model: ledBy("scribe", p.id), run: async (signal, id, steering) => {
      const r = await runDirect("scribe", chronicleRequest(p, week, facts), "direct", undefined, signal, id, undefined, { steering, project: p.id, links: [] });
      if (r?.status === "done" && r.text.trim()) saveChronicle(p.id, week, r.text);
      return r;
    } });
    fileConversation(w.id, p.id);
    renameConversation(w.id, `Chronicle: ${weekRange(week)}`);
    return send(res, 200, { ok: true, id: w.id, thread: w.id, position: queuedWork().indexOf(w) + 1, week });
  }),

  // A linked folder's own commands: checks after a quest's changes, setup for a new worktree, and
  // hooks on the crew's tool calls. The camp runs them as you without asking, so adding or changing
  // one is done on this machine only, like linking a folder for writing; from anywhere else they
  // can still be taken away.
  ...(["verify", "setup"] as const).map((kind) => post(`/api/links/${kind}`, { name: text, commands: sent }, ({ req, res, body }) => {
    const commands = cleanCommands(Array.isArray(body.commands) ? body.commands : []);
    const had = findLink(body.name)?.[kind] ?? [];
    if (!fromHere(req) && !commands.every((c) => had.includes(c))) throw refuse(403, onlyHere(`A folder's ${kind === "verify" ? "checks are" : "setup is"} added or changed`, "From here you can take them away."));
    const ok = setLinkCommands(body.name, kind, commands);
    if (ok) emit({ type: "changed", what: "links" });
    return send(res, ok ? 200 : 404, { ok });
  })),
  post("/api/links/hooks", { name: text, hooks: sent }, ({ req, res, body }) => {
    const hooks = cleanHooks(body.hooks);
    const had = (findLink(body.name)?.hooks ?? []).map((h) => JSON.stringify(h));
    if (!fromHere(req) && !hooks.every((h) => had.includes(JSON.stringify(h)))) throw refuse(403, onlyHere("A folder's hooks are added or changed", "From here you can take them away."));
    const ok = setLinkHooks(body.name, hooks);
    if (ok) emit({ type: "changed", what: "links" });
    return send(res, ok ? 200 : 404, { ok });
  }),
  // A folder's language servers checking each edit for errors: they run the project's code (in the
  // sandbox, or without it if you allow that), so turning them on, or letting them run without the
  // sandbox, is done on this machine only; from anywhere else they can be turned off.
  post("/api/links/lsp", { name: text, on: sent, withoutSandbox: sent }, ({ req, res, body }) => {
    const link = findLink(body.name);
    if (!link) return send(res, 404, { ok: false });
    const on = body.on === true, withoutSandbox = on && body.withoutSandbox === true;
    const loosens = (on && !lspOn(link)) || (withoutSandbox && !link.lsp?.withoutSandbox);
    if (loosens && !fromHere(req)) throw refuse(403, onlyHere("A folder's language servers are turned on", "From here you can turn them off."));
    const ok = setLinkLsp(body.name, { on, withoutSandbox });
    if (ok) { lspTryAgain(link.name); emit({ type: "changed", what: "links" }); }
    return send(res, ok ? 200 : 404, { ok });
  }),
  // Trusting the hooks a repository declares in .outpost/hooks.json (or, from "claude", the Claude
  // Code hooks in its .claude/settings.json): as you saw them (their sha256), so ones that changed
  // since aren't trusted by mistake. They run as you without asking, so trusting is done on this
  // machine only; from anywhere else you can stop trusting them.
  post("/api/links/hooks/trust", { name: text, sha256: sent, from: optionalText }, ({ req, res, body }) => {
    const link = findLink(body.name);
    if (!link) return send(res, 404, { ok: false });
    const from = body.from === "claude" ? "claude" : "outpost";
    const sha256 = typeof body.sha256 === "string" && /^[0-9a-f]{64}$/.test(body.sha256) ? body.sha256 : null;
    const trusted = from === "claude" ? link.trustedClaudeHooks : link.trustedHooks;
    if (sha256 && sha256 !== trusted && !fromHere(req)) throw refuse(403, onlyHere("A repository's hooks are trusted", "From here you can stop trusting them."));
    if (sha256) {
      const now = from === "claude" ? claudeHooksOf(link) : repoHooksOf(link);
      const path = from === "claude" ? CLAUDE_SETTINGS_PATH : REPO_HOOKS_PATH;
      if (!now || now.state === "unreadable" || now.sha256 !== sha256) throw refuse(409, `links/${link.name}/${path} isn't what you looked at any more${now ? "" : " (its hooks are gone)"}. Look at it again before trusting it.`);
    }
    const ok = setTrustedHooks(body.name, sha256, from);
    if (ok) emit({ type: "changed", what: "links" });
    return send(res, ok ? 200 : 404, { ok });
  }),

  post("/api/links/remove", { name: sent }, ({ res, body }) => {
    const ok = removeLink(String(body.name));
    if (ok) emit({ type: "changed", what: "links" });
    return send(res, ok ? 200 : 404, { ok });
  }),

  // Fork a conversation from one of its runs ({ id, rewind }): a copy up to that run, to carry on
  // from there. With rewind, what every later run changed is put back first.
  post("/api/fork", { id: text, rewind: flag }, ({ res, body }) => {
    // Going back puts back what every later run in the conversation changed: those are the runs undone.
    const record = body.rewind ? allTurns() : [];
    const picked = record.find((t) => t.expedition === body.id);
    const itsTurns = picked ? record.filter((t) => t.thread === picked.thread) : [];
    const later = picked ? itsTurns.slice(itsTurns.indexOf(picked) + 1) : [];
    const r = forkConversation(body.id, { rewind: body.rewind, running: (e) => runningWork().has(e) });
    if ("error" in r) return send(res, 409, r);
    for (const t of later) recordSignal("undone", { how: "went back", to: picked!.expedition }, { expedition: t.expedition, thread: t.thread, agent: t.agent, project: projectOf(t.thread).id }); // on record (signals.store.ts)
    if (body.rewind) emit({ type: "changed", what: "checkpoints" });
    return send(res, 200, { ok: true, ...r });
  }),
];
