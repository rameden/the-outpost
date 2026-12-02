// Settings → Appearance: the theme pack, colours and decorations.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { camp, posts, show, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("Appearance has a Decorations row right under the colours: only for looks, kept in this browser, and nothing is sent to the camp", () => {
  localStorage.clear();
  show("appearance");
  const group = screen.getByRole("group", { name: "Decorations" });
  const row = group.closest(".set-row")!;
  expect(screen.getByRole("group", { name: "Colours" }).closest(".set-row")!.nextElementSibling).toBe(row);
  expect(row.textContent).toMatch(/Only for looks/);
  expect(row.textContent).toMatch(/Nothing the crew reads or writes changes/);
  expect(row.textContent).toMatch(/kept in this browser/);
  const pressed = () => Array.from(group.querySelectorAll("button")).map((b) => `${b.textContent}:${b.getAttribute("aria-pressed")}`);
  expect(pressed()).toEqual(["Off:true", "Follow the calendar:false", "Spring:false", "Autumn:false", "Halloween:false", "Winter:false", "New Year:false", "Retro Arcade:false"]);
  expect(document.documentElement.dataset.season).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Winter" }));
  expect(pressed()).toEqual(["Off:false", "Follow the calendar:false", "Spring:false", "Autumn:false", "Halloween:false", "Winter:true", "New Year:false", "Retro Arcade:false"]);
  expect([document.documentElement.dataset.season, localStorage.getItem("camp-season")]).toEqual(["winter", "winter"]);
  expect(row.textContent).toMatch(/Snow, a string of lights/);
  // Following the calendar says what that means today.
  fireEvent.click(screen.getByRole("button", { name: "Follow the calendar" }));
  expect(localStorage.getItem("camp-season")).toBe("auto");
  expect(row.textContent).toMatch(/Today that's (Winter|Halloween|New Year)\.|Nothing is in season today\./);
  fireEvent.click(screen.getByRole("button", { name: "Off" }));
  expect([document.documentElement.dataset.season, localStorage.getItem("camp-season")]).toEqual([undefined, ""]);
  expect(posts).toEqual([]); // the camp is never told: it's this browser's own
  localStorage.clear();
});

test("Appearance has a theme pack row above the colours: it says the crew is renamed for the crew too, and the camp keeps the choice", async () => {
  const { PACKS } = await import("../../../src/shared/packs.ts");
  const { refresh } = show("appearance", { ...camp(), pack: "guild", packs: PACKS } as CampState);
  const group = screen.getByRole("group", { name: "Theme pack" });
  expect(group.compareDocumentPosition(screen.getByRole("group", { name: "Colours" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(group.closest(".set-row")?.textContent).toMatch(/and for the crew too/);
  expect((screen.getByRole("button", { name: /Guild/ }) as HTMLButtonElement).getAttribute("aria-pressed")).toBe("true");
  const starship = screen.getByRole("button", { name: /Starship/ });
  expect(starship.getAttribute("aria-pressed")).toBe("false");
  expect(starship.title).toMatch(/Commander, Navigator, Engineer, Comms Officer, Security Chief/);
  await act(async () => { fireEvent.click(starship); });
  expect(posts).toEqual([{ path: "/api/pack", body: { id: "starship" } }]);
  expect(refresh).toHaveBeenCalled();
  // The page wears it at once: the pack's attribute, and the colours it suggests (none were chosen).
  expect([document.documentElement.dataset.pack, document.documentElement.dataset.palette]).toEqual(["starship", "harbor"]);
  expect(screen.getByRole("button", { name: "Harbor" }).getAttribute("aria-pressed")).toBe("true");
  // The one that's on does nothing when clicked again.
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Guild/ })); });
  expect(posts).toHaveLength(1);
  delete document.documentElement.dataset.pack; delete document.documentElement.dataset.palette; localStorage.clear();
});

test("choosing a theme pack shows even after you've chosen colours: the pack's colours go on in their place", async () => {
  const { PACKS } = await import("../../../src/shared/packs.ts");
  show("appearance", { ...camp(), pack: "guild", packs: PACKS } as CampState);
  fireEvent.click(screen.getByRole("button", { name: "Moss" }));
  expect(document.documentElement.dataset.palette).toBe("moss");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Starship/ })); });
  expect([document.documentElement.dataset.pack, document.documentElement.dataset.palette]).toEqual(["starship", "harbor"]);
  expect(screen.getByRole("button", { name: "Harbor" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: "Moss" }).getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByRole("group", { name: "Theme pack" }).closest(".set-row")?.textContent).toMatch(/puts its colours on \(choose others below whenever you like\)/);
  delete document.documentElement.dataset.pack; delete document.documentElement.dataset.palette; localStorage.clear();
});

test("the theme pack row makes packs of your own: New pack… opens the dialog, yours have an edit button, and one that was left out says why", async () => {
  const { PACKS } = await import("../../../src/shared/packs.ts");
  const pirates = {
    id: "pirates", name: "Pirates", about: "A ship and her hands.", custom: true, palette: "moss",
    crew: { quartermaster: { name: "Captain", emoji: "🦜" }, scout: { name: "Lookout", emoji: "🔭" }, scribe: { name: "Chronicler", emoji: "📜" }, artificer: { name: "Shipwright", emoji: "🪚" }, warden: { name: "Bosun", emoji: "⚓" }, wizard: { name: "Sea Witch", emoji: "🌊" } },
    words: { crew: "hands", quest: "errand", quests: "errands", camp: "ship", expedition: "voyage" }, place: "the good ship Mae",
  };
  const S = { ...camp(), pack: "guild", packs: [...PACKS, pirates], packsLeftOut: [{ id: "mutiny", why: "The Scout needs a name in this pack." }] } as unknown as CampState;
  const { refresh } = show("appearance", S);
  const group = screen.getByRole("group", { name: "Theme pack" });
  const row = group.closest(".set-row")!;
  expect(row.textContent).toMatch(/You can make a pack of your own: it's kept in camp\/packs\.json, and it leaves the orb's colours as they are\./);
  // Yours sits after the camp's six, with the same kind of button and a pencil beside it; theirs have none.
  expect([...group.querySelectorAll("button.look")].map((b) => b.textContent)).toEqual(["🧭Guild", "🚀Starship", "📰Newsroom", "🎬Studio", "🧪Lab", "🏴‍☠️Pirate", "🎅Winter", "🧛Halloween", "🥂New Year", "🌷Spring", "🌾Autumn", "🕹️Retro Arcade", "🦜Pirates", "New pack…"]);
  expect(within(group).getAllByRole("button", { name: /^Edit the / }).map((b) => b.getAttribute("aria-label"))).toEqual(["Edit the Pirates pack"]);
  expect(screen.getByRole("button", { name: "Pirates" }).title).toBe("A ship and her hands. Captain, Lookout, Shipwright, Chronicler, Bosun, Sea Witch.");
  expect(row.querySelector(".pack-left-out")?.textContent).toBe(`The pack "mutiny" in camp/packs.json was left out. The Scout needs a name in this pack.`);

  // It's put on like any other, and the page takes the colours it suggests.
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Pirates" })); });
  expect(posts).toEqual([{ path: "/api/pack", body: { id: "pirates" } }]);
  expect([document.documentElement.dataset.pack, document.documentElement.dataset.palette]).toEqual(["pirates", "moss"]);

  // New pack…: the dialog, empty; saved, it closes and the camp's state is read again.
  expect(screen.queryByRole("dialog", { name: "New theme pack" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "New pack…" }));
  const fresh = screen.getByRole("dialog", { name: "New theme pack" });
  expect(fresh.closest(".set-control")).toBeNull(); // not inside the row, whose styles are for its own controls
  fireEvent.click(within(fresh).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog", { name: "New theme pack" })).toBeNull();

  // The pencil: the dialog with that pack in it.
  refresh.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Edit the Pirates pack" }));
  const edit = screen.getByRole("dialog", { name: "Edit the Pirates pack" });
  expect((within(edit).getByLabelText("Name for the Scout") as HTMLInputElement).value).toBe("Lookout");
  fireEvent.change(within(edit).getByLabelText("Name for the Scout"), { target: { value: "Spotter" } });
  await act(async () => { fireEvent.click(within(edit).getByRole("button", { name: "Save" })); });
  expect(posts.at(-1)).toMatchObject({ path: "/api/packs", body: { action: "update", id: "pirates", pack: { name: "Pirates", crew: { scout: { name: "Spotter", emoji: "🔭" } } } } });
  expect(screen.queryByRole("dialog", { name: "Edit the Pirates pack" })).toBeNull();
  expect(refresh).toHaveBeenCalled();
  delete document.documentElement.dataset.pack; delete document.documentElement.dataset.palette; localStorage.clear();
});

test("Appearance has sliders for how often visitors come and how many at once, only while a decoration is on: kept in this browser, and Never turns them off", () => {
  localStorage.clear();
  show("appearance");
  // Decorations off: no visitors, so nothing to set.
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Winter" }));
  const often = screen.getByRole("slider", { name: /How often/ }) as HTMLInputElement;
  const many = screen.getByRole("slider", { name: /At once/ }) as HTMLInputElement;
  expect([often.value, often.getAttribute("aria-valuetext"), many.value, many.disabled]).toEqual(["3", "Often", "1", false]);
  fireEvent.change(often, { target: { value: "4" } });
  fireEvent.change(many, { target: { value: "3" } });
  expect([localStorage.getItem("camp-visitor-pace"), localStorage.getItem("camp-visitors-at-once")]).toEqual(["4", "3"]);
  expect([often.getAttribute("aria-valuetext"), many.getAttribute("aria-valuetext")]).toEqual(["All the time", "Up to 3"]);
  // Never: none come, so how many at once has nothing to say.
  fireEvent.change(often, { target: { value: "0" } });
  expect([often.getAttribute("aria-valuetext"), many.disabled, localStorage.getItem("camp-visitor-pace")]).toEqual(["Never", true, "0"]);
  // Following the calendar counts as on; Off takes the sliders away again, and what was set is kept.
  fireEvent.click(screen.getByRole("button", { name: "Follow the calendar" }));
  expect(screen.getAllByRole("slider")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Off" }));
  expect([screen.queryByRole("slider"), localStorage.getItem("camp-visitor-pace")]).toEqual([null, "0"]);
  expect(posts).toEqual([]);
  localStorage.clear();
});
