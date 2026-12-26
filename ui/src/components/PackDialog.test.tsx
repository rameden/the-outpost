// A theme pack of your own: the dialog that makes one (from nothing, or starting from another
// pack), changes one, and deletes one. The camp does the checking; what it says is shown as it is.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PACKS } from "../../../src/shared/packs.ts";
import { ConfirmHost } from "./Confirm.tsx";
import { PackDialog, PHRASES, type PackLine } from "./PackDialog.tsx";

const packs = PACKS as unknown as PackLine[];
const PIRATES = {
  id: "pirates", name: "Pirates", about: "A ship and her hands.", custom: true,
  crew: {
    quartermaster: { name: "Captain", emoji: "🦜" }, scout: { name: "Lookout", emoji: "🔭", short: ["spy"] }, scribe: { name: "Chronicler", emoji: "📜" },
    artificer: { name: "Shipwright", emoji: "🪚" }, warden: { name: "Bosun", emoji: "⚓"}, wizard: { name: "Sea Witch", emoji: "🌊" },
    surveyor: { name: "Sailmaker", emoji: "🧵" },
  },
  words: { crew: "hands", quest: "errand", quests: "errands", camp: "ship", expedition: "voyage" },
  place: "the good ship Mae", palette: "harbor",
} as unknown as PackLine;

const posts: { path: string; body: any }[] = [];
let reply: { status: number; body: object } = { status: 200, body: { ok: true, id: "pirates" } };
beforeEach(() => {
  posts.length = 0;
  reply = { status: 200, body: { ok: true, id: "pirates" } };
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const field = (d: HTMLElement, label: string | RegExp) => within(d).getByLabelText(label) as HTMLInputElement;
const type = (d: HTMLElement, label: string | RegExp, value: string) => fireEvent.change(field(d, label), { target: { value } });
// The rows of the dialog's NameGrids are named for what they rename: "Name for Scout", "Name for Quest",
// "Name for Shut down" (the phrase a pack keys as close).
const word = (key: string) => `Name for ${key[0].toUpperCase()}${key.slice(1)}`;
const phrase = (key: string) => `Name for ${PHRASES.find(([k]) => k === key)![1]}`;
// The colours are radio cards, each named by the palette and its line of help.
const palette = (d: HTMLElement, name: string) => within(d).getByRole("radio", { name: new RegExp(`^${name}`) }) as HTMLInputElement;

test("a new pack: a name for it and for each of the seven, its words and colours, and what you fill in is sent", async () => {
  const onSaved = vi.fn();
  render(<PackDialog pack={null} packs={packs} onClose={() => {}} onSaved={onSaved} />);
  const d = screen.getByRole("dialog", { name: "New theme pack" });
  // Each of the seven is labelled with their Guild name, in the order the crew is listed, with the
  // Guild's icon to start from and no name yet; the Wizard has a row like the others.
  const names = within(within(d).getByRole("group", { name: "What it calls the crew" }));
  expect(names.getAllByLabelText(/^Name for /).map((i) => [i.getAttribute("aria-label"), (i as HTMLInputElement).value]))
    .toEqual([["Name for Quartermaster", ""], ["Name for Scout", ""], ["Name for Artificer", ""], ["Name for Scribe", ""], ["Name for Warden", ""], ["Name for Wizard", ""], ["Name for Surveyor", ""]]);
  expect(field(d, "Icon for Scout").value).toBe("🏹");
  expect(WORDS.map((k) => field(d, word(k)).value)).toEqual(["crew", "quest", "quests", "camp", "expedition"]);
  expect(palette(d, "Camp").checked).toBe(true);

  // Nothing is sent until the pack and all seven have a name.
  fireEvent.click(within(d).getByRole("button", { name: "Add pack" }));
  expect(within(d).getByRole("alert").textContent).toBe("Give the pack a name.");
  type(d, "Pack name", "Pirates");
  type(d, "Name for Quartermaster", "Captain");
  fireEvent.click(within(d).getByRole("button", { name: "Add pack" }));
  expect(within(d).getByRole("alert").textContent).toBe("The Scout needs a name in this pack.");
  expect(posts).toEqual([]);

  type(d, "About it", "A ship and her hands.");
  type(d, "Name for Scout", "Lookout"); type(d, "Icon for Scout", "🔭");
  type(d, "Name for Scribe", "Chronicler"); type(d, "Name for Artificer", "Shipwright"); type(d, "Name for Warden", "Bosun");
  fireEvent.click(within(d).getByRole("button", { name: "Add pack" }));
  expect(within(d).getByRole("alert").textContent).toBe("The Wizard needs a name in this pack.");
  type(d, "Name for Wizard", "Sea Witch");
  fireEvent.click(within(d).getByRole("button", { name: "Add pack" }));
  expect(within(d).getByRole("alert").textContent).toBe("The Surveyor needs a name in this pack.");
  type(d, "Name for Surveyor", "Sailmaker");
  // More than one quest follows the word for one, until you say otherwise.
  type(d, word("quest"), "story");
  expect(field(d, word("quests")).value).toBe("stories");
  type(d, word("quests"), "tales");
  type(d, word("quest"), "errand");
  expect(field(d, word("quests")).value).toBe("tales");
  type(d, word("camp"), "ship");
  // Where the crew works: the line they'll read is shown as it will be.
  expect(d.textContent).toContain("“You are the Lookout of the Tosche Station ship.”");
  type(d, "Where the crew works", "the good ship Mae");
  expect(d.textContent).toContain("“You are the Lookout of the good ship Mae.”");
  fireEvent.click(palette(d, "Moss"));
  expect([palette(d, "Moss").checked, palette(d, "Camp").checked]).toEqual([true, false]);
  expect(d.textContent).toMatch(/a pack of your own doesn't recolour it/);

  fireEvent.click(within(d).getByRole("button", { name: "Add pack" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith("pirates"));
  expect(posts).toEqual([{ path: "/api/packs", body: { action: "add", pack: {
    name: "Pirates", about: "A ship and her hands.", place: "the good ship Mae", palette: "moss",
    words: { crew: "crew", quest: "errand", quests: "tales", camp: "ship", expedition: "expedition" },
    crew: { quartermaster: { name: "Captain", emoji: "🧭" }, scout: { name: "Lookout", emoji: "🔭" }, artificer: { name: "Shipwright", emoji: "🔨" }, scribe: { name: "Chronicler", emoji: "🪶" }, warden: { name: "Bosun", emoji: "🛡️" }, wizard: { name: "Sea Witch", emoji: "🪄" }, surveyor: { name: "Sailmaker", emoji: "📐" } },
  } } }]);
});
const WORDS = ["crew", "quest", "quests", "camp", "expedition"];

test("Start from another pack fills in its names, words, place and colours, the Wizard's too", async () => {
  render(<PackDialog pack={null} packs={packs} onClose={() => {}} onSaved={() => {}} />);
  const d = screen.getByRole("dialog", { name: "New theme pack" });
  type(d, "Pack name", "My Ship");
  expect(field(d, "Name for Wizard").value).toBe("");
  const from = field(d, "Start from") as unknown as HTMLSelectElement;
  expect([...from.options].map((o) => o.textContent).slice(1)).toEqual(["Guild", "Starship", "Newsroom", "Studio", "Lab", "Pirate", "Winter", "Halloween", "New Year", "Spring", "Autumn", "Retro Arcade"]);
  fireEvent.change(from, { target: { value: "starship" } });
  expect(["Quartermaster", "Scout", "Artificer", "Scribe", "Warden", "Wizard", "Surveyor"].map((who) => [field(d, `Name for ${who}`).value, field(d, `Icon for ${who}`).value]))
    .toEqual([["Commander", "🚀"], ["Navigator", "🔭"], ["Engineer", "🔧"], ["Comms Officer", "📡"], ["Security Chief", "🛡️"], ["Test Pilot", "🛸"], ["Chief Engineer", "⚛️"]]);
  const starship = PACKS.find((p) => p.id === "starship")!;
  expect(WORDS.map((k) => field(d, word(k)).value)).toEqual(WORDS.map((k) => (starship.words as Record<string, string>)[k]));
  expect(field(d, "Where the crew works").value).toBe(starship.place);
  expect(palette(d, "Harbor").checked).toBe(true);
  expect([field(d, "Pack name").value, field(d, "About it").value]).toEqual(["My Ship", ""]); // the pack's own name and line are yours

  // A name left as it was keeps the short handle it had (@nav); one you change loses its own (@comms).
  type(d, "Name for Scribe", "Herald");
  fireEvent.click(within(d).getByRole("button", { name: "Add pack" }));
  await vi.waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].body.pack.crew).toEqual({ ...starship.crew, scribe: { name: "Herald", emoji: "📡" } });
  expect(posts[0].body.pack.extras).toBeUndefined();
  expect(posts[0].body.pack).toMatchObject({ name: "My Ship", words: Object.fromEntries(WORDS.map((k) => [k, (starship.words as Record<string, string>)[k]])), place: starship.place, palette: "harbor" });

  // Back to nothing: names of your own again, with the Guild's icons and words.
  fireEvent.change(from, { target: { value: "" } });
  expect([field(d, "Name for Scout").value, field(d, "Icon for Scout").value, field(d, word("quest")).value, field(d, "Where the crew works").value]).toEqual(["", "🏹", "quest", ""]);
});

test("a pack of yours can be changed: it opens as it is, and what the camp says about a name is shown as it is", async () => {
  const onSaved = vi.fn(), onClose = vi.fn();
  render(<PackDialog pack={PIRATES} packs={[...packs, PIRATES]} onClose={onClose} onSaved={onSaved} />);
  const d = screen.getByRole("dialog", { name: "Edit the Pirates pack" });
  expect(within(d).queryByLabelText("Start from")).toBeNull();
  expect([field(d, "Pack name").value, field(d, "About it").value, field(d, "Name for Scout").value, field(d, "Icon for Scout").value, field(d, "Name for Wizard").value, field(d, word("quests")).value, field(d, "Where the crew works").value])
    .toEqual(["Pirates", "A ship and her hands.", "Lookout", "🔭", "Sea Witch", "errands", "the good ship Mae"]);
  expect(palette(d, "Harbor").checked).toBe(true);

  reply = { status: 400, body: { error: `The Scribe can't be called "Navigator": the Starship pack calls the Scout Navigator.` } };
  type(d, "Name for Scribe", "Navigator");
  fireEvent.click(within(d).getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(within(d).getByRole("alert").textContent).toBe(`The Scribe can't be called "Navigator": the Starship pack calls the Scout Navigator.`));
  expect(onSaved).not.toHaveBeenCalled();
  expect((within(d).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false); // still open, to put right

  reply = { status: 200, body: { ok: true, id: "pirates" } };
  type(d, "Name for Scribe", "Purser");
  type(d, word("quest"), "job"); // the plural was the usual one, so it follows
  fireEvent.click(within(d).getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith("pirates"));
  const sent = posts.at(-1)!.body;
  expect([sent.action, sent.id, sent.pack.name]).toEqual(["update", "pirates", "Pirates"]);
  expect(sent.pack.crew.scout).toEqual({ name: "Lookout", emoji: "🔭", short: ["spy"] });
  expect(sent.pack.crew.scribe).toEqual({ name: "Purser", emoji: "📜" });
  expect(sent.pack.words).toMatchObject({ quest: "job", quests: "jobs" });
  expect(sent.pack.crew.wizard).toEqual({ name: "Sea Witch", emoji: "🌊" });
  expect(sent.pack.crew.surveyor).toEqual({ name: "Sailmaker", emoji: "🧵" });
  expect(sent.pack.extras).toBeUndefined();

  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalled();
});

test("deleting a pack asks first, and says the camp goes back to the Guild when it's the one that's on", async () => {
  const onSaved = vi.fn();
  render(<><PackDialog pack={PIRATES} packs={[...packs, PIRATES]} on onClose={() => {}} onSaved={onSaved} /><ConfirmHost /></>);
  fireEvent.click(screen.getByRole("button", { name: "Delete this pack" }));
  const question = await screen.findByRole("alertdialog");
  expect(question.textContent).toMatch(/Delete the Pirates pack\?The camp is wearing it now, so it goes back to the Guild pack\. The names it gave still work after @/);
  fireEvent.click(within(question).getByRole("button", { name: "Delete" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(posts).toEqual([{ path: "/api/packs", body: { action: "remove", id: "pirates" } }]);
  cleanup();

  // Not the one that's on: nothing about the Guild. And "no" sends nothing.
  posts.length = 0;
  render(<><PackDialog pack={PIRATES} packs={[...packs, PIRATES]} onClose={() => {}} onSaved={onSaved} /><ConfirmHost /></>);
  fireEvent.click(screen.getByRole("button", { name: "Delete this pack" }));
  const second = await screen.findByRole("alertdialog");
  expect(second.textContent).not.toMatch(/goes back to the Guild/);
  fireEvent.click(within(second).getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(posts).toEqual([]);
  // The packs the camp comes with have no such button: a new pack has nothing to delete either.
  cleanup();
  render(<PackDialog pack={null} packs={packs} onClose={() => {}} onSaved={() => {}} />);
  expect(screen.queryByRole("button", { name: "Delete this pack" })).toBeNull();
});

test("the phrases that go with the words are optional: blank ones show what would be made, and only those you type are sent", async () => {
  render(<PackDialog pack={null} packs={packs} onClose={() => {}} onSaved={() => {}} />);
  const d = screen.getByRole("dialog", { name: "New theme pack" });
  expect(d.textContent).toContain("More phrases");
  expect(field(d, phrase("close")).value).toBe("");
  expect(field(d, phrase("close")).placeholder).toBe("close the camp");
  type(d, word("camp"), "ship"); type(d, word("crew"), "hands"); type(d, word("quest"), "errand");
  expect([field(d, phrase("ready")).placeholder, field(d, phrase("member")).placeholder, field(d, phrase("log")).placeholder]).toEqual(["The ship is set", "hands member", "errand log"]);
  type(d, phrase("close"), "drop anchor");
  type(d, "Pack name", "Pirates");
  for (const who of ["Quartermaster", "Scout", "Artificer", "Scribe", "Warden", "Wizard", "Surveyor"]) type(d, `Name for ${who}`, `${who} of the sea`);
  fireEvent.click(within(d).getByRole("button", { name: "Add pack" }));
  await vi.waitFor(() => expect(posts.length).toBe(1));
  expect(posts[0].body.pack.words).toEqual({ crew: "hands", quest: "errand", quests: "errands", camp: "ship", expedition: "expedition", close: "drop anchor" });
});

test("starting from a pack copies the phrases it gave itself, and leaves those it just made from its words", () => {
  render(<PackDialog pack={null} packs={packs} onClose={() => {}} onSaved={() => {}} />);
  const d = screen.getByRole("dialog", { name: "New theme pack" });
  fireEvent.change(field(d, "Start from") as unknown as HTMLSelectElement, { target: { value: "starship" } });
  expect([field(d, phrase("member")).value, field(d, phrase("hq")).value, field(d, phrase("depart")).value]).toEqual(["officer", "the bridge", "launches"]);
});

test("renaming the place drops the phrases copied for the old one, and the new words make them", () => {
  render(<PackDialog pack={null} packs={packs} onClose={() => {}} onSaved={() => {}} />);
  const d = screen.getByRole("dialog", { name: "New theme pack" });
  fireEvent.change(field(d, "Start from") as unknown as HTMLSelectElement, { target: { value: "starship" } });
  fireEvent.change(field(d, phrase("hq")), { target: { value: "the deck" } });
  fireEvent.change(field(d, word("camp")), { target: { value: "base" } });
  expect([field(d, phrase("back")).value, field(d, phrase("back")).placeholder, field(d, phrase("hq")).value]).toEqual(["", "returns to the base", "the deck"]);
});

// Velocity's crew member is the eighth a pack names, in a field of their own below the seven.
test("a pack may name Velocity's crew member: blank, nothing is sent and they're the Guild's Outrider", async () => {
  const fill = () => {
    const d = screen.getByRole("dialog", { name: "New theme pack" });
    type(d, "Pack name", "Pirates");
    for (const [who, name] of [["Quartermaster", "Captain"], ["Scout", "Lookout"], ["Scribe", "Chronicler"], ["Artificer", "Shipwright"], ["Warden", "Bosun"], ["Wizard", "Sea Witch"], ["Surveyor", "Sailmaker"]]) type(d, `Name for ${who}`, name);
    return d;
  };
  const blank = render(<PackDialog pack={null} packs={packs} onClose={() => {}} onSaved={() => {}} />);
  let d = fill();
  expect([field(d, "Name for Outrider").value, field(d, "Name for Outrider").placeholder, field(d, "Icon for Outrider").value]).toEqual(["", "Outrider", "🐎"]);
  fireEvent.click(within(d).getByRole("button", { name: "Add pack" }));
  await vi.waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].body.pack.outrider).toBeUndefined();
  blank.unmount();

  render(<PackDialog pack={null} packs={packs} onClose={() => {}} onSaved={() => {}} />);
  d = fill();
  type(d, "Name for Outrider", "Cabin Boy"); type(d, "Icon for Outrider", "🪢");
  fireEvent.click(within(d).getByRole("button", { name: "Add pack" }));
  await vi.waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1].body.pack.outrider).toEqual({ name: "Cabin Boy", emoji: "🪢" });
});

test("a pack's own name for Velocity's crew member opens with it, and Start from another pack brings that pack's", () => {
  const mine = { ...PIRATES, outrider: { name: "Cabin Boy", emoji: "🪢" } } as unknown as PackLine;
  const r = render(<PackDialog pack={mine} packs={[...packs, mine]} onClose={() => {}} onSaved={() => {}} />);
  const d = screen.getByRole("dialog");
  expect([field(d, "Name for Outrider").value, field(d, "Icon for Outrider").value]).toEqual(["Cabin Boy", "🪢"]);
  r.unmount();
  // One made before Velocity has no eighth name: the field is blank and shows who they'd be.
  render(<PackDialog pack={PIRATES} packs={[...packs, PIRATES]} onClose={() => {}} onSaved={() => {}} />);
  const old = screen.getByRole("dialog");
  expect([field(old, "Name for Outrider").value, field(old, "Name for Outrider").placeholder]).toEqual(["", "Outrider"]);
});

test("a pack may name the badges: blank ones show the Guild's and aren't sent, and Start from another pack brings that pack's", async () => {
  render(<PackDialog pack={null} packs={packs} onClose={() => {}} onSaved={() => {}} />);
  const d = screen.getByRole("dialog", { name: "New theme pack" });
  expect(d.textContent).toContain("The Guild's names");
  expect([field(d, "Name for A badge").value, field(d, "Name for A badge").placeholder]).toEqual(["", "badge"]);
  expect([field(d, "Name for Veteran").value, field(d, "Name for Veteran").placeholder, field(d, "Name for Veteran").maxLength]).toEqual(["", "Veteran", 24]);
  fireEvent.change(field(d, "Start from"), { target: { value: "starship" } });
  expect([field(d, "Name for A badge").value, field(d, "Name for Veteran").value, field(d, "Name for Finished in a row").value]).toEqual(["commendation", "Service Stripes", ""]);
  expect(d.textContent).toContain("11 of 12 your own");
  type(d, "Name for Veteran", "Old Hand");
  type(d, "Name for On a Roll", " ");
  type(d, "Pack name", "Fleet");
  fireEvent.click(within(d).getByRole("button", { name: "Add pack" }));
  await vi.waitFor(() => expect(posts.length).toBe(1));
  const sent = posts[0].body.pack.badges;
  expect([sent.badge, "streak" in sent, sent.names.veteran, sent.names.first, "roll" in sent.names]).toEqual(["commendation", false, "Old Hand", "Maiden Voyage", false]);
});
