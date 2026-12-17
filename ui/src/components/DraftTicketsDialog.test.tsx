// Turning a note into tickets: the drafts come back, you keep, reword or drop each, and they're filed together.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DraftTicketsDialog } from "./DraftTicketsDialog.tsx";
import { S, setUp, tearDown } from "./tickets.fixtures.ts";

beforeEach(setUp);
afterEach(tearDown);

const DRAFTS = [
  { title: "Follow the system's setting", criteria: ["It follows the system", "It can be forced on"], description: "Asked for **twice**." },
  { title: "Keep the choice after a restart", criteria: ["It survives a restart"] },
  { title: "Try a sepia look", criteria: [] },
];
const ASK = { text: "Dark mode follow-ups", kind: "note" as const, title: "Dark mode", from: { kind: "note" as const, id: "n1", title: "Dark mode" } };

test("the drafts, each kept, reworded or dropped; the count is in the button and they're filed under the project picked", async () => {
  const sent: any[] = [];
  let answer: () => Response = () => new Response(JSON.stringify({ ok: true, drafts: DRAFTS }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    sent.push({ url, body });
    if (url === "/api/tickets/draft") return answer();
    return new Response(JSON.stringify({ tickets: [], made: [{ key: "MAE-5" }, { key: "MAE-6" }] }));
  }));
  // The first ask fails: it says so, and Try again asks again.
  answer = () => new Response(JSON.stringify({ error: "The model didn't answer." }), { status: 502 });
  const onFiled = vi.fn();
  render(<DraftTicketsDialog S={S(false)} ask={ASK} onFiled={onFiled} />);
  const dialog = screen.getByRole("dialog", { name: "Turn “Dark mode” into tickets" });
  expect(within(dialog).getByRole("status").textContent).toContain("Reading the note and splitting it into pieces of work…");
  expect(await within(dialog).findByText("The model didn't answer.")).toBeTruthy();
  answer = () => new Response(JSON.stringify({ ok: true, drafts: DRAFTS }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));

  await within(dialog).findByLabelText("Title of ticket 1");
  const primary = () => dialog.querySelector<HTMLButtonElement>(".pc-dialog__foot .pc-btn--primary")!;
  expect(primary().textContent).toBe("File 3 tickets");
  // What done means, opened from each row's line.
  fireEvent.click(within(dialog).getByRole("button", { name: /2 criteria and a description/ }));
  expect(within(dialog).getByText("It can be forced on")).toBeTruthy();
  expect(within(dialog).getByText("twice").tagName).toBe("STRONG");
  // Drop one, reword one.
  fireEvent.click(within(dialog).getByLabelText("File “Try a sepia look”"));
  expect(within(dialog).getByLabelText("Title of ticket 3").closest("li")!.className).toContain("pc-drafts__row--off");
  fireEvent.change(within(dialog).getByLabelText("Title of ticket 2"), { target: { value: "Remember the choice" } });
  expect(primary().textContent).toBe("File 2 tickets");
  fireEvent.change(within(dialog).getByLabelText("File under"), { target: { value: "p1" } });
  fireEvent.click(primary());
  await waitFor(() => expect(onFiled).toHaveBeenCalled());
  expect(sent.find((c) => c.body?.action === "createMany")!.body).toEqual({
    action: "createMany", project: "p1", from: ASK.from,
    tickets: [{ title: "Follow the system's setting", criteria: ["It follows the system", "It can be forced on"], description: "Asked for **twice**." }, { title: "Remember the choice", criteria: ["It survives a restart"] }],
  });
});

test("with none kept there's nothing to file", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, drafts: DRAFTS.slice(2) }))));
  render(<DraftTicketsDialog S={S(false)} ask={{ ...ASK, title: undefined }} />);
  const dialog = screen.getByRole("dialog", { name: "Turn the note into tickets" });
  fireEvent.click(await within(dialog).findByLabelText("File “Try a sepia look”"));
  const primary = dialog.querySelector<HTMLButtonElement>(".pc-dialog__foot .pc-btn--primary")!;
  expect(primary.textContent).toBe("File tickets");
  expect(primary.disabled).toBe(true);
});
