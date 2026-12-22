// Settings → Approvals: the approval level, the allow-lists, and what another machine may change.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { Settings } from "./Settings.tsx";
import { ConfirmHost } from "../components/Confirm.tsx";
import { camp, posts, show, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("the approval level, the allow-list, and removing an always-allowed command", async () => {
  const { refresh } = show("approvals");
  expect((screen.getByRole("radio", { name: /Allow safe commands/ }) as HTMLInputElement).checked).toBe(true);
  await act(async () => { fireEvent.click(screen.getByRole("radio", { name: /Ask every time/ })); });
  fireEvent.change(screen.getByLabelText("Allowed command prefixes"), { target: { value: "npm run build\npytest" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save allowed command prefixes" })); });
  fireEvent.click(screen.getByRole("button", { name: /\d+ commands?$/ })); // the always-allowed list is folded
  expect(screen.getByText("Every folder")).toBeTruthy(); // kept before the folder was saved with each one
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove npm test -- --watch=false (Every folder)" })); });
  expect(posts).toEqual([
    { path: "/api/approvals", body: { level: "ask" } },
    { path: "/api/shell", body: { allow: ["npm run build", "pytest"] } },
    { path: "/api/shell", body: { exact: [] } },
  ]);
  expect(refresh).toHaveBeenCalledTimes(3);
});

test("always-allowed commands fold to a count, can be searched, and are all removed only once you confirm", async () => {
  const exact = ["npm test -- --watch=false", "cd /repo && pnpm exec jest one.test.ts 2>&1 | tail -30", "pnpm lint"];
  const refresh = vi.fn();
  render(<><Settings S={camp({ exact })} section="approvals" setSection={() => {}} refresh={refresh} onAttachLink={() => {}} onClose={() => {}} /><ConfirmHost /></>);
  const fold = screen.getByText("3 commands").closest(".exact-fold") as HTMLElement;
  expect(within(fold).getByRole("button", { name: "3 commands" }).getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(within(fold).getByRole("button", { name: "3 commands" }));
  expect(within(fold).getByRole("button", { name: "3 commands" }).getAttribute("aria-expanded")).toBe("true");
  fireEvent.change(screen.getByLabelText("Search always-allowed commands"), { target: { value: "PNPM" } });
  expect(within(fold).getByText("2 of 3 match")).toBeTruthy();
  expect(within(fold).queryByText("npm test -- --watch=false")).toBeNull();
  expect(within(fold).getAllByRole("button", { name: /^Remove .+ \(Every folder\)$/ })).toHaveLength(2);

  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove all" })); });
  expect(posts).toEqual([]); // asked first: nothing is removed yet
  const sure = screen.getByRole("alertdialog");
  expect(within(sure).getByText("Remove all 3 always-allowed commands?")).toBeTruthy();
  await act(async () => { fireEvent.click(within(sure).getByRole("button", { name: "Remove all" })); });
  expect(posts).toEqual([{ path: "/api/shell", body: { exact: [] } }]);
});

test("an always-allowed command shows the folder it holds in, and is removed from that folder alone", async () => {
  const S = camp({ exact: ["pnpm lint"] });
  S.settings.allowedIn = [
    { folder: "/repos/web", where: "links/web", allow: ["pnpm exec jest *"], exact: ["pnpm lint"] },
    { folder: "/outposts/mae", where: null, allow: [], exact: ["node tools/report.mjs"] },
    { folder: "/repos/gone", where: "/repos/gone", allow: [], exact: ["make check"] },
  ];
  const refresh = vi.fn();
  render(<><Settings S={S} section="approvals" setSection={() => {}} refresh={refresh} onAttachLink={() => {}} onClose={() => {}} /><ConfirmHost /></>);
  const fold = screen.getByText("5 commands").closest(".exact-fold") as HTMLElement;
  fireEvent.click(within(fold).getByRole("button", { name: "5 commands" }));
  const row = (line: string, where: string) => within(fold).getByRole("button", { name: `Remove ${line} (${where})` }).closest("li") as HTMLElement;
  // The same line kept twice is two entries: one for every folder, one for the folder it was approved in.
  expect(within(row("pnpm lint", "Every folder")).getByText("Every folder")).toBeTruthy();
  expect(within(row("pnpm lint", "links/web")).getByText("links/web")).toBeTruthy();
  expect(within(row("node tools/report.mjs", "This camp's folder")).getByText("This camp's folder")).toBeTruthy();
  expect(within(row("make check", "/repos/gone")).getByText("/repos/gone")).toBeTruthy(); // a folder that isn't linked any more: its path
  // A pattern says it covers more than the one command.
  expect(within(row("pnpm exec jest *", "links/web")).getByText("and commands like it")).toBeTruthy();
  expect(within(row("pnpm lint", "links/web")).queryByText("and commands like it")).toBeNull();
  // Search finds a folder as well as a command.
  fireEvent.change(screen.getByLabelText("Search always-allowed commands"), { target: { value: "links/web" } });
  expect(within(fold).getByText("2 of 5 match")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Search always-allowed commands"), { target: { value: "" } });

  await act(async () => { fireEvent.click(within(fold).getByRole("button", { name: "Remove pnpm lint (links/web)" })); });
  await act(async () => { fireEvent.click(within(fold).getByRole("button", { name: "Remove pnpm exec jest * (links/web)" })); });
  await act(async () => { fireEvent.click(within(fold).getByRole("button", { name: "Remove pnpm lint (Every folder)" })); });
  expect(posts).toEqual([
    { path: "/api/shell/forget", body: { folder: "/repos/web", kind: "exact", line: "pnpm lint" } },
    { path: "/api/shell/forget", body: { folder: "/repos/web", kind: "allow", line: "pnpm exec jest *" } },
    { path: "/api/shell", body: { exact: [] } },
  ]);
  posts.length = 0;
  await act(async () => { fireEvent.click(within(fold).getByRole("button", { name: "Remove all" })); });
  const sure = screen.getByRole("alertdialog");
  expect(within(sure).getByText("Remove all 5 always-allowed commands?")).toBeTruthy();
  await act(async () => { fireEvent.click(within(sure).getByRole("button", { name: "Remove all" })); });
  expect(posts).toEqual([{ path: "/api/shell", body: { exact: [] } }, { path: "/api/shell/forget", body: { all: true } }]);
});

test("what was allowed with no folder is said once: it applies in every folder, until you say to keep it", async () => {
  localStorage.removeItem("camp-every-folder-noted");
  // Nothing without a folder: nothing to say.
  show("approvals", camp({ allow: [], exact: [], allowedIn: [{ folder: "/code/web", where: "links/web", allow: ["npm test *"], exact: [] }] }));
  expect(screen.queryByText(/in every folder$/)).toBeNull();
  cleanup();
  // One line of the allow-list and one command kept before folders: both count.
  show("approvals");
  const note = screen.getByText("2 lines you allowed apply in every folder").closest(".pc-banner") as HTMLElement;
  expect(note.textContent).toMatch(/have no folder: each runs without asking in every linked folder .* Remove the ones you don't want below, or keep them\./);
  await act(async () => { fireEvent.click(within(note).getByRole("button", { name: "Keep them" })); });
  expect(screen.queryByText("2 lines you allowed apply in every folder")).toBeNull();
  expect(posts).toEqual([]); // nothing is moved or removed by keeping them
  // And it stays said: opened again, it isn't shown.
  cleanup();
  show("approvals");
  expect(screen.queryByText("2 lines you allowed apply in every folder")).toBeNull();
  localStorage.removeItem("camp-every-folder-noted");
  cleanup();
  show("approvals", camp({ allow: [], exact: ["pnpm lint"] }));
  expect(screen.getByText("1 line you allowed applies in every folder")).toBeTruthy();
  localStorage.removeItem("camp-every-folder-noted");
});

test("the sandbox level is off where the sandbox isn't available", () => {
  const S = { ...camp(), sandbox: { on: false, available: false } } as CampState;
  show("approvals", S);
  expect((screen.getByRole("radio", { name: /Sandbox the rest/ }) as HTMLInputElement).disabled).toBe(true);
});

test("god mode is a level of its own, there with or without a sandbox", async () => {
  const S = { ...camp(), sandbox: { on: false, available: false } } as CampState;
  show("approvals", S);
  const god = screen.getByRole("radio", { name: /God mode/ }) as HTMLInputElement;
  expect(god.disabled).toBe(false);
  await act(async () => { fireEvent.click(god); });
  expect(posts).toEqual([{ path: "/api/approvals", body: { level: "god" } }]);
});

test("from another machine: what would loosen approvals says it's changed on the camp's own machine; stricter still saves", async () => {
  const S = { ...camp({ deny: ["git push*"], allow: ["npm run build"], exact: [] }), here: false } as CampState;
  show("approvals", S);
  expect(screen.getByText(/You're on another machine/)).toBeTruthy();
  // The level goes down, not up.
  expect((screen.getByRole("radio", { name: /Ask every time/ }) as HTMLInputElement).disabled).toBe(false);
  for (const up of [/Sandbox the rest/, /God mode/]) expect((screen.getByRole("radio", { name: up }) as HTMLInputElement).disabled).toBe(true);
  expect(screen.getAllByText("Raised only on the camp's own machine.").length).toBe(2);
  // The reviewer and editing the camp's own code are off, and can't be turned on from here.
  const switches = screen.getAllByRole("checkbox") as HTMLInputElement[];
  expect(switches.filter((b) => b.disabled).length).toBe(2);
  expect(screen.getAllByText("Turned on only on the camp's own machine.").length).toBe(2);
  // A new allowed prefix isn't saved from here, and says why; taking one out is.
  const allow = screen.getByLabelText("Allowed command prefixes");
  const saveAllow = screen.getByRole("button", { name: "Save allowed command prefixes" }) as HTMLButtonElement;
  fireEvent.change(allow, { target: { value: "npm run build\npytest" } });
  expect(saveAllow.disabled).toBe(true);
  expect(screen.getByText(/Lines are added only on the camp's own machine/)).toBeTruthy();
  fireEvent.change(allow, { target: { value: "" } });
  expect(saveAllow.disabled).toBe(false);
  await act(async () => { fireEvent.click(saveAllow); });
  // "Never run" the other way round: a line more is saved, a line gone isn't.
  const deny = screen.getByLabelText("Commands that never run");
  const saveDeny = screen.getByRole("button", { name: "Save commands that never run" }) as HTMLButtonElement;
  fireEvent.change(deny, { target: { value: "" } });
  expect(saveDeny.disabled).toBe(true);
  expect(screen.getByText(/Lines are changed or taken out only on the camp's own machine/)).toBeTruthy();
  fireEvent.change(deny, { target: { value: "git push*\nrm -rf *" } });
  await act(async () => { fireEvent.click(saveDeny); });
  expect(posts).toEqual([{ path: "/api/shell", body: { allow: [""] } }, { path: "/api/shell", body: { deny: ["git push*", "rm -rf *"] } }]);
});

test("on the camp's own machine nothing on Approvals is held back", () => {
  show("approvals", { ...camp(), here: true } as CampState);
  expect(screen.queryByText(/You're on another machine/)).toBeNull();
  expect((screen.getByRole("radio", { name: /God mode/ }) as HTMLInputElement).disabled).toBe(false);
  expect((screen.getAllByRole("checkbox") as HTMLInputElement[]).some((b) => b.disabled)).toBe(false);
});

test("the camp's own hooks: when a conversation starts or a message is sent, with no tools to pick", async () => {
  const { refresh } = show("approvals");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add hook" })); });
  const when = screen.getByLabelText("When hook 1 runs") as HTMLSelectElement;
  expect([...when.options].map((o) => o.textContent)).toEqual(["When a conversation starts", "When you send a message"]);
  expect(screen.queryByLabelText("Tools hook 1 is for")).toBeNull();
  fireEvent.change(when, { target: { value: "UserPromptSubmit" } });
  fireEvent.change(screen.getByLabelText("Command of hook 1"), { target: { value: "  ./policy.sh " } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save hooks" })); });
  expect(posts).toEqual([{ path: "/api/camp-hooks", body: { hooks: [{ event: "UserPromptSubmit", command: "./policy.sh" }] } }]);
  expect(refresh).toHaveBeenCalledTimes(1);
});
