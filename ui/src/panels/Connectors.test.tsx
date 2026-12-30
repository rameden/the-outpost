// Settings → Connectors: the accounts and the MCP servers as tiles, each with its card under its group
// when its tile is pressed, one at a time.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { camp, posts, show, stubPosts } from "../settings/settings.fixtures.tsx";
import { serverTile } from "../settings/sections.ts";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
// A tile, by the account's or the server's name; pressing it opens its card, which is what's handed back.
const group = (label = "MCP connectors") => screen.getByRole("group", { name: label });
const tile = (name: string, label?: string) => within(group(label)).getAllByRole("button").find((b) => b.classList.contains("pc-provtile") && b.querySelector(".pc-provtile__name")?.textContent === name)!;
function card(name: string, label?: string) {
  if (tile(name, label).getAttribute("aria-expanded") !== "true") fireEvent.click(tile(name, label));
  return within(group(label)).getByRole("region", { name });
}

const withServers = () => ({
  ...camp(),
  connectors: [
    { name: "notes", kind: "local", agents: [], allowWrite: false, state: "error", error: "The server stopped.", tools: [] },
    { name: "github", kind: "remote", host: "mcp.example.com", agents: [], allowWrite: true, state: "connected", tools: [{ name: "list_issues", write: false }] },
  ],
}) as unknown as CampState;

test("each account and each server is a tile that says how it stands, and nothing is open until one is pressed", () => {
  const S = withServers();
  S.jira = { connected: true, siteUrl: "https://team.atlassian.net", email: "me@team.com", displayName: "Ryley A", source: "saved" } as CampState["jira"];
  show("connectors", S);
  expect(["Jira", "Linear", "Figma", "Google Calendar", "Slack"].map((n) => tile(n, "Accounts").textContent)).toEqual(["JiraLinked", "LinearNot linked", "FigmaNot linked", "Google CalendarNot linked", "SlackOff"]);
  expect(tile("notes").textContent).toBe("notesError");
  expect(tile("github").textContent).toBe("githubConnected");
  expect(screen.queryByRole("region")).toBeNull();
});

test("one card is open at a time, across the accounts and the servers", () => {
  show("connectors", withServers());
  expect(within(card("Jira", "Accounts")).getByLabelText("Jira address")).toBeTruthy();
  expect(within(card("github")).getByText("Remote")).toBeTruthy();
  expect(screen.getAllByRole("region")).toHaveLength(1);
  expect(screen.queryByLabelText("Jira address")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close github" }));
  expect(screen.queryByRole("region")).toBeNull();
});

test("a way in that means one connector arrives with its card open: an account's, or a server's by its name", () => {
  show("connectors", withServers(), "jira");
  expect(within(screen.getByRole("region", { name: "Jira" })).getByLabelText("Jira address")).toBeTruthy();
  expect(screen.getAllByRole("region")).toHaveLength(1);
  // It's only where the page starts: another tile opens over it, and it closes, as ever.
  expect(within(card("github")).getByText("Remote")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close github" }));
  expect(screen.queryByRole("region")).toBeNull();
  cleanup();
  show("connectors", withServers(), serverTile("github"));
  expect(screen.getByRole("region", { name: "github" }).textContent).toContain("At mcp.example.com");
  expect(tile("github").getAttribute("aria-expanded")).toBe("true");
  cleanup();
  // One that isn't here (a server since taken out of camp/mcp.json) opens nothing.
  show("connectors", withServers(), serverTile("gone"));
  expect(screen.queryByRole("region")).toBeNull();
});

test("a tile says a server wants signing in to, or has tools held back", () => {
  show("connectors", withChanges());
  expect(tile("github").textContent).toBe("githubTools changed");
  expect(tile("wiki").textContent).toBe("wikiSign in needed");
  expect(tile("docs").textContent).toBe("docsConnected");
});

test("an MCP server's card has a Reconnect button, which starts that server again", async () => {
  show("connectors", withServers());
  fireEvent.click(within(card("notes")).getByRole("button", { name: "Reconnect" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/mcp/reconnect", body: { name: "notes" } }));
  expect(within(card("github")).getByRole("button", { name: "Reconnect" })).toBeTruthy();
});

test("a server says whether it's local or remote, and a remote one where it is", () => {
  show("connectors", withServers());
  expect(card("notes").textContent).toContain("Local");
  expect(card("notes").textContent).not.toContain("At ");
  expect(card("github").textContent).toContain("Remote");
  expect(card("github").textContent).toContain("At mcp.example.com");
});

test("with no servers yet, it no longer says to restart the camp", () => {
  show("connectors");
  expect(screen.getByText(/No connectors yet/)).toBeTruthy();
  expect(screen.queryByText(/restart the/)).toBeNull();
  expect(screen.getByText(/press Reconnect on it/)).toBeTruthy();
});

const withOAuth = () => ({
  ...camp(),
  connectors: [
    { name: "tracker", kind: "remote", host: "mcp.example.com", auth: "oauth", signedIn: false, agents: [], allowWrite: false, state: "signin", error: "It needs you to sign in.", tools: [] },
    { name: "wiki", kind: "remote", host: "wiki.example.com", auth: "oauth", signedIn: true, scope: "read", agents: [], allowWrite: false, state: "connected", tools: [] },
    { name: "keyed", kind: "remote", host: "api.example.com", auth: "none", agents: [], allowWrite: false, state: "connected", tools: [] },
  ],
}) as unknown as CampState;

test("a server that signs you in says so plainly, with Sign in, and Sign out once you have", async () => {
  show("connectors", withOAuth());
  expect(card("tracker").textContent).toContain("Sign in needed");
  expect(card("tracker").textContent).toContain("You haven't signed in to it yet.");
  expect(within(card("tracker")).getByRole("button", { name: "Sign in" })).toBeTruthy();
  expect(within(card("tracker")).queryByRole("button", { name: "Sign out" })).toBeNull();
  expect(card("keyed").textContent).not.toContain("OAuth");
  expect(card("wiki").textContent).toContain("signed in · allowed: read");
  expect(within(card("wiki")).queryByRole("button", { name: "Sign in" })).toBeNull();
  fireEvent.click(within(card("wiki")).getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/mcp/signout", body: { name: "wiki" } }));
});

test("Sign in asks for the server's sign-in page and opens it in the tab it made", async () => {
  const tab = { opener: {}, location: { href: "" }, close: vi.fn() };
  vi.stubGlobal("open", vi.fn(() => tab));
  show("connectors", withOAuth());
  fireEvent.click(within(card("tracker")).getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/mcp/signin", body: { name: "tracker", origin: window.location.origin } }));
});

const withChanges = () => ({
  ...camp(),
  connectors: [
    { name: "github", kind: "remote", host: "mcp.example.com", agents: [], allowWrite: false, state: "connected", confidentialOk: false,
      changes: [{ name: "get_secrets", change: "new" }, { name: "read_page", change: "changed", asksNoMore: true }], tools: [{ name: "list_issues", write: false }] },
    { name: "docs", kind: "remote", host: "docs.example.com", agents: [], allowWrite: false, state: "connected", confidentialOk: true, tools: [] },
    { name: "notes", kind: "local", agents: [], allowWrite: false, state: "connected", noWeb: false, tools: [] },
    { name: "wiki", kind: "remote", host: "wiki.example.com", auth: "oauth", signedIn: true, scope: "read", wantsScope: "read admin", agents: [], allowWrite: false, state: "signin", confidentialOk: false, tools: [] },
  ],
}) as unknown as CampState;

test("a remote server says plainly whether it's used in confidential projects; a local one whether it's used with the web off", () => {
  show("connectors", withChanges());
  // One that's left out points at the project's own switch, not at the file.
  expect(card("github").textContent).toContain("Left out of confidential projects");
  expect(card("github").textContent).toContain("has a switch for it in its settings, under Defaults for this project");
  expect(card("github").textContent).not.toContain("confidentialOk");
  expect(card("github").textContent).not.toContain("Switched on in");
  expect(card("docs").textContent).toContain("Used in every confidential project whose web access is “On, confidential”");
  expect(card("notes").textContent).not.toContain("confidential");
  expect(card("notes").textContent).toContain("Not used in projects with the web off");
  cleanup();
  const vouched = withChanges();
  vouched.connectors![2].noWeb = true;
  show("connectors", vouched);
  expect(card("notes").textContent).toContain("Used in projects with the web off too");
  cleanup();
  // The card names the confidential projects that switched it on in their own settings.
  const switched = withChanges();
  switched.history = { projects: [{ id: "p1", name: "Secret work", settings: { web: "careful", connectors: { github: "mcp.example.com" } } }, { id: "p3", name: "Older work", settings: { web: "careful", connectors: { github: "old.example.com" } } }, { id: "p2", name: "Shut", settings: { web: "off" } }], conversations: [] };
  show("connectors", switched);
  expect(card("github").textContent).toContain("Switched on in Secret work.");
  expect(card("wiki").textContent).not.toContain("Switched on in");
});

test("a server known to be Slack's or GitHub's says a trigger's run with nobody watching isn't given it", () => {
  const known = withChanges();
  known.connectors![0].notForTriggers = "GitHub";
  known.connectors![1].notForTriggers = "Slack";
  show("connectors", known);
  expect(card("github").textContent).toContain("Not given to a run a trigger started with nobody watching: anyone can write on GitHub.");
  expect(card("docs").textContent).toContain("Not given to a run a trigger started with nobody watching: anyone in the workspace can write in Slack.");
  expect(card("notes").textContent).not.toContain("a trigger started");
});

test("tools that changed are flagged and held back, and Review changes opens the look before accepting", async () => {
  show("connectors", withChanges());
  expect(card("github").textContent).toContain("Its tools changed since you accepted them");
  expect(card("github").textContent).toContain("get_secrets · new");
  expect(card("github").textContent).toContain("read_page · changed · would stop asking");
  expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  const review = screen.getAllByRole("button", { name: "Review changes" });
  expect(review).toHaveLength(1);
  fireEvent.click(review[0]);
  expect(await screen.findByRole("dialog", { name: "What changed in github's tools" })).toBeTruthy();
  expect(posts).toHaveLength(0);
});

test("from another machine, a server with changes says they're accepted at the machine", () => {
  show("connectors", { ...withChanges(), here: false } as CampState);
  expect(card("github").textContent).toMatch(/accepting happens in a browser on the .*'s own machine/);
});

test("a tool left out for a schema too long says why", () => {
  const S = withChanges();
  (S.connectors[1] as any).refused = [{ name: "list_huge", why: "Its input schema is 48,000 characters long, and a remote tool's may be 16,000 at most." }];
  show("connectors", S);
  expect(card("docs").textContent).toContain("Left out: list_huge (Its input schema is 48,000 characters long");
});

test("a list that was cut short says how much was read, and why", () => {
  const S = withChanges();
  (S.connectors[1] as any).cut = [{ what: "tools", read: 2000, why: "it has more than 2,000" }];
  show("connectors", S);
  expect(card("docs").textContent).toContain("Not all its tools are here: 2,000 were read, and it was left there because it has more than 2,000.");
  expect(card("github").textContent).not.toContain("Not all its");
});

test("a closed tile says a server has tools left out or a list cut short, and held-back tools or a sign-in before either", () => {
  const S = withChanges();
  (S.connectors[1] as any).refused = [{ name: "list_huge", why: "Its input schema is 48,000 characters long, and a remote tool's may be 16,000 at most." }];
  (S.connectors[2] as any).cut = [{ what: "resources", read: 500, why: "it has more than 500" }];
  (S.connectors[0] as any).refused = [{ name: "big", why: "Too long." }];
  (S.connectors[3] as any).cut = [{ what: "tools", read: 2000, why: "it has more than 2,000" }];
  show("connectors", S);
  expect(tile("docs").textContent).toBe("docsTools left out");
  expect(tile("notes").textContent).toBe("notesNot all read");
  expect(tile("github").textContent).toBe("githubTools changed");
  expect(tile("wiki").textContent).toBe("wikiSign in needed");
  expect(screen.queryByRole("region")).toBeNull();
  expect(within(card("docs")).getByText("Tools left out", { selector: ".pc-pill" })).toBeTruthy(); // its card's pill agrees
});

test("Slack's tile says a problem with where its tokens are kept while it's off, as an unlinked account's does", () => {
  const S = withServers();
  S.jira = { connected: false, problem: "Jira is unlinked, but its API token couldn't be removed from the macOS keychain: the keychain is locked." } as CampState["jira"];
  S.slack = { on: false, appToken: false, botToken: false, users: [], channel: "", project: "", state: "off", error: null, team: null, bot: null, problem: "Slack's tokens couldn't be removed from the macOS keychain: the keychain is locked." } as CampState["slack"];
  show("connectors", S);
  expect(tile("Jira", "Accounts").textContent).toBe("JiraNeeds a look");
  expect(tile("Slack", "Accounts").textContent).toBe("SlackNeeds a look");
});

test("a server that wants more access says which scopes signing in again asks for", () => {
  show("connectors", withChanges());
  expect(card("wiki").textContent).toContain("It needs more access than you granted: signing in again asks for read admin.");
  expect(screen.getAllByRole("button", { name: "Sign in again" })).toHaveLength(1);
});
