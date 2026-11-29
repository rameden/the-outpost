// The one model chooser: grouped (the caller's own choices, Auto, Claude, then each provider),
// searched by name or id, friendly names ("1M context"), and usable from the keyboard alone.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { ModelSelect, filterGroups, modelGroups, type Model } from "./ModelSelect.tsx";
import { friendlyModel } from "../utils/modelNames.ts";

afterEach(cleanup);

const MODELS: Model[] = [
  { id: "claude-sonnet-5", name: "Claude Sonnet 5", efforts: [] },
  { id: "claude-sonnet-5[1m]", name: "", efforts: [] },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", efforts: [], price: "$1/M" },
  { id: "groq:llama-4", name: "Llama 4", efforts: [], provider: "Groq" },
  { id: "openrouter:qwen-3", name: "Qwen 3", efforts: [], provider: "OpenRouter" },
] as Model[];

test("friendly names: [1m] reads as 1M context, and a bare claude id is spelled out", () => {
  expect(friendlyModel("claude-sonnet-5[1m]", undefined, MODELS)).toBe("Claude Sonnet 5 · 1M context");
  expect(friendlyModel("claude-fable-5-2")).toBe("Claude Fable 5.2");
  expect(friendlyModel("auto:balanced")).toMatch(/^Auto/);
});

test("the groups: the caller's own first, then Auto, then Claude, then each provider by name", () => {
  const groups = modelGroups({ models: MODELS, auto: true, extras: [{ value: "", label: "Same as the camp" }], defaultModel: "claude-sonnet-5" });
  expect(groups.map((g) => g.name)).toEqual(["", "Auto", "Claude", "Groq", "OpenRouter"]);
  expect(groups[2].options.map((o) => o.label)).toEqual(["Claude Sonnet 5 (default)", "Claude Sonnet 5 · 1M context", "Claude Haiku 5.5"]);
  expect(groups[2].options[2].hint).toBe("claude-haiku-5-5 · $1/M");
  // A choice that's no longer listed is still shown for what it is.
  const gone = modelGroups({ models: MODELS, value: "claude-old-4" });
  expect(gone[0].options[0]).toMatchObject({ value: "claude-old-4", label: "Claude Old 4 (not available right now)" });
});

test("search narrows by name, by id, or by provider, every word counting", () => {
  const groups = modelGroups({ models: MODELS, auto: true });
  const values = (q: string) => filterGroups(groups, q).flatMap((g) => g.options.map((o) => o.value));
  expect(values("haiku")).toEqual(["claude-haiku-5-5"]);
  expect(values("groq:")).toEqual(["groq:llama-4"]);
  expect(values("1m context")).toEqual(["claude-sonnet-5[1m]"]);
  expect(values("openrouter")).toEqual(["openrouter:qwen-3"]);
  expect(values("sonnet nothing")).toEqual([]);
});

function Picker({ start = "claude-haiku-5-5", onPick = (_: string) => {} }) {
  const [v, setV] = useState(start);
  return <ModelSelect label="Model" value={v} models={MODELS} auto onChange={(x) => { setV(x); onPick(x); }} />;
}

test("the button shows the choice; opening it marks and highlights that choice", () => {
  render(<Picker />);
  const button = screen.getByRole("button", { name: "Model: Claude Haiku 5.5" });
  fireEvent.click(button);
  const list = screen.getByRole("listbox", { name: "Model" });
  const chosen = within(list).getByRole("option", { selected: true });
  expect(chosen.textContent).toContain("Claude Haiku 5.5");
  const search = screen.getByRole("combobox", { name: "Search: Model" });
  expect(document.activeElement).toBe(search);
  expect(search.getAttribute("aria-activedescendant")).toBe(chosen.id);
  expect(within(list).getByRole("group", { name: "Groq" })).toBeTruthy();
});

test("from the keyboard: type to filter, arrows to move, Enter to pick, Esc to shut", () => {
  const onPick = vi.fn();
  render(<Picker onPick={onPick} />);
  const button = screen.getByRole("button", { name: /^Model:/ });
  fireEvent.keyDown(button, { key: "l" }); // typing on the button opens it with that letter
  const search = screen.getByRole("combobox", { name: "Search: Model" }) as HTMLInputElement;
  expect(search.value).toBe("l");
  fireEvent.change(search, { target: { value: "sonnet" } });
  const active = () => document.getElementById(search.getAttribute("aria-activedescendant")!)?.textContent ?? "";
  expect(active()).toContain("Claude Sonnet 5");
  fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(active()).toContain("1M context");
  fireEvent.keyDown(search, { key: "ArrowDown" }); // round to the top
  expect(active()).not.toContain("1M context");
  fireEvent.keyDown(search, { key: "ArrowUp" });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onPick).toHaveBeenCalledWith("claude-sonnet-5[1m]"); // stored as it was, [1m] and all
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Model: Claude Sonnet 5 · 1M context" }));

  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  const again = screen.getByRole("combobox", { name: "Search: Model" });
  fireEvent.keyDown(again, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(onPick).toHaveBeenCalledTimes(1);
});

test("nothing found says so; while the list loads, the button says that", () => {
  const { rerender } = render(<ModelSelect label="Model" value="" models={undefined} onChange={() => {}} />);
  const loading = screen.getByRole("button", { name: "Model: Loading models…" }) as HTMLButtonElement;
  expect(loading.disabled).toBe(true);
  rerender(<ModelSelect label="Model" value="" models={MODELS} onChange={() => {}} inline />);
  fireEvent.change(screen.getByRole("combobox", { name: "Model" }), { target: { value: "gpt" } });
  expect(screen.getByText("No model matches “gpt”.")).toBeTruthy();
});
