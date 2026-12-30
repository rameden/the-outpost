// Settings → Folders: linking a folder without a project, and the folders already linked: a tile each,
// with the folder's panel (catching it up, attaching, unlinking, its commands and hooks) under them.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import type { Link, RepoInfo } from "../types/camp.ts";
import { FoldersPage, standing } from "./FoldersPage.tsx";
import { camp, posts, show, stubPosts } from "./settings.fixtures.tsx";

// The linked folders git has a repository for: none, unless a test says. silent: the ones git gave no
// answer about, and why, which the camp answers 503 for, with the rest.
let repos: RepoInfo[] = [];
let silent: { link: string; why: string }[] = [];
beforeEach(() => {
  repos = [];
  silent = [];
  stubPosts();
  const others = fetch;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => path !== "/api/repos" ? others(path, init)
    : silent.length ? new Response(JSON.stringify({ error: `Git gave no answer about links/${silent[0].link}: ${silent[0].why}`, repos, unread: silent }), { status: 503 })
    : new Response(JSON.stringify({ repos }))));
});
// A folder's tile, and what it says under the name.
const tile = (name: string) => screen.getByText(name, { selector: ".pc-provtile__name" }).closest("button")!;
const says = (name: string) => tile(name).querySelector(".pc-pill")!.textContent;
const openSite = () => fireEvent.click(tile("site"));
const repo = (link = "site", branch = "main"): RepoInfo => ({ link, access: "write", branch, worktrees: [], branches: [branch] });
const caughtUp = (more: Partial<NonNullable<Link["caughtUp"]>> = {}): NonNullable<Link["caughtUp"]> => ({ at: "2026-12-29T03:30:00", by: "night", ok: true, branch: "main", moved: 0, left: false, said: ["main is up to date with origin/main."], ...more });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const withLinks = (over: Partial<CampState> = {}) => ({ ...camp(), links: [{ name: "site", path: "/Users/me/site", access: "read", files: 12 }], ...over }) as unknown as CampState;

test("Folders is a section of its own, beside Connectors", async () => {
  show("folders", withLinks());
  await waitFor(() => expect(says("site")).toBe("Not a repository")); // its tile: git has no repository for it
  openSite();
  expect(screen.getByRole("button", { name: /Folders/ }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByText("links/site")).toBeTruthy();
  expect(screen.getByText(/\/Users\/me\/site · 12 files/)).toBeTruthy();
});

test("Connectors no longer lists linked folders", () => {
  show("connectors", withLinks());
  expect(screen.queryByText("links/site")).toBeNull();
});

test("a typed path is linked for editing by default, or read-only if you pick that", async () => {
  const refresh = vi.fn();
  render(<FoldersPage S={withLinks()} refresh={refresh} onAttachLink={() => {}} />);
  openSite();
  const link = screen.getByRole("button", { name: "Link" }) as HTMLButtonElement;
  expect(link.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Folder path"), { target: { value: " /Users/me/app " } });
  fireEvent.click(link);
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links", body: { path: "/Users/me/app", access: "write" } }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect((screen.getByLabelText("Folder path") as HTMLInputElement).value).toBe("");

  fireEvent.click(screen.getByLabelText("Read-only"));
  fireEvent.change(screen.getByLabelText("Folder path"), { target: { value: "/Users/me/docs" } });
  fireEvent.keyDown(screen.getByLabelText("Folder path"), { key: "Enter" });
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links", body: { path: "/Users/me/docs", access: "read" } }));
});

test("from another device a folder can only be linked to read, and the folder dialog is off", () => {
  render(<FoldersPage S={withLinks({ here: false } as Partial<CampState>)} refresh={() => {}} onAttachLink={() => {}} />);
  openSite();
  expect((screen.getByLabelText("Can edit") as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByLabelText("Read-only") as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("button", { name: "Choose folder…" }) as HTMLButtonElement).disabled).toBe(true);
});

test("Attach hands the folder over", () => {
  const onAttachLink = vi.fn();
  render(<FoldersPage S={withLinks()} refresh={() => {}} onAttachLink={onAttachLink} />);
  openSite();
  fireEvent.click(screen.getByRole("button", { name: "Attach" }));
  expect(onAttachLink).toHaveBeenCalledWith(expect.objectContaining({ name: "site" }));
});

test("a folder's hooks: added as rows, and saved with the empty ones left out", async () => {
  const refresh = vi.fn();
  render(<FoldersPage S={withLinks()} refresh={refresh} onAttachLink={() => {}} />);
  openSite();
  fireEvent.click(screen.getByRole("button", { name: /Hooks on the .+'s tool calls/ })); // folded while there are none
  const save = screen.getByRole("button", { name: "Save hooks" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Add hook" }));
  fireEvent.click(screen.getByRole("button", { name: "Add hook" }));
  fireEvent.change(screen.getByLabelText("When hook 1 runs"), { target: { value: "PreToolUse" } });
  fireEvent.change(screen.getByLabelText("Tools hook 1 is for"), { target: { value: " bash " } });
  fireEvent.change(screen.getByLabelText("Command of hook 1"), { target: { value: " ./policy.sh " } });
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/hooks", body: { name: "site", hooks: [{ event: "PreToolUse", matcher: "bash", command: "./policy.sh" }] } }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
});

test("a Stop hook is for no tool: its matcher is off, and it's saved without one", async () => {
  render(<FoldersPage S={withLinks()} refresh={vi.fn()} onAttachLink={() => {}} />);
  openSite();
  fireEvent.click(screen.getByRole("button", { name: /Hooks on the .+'s tool calls/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add hook" }));
  fireEvent.change(screen.getByLabelText("Tools hook 1 is for"), { target: { value: "bash" } });
  fireEvent.change(screen.getByLabelText("When hook 1 runs"), { target: { value: "Stop" } });
  expect((screen.getByLabelText("Tools hook 1 is for") as HTMLInputElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Command of hook 1"), { target: { value: "npm test" } });
  fireEvent.click(screen.getByRole("button", { name: "Save hooks" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/hooks", body: { name: "site", hooks: [{ event: "Stop", command: "npm test" }] } }));
});

test("saved hooks show as rows, and one can be removed", async () => {
  const S = withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", files: 1, hooks: [{ event: "PostEdit", command: "npx prettier --write \"$OUTPOST_FILES\"" }] }] } as Partial<CampState>);
  render(<FoldersPage S={S} refresh={() => {}} onAttachLink={() => {}} />);
  openSite();
  expect(screen.getByText(/Hooks on the .+'s tool calls \(1\)/)).toBeTruthy();
  expect((screen.getByLabelText("Command of hook 1") as HTMLInputElement).value).toBe("npx prettier --write \"$OUTPOST_FILES\"");
  fireEvent.click(screen.getByRole("button", { name: "Remove hook 1" }));
  fireEvent.click(screen.getByRole("button", { name: "Save hooks" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/hooks", body: { name: "site", hooks: [] } }));
});

test("a repository's own hooks: off until trusted as the file is, and asked again once it changes", async () => {
  const sha256 = "a".repeat(64);
  const repoHooks = { state: "untrusted", sha256, hooks: [{ event: "Stop", command: "npm run lint" }], dropped: 1 };
  const refresh = vi.fn();
  render(<FoldersPage S={withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", files: 1, repoHooks }] } as Partial<CampState>)} refresh={refresh} onAttachLink={() => {}} />);
  openSite();
  expect(screen.getByText(/\.outpost\/hooks\.json \(not trusted\)/)).toBeTruthy();
  expect(screen.getByText("npm run lint")).toBeTruthy();
  expect(screen.getByText(/1 entry isn't a hook/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Stop trusting" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Trust these hooks" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/hooks/trust", body: { name: "site", sha256 } }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  cleanup();

  const changed = { ...repoHooks, state: "changed", sha256: "b".repeat(64) };
  render(<FoldersPage S={withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", files: 1, trustedHooks: sha256, repoHooks: changed }] } as Partial<CampState>)} refresh={() => {}} onAttachLink={() => {}} />);
  await waitFor(() => expect(says("site")).toBe("Hooks changed")); // said on the tile before it's opened
  openSite();
  expect(screen.getByText(/has changed since you trusted it, so its hooks are off/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Trust it as it is now" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/hooks/trust", body: { name: "site", sha256: "b".repeat(64) } }));
  fireEvent.click(screen.getByRole("button", { name: "Stop trusting" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/hooks/trust", body: { name: "site", sha256: null } }));
});

test("a repository's Claude Code hooks: the translated list and what was left out, trusted with from: claude", async () => {
  const sha256 = "c".repeat(64);
  const claudeHooks = { state: "untrusted", sha256, hooks: [{ event: "PostEdit", command: "npx prettier --write", matcher: "edit_file" }], dropped: 1, skipped: [".claude/settings.json: SessionStart: \"hello\": SessionStart is the camp's own"] };
  render(<FoldersPage S={withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", files: 1, claudeHooks }] } as Partial<CampState>)} refresh={() => {}} onAttachLink={() => {}} />);
  openSite();
  expect(screen.getByText(/Claude Code hooks in the repository's \.claude\/settings\.json \(not trusted\)/)).toBeTruthy();
  expect(screen.getByText("npx prettier --write")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Claude Code hooks in the repository/ })); // opt-in, so folded until it changes
  expect(screen.getByText(/SessionStart is the camp's own/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Trust these hooks" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/hooks/trust", body: { name: "site", sha256, from: "claude" } }));
});

test("errors after an edit: off until turned on, and allowed without the sandbox only where there's none", async () => {
  const site = (lsp?: object, onByDefault = false) => withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", ...(lsp ? { lsp } : {}), lspFound: { onByDefault, typescript: "typescript-language-server", python: null, sandbox: false } }] } as unknown as Partial<CampState>);
  const { unmount } = render(<FoldersPage S={site()} refresh={() => {}} onAttachLink={() => {}} />);
  openSite();
  expect(screen.getByText("Found here: TypeScript: typescript-language-server.")).toBeTruthy();
  expect(screen.queryByLabelText(/without the sandbox/)).toBeNull();
  fireEvent.click(screen.getByLabelText(/Check edits here for errors/));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/lsp", body: { name: "site", on: true, withoutSandbox: false } }));
  unmount();
  render(<FoldersPage S={site({ on: true })} refresh={() => {}} onAttachLink={() => {}} />);
  openSite();
  fireEvent.click(screen.getByLabelText(/without the sandbox/));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/lsp", body: { name: "site", on: true, withoutSandbox: true } }));
});

test("errors after an edit: on by default where the folder's TypeScript makes it so, until turned off", async () => {
  const site = (lsp?: object) => withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", ...(lsp ? { lsp } : {}), lspFound: { onByDefault: true, typescript: "node_modules/.bin/typescript-language-server", python: null, sandbox: true } }] } as unknown as Partial<CampState>);
  const { unmount } = render(<FoldersPage S={site()} refresh={() => {}} onAttachLink={() => {}} />);
  openSite();
  expect(screen.getByText(/On by default here/)).toBeTruthy();
  const box = screen.getByLabelText(/Check edits here for errors/) as HTMLInputElement;
  expect(box.checked).toBe(true);
  fireEvent.click(box);
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/lsp", body: { name: "site", on: false, withoutSandbox: false } }));
  unmount();
  render(<FoldersPage S={site({ on: false })} refresh={() => {}} onAttachLink={() => {}} />);
  openSite();
  expect((screen.getByLabelText(/Check edits here for errors/) as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByText(/On by default here/)).toBeNull();
});

test("a tile says how the folder stands: by its last catch-up, and by its date once that's old", () => {
  const now = Date.parse("2026-12-29T09:00:00"), l = (c?: Link["caughtUp"]) => ({ name: "site", path: "/Users/me/site", access: "write", added: "", caughtUp: c }) as Link;
  expect(standing(l(), undefined, { now })).toEqual({ status: "Not a repository" });
  expect(standing(l(), undefined, { now, unread: true })).toEqual({ status: "Reading…" });
  expect(standing(l(), undefined, { now, unread: true, why: "git took longer than 20 seconds." })).toEqual({ status: "Couldn't read", tone: "bad" });
  expect(standing(l(), repo(), { now })).toEqual({ status: "Not caught up yet" });
  expect(standing(l(caughtUp()), repo(), { now })).toEqual({ status: "Up to date", ok: true });
  expect(standing(l(caughtUp({ moved: 1 })), repo(), { now })).toEqual({ status: "Moved 1 commit", ok: true });
  expect(standing(l(caughtUp({ moved: 4 })), repo(), { now })).toEqual({ status: "Moved 4 commits", ok: true });
  expect(standing(l(caughtUp({ moved: 2, left: true })), repo(), { now })).toEqual({ status: "Left as it is", tone: "live" });
  expect(standing(l(caughtUp({ ok: false })), repo(), { now })).toEqual({ status: "Couldn't catch up", tone: "bad" });
  expect(standing(l(caughtUp({ at: "2026-12-08T03:30:00" })), repo(), { now })).toEqual({ status: "Caught up 12/08" });
  expect(standing(l(caughtUp()), repo(), { now, catching: true })).toEqual({ status: "Catching up…", tone: "live" });
});

test("a tile says a repository's own hooks changed since they were trusted, ahead of anything but a failure", () => {
  const now = Date.parse("2026-12-29T09:00:00"), changed = { state: "changed", sha256: "b".repeat(64), hooks: [], dropped: 0 };
  const l = (more: object, c?: Link["caughtUp"]) => ({ name: "site", path: "/Users/me/site", access: "write", added: "", caughtUp: c, ...more }) as Link;
  expect(standing(l({ repoHooks: changed }, caughtUp()), repo(), { now })).toEqual({ status: "Hooks changed", tone: "live" });
  expect(standing(l({ claudeHooks: { ...changed, skipped: [] } }, caughtUp({ left: true })), repo(), { now })).toEqual({ status: "Hooks changed", tone: "live" });
  expect(standing(l({ repoHooks: changed }), undefined, { now })).toEqual({ status: "Hooks changed", tone: "live" });
  expect(standing(l({ repoHooks: changed }, caughtUp({ ok: false })), repo(), { now })).toEqual({ status: "Couldn't catch up", tone: "bad" });
  expect(standing(l({ repoHooks: changed }), undefined, { now, unread: true, why: "git took longer than 20 seconds." })).toEqual({ status: "Couldn't read", tone: "bad" });
  expect(standing(l({ repoHooks: changed }, caughtUp()), repo(), { now, catching: true })).toEqual({ status: "Catching up…", tone: "live" });
  // Hooks that are trusted, or not trusted yet, leave the tile to say how the folder stands.
  expect(standing(l({ repoHooks: { ...changed, state: "trusted" }, claudeHooks: { ...changed, state: "untrusted", skipped: [] } }, caughtUp()), repo(), { now })).toEqual({ status: "Up to date", ok: true });
});

test("a tile says Up to date only of a branch that was compared with its remote, and that the folder is still on", () => {
  const now = Date.parse("2026-12-29T09:00:00"), l = (c?: Link["caughtUp"]) => ({ name: "site", path: "/Users/me/site", access: "write", added: "", caughtUp: c }) as Link;
  // Nothing to compare with: it says which, in a plain pill, however old the catch-up is.
  expect(standing(l(caughtUp({ uncompared: "remote", said: ["It has no remote, so there's nothing to catch it up from."] })), repo(), { now })).toEqual({ status: "No remote" });
  expect(standing(l(caughtUp({ uncompared: "remote", at: "2026-12-08T03:30:00" })), repo(), { now })).toEqual({ status: "No remote" });
  expect(standing(l(caughtUp({ uncompared: "upstream", branch: "pricing-page" })), repo("site", "pricing-page"), { now })).toEqual({ status: "Follows no branch" });
  expect(standing(l(caughtUp({ uncompared: "own" })), repo(), { now })).toEqual({ status: "Updated by Outpost" });
  expect(standing(l(caughtUp({ uncompared: "detached", branch: "" })), repo("site", "(detached)"), { now })).toEqual({ status: "On no branch" });
  // Main moved forward meanwhile is still said.
  expect(standing(l(caughtUp({ uncompared: "upstream", branch: "pricing-page", moved: 2 })), repo("site", "pricing-page"), { now })).toEqual({ status: "Moved 2 commits", ok: true });
  // On another branch since: what the catch-up came to was about the one it was on.
  expect(standing(l(caughtUp()), repo("site", "pricing-page"), { now })).toEqual({ status: "Branch switched" });
  expect(standing(l(caughtUp({ moved: 3 })), repo("site", "pricing-page"), { now })).toEqual({ status: "Branch switched" });
  expect(standing(l(caughtUp({ branch: "" })), repo("site", "main"), { now })).toEqual({ status: "Branch switched" });
  expect(standing(l(caughtUp({ ok: false })), repo("site", "pricing-page"), { now })).toEqual({ status: "Couldn't catch up", tone: "bad" });
  expect(standing(l(caughtUp({ left: true })), repo("site", "pricing-page"), { now })).toEqual({ status: "Left as it is", tone: "live" });
  // A record kept before the catch-up said what it compared reads as it did.
  expect(standing(l(caughtUp()), repo(), { now })).toEqual({ status: "Up to date", ok: true });
});

test("the panel of a folder that has switched branches says which one its last catch-up was on", async () => {
  repos = [repo("site", "pricing-page")];
  const S = withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", files: 12, caughtUp: caughtUp() }] } as Partial<CampState>);
  render(<FoldersPage S={S} refresh={() => {}} onAttachLink={() => {}} />);
  await waitFor(() => expect(says("site")).toBe("Branch switched"));
  openSite();
  expect(screen.getByText(/Last caught up 12\/29\/2026.*, by the clock, when it was on main: main is up to date with origin\/main\./)).toBeTruthy();
});

test("a repository is caught up from its own panel, by itself; a folder that isn't one has no such button", async () => {
  repos = [repo("site", "pricing-page")];
  const refresh = vi.fn();
  const S = withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", files: 12 }, { name: "notes", path: "/Users/me/notes", access: "read", files: 3 }] } as Partial<CampState>);
  render(<FoldersPage S={S} refresh={refresh} onAttachLink={() => {}} />);
  await waitFor(() => expect(says("site")).toBe("Not caught up yet"));
  openSite();
  expect(screen.getByText("pricing-page")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Catch up" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/repos/catch-up", body: { link: "site" } }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());

  expect(says("notes")).toBe("Not a repository");
  fireEvent.click(tile("notes"));
  expect(screen.getByText(/Not a git repository of its own/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Catch up" })).toBeNull();
  expect(screen.getByRole("button", { name: "Attach" })).toBeTruthy();
});

test("a folder git gives no answer about says so, with why, and the other folders' tiles say how they stand", async () => {
  repos = [repo("site", "pricing-page")];
  silent = [{ link: "stuck", why: "git worktree list took longer than 20 seconds." }];
  const S = withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", files: 12, caughtUp: caughtUp({ at: new Date().toISOString(), branch: "pricing-page" }) }, { name: "notes", path: "/Users/me/notes", access: "read", files: 3 }, { name: "stuck", path: "/Volumes/away/stuck", access: "write", files: 1 }] } as Partial<CampState>);
  render(<FoldersPage S={S} refresh={() => {}} onAttachLink={() => {}} />);
  await waitFor(() => expect(says("stuck")).toBe("Couldn't read"));
  expect(says("site")).toBe("Up to date");
  expect(says("notes")).toBe("Not a repository");
  fireEvent.click(tile("stuck"));
  expect(screen.getByText(/Git gave no answer about this folder/)).toBeTruthy();
  expect(screen.getByText("git worktree list took longer than 20 seconds.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Catch up" })).toBeNull();
});

test("what's typed for one folder and not saved doesn't follow to the next folder opened", () => {
  const S = withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", files: 12 }, { name: "notes", path: "/Users/me/notes", access: "write", files: 3 }] } as Partial<CampState>);
  render(<FoldersPage S={S} refresh={() => {}} onAttachLink={() => {}} />);
  openSite();
  fireEvent.change(screen.getByLabelText("Setup for new worktrees for site"), { target: { value: "npm ci" } });
  fireEvent.click(tile("notes"));
  expect((screen.getByLabelText("Setup for new worktrees for notes") as HTMLTextAreaElement).value).toBe("");
  expect((screen.getByRole("button", { name: "Save setup", hidden: true }) as HTMLButtonElement).disabled).toBe(true);
});

test("the panel says what the folder's last catch-up came to, and one that failed as a problem", async () => {
  repos = [repo()];
  const site = (c: Link["caughtUp"]) => withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", files: 12, caughtUp: c }] } as Partial<CampState>);
  const { unmount } = render(<FoldersPage S={site(caughtUp({ left: true, said: ["main is 3 commits behind origin/main, but links/site has edits that aren't committed, so its files were left as they are."] }))} refresh={() => {}} onAttachLink={() => {}} />);
  await waitFor(() => expect(says("site")).toBe("Left as it is"));
  openSite();
  expect(screen.getByText(/Last caught up 12\/29\/2026.*, by the clock: main is 3 commits behind origin\/main/)).toBeTruthy();
  unmount();

  render(<FoldersPage S={site(caughtUp({ ok: false, by: "you", said: ["Couldn't fetch from origin: no route."] }))} refresh={() => {}} onAttachLink={() => {}} />);
  await waitFor(() => expect(says("site")).toBe("Couldn't catch up"));
  openSite();
  expect(screen.getByText(/^Couldn't catch up 12\/29\/2026/)).toBeTruthy();
  expect(screen.getByText("Couldn't fetch from origin: no route.")).toBeTruthy();
});

test("the note under the tiles leads to Automatic work, where every folder is caught up each night", () => {
  const onOpenAutomatic = vi.fn();
  render(<FoldersPage S={withLinks()} refresh={() => {}} onAttachLink={() => {}} onOpenAutomatic={onOpenAutomatic} />);
  fireEvent.click(screen.getByRole("button", { name: "Automatic work" }));
  expect(onOpenAutomatic).toHaveBeenCalled();
});
