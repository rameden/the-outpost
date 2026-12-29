// Web access: the one place that says what of the web a run may read.
//
// Two things are decided here, and everything that can reach the web asks here for both:
//   1. a project's Web access setting (conversations.service.ts). Off: nothing the crew has reads the web.
//   2. a run a trigger started. Its brief and the pull request tool leave out what people outside
//      the repository wrote (prtool.tool.ts), so GitHub's own pages, where all of it stands, aren't
//      read around them.
//
// Who asks: the tool list and the crew's setup line (agent.service.ts), the answer to a call for a
// tool that isn't there (turntools.service.ts, camptools.provider.ts), Claude Code's own web tools
// (claude-code.provider.ts), the crew's browser (browser.service.ts) and the shell (tools.tool.ts).
//
// Where what's needed can't be known, the answer is the careful one: a project that can't be found
// counts as Off, so does being asked from outside any run (which can't say whose project it's for),
// and an unattended run that nothing says who started counts as a trigger's.

import { AsyncLocalStorage } from "node:async_hooks";
import { deletedConfidential, getProject, history } from "../projects/conversations.service.js";
import { providerApproved } from "../outposts/settings.service.js";
import { currentProjectId, currentStarter, inRun, maybeUnattended } from "./context.service.js";
import { crewRefusalAt, crewRoute, isLoopback, isLocalPage, type CrewRoute } from "../browser/address.service.js";

export type WebAccess = "on" | "careful" | "off";
// A project's, by its id. For what's asked about a project and not from a run: a small job over its
// text, a connector's list in the message box. No project at all (a conversation of the terminal's,
// a job that belongs to none, a plan being written) has nothing to turn it off.
export function webAccessOf(project: string | undefined): WebAccess {
  if (!project) return "on";
  const p = getProject(project);
  return p ? p.settings?.web ?? "on" : "off";
}
// The run's that asks.
export const webAccess = (): WebAccess => (inRun() ? webAccessOf(currentProjectId()) : "off");
// The remote connectors a careful project uses all the same: the ones switched on in its own
// settings, by their names in camp/mcp.json. What that reaches is decided with the rest of the
// rule for connectors (mcp.service.ts allowedIn): in an Off project nothing, whatever is listed.
// (The file can be edited by hand: a list that isn't one names nothing.)
export function trustedIn(project: string | undefined): string[] {
  const list: unknown = project ? getProject(project)?.settings?.connectors : undefined;
  return Array.isArray(list) ? list.filter((n): n is string => typeof n === "string") : [];
}
// The run's that asks.
export const trustedHere = (): string[] => (inRun() ? trustedIn(currentProjectId()) : []);
export const webOff = () => webAccess() === "off";
// Careful or Off: the project is confidential, and nothing of it goes to a service you haven't
// approved for that (a model provider, a chat app, the phone).
export const isConfidential = (web: WebAccess | undefined) => web === "careful" || web === "off";
// The project to go by for text that holds notes kept across projects (a crew member's memory, the
// note about you): a line in them doesn't say which project it was learned in, so while any project is
// confidential they're held as its own are. A confidential project you deleted counts too: the notes
// keep what was learned in it. (Its id names no project now, which reads as Off: webAccessOf.)
const confidentialHere = (): string | undefined => history().projects.find((p) => isConfidential(webAccessOf(p.id)))?.id;
export function strictestWith(project: string | undefined): string | undefined {
  if (isConfidential(webAccessOf(project))) return project;
  return confidentialHere() ?? deletedConfidential()[0] ?? project;
}

// ---------- Notes kept across projects ----------
// A crew member's memory, the note about you and the wiki belong to no one project, and a line in
// them doesn't say where it was learned. So they go where the strictest project's text may
// (strictestWith): to Claude, and to a provider you've approved for confidential projects
// (Settings → Models). While any project is confidential, a run on any other provider, or on a
// runner's CLI, works without them: they're left out of its prompt (agent.service.ts), and recall
// (recall.service.ts), the file tools and a sandboxed command (tools.tool.ts) don't hand them over.
// provider: who the model belongs to ("groq", a runner's id); nothing or "anthropic" for a Claude model.
export const sharedHeld = (project: string | undefined = currentProjectId()): boolean => isConfidential(webAccessOf(strictestWith(project)));
export const sharedHeldFrom = (provider: string | undefined, project: string | undefined = currentProjectId()): boolean =>
  !!provider && provider !== "anthropic" && sharedHeld(project) && !providerApproved(provider);
// The run that's asking: the name of whoever its model of the moment belongs to, when the notes are
// held from them. The run keeps it (under Auto the model can change from one request to the next),
// and its tools read it, whichever way they're called: a CLI's calls come back inside the run too.
// spilled: the long tool output this run has set aside, by file name (below).
export type NotesHeld = { from: string | null; spilled?: Set<string> };
const notesOf = new AsyncLocalStorage<NotesHeld>();
export const withNotes = <T>(held: NotesHeld, fn: () => Promise<T>): Promise<T> => notesOf.run(held, fn);
export const notesHeldFrom = (): string | null => notesOf.getStore()?.from ?? null;
// A tool's long output is set aside in camp/spill (spill.store.ts): one folder for every project
// and every run, where a file says whose it is and nothing of what it holds. One of them may be what
// a run that has the notes read of them. So a run they're held from reads there only what it set
// aside itself, which the run keeps the names of; the rest goes with the notes, for the file tools
// and for a sandboxed command (tools.tool.ts). A run picked up after a restart, or sent back to its
// work, starts with none: what it set aside before is held too, and the step is run again.
export const noteSpilled = (name: string): void => { const run = notesOf.getStore(); if (run) (run.spilled ??= new Set()).add(name); };
export const spilledHere = (name: string): boolean => !!notesOf.getStore()?.spilled?.has(name);
// Why, in the words a crew member is told it in. One sentence, so a tool's refusal can end with it.
// (HELD_OVER: what holds them. With no confidential project here it's one you deleted.)
export const HELD_OVER = () => (confidentialHere() ? "a project here is confidential" : "notes from a confidential project you deleted are kept");
export const HELD_WHY = (name: string) => `${HELD_OVER()}, and ${name} isn't approved for confidential work`;

// Every tool that can reach past this machine, and what Off does to it. A tool that isn't here
// reaches nothing (webaccess.service.test.ts holds the crew's whole kit to that).
//   web:     reads any page. Off: not in the kit, and refused if it's called.
//   browser: opens any page. Off: pages on this machine only, which is what checking the project's own app needs.
//   shell:   Off: in the sandbox, no host but this machine, whatever you allowed. Outside it a command is one you said yes to.
//   service: talks to one service you connected (GitHub, Jira, a calendar…), not to the web. Off leaves it.
//   provider: sends its prompt to a model provider. As with any other model: not from a confidential project
//            (careful or Off) unless you approved that provider for it (providers.provider.ts maySend).
// The git tool isn't here: it reads the repository on this machine (status, diff, log, show, blame).
// A git command that goes out (fetch, push, clone) is one of bash's, so it's held as a shell is.
// MCP connectors have names of their own and a rule of their own (mcp.service.ts allowedIn): in an
// Off project remote ones are left out, and a local one too unless its entry says "noWeb", since it
// runs outside the sandbox. A careful one leaves out remote ones that aren't marked "confidentialOk"
// and that its own settings don't switch on (trustedIn above).
export type Reach = "web" | "browser" | "shell" | "service" | "provider";
export const REACH: Record<string, Reach> = {
  web_search: "web", web_fetch: "web",
  browser_open: "browser", browser_read: "browser", browser_click: "browser", browser_type: "browser", browser_key: "browser",
  browser_screenshot: "browser", browser_console: "browser", browser_network: "browser", browser_tabs: "browser",
  bug_report_replay: "browser",
  bash: "shell",
  pull_request: "service", post_review: "service", study_pull_requests: "service", describe_pull_request: "service",
  jira: "service", jira_write: "service", linear: "service", figma: "service", figma_comment: "service", calendar: "service",
  generate_image: "provider",
};

export const OFF_LINE = "Web access is off for this project (its settings, Web access)";
const LOOK_UP = "Work from the files, and say what you would have looked up.";
export const goneWhenOff = (tool: string): boolean => REACH[tool] === "web";

// The answer to a call for a tool this run doesn't have: when the setting is why, it says so.
export const noSuchTool = (tool: string): string =>
  goneWhenOff(tool) && webOff() ? `Not run: ${OFF_LINE}, so there's no ${tool} here. ${LOOK_UP}` : `Unknown tool: ${tool}`;

// ---------- Runs a trigger started ----------
// GitHub's hosts, each with everything under it (api.github.com, gist.github.com, codeload.github.com,
// raw.githubusercontent.com, patch-diff.githubusercontent.com…). All of GitHub and not only the
// repository's own pages, for two reasons: the API's web fetch can be told a domain and not a path,
// and a fork, a gist or a comment's attachment has an address that doesn't say which repository it's about.
export const GITHUB_HOSTS = ["github.com", "githubusercontent.com", "github.dev"];
export const underGitHub = (host: string) => GITHUB_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));

// Runs nobody watches that were given their task by you: a job on its schedule, a command line.
// Theirs isn't a brief with anyone's words left out of it. Anything else unattended is a trigger's,
// or can't be told from one.
// Such a run reads none of GitHub's pages, and isn't given an MCP server known to be GitHub's, or
// Slack's own, where anyone in the workspace can write (serversFor in mcp.service.ts): each such
// server's card says so.
export const gitHubShut = (): boolean => maybeUnattended() && !/^(job|command):/.test(currentStarter() ?? "");
export const GITHUB_LINE = "This run was started by a trigger with nobody watching, so it doesn't read GitHub's pages: anyone can write on them. Use the pull_request tool, which leaves out what people outside the repository wrote, or say what you needed";
export const blockedDomains = (): string[] => (gitHubShut() ? GITHUB_HOSTS : []);

// ---------- One address ----------
// limits: what holds for whoever is reading. Taken when the reading starts where the run can't be
// asked later (the browser's own requests come in outside any run).
// project: the run's, if it has one; null when there's no run to say.
export type WebLimits = { project: string | undefined | null; gitHubShut: boolean };
export const limitsHere = (): WebLimits => ({ project: inRun() ? currentProjectId() : null, gitHubShut: gitHubShut() });
const offIn = (limits: WebLimits) => limits.project === null || webAccessOf(limits.project) === "off";

// Why this address isn't read, or null when it may be. The setting is read as it is now.
export function webRefusal(url: string, limits: WebLimits = limitsHere()): string | null {
  // (What a page makes for itself, and Chrome's own page for an address it couldn't reach, asks nothing of the network.)
  if (/^(about|data|blob|chrome-error):/i.test(url)) return null;
  if (offIn(limits) && !isLocalPage(url.replace(/^ws(?=s?:)/i, "http"))) return ELSEWHERE;
  if (!limits.gitHubShut) return null;
  let host: string;
  try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, ""); } catch { return null; }
  return underGitHub(host) ? `${GITHUB_LINE}.` : null;
}

// ---------- The crew's browser ----------
// The way a run's tabs reach the network. Each is a browser context of its own with a proxy of its
// own (browser.service.ts), since a page asks for things no tab's own events show (a worker, a
// WebSocket, its icon, which Chrome fetches itself), and the proxy they all go through can't tell
// which run it's for. The ways that reach the web are one context for each project, so that proxy
// knows whose setting to go by, and goes by it for everything it's asked.
//   web:       anywhere the crew's browser may go.
//   no-github: the same, less GitHub's hosts.
//   local:     this machine only.
export type WebWay = "web" | "no-github" | "local";
const STRICT: Record<WebWay, number> = { web: 0, "no-github": 1, local: 2 };
export const wayFor = (limits: WebLimits = limitsHere()): WebWay => (offIn(limits) ? "local" : limits.gitHubShut ? "no-github" : "web");
// Whether a tab that reaches the network one way will do for a run that's to go another.
export const strictEnough = (has: WebWay, needs: WebWay): boolean => STRICT[has] >= STRICT[needs];

// Where a connection made that way may go. A name that isn't this machine's as it's written isn't
// even looked up for "local"; one that's kept for testing (*.test) has to lead here.
export async function wayRoute(way: WebWay, host: string, port: number): Promise<CrewRoute> {
  const name = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  if (way === "no-github" && underGitHub(host.toLowerCase().replace(/\.$/, ""))) return { no: `${GITHUB_LINE}.` };
  if (way === "local" && !isLocalPage(`http://${name}/`)) return { no: ELSEWHERE };
  const r = await crewRoute(host, port);
  return way === "local" && "to" in r && !r.to.every(isLoopback) ? { no: ELSEWHERE } : r;
}
// Whether a connection already made to this host, at these addresses, may go on carrying anything.
// The setting is read as it is now: a page opened before it was turned off may hold a connection open
// (a WebSocket, an event stream, a long answer), and that ends with it as much as its next request does.
export const mayGoOn = (limits: WebLimits, host: string, to: string[]): boolean =>
  !offIn(limits) || (isLocalPage(`http://${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}/`) && to.every(isLoopback));
const ELSEWHERE = `${OFF_LINE}, so only pages on this machine can be opened. ${LOOK_UP}`;

// Why a crew tab isn't to open this page, by the web access of the run it's for and by what the
// crew's browser is kept out of anyway, as the address is written and where its name leads.
export async function pageRefusalAt(url: string, limits: WebLimits = limitsHere()): Promise<string | null> {
  const no = webRefusal(url, limits) ?? await crewRefusalAt(url);
  if (no || !offIn(limits)) return no;
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const r = await wayRoute("local", u.hostname, Number(u.port) || (u.protocol === "https:" ? 443 : 80));
  return "no" in r ? r.no : null;
}

// ---------- Claude Code's own web tools ----------
// They run in the CLI, so each call is looked at before it goes: refused, or let through with
// what it asks for (a search is told to leave GitHub's pages out).
export function cliWebCall(tool: string, input: Record<string, unknown>): { refuse: string } | { input: Record<string, unknown> } {
  if (tool !== "WebFetch" && tool !== "WebSearch") return { input };
  if (webOff()) return { refuse: `Not run: ${OFF_LINE}. ${LOOK_UP}` };
  if (tool === "WebFetch") {
    const no = webRefusal(String(input.url ?? ""));
    return no ? { refuse: `Not run: ${no}` } : { input };
  }
  const blocked = blockedDomains();
  if (!blocked.length) return { input };
  // (A search takes the sites to keep to or the sites to leave out, never both.)
  const only = Array.isArray(input.allowed_domains) ? input.allowed_domains.map(String) : [];
  if (only.length) {
    const kept = only.filter((d) => !underGitHub(d.toLowerCase().replace(/^[a-z]+:\/\//, "").split("/")[0]));
    return kept.length ? { input: { ...input, allowed_domains: kept } } : { refuse: `Not run: ${GITHUB_LINE}.` };
  }
  const own = Array.isArray(input.blocked_domains) ? input.blocked_domains.map(String) : [];
  return { input: { ...input, blocked_domains: [...new Set([...own, ...blocked])] } };
}
