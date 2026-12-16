// A change to the rules, waiting for your say (RuleCard): the rule before and after, its evidence and
// the notes it replaces; approved as written or edited, turned down with a reason, several at once.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Proposal, RuleProposal } from "../types/camp.ts";
import { ProposalCard } from "./ProposalCard.tsx";
import { AllAtOnce } from "../components/Inbox.tsx";
import { keep, said, trade } from "./memory.fixtures.ts";

const posts: { path: string; body: any }[] = [];
let answer: (path: string, body: any) => Response = () => new Response(JSON.stringify({ ok: true }));
const asked: object[] = [];
const hear = (ev: Event) => asked.push((ev as CustomEvent).detail);
beforeEach(() => {
  posts.length = 0; asked.length = 0; answer = () => new Response(JSON.stringify({ ok: true }));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => { const body = JSON.parse(String(init?.body ?? "{}")); posts.push({ path, body }); return answer(path, body); }));
  window.addEventListener("camp:ask", hear);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.removeEventListener("camp:ask", hear); });

const card = (p: Proposal, refresh: () => void = () => {}) => { render(<ul><ProposalCard p={p} refresh={refresh} /></ul>); return within(screen.getByRole("listitem", { name: /Scribe's rules|Camp-wide rules/ })); };

test("a trade shows the rule now and what it becomes, where it came from, and the notes approving it takes out", async () => {
  const refresh = vi.fn();
  const c = card(trade, refresh);
  expect(c.getByText("Trade one rule for another?")).toBeTruthy();
  expect(c.getByText(/^Scribe's rules · proposed by scribe$/)).toBeTruthy();
  // The rule in force against the one it would become, as a diff; the draft opens to edit.
  expect([...c.getByRole("table").querySelectorAll(".pc-diff__code")].map((x) => x.textContent)).toEqual(["Use British spelling", "Write in British English, in sentence case"]);
  fireEvent.click(c.getByRole("button", { name: "Edit the draft" }));
  expect((c.getByLabelText("The rule") as HTMLTextAreaElement).value).toBe("Write in British English, in sentence case");
  expect(c.getByText("42 of 200 characters")).toBeTruthy();
  expect((c.getByLabelText(/^Why/) as HTMLInputElement).value).toBe("The docs are British");
  expect(c.getByText("Why retire the old one: It's covered by the new one")).toBeTruthy();
  expect(c.getByText("Approving takes out these 2 notes").nextElementSibling!.textContent).toBe("Use British spelling in docs (Scribe's memory)Headings in sentence case (Scribe's memory)");
  // Evidence: a run links to its conversation; a note says what it said.
  fireEvent.click(c.getByRole("button", { name: "Write the release notes" }));
  expect(asked).toEqual([{ do: "open-conversation", id: "t1" }]);
  expect(c.getByText("a note: Headings in sentence case")).toBeTruthy();
  // Edit, then approve: your words and why go with it.
  fireEvent.change(c.getByLabelText("The rule"), { target: { value: "Write in British English" } });
  fireEvent.change(c.getByLabelText(/^Why/), { target: { value: "UK readers" } });
  fireEvent.click(c.getByRole("button", { name: "Trade them" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/proposal", body: { id: "p3", action: "approve", text: "Write in British English", why: "UK readers" } }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
});

test("an add with steps shows them with the rule, so both are seen before approving; a skill it couldn't add shows why", async () => {
  const add: RuleProposal = { ...trade, id: "p9", change: "add", rules: undefined, before: [], reason: undefined, after: "To sign a pushed commit, follow the signed-amend skill",
    skill: { owner: "scribe", name: "signed-amend", description: "Add a signature to a pushed commit", instructions: "1. git commit --amend -S --no-edit\n2. git push --force-with-lease" },
    failed: "Its steps couldn't be added as a skill, so the rule wasn't applied: There's already a skill named shared/signed-amend" };
  const c = card(add);
  expect(c.getByText("Approving adds its steps as a skill too: scribe/signed-amend").nextElementSibling!.querySelector("pre")!.textContent).toBe("1. git commit --amend -S --no-edit\n2. git push --force-with-lease");
  expect(c.getByText(/already a skill named shared\/signed-amend/)).toBeTruthy();
  fireEvent.click(c.getByRole("button", { name: "Make it a rule" }));
  await waitFor(() => expect(posts.at(-1)?.body).toMatchObject({ id: "p9", action: "approve" }));
});

test("turned down with a reason; too long can't be approved; a full place's refusal shows on the card", async () => {
  const c = card(trade);
  fireEvent.click(c.getByRole("button", { name: "Turn down…" }));
  fireEvent.change(c.getByLabelText("Why not"), { target: { value: "Spelling isn't a rule" } });
  fireEvent.click(c.getByRole("button", { name: "Turn it down" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/proposal", body: { id: "p3", action: "dismiss", reason: "Spelling isn't a rule" } }));
  cleanup();

  const c2 = card(trade);
  fireEvent.click(c2.getByRole("button", { name: "Edit the draft" }));
  fireEvent.change(c2.getByLabelText("The rule"), { target: { value: "x".repeat(201) } });
  expect(c2.getByText(/^201 of 200 characters: a rule is one short line/)).toBeTruthy();
  expect((c2.getByRole("button", { name: "Trade them" }) as HTMLButtonElement).disabled).toBe(true);
  cleanup();

  // Refused when approved (the place filled up): the reason stays on the card, from the server's own record too.
  answer = () => new Response(JSON.stringify({ error: "The rules for scribe are full (20 of 20). Retire or merge one before adding another." }), { status: 400 });
  const c3 = card(trade);
  fireEvent.click(c3.getByRole("button", { name: "Trade them" }));
  expect((await c3.findByRole("alert")).textContent).toMatch(/full \(20 of 20\)/);
  cleanup();
  const c4 = card({ ...trade, failed: "The rules for scribe are full (20 of 20)." });
  expect(said(c4.getByRole("alert"))).toBe("The rules for scribe are full (20 of 20).");
});

test("a retire and a move change no words: there's nothing to edit, only to approve", async () => {
  const retire: RuleProposal = { ...trade, id: "p4", change: "retire", after: "", why: undefined, replaces: [], evidence: [], reason: "Hasn't come up in nine weeks" };
  const c = card(retire);
  expect(c.getByText("Retire this rule?")).toBeTruthy();
  expect(c.queryByLabelText("The rule")).toBeNull();
  expect(c.getByText(/^No longer loaded\./)).toBeTruthy();
  fireEvent.click(c.getByRole("button", { name: "Retire it" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/proposal", body: { id: "p4", action: "approve" } }));
  cleanup();
  const move: RuleProposal = { ...trade, id: "p5", change: "move", after: "Use British spelling", to: "camp", toName: "everyone", reason: undefined, replaces: [], evidence: [] };
  const m = card(move);
  expect(m.getByText(/^Scribe's rules to everyone's rules · proposed by scribe$/)).toBeTruthy();
  expect(m.getByText("Use British spelling", { selector: ".rule-after" })).toBeTruthy();
  expect(m.getByText("Its why: The docs are British")).toBeTruthy();
});

test("a retire card can mark the rule never to retire on its own, which turns the retirement down", async () => {
  const refresh = vi.fn();
  const quiet: RuleProposal = { ...trade, id: "p5", change: "retire", after: "", why: undefined, replaces: [], evidence: [], reason: "It hasn't borne on a run in 16 weeks." };
  const c = card(quiet, refresh);
  const box = c.getByLabelText("Never retire on its own") as HTMLInputElement;
  expect(box.checked).toBe(false);
  fireEvent.click(box);
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(posts).toEqual([
    { path: "/api/rules/never-retire", body: { id: "r_scribe1", on: true } },
    { path: "/api/memory/proposal", body: { id: "p5", action: "dismiss", reason: "You marked it never to retire on its own." } },
  ]);
  // Only a retirement offers it.
  cleanup();
  expect(card(trade).queryByLabelText("Never retire on its own")).toBeNull();
});

test("several rule changes approved at once, each on its own; what's refused is said", async () => {
  const add: RuleProposal = { ...trade, id: "p6", change: "add", rules: undefined, before: [], reason: undefined };
  const refresh = vi.fn();
  answer = (path) => path === "/api/rules/settle" ? new Response(JSON.stringify({ results: [{ id: "p3", ok: true }, { id: "p6", ok: false, error: "full" }] })) : new Response("{}");
  render(<AllAtOnce proposals={[trade, add, keep]} refresh={refresh} />);
  fireEvent.click(screen.getByRole("button", { name: "Approve all 2 rule changes" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/rules/settle", body: { ids: ["p3", "p6"], action: "approve", bulk: true } })); // bulk: none of them counts toward trust
  expect(said(await screen.findByRole("alert"))).toBe("Approved 1 of 2. The rest are still here, each saying why.");
  expect(refresh).toHaveBeenCalled();
  // A suggestion to keep a note isn't among them: "Keep all" is for those, and there's only one.
  expect(screen.queryByRole("button", { name: /^Keep all/ })).toBeNull();
});
