// Settings → Models: plans and keys as tiles that open a panel, connecting a provider with a key, forgetting
// it, what runs the crew, which models Auto may use, and the small-jobs model.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState, ProviderState } from "../types/camp.ts";
import { ConfirmHost } from "../components/Confirm.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { ModelsPage } from "./ModelsPage.tsx";
import { OwnerModels } from "./OwnerModels.tsx";
import { stubSettings } from "../../../tests/helpers/chatgpt-plan.ts";

const posts: { path: string; body: any }[] = [];
let answer: (path: string) => Response = () => new Response(JSON.stringify({ ok: true }));
const MODELS = { live: true, models: [
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", efforts: [] },
  { id: "groq:llama-fast", name: "Llama Fast", efforts: [], provider: "Groq" },
  { id: "openrouter:meta/llama:free", name: "Llama (free)", efforts: [], provider: "OpenRouter", free: true, price: "free" }] };
let routing: object = { policy: "auto-test.1", arms: [], matchedTasks: 0 };
beforeEach(() => {
  routing = { policy: "auto-test.1", arms: [], matchedTasks: 0 };
  posts.length = 0; forgetModelLists(); answer = () => new Response(JSON.stringify({ ok: true }));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/models") return new Response(JSON.stringify(MODELS));
    if (path === "/api/routing") return new Response(JSON.stringify(routing));
    if (path === "/api/runners") return new Response(JSON.stringify({ runners: [] }));
    posts.push({ path, body: JSON.parse(String(init?.body ?? "{}")) });
    return answer(path);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const prov = (id: string, name: string, more: Partial<ProviderState> = {}): ProviderState => ({ id: id as ProviderState["id"], name, connected: false, keysAt: `https://example.com/${id}`, privacy: `${name}'s note on what it does with your data.`, models: 0, free: 0, approved: false, ...more });
// Click a plan's or key's tile, which opens its panel (and shuts any other).
const tile = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
const openTile = (name: string) => fireEvent.click(tile(name));
const spend = { guessed: { today: 0, week: 0, total: 0 } };
const state = (providers: ProviderState[], smallModel: string | null = null) => ({ runtime: "claude-code", providers, settings: { smallModel }, spend }) as unknown as CampState;

test("no plan by default, remotely or when disabled; separate metered label only when enabled", async () => {
  const S = state([prov("openai", "OpenAI")]);
  const refresh = vi.fn();
  const read = vi.fn(async () => ({ enabled: true, profiles: [], attempt: { state: "idle" }, revocationUnconfirmed: false,
    connection: { signedIn: false, planPermission: "unknown", astraVerified: false } } as const));
  const plan = stubSettings({ status: read });
  const view = render(<ModelsPage S={S} refresh={refresh} />);
  expect(screen.queryByText("ChatGPT plan")).toBeNull();
  openTile("OpenAI");
  expect(screen.getByRole("region", { name: "OpenAI" })).toBeTruthy();
  view.rerender(<ModelsPage S={{ ...S, here: false }} refresh={refresh} plan={plan} />);
  expect(read).not.toHaveBeenCalled();
  view.rerender(<ModelsPage S={S} refresh={refresh} plan={plan} />);
  // The key's card says it's the metered one while the plan is on; its panel keeps the tile's name.
  expect(await within(screen.getByRole("region", { name: "OpenAI" })).findByRole("heading", { name: "OpenAI API · metered" })).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: /^ChatGPT plan/ }));
  await screen.findByText("Continue with ChatGPT");
  expect(screen.queryByRole("region", { name: "OpenAI" })).toBeNull(); // one panel at a time
  view.rerender(<ModelsPage S={S} refresh={refresh} plan={stubSettings({ status: async () => ({ enabled: false }) })} />);
  await waitFor(() => expect(screen.queryByText("ChatGPT plan")).toBeNull());
  openTile("OpenAI");
  expect(screen.getByRole("region", { name: "OpenAI" })).toBeTruthy();
  expect(posts).toEqual([]);
});

test("plan off with a kept sign-in: unlock, then Sign out through the owner lease, keeping an unconfirmed revocation's warning", async () => {
  const seen: { path: string; lease: string | null }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/models") return new Response(JSON.stringify(MODELS));
    if (path === "/api/routing") return new Response(JSON.stringify(routing));
    if (path === "/api/runners") return new Response(JSON.stringify({ runners: [] }));
    seen.push({ path, lease: new Headers(init?.headers).get("x-plan-owner") });
    if (path === "/api/chatgpt-plan/unlock") return Response.json({ lease: "a".repeat(64) });
    if (path === "/api/chatgpt-plan/status") return Response.json({ enabled: false, signOut: { registrationRefs: ["p1"], revocationUnconfirmed: false } });
    if (path === "/api/chatgpt-plan/signout") return Response.json({ ok: true, value: { enabled: false, signOut: { registrationRefs: [], revocationUnconfirmed: true } } });
    return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
  }));
  const S = { ...state([]), here: true } as CampState;
  const view = render(<OwnerModels S={S} refresh={vi.fn()} />);
  expect(screen.queryByRole("button", { name: /Unlock/ })).toBeNull(); // no kept sign-in: nothing to offer
  view.rerender(<OwnerModels S={{ ...S, planSignOut: true }} refresh={vi.fn()} />);
  openTile("ChatGPT plan");
  expect(screen.getByText(/plan is off, but an account may still be signed in/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Unlock to sign out of ChatGPT plan" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
  await screen.findByText(/Signed out\. No ChatGPT plan account/);
  expect(screen.getByText(/Remote revocation could not be confirmed/)).toBeTruthy();
  expect(seen).toEqual([{ path: "/api/chatgpt-plan/unlock", lease: null }, { path: "/api/chatgpt-plan/status", lease: "a".repeat(64) },
    { path: "/api/chatgpt-plan/signout", lease: "a".repeat(64) }]);
});

test("the ChatGPT plan is a tile among the plans, and OpenAI's key one among the keys; each opens its own panel", () => {
  const S = { ...state([prov("groq", "Groq"), prov("openai", "OpenAI")]), here: true, planAvailable: true } as CampState;
  render(<OwnerModels S={S} refresh={vi.fn()} />);
  const names = (group: string) => within(screen.getByRole("group", { name: group })).getAllByRole("button").map((b) => b.querySelector(".pc-provtile__name")?.textContent);
  expect(names("Plans")).toEqual(["Claude subscription", "ChatGPT plan"]);
  expect(names("API keys")).toEqual(["Anthropic", "Groq", "OpenAI"]);
  expect(tile("ChatGPT plan").textContent).toContain("Locked");
  expect(screen.queryByRole("button", { name: "Unlock ChatGPT plan" })).toBeNull(); // shut until its tile is clicked
  openTile("ChatGPT plan");
  expect(tile("ChatGPT plan").getAttribute("aria-expanded")).toBe("true");
  expect(within(screen.getByRole("group", { name: "Plans" })).getByRole("button", { name: "Unlock ChatGPT plan" })).toBeTruthy();
  openTile("OpenAI");
  expect(screen.queryByRole("button", { name: "Unlock ChatGPT plan" })).toBeNull();
  expect(within(screen.getByRole("group", { name: "API keys" })).getByRole("region", { name: "OpenAI" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close OpenAI" }));
  expect(screen.queryByRole("region", { name: "OpenAI" })).toBeNull();
});

test("Anthropic uses the same masked connect flow as the other providers", async () => {
  const refresh = vi.fn();
  render(<ModelsPage S={state([prov("groq", "Groq")])} refresh={refresh} />);
  openTile("Anthropic");
  const anthropic = within(screen.getByRole("region", { name: "Anthropic" }));
  expect(anthropic.getByText("Not connected")).toBeTruthy();
  const input = anthropic.getByLabelText("Anthropic API key") as HTMLInputElement;
  expect(input.type).toBe("password");
  expect(input.value).toBe("");
  expect((anthropic.getByRole("button", { name: "Connect" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(input, { target: { value: "sk-ant-test-key" } });
  fireEvent.click(anthropic.getByRole("button", { name: "Connect" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(posts).toContainEqual({ path: "/api/anthropic/key", body: { key: "sk-ant-test-key" } });
  expect(input.value).toBe("");
  expect(posts.some((p) => p.path === "/api/runtime")).toBe(false);
});

test("a failed Anthropic connection preserves the input and shows the error", async () => {
  const refresh = vi.fn();
  render(<ModelsPage S={state([])} refresh={refresh} />);
  openTile("Anthropic");
  const anthropic = within(screen.getByRole("region", { name: "Anthropic" }));
  const input = anthropic.getByLabelText("Anthropic API key") as HTMLInputElement;
  answer = () => new Response(JSON.stringify({ error: "Anthropic didn't accept that key." }), { status: 400 });
  fireEvent.change(input, { target: { value: "sk-ant-rejected" } });
  fireEvent.click(anthropic.getByRole("button", { name: "Connect" }));
  expect((await anthropic.findByRole("alert")).textContent).toBe("✕Anthropic didn't accept that key."); // (the banner's glyph, then its words)
  expect(input.value).toBe("sk-ant-rejected");
  expect(refresh).not.toHaveBeenCalled();
});

test("Anthropic's environment key can be imported without displaying or sending it to the page", async () => {
  const refresh = vi.fn();
  const S = { ...state([]), anthropic: { connected: true, saved: false, environment: true, from: "env" as const } };
  render(<><ModelsPage S={S} refresh={refresh} /><ConfirmHost /></>);
  openTile("Anthropic");
  const anthropic = within(screen.getByRole("region", { name: "Anthropic" }));
  expect(anthropic.getByText("Connected")).toBeTruthy();
  expect(anthropic.queryByLabelText("Anthropic API key")).toBeNull();
  fireEvent.click(anthropic.getByRole("button", { name: "Import environment key" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(posts).toContainEqual({ path: "/api/anthropic/key", body: { import: true } });
});

test("from another machine the Anthropic key isn't set or imported, and says where it is; other providers are as they were", () => {
  const away = { ...state([prov("groq", "Groq")]), here: false } as CampState;
  const { unmount } = render(<ModelsPage S={away} refresh={() => {}} />);
  openTile("Anthropic");
  const anthropic = within(screen.getByRole("region", { name: "Anthropic" }));
  expect(anthropic.queryByLabelText("Anthropic API key")).toBeNull();
  expect(anthropic.getByText(/An Anthropic key is set only on the camp's own machine/)).toBeTruthy();
  openTile("Groq");
  expect(within(screen.getByRole("region", { name: "Groq" })).getByLabelText("Groq API key")).toBeTruthy();
  unmount();
  render(<ModelsPage S={{ ...away, anthropic: { connected: true, saved: false, environment: true, from: "env" as const } }} refresh={() => {}} />);
  openTile("Anthropic");
  expect(within(screen.getByRole("region", { name: "Anthropic" })).queryByRole("button", { name: "Import environment key" })).toBeNull();
});

test("a saved Anthropic connection can be forgotten after confirmation, without an extra approval checkbox", async () => {
  const refresh = vi.fn();
  const S = { ...state([]), anthropic: { connected: true, saved: true, environment: false, from: "camp" as const } };
  render(<><ModelsPage S={S} refresh={refresh} /><ConfirmHost /></>);
  openTile("Anthropic");
  const anthropic = within(screen.getByRole("region", { name: "Anthropic" }));
  expect(anthropic.getByText("Connected")).toBeTruthy();
  expect(anthropic.queryByLabelText("Anthropic API key")).toBeNull();
  expect(anthropic.queryByRole("checkbox")).toBeNull();
  fireEvent.click(anthropic.getByRole("button", { name: "Disconnect and forget the key" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(posts.some((p) => p.path === "/api/anthropic/key")).toBe(false);
  fireEvent.click(anthropic.getByRole("button", { name: "Disconnect and forget the key" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Disconnect and forget the key" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(posts).toContainEqual({ path: "/api/anthropic/key", body: { key: null } });
});

test("paste a key to connect; what the provider says when it refuses is shown; the key is never shown back", async () => {
  const refresh = vi.fn();
  render(<ModelsPage S={state([prov("gemini", "Gemini"), prov("groq", "Groq"), prov("openrouter", "OpenRouter")])} refresh={refresh} />);
  expect(tile("Groq").textContent).toContain("Add key");
  openTile("Groq");
  const groq = within(screen.getByRole("region", { name: "Groq" }));
  expect(groq.getByText("Not connected")).toBeTruthy();
  expect(groq.getByText("Groq's note on what it does with your data.")).toBeTruthy();
  expect(groq.getByRole("link", { name: "Get a key" }).getAttribute("href")).toBe("https://example.com/groq");
  const box = groq.getByLabelText("Groq API key") as HTMLInputElement;
  expect(box.type).toBe("password");
  expect((groq.getByRole("button", { name: "Connect" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(box, { target: { value: "bad-key" } });
  answer = () => new Response(JSON.stringify({ error: "Groq didn't accept that key: Invalid API Key" }), { status: 400 });
  fireEvent.click(groq.getByRole("button", { name: "Connect" }));
  expect((await groq.findByRole("alert")).textContent).toBe("✕Groq didn't accept that key: Invalid API Key");
  expect(box.value).toBe("bad-key"); // still there to correct
  answer = () => new Response(JSON.stringify({ ok: true }));
  fireEvent.change(box, { target: { value: "gsk_test_key" } });
  fireEvent.click(groq.getByRole("button", { name: "Connect" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(posts.at(-1)).toEqual({ path: "/api/providers/connect", body: { id: "groq", key: "gsk_test_key" } });
  expect(box.value).toBe(""); // cleared once it's kept
});

test("a connected provider says what it offers and can be forgotten; one set where the camp starts can't", async () => {
  const refresh = vi.fn();
  render(<ModelsPage S={state([prov("gemini", "Gemini", { connected: true, from: "env", models: 12 }), prov("groq", "Groq"), prov("openrouter", "OpenRouter", { connected: true, from: "camp", models: 300, free: 28 })])} refresh={refresh} />);
  expect(tile("OpenRouter").textContent).toContain("300 models, 28 free");
  openTile("OpenRouter");
  const router = within(screen.getByRole("region", { name: "OpenRouter" }));
  expect(router.getByText("Connected · 300 models, 28 free")).toBeTruthy();
  expect(router.queryByLabelText("OpenRouter API key")).toBeNull();
  fireEvent.click(router.getByRole("button", { name: "Disconnect and forget the key" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/providers/disconnect", body: { id: "openrouter" } }));
  // Approved for confidential projects: off until you say so, per provider, and only offered once it's connected.
  const approve = router.getByRole("checkbox", { name: /OpenRouter is approved for confidential projects/ }) as HTMLInputElement;
  expect(approve.checked).toBe(false);
  expect(router.getByText("Until you tick this, a project marked confidential is never sent to OpenRouter, and it never stands in as the reviewer of the crew's changes. While any project is confidential, a crew member on OpenRouter also works without the notes kept across projects: its memory, the note about you and the wiki.")).toBeTruthy();
  fireEvent.click(approve);
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/providers/approve", body: { id: "openrouter", on: true } }));
  openTile("Groq");
  expect(within(screen.getByRole("region", { name: "Groq" })).queryByRole("checkbox")).toBeNull();
  openTile("Gemini");
  const gemini = within(screen.getByRole("region", { name: "Gemini" }));
  expect(gemini.getByText(/Its key comes from where the camp was started/)).toBeTruthy();
  expect(gemini.queryByRole("button", { name: /Disconnect/ })).toBeNull();
});

test("the small-jobs model: Claude Haiku unless you choose another, with each provider's models under its name", async () => {
  const refresh = vi.fn();
  render(<ModelsPage S={state([prov("groq", "Groq", { connected: true, from: "camp", models: 1 })], "groq:gone-model")} refresh={refresh} />);
  const button = () => screen.getByRole("button", { name: /^Model for small jobs:/ }) as HTMLButtonElement;
  await waitFor(() => expect(button().disabled).toBe(false));
  // Pick by name from the menu the button opens, unfolding the provider first if it's folded.
  const choose = (name: RegExp, group?: string) => {
    fireEvent.click(button());
    const menu = within(screen.getByRole("dialog", { name: "Model for small jobs" }));
    if (group && menu.getByRole("button", { name: group }).getAttribute("aria-expanded") === "false") fireEvent.click(menu.getByRole("button", { name: group }));
    fireEvent.click(menu.getByRole("radio", { name }));
  };
  fireEvent.click(button());
  const menu = within(screen.getByRole("dialog", { name: "Model for small jobs" }));
  const names = () => menu.getAllByRole("radio").map((o) => o.textContent);
  // The default and Auto come first, and what's set is shown even if the provider no longer lists it; each provider folds.
  expect(names()).toEqual(["Claude Haiku (the default)", "Auto (the cheapest model that's up to it)", "groq:gone-model (not available right now)"]);
  fireEvent.click(menu.getByRole("button", { name: "Groq" }));
  fireEvent.click(menu.getByRole("button", { name: "OpenRouter" }));
  expect(within(screen.getByRole("radiogroup", { name: "Groq" })).getAllByRole("radio").map((o) => o.textContent)).toEqual(["Llama Fast"]);
  expect(within(screen.getByRole("radiogroup", { name: "OpenRouter" })).getByRole("radio", { name: "Llama (free)" }).title).toMatch(/^openrouter:meta\/llama:free · free/);
  fireEvent.click(button()); // shut it again
  choose(/^Llama \(free\)/, "OpenRouter");
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/providers/small", body: { model: "openrouter:meta/llama:free" } }));
  choose(/^Claude Haiku \(the default\)/);
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/providers/small", body: { model: null } }));
  choose(/^Auto \(the cheapest/);
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/providers/small", body: { model: "auto" } }));
  expect(screen.getByText(/Confidential projects stay with Claude unless you approve a provider\./)).toBeTruthy();
  // The wiki's models guide: rewritten on request, and opened from here.
  const asked: object[] = [];
  const hear = (ev: Event) => asked.push((ev as CustomEvent).detail);
  window.addEventListener("camp:ask", hear);
  fireEvent.click(screen.getByRole("button", { name: "Update the guide" }));
  expect((await screen.findByText("Written to the wiki.")).getAttribute("role")).toBe("status");
  expect(posts.at(-1)).toEqual({ path: "/api/providers/guide", body: {} });
  fireEvent.click(screen.getByRole("button", { name: "Open the guide" }));
  expect(asked).toEqual([{ do: "open-file", path: "camp/wiki/notes/models-guide.md" }]);
  window.removeEventListener("camp:ask", hear);
});

test("Auto: what it is, its three settings, how it has done so far, and what it means for small jobs", async () => {
  routing = { policy: "auto-test.1", matchedTasks: 0, arms: [
    { arm: "auto:balanced", source: "observed", tasks: 12, completed: 11, completionRate: 11 / 12, usdPerSuccess: 0.25, medianSeconds: 40 },
    { arm: "auto:economy", source: "observed", tasks: 1, completed: 1, completionRate: 1, usdPerSuccess: null, medianSeconds: 9 },
    { arm: "auto:quality", source: "fixture", tasks: 5, completed: 5, completionRate: 1, usdPerSuccess: 1, medianSeconds: 90 },
    { arm: "manual:claude-opus-5-5@high", source: "observed", tasks: 3, completed: 3, completionRate: 1, usdPerSuccess: 2, medianSeconds: 60 }] };
  render(<ModelsPage S={state([], "auto")} refresh={() => {}} />);
  expect(screen.getByRole("heading", { name: "Auto" })).toBeTruthy();
  for (const name of ["Auto · Balanced (recommended).", "Auto · Economy.", "Auto · Quality."]) expect(screen.getByText(name)).toBeTruthy();
  expect(screen.getByText(/picks a model and an effort from the ones you can use/)).toBeTruthy();
  expect(screen.getByText(/On your Claude subscription it chooses at the start of a run/)).toBeTruthy(); // (this camp runs on one)
  // What's run on Auto here, and nothing that ran on a fixed model or came from a fixture.
  const done = await screen.findByRole("status", { name: "How Auto has done" });
  expect(done.textContent).toBe("So far: Auto · Balanced has run 12 tasks and finished 11 ($0.25 each); Auto · Economy has run 1 task and finished 1. Policy auto-test.1.");
  await waitFor(() => expect(screen.getByText(/\(3 right now\)/)).toBeTruthy()); // how many models it's choosing among
  // Small jobs set to Auto: the choice is shown, and what it means is said under it.
  const pick = screen.getByRole("button", { name: /^Model for small jobs:/ });
  expect(pick.getAttribute("aria-label")).toBe("Model for small jobs: Auto (the cheapest model that's up to it)");
  expect(screen.getByText(/Auto sends each small job to the cheapest model that's connected and up to it/)).toBeTruthy();
  fireEvent.click(pick);
  expect(within(screen.getByRole("dialog", { name: "Model for small jobs" })).queryByText(/not available right now/)).toBeNull();
  expect(posts).toEqual([]); // (looking is all it did)
});

test("Auto, before anything has run on it, says so", async () => {
  render(<ModelsPage S={state([])} refresh={() => {}} />);
  const done = await screen.findByRole("status", { name: "How Auto has done" });
  expect(done.textContent).toBe("Nothing has run on Auto yet. Policy auto-test.1.");
  expect(screen.queryByText(/Auto sends each small job/)).toBeNull();
});

test("Claude models switch one by one; another provider switches as a whole or opens to choose its models", async () => {
  const refresh = vi.fn();
  const S = { runtime: "claude-code", providers: [prov("groq", "Groq", { connected: true, models: 1 }), prov("openrouter", "OpenRouter", { connected: true, models: 1 })],
    settings: { smallModel: null, autoExclude: ["groq:llama-fast", "deepseek:"] }, spend } as unknown as CampState;
  render(<ModelsPage S={S} refresh={refresh} />);
  // A provider that's kept out but lists nothing now is named under Auto, to let back in.
  expect(await screen.findByText(/Also kept out of Auto/)).toBeTruthy();
  openTile("Claude subscription");
  const haiku = await screen.findByLabelText("Auto may use Claude Haiku 5.5") as HTMLInputElement;
  expect(haiku.checked).toBe(true);
  fireEvent.click(haiku);
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/providers/auto-exclude", body: { model: "claude-haiku-5-5", on: false } }));
  // Groq is on, with one of its models kept out.
  openTile("Groq");
  expect(screen.queryByLabelText("Auto may use Claude Haiku 5.5")).toBeNull();
  expect((screen.getByLabelText("Auto may use Groq") as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText("0 of 1 models")).toBeTruthy();
  expect(screen.queryByLabelText("Auto may use Llama Fast")).toBeNull(); // closed until you choose
  fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
  const llama = screen.getByLabelText("Auto may use Llama Fast") as HTMLInputElement;
  expect(llama.checked).toBe(false);
  fireEvent.click(llama);
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/providers/auto-exclude", body: { model: "groq:llama-fast", on: true } }));
  // The provider's own switch covers all its models.
  openTile("OpenRouter");
  fireEvent.click(screen.getByLabelText("Auto may use OpenRouter"));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/providers/auto-exclude", body: { model: "openrouter:", on: false } }));
  expect(refresh).toHaveBeenCalled();
});

test("what runs the crew is marked on its tile, and is switched to the API from Anthropic's panel, after you confirm", async () => {
  render(<><ModelsPage S={state([])} refresh={() => {}} /><ConfirmHost /></>);
  expect(tile("Claude subscription").textContent).toContain("Runs the crew");
  expect(tile("Claude subscription").className).toContain("crew");
  openTile("Claude subscription");
  expect(screen.getByText(/This runs the crew/)).toBeTruthy();
  openTile("Anthropic");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Run the crew on the API" })); });
  expect(posts.some((p) => p.path === "/api/runtime")).toBe(false);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Switch to the API" })); });
  expect(posts).toContainEqual({ path: "/api/runtime", body: { runtime: "api" } });
});

test("with CAMP_RUNTIME set for the server, the panel says why it can't be switched", () => {
  render(<ModelsPage S={{ ...state([]), runtime: "api", settings: { smallModel: null, runtimeLocked: "api" } } as unknown as CampState} refresh={() => {}} />);
  expect(tile("Anthropic").textContent).toContain("Runs the crew");
  openTile("Claude subscription");
  expect(screen.getByText(/CAMP_RUNTIME=api is set for this server/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Run the crew on/ })).toBeNull();
});

test("a model's price: said for one or a whole provider, free with its own button, and forgotten", async () => {
  const priced = (modelPrices: object, smallModel: string | null = null) => ({ ...state([prov("groq", "Groq", { connected: true, models: 1 })], smallModel), settings: { smallModel, modelPrices } }) as unknown as CampState;
  const view = render(<ModelsPage S={priced({}, "groq:llama-fast")} refresh={vi.fn()} />);
  expect(await screen.findByText(/No price is known for Llama Fast, so each small job counts as \$0 and no budget can stop it/)).toBeTruthy();
  const pick = async (name: string) => {
    fireEvent.click(screen.getByRole("button", { name: /^Model to price:/ }));
    fireEvent.click(await within(screen.getByRole("dialog", { name: "Model to price" })).findByText(name));
  };
  // Empty boxes aren't a price of nothing.
  await pick("Every Groq model");
  fireEvent.click(screen.getByRole("button", { name: "Save the price" }));
  expect(await screen.findByText("Give both prices, or press It's free.")).toBeTruthy();
  expect(posts).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "It's free" }));
  await waitFor(() => expect(posts).toEqual([{ path: "/api/providers/price", body: { model: "groq:", input: 0, output: 0 } }]));
  posts.length = 0;
  view.rerender(<ModelsPage S={priced({ "groq:": { input: 0, output: 0 }, "groq:llama-fast": { input: 0.5, output: 2 } })} refresh={vi.fn()} />);
  expect(screen.getByText(/Every Groq model: free/)).toBeTruthy();
  expect(await screen.findByText(/Llama Fast: \$0\.5 in \/ \$2 out/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Forget the price of Every Groq model" }));
  await waitFor(() => expect(posts).toEqual([{ path: "/api/providers/price", body: { model: "groq:", input: null, output: null } }]));
});
