// The one model chooser: grouped (the caller's own choices, then Auto, Claude and each provider
// folded under its name), friendly names ("1M context"), and usable from the keyboard alone.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { ModelSelect, modelGroups, type Model } from "./ModelSelect.tsx";
import { friendlyModel, modelTitle } from "../utils/modelNames.ts";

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

test("a model's title, for a narrow place: no provider, no id, and no Claude in front", () => {
  expect(modelTitle("claude-sonnet-5-6")).toBe("Sonnet 5.6");
  expect(modelTitle("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
  expect(modelTitle("claude-sonnet-5[1m]", MODELS)).toBe("Sonnet 5 · 1M context");
  expect(modelTitle("auto:balanced")).toBe("Auto · Balanced");
  expect(modelTitle("openrouter:qwen-3", MODELS)).toBe("Qwen 3");
  // Not on the list, or listed by its id: read from the id.
  expect(modelTitle("gemini:gemini-4-neon")).toBe("Gemini 4 Neon");
  expect(modelTitle("openai:gpt-6.3-astra", [{ id: "openai:gpt-6.3-astra", name: "GPT-6.3-astra" }])).toBe("GPT-6.3 Astra");
  expect(modelTitle("openai:chatgpt-4o-latest")).toBe("ChatGPT-4o Latest");
  expect(modelTitle("openai:o3-mini")).toBe("o3-mini");
  expect(modelTitle("groq:openai/gpt-oss-120b", [{ id: "groq:openai/gpt-oss-120b", name: "openai/gpt-oss-120b" }])).toBe("GPT-OSS 120b");
  expect(modelTitle("openrouter:deepseek/deepseek-r1:free")).toBe("DeepSeek R1");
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

function Picker({ start = "claude-haiku-5-5", onPick = (_: string) => {} }) {
  const [v, setV] = useState(start);
  return <ModelSelect label="Model" value={v} models={MODELS} auto onChange={(x) => { setV(x); onPick(x); }} />;
}

const items = () => screen.queryAllByRole("radio").map((o) => o.textContent);

test("the button shows the choice; the picker opens with that choice's group unfolded, checked and focused", () => {
  render(<Picker />);
  const button = screen.getByRole("button", { name: "Model: Claude Haiku 5.5" });
  expect(button.getAttribute("aria-haspopup")).toBe("dialog");
  fireEvent.click(button);
  const menu = screen.getByRole("dialog", { name: "Model" });
  expect(within(menu).queryByRole("combobox")).toBeNull(); // no search: the composer's menu, as it is
  const heads = within(menu).getAllByRole("button").map((b) => [b.textContent, b.getAttribute("aria-expanded")]);
  expect(heads).toEqual([["Auto", "false"], ["Claude", "true"], ["Groq", "false"], ["OpenRouter", "false"]]);
  const chosen = within(menu).getByRole("radio", { checked: true });
  expect(chosen.textContent).toBe("Claude Haiku 5.5");
  expect(chosen.title).toBe("claude-haiku-5-5 · $1/M"); // the id and price, on hover
  expect(document.activeElement).toBe(chosen);
  fireEvent.click(screen.getByRole("button", { name: "Groq" }));
  expect(within(screen.getByRole("radiogroup", { name: "Groq" })).getAllByRole("radio").map((o) => o.textContent)).toEqual(["Llama 4"]);
});

test("from the keyboard: arrows to move, Right and Left to open and fold, Enter to pick, Esc to shut", () => {
  const onPick = vi.fn();
  render(<Picker onPick={onPick} />);
  const button = screen.getByRole("button", { name: /^Model:/ });
  fireEvent.keyDown(button, { key: "ArrowDown" });
  expect(screen.getByRole("dialog", { name: "Model" })).toBeTruthy();
  const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });
  expect(document.activeElement?.textContent).toBe("Claude Haiku 5.5");
  key("ArrowUp");
  expect(document.activeElement?.textContent).toBe("Claude Sonnet 5 · 1M context");
  key("ArrowLeft"); // folds Claude, and goes to its label
  expect(document.activeElement?.textContent).toBe("Claude");
  expect(items()).toEqual([]);
  key("ArrowUp");
  expect(document.activeElement?.textContent).toBe("Auto");
  key("ArrowRight");
  expect(items()).toEqual(["Balanced (recommended)", "Economy", "Quality"]);
  key("ArrowDown"); key("ArrowDown");
  fireEvent.click(document.activeElement!); // (Enter on a button is a click)
  expect(onPick).toHaveBeenCalledWith("auto:economy");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Model: Auto · Economy" }));

  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  const holder = vi.fn();
  document.addEventListener("keydown", holder);
  key("Escape"); // only the menu shuts, not the popover or dialog it's in
  document.removeEventListener("keydown", holder);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(holder).not.toHaveBeenCalled();
  expect(onPick).toHaveBeenCalledTimes(1);
});

test("a model stored with [1m] is picked and kept as it is", () => {
  const onPick = vi.fn();
  render(<Picker start="claude-sonnet-5" onPick={onPick} />);
  fireEvent.click(screen.getByRole("button", { name: "Model: Claude Sonnet 5" }));
  fireEvent.click(screen.getByRole("radio", { name: "Claude Sonnet 5 · 1M context" }));
  expect(onPick).toHaveBeenCalledWith("claude-sonnet-5[1m]");
});

test("while the list loads, the button says so and can't be opened", () => {
  render(<ModelSelect label="Model" value="" models={undefined} onChange={() => {}} />);
  const loading = screen.getByRole("button", { name: "Model: Loading models…" }) as HTMLButtonElement;
  expect(loading.disabled).toBe(true);
});
