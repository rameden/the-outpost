// Settings → Folders: linking a folder without a project, and the folders already linked.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { FoldersPage } from "./FoldersPage.tsx";
import { camp, posts, show, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const withLinks = (over: Partial<CampState> = {}) => ({ ...camp(), links: [{ name: "site", path: "/Users/me/site", access: "read", files: 12 }], ...over }) as unknown as CampState;

test("Folders is a section of its own, beside Connectors", () => {
  show("folders", withLinks());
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
  expect((screen.getByLabelText("Can edit") as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByLabelText("Read-only") as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("button", { name: "Choose folder…" }) as HTMLButtonElement).disabled).toBe(true);
});

test("Attach hands the folder over", () => {
  const onAttachLink = vi.fn();
  render(<FoldersPage S={withLinks()} refresh={() => {}} onAttachLink={onAttachLink} />);
  fireEvent.click(screen.getByRole("button", { name: "Attach" }));
  expect(onAttachLink).toHaveBeenCalledWith(expect.objectContaining({ name: "site" }));
});

test("a folder's hooks: added as rows, and saved with the empty ones left out", async () => {
  const refresh = vi.fn();
  render(<FoldersPage S={withLinks()} refresh={refresh} onAttachLink={() => {}} />);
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
  expect(screen.getByText("Found here: TypeScript: typescript-language-server.")).toBeTruthy();
  expect(screen.queryByLabelText(/without the sandbox/)).toBeNull();
  fireEvent.click(screen.getByLabelText(/Check edits here for errors/));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/lsp", body: { name: "site", on: true, withoutSandbox: false } }));
  unmount();
  render(<FoldersPage S={site({ on: true })} refresh={() => {}} onAttachLink={() => {}} />);
  fireEvent.click(screen.getByLabelText(/without the sandbox/));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/lsp", body: { name: "site", on: true, withoutSandbox: true } }));
});

test("errors after an edit: on by default where the folder's TypeScript makes it so, until turned off", async () => {
  const site = (lsp?: object) => withLinks({ links: [{ name: "site", path: "/Users/me/site", access: "write", ...(lsp ? { lsp } : {}), lspFound: { onByDefault: true, typescript: "node_modules/.bin/typescript-language-server", python: null, sandbox: true } }] } as unknown as Partial<CampState>);
  const { unmount } = render(<FoldersPage S={site()} refresh={() => {}} onAttachLink={() => {}} />);
  expect(screen.getByText(/On by default here/)).toBeTruthy();
  const box = screen.getByLabelText(/Check edits here for errors/) as HTMLInputElement;
  expect(box.checked).toBe(true);
  fireEvent.click(box);
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links/lsp", body: { name: "site", on: false, withoutSandbox: false } }));
  unmount();
  render(<FoldersPage S={site({ on: false })} refresh={() => {}} onAttachLink={() => {}} />);
  expect((screen.getByLabelText(/Check edits here for errors/) as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByText(/On by default here/)).toBeNull();
});
