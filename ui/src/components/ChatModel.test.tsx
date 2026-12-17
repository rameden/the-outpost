// The model for a conversation outside a project: a label beside the message box that opens a
// short menu (the Parts Catalog's ModelPicker): the default, then each provider as a label that opens to show its models.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { ChatModel } from "./ChatModel.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";

const MODELS = { live: true, models: [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", efforts: [] },
  { id: "groq:llama-fast", name: "Llama Fast", efforts: [], provider: "Groq" },
  { id: "gemini:gemini-flash", name: "Gemini Flash", efforts: [], provider: "Gemini" }] };
beforeEach(() => { forgetModelLists(); vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(MODELS)))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const S = { runtime: "claude-code", providers: [{ id: "groq", connected: true }, { id: "gemini", connected: true }] } as unknown as CampState;

const label = () => screen.getByRole("button", { name: /^Model for this conversation:/ });
const head = (name: string) => screen.getByRole("button", { name });
const items = () => screen.getAllByRole("radio").map((o) => o.textContent);
async function openMenu() {
  fireEvent.click(label());
  await waitFor(() => expect(head("Claude")).toBeTruthy());
  return screen.getByRole("dialog", { name: "Model for this conversation" });
}

test("the menu is the default and a folded label per provider; a label opens to its models; picking one names it", async () => {
  const onPick = vi.fn();
  const { rerender } = render(<ChatModel S={S} picked={undefined} onPick={onPick} />);
  expect(label().getAttribute("aria-label")).toBe("Model for this conversation: Default model");
  expect(label().className).toContain("composer-label");
  const menu = await openMenu();
  expect(within(menu).queryByRole("combobox")).toBeNull(); // no search
  expect(within(menu).queryByText(/With no @/)).toBeNull(); // no explanation
  expect(items()).toEqual(["Default model"]); // everything else folded
  expect(within(menu).getAllByRole("button", { expanded: false }).map((b) => b.textContent)).toEqual(["Auto", "Claude", "Groq", "Gemini"]);
  fireEvent.click(head("Groq"));
  expect(head("Groq").getAttribute("aria-expanded")).toBe("true");
  expect(items()).toEqual(["Default model", "Llama Fast"]);
  fireEvent.click(screen.getByRole("radio", { name: "Llama Fast" }));
  expect(onPick).toHaveBeenLastCalledWith("groq:llama-fast");
  expect(screen.queryByRole("dialog")).toBeNull(); // picked: the menu closes

  rerender(<ChatModel S={S} picked="groq:llama-fast" onPick={onPick} />);
  expect(label().getAttribute("aria-label")).toBe("Model for this conversation: Groq · Llama Fast");
  expect(label().className).toContain("changed");
  expect(label().title).toMatch(/answered by Groq · Llama Fast, from this message on/);
});

test("it opens with the chosen model's provider unfolded; the default takes you back; a missing model is shown for what it is", async () => {
  const onPick = vi.fn();
  const { rerender } = render(<ChatModel S={S} picked={undefined} standing="gemini:gemini-flash" onPick={onPick} />);
  await waitFor(() => expect(label().getAttribute("aria-label")).toBe("Model for this conversation: Gemini · Gemini Flash"));
  expect(label().title).not.toMatch(/from this message on/); // it's what the conversation already runs on
  await openMenu();
  expect(head("Gemini").getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("radio", { checked: true }).textContent).toBe("Gemini Flash");
  fireEvent.click(head("Gemini")); // and folds again
  expect(items()).toEqual(["Default model"]);
  fireEvent.click(screen.getByRole("radio", { name: "Default model" }));
  expect(onPick).toHaveBeenLastCalledWith(null);
  rerender(<ChatModel S={S} picked={null} standing="gemini:gemini-flash" onPick={onPick} />);
  expect(label().getAttribute("aria-label")).toBe("Model for this conversation: Default model");

  rerender(<ChatModel S={S} picked={undefined} standing="groq:gone" onPick={onPick} />);
  expect(label().getAttribute("aria-label")).toBe("Model for this conversation: groq:gone");
  await openMenu();
  expect(screen.getByRole("radio", { checked: true }).textContent).toBe("groq:gone (not available right now)");
  // Escape, from where the keyboard is (the chosen line), shuts it and puts the keyboard back on the label.
  expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(label());
  // From the label too, while the list is open.
  await openMenu();
  label().focus();
  fireEvent.keyDown(label(), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a press outside shuts the menu; a press on the label shuts it too", async () => {
  render(<><ChatModel S={S} picked={undefined} onPick={() => {}} /><p>elsewhere</p></>);
  await openMenu();
  fireEvent.pointerDown(screen.getByText("elsewhere"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await openMenu();
  fireEvent.click(label());
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Auto is a provider like the others, Balanced recommended; picked, it's named as Auto with its preference", async () => {
  const onPick = vi.fn();
  const { rerender } = render(<ChatModel S={S} picked={undefined} onPick={onPick} />);
  await openMenu();
  fireEvent.click(head("Auto"));
  expect(within(screen.getByRole("radiogroup", { name: "Auto" })).getAllByRole("radio").map((o) => o.textContent)).toEqual([
    "Balanced (recommended)", "Economy", "Quality"]);
  fireEvent.click(screen.getByRole("radio", { name: "Economy" }));
  expect(onPick).toHaveBeenLastCalledWith("auto:economy");
  rerender(<ChatModel S={S} picked={undefined} standing="auto:economy" onPick={onPick} />);
  expect(label().getAttribute("aria-label")).toBe("Model for this conversation: Auto · Economy");
  await openMenu();
  expect(head("Auto").getAttribute("aria-expanded")).toBe("true");
  expect(screen.queryByText(/not available right now/)).toBeNull();
});
