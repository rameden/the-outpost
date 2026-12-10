// The layout's rules: zones are added beside others, removed, given parts, and resized, and a
// saved layout is only used if it's one the page can show.
import { expect, test } from "vitest";
import { addZone, assign, canAssign, canRemove, defaultLayout, drag, dropPart, focusPlan, lineOwner, loadLayout, MAX_ZONES, minOf, normalize, parseLayout, placed, removeZone, resetOne, resetPair, resizeOne, resizePair, saveLayout, squeeze, setSize, wanted, withNotes, withoutBrowser, zoneOf, zonesOf, type Item, type Layout, type Part } from "./layout.ts";

// A layout as a line of text: row(history:272 chat files:300 notes:320)
const show = (n: Item): string => {
  const size = "px" in n.size ? `:${n.size.px}` : "grow" in n.size ? (n.size.grow === 1 ? "" : `*${n.size.grow}`) : ":auto";
  return n.kind === "zone" ? `${n.part ?? "empty"}${size}` : `${n.dir}(${n.items.map(show).join(" ")})${size}`;
};

test("the default: roster on top, history, chat, files and notes side by side, the terminal below", () => {
  expect(show(defaultLayout())).toBe("col(roster:auto row(history:272 chat files:300 notes:320) terminal:280)");
  expect(show(defaultLayout({ files: 420, terminal: 200 }))).toContain("files:420 notes:320) terminal:200");
});

test("a zone added in the split's own direction goes in beside it", () => {
  const l = defaultLayout();
  const right = addZone(l, zoneOf(l, "chat")!.id, "right");
  expect(show(right.layout)).toBe("col(roster:auto row(history:272 chat empty files:300 notes:320) terminal:280)");
  expect(zonesOf(right.layout).find((z) => z.id === right.id)?.part).toBeNull();
  expect(show(addZone(l, zoneOf(l, "chat")!.id, "left").layout)).toContain("row(history:272 empty chat files:300 notes:320)");
  expect(show(l)).toBe(show(defaultLayout())); // the layout passed in isn't changed
});

test("a zone added across the split's direction shares the first one's place", () => {
  const l = defaultLayout();
  expect(show(addZone(l, zoneOf(l, "history")!.id, "below").layout)).toContain("row(col(history empty):272 chat files:300 notes:320)");
  expect(show(addZone(l, zoneOf(l, "chat")!.id, "above").layout)).toContain("row(history:272 col(empty chat) files:300 notes:320)");
  expect(show(addZone(l, zoneOf(l, "terminal")!.id, "right").layout)).toMatch(/row\(terminal empty\):280\)$/);
});

test("there's a limit to how many zones a layout holds", () => {
  let l = defaultLayout();
  for (let i = 0; i < 10; i++) l = addZone(l, zoneOf(l, "chat")!.id, "right").layout;
  expect(zonesOf(l).length).toBe(MAX_ZONES);
  expect(addZone(l, zoneOf(l, "chat")!.id, "right").id).toBeUndefined();
});

test("removing a zone closes the gap, and a split left with one item goes with it", () => {
  const l = defaultLayout();
  expect(show(removeZone(l, zoneOf(l, "files")!.id))).toBe("col(roster:auto row(history:272 chat notes:320) terminal:280)");
  const two = ["files", "notes", "history"].reduce((acc, p) => removeZone(acc, zoneOf(acc, p as Part)!.id), l);
  expect(show(two)).toBe("col(roster:auto chat terminal:280)");
  const one = removeZone(removeZone(two, zoneOf(l, "roster")!.id), zoneOf(l, "terminal")!.id);
  expect(show(one)).toBe("col(chat)");
  const added = addZone(l, zoneOf(l, "history")!.id, "below");
  expect(show(removeZone(added.layout, added.id!))).toBe(show(l)); // back to how it was, size and all
});

test("chat's zone can't be removed, nor the last zone", () => {
  const l = defaultLayout();
  expect(canRemove(l, zoneOf(l, "chat")!.id)).toBe(false);
  expect(removeZone(l, zoneOf(l, "chat")!.id)).toBe(l);
  expect(canRemove(l, zoneOf(l, "files")!.id)).toBe(true);
  expect(canRemove(l, "nope")).toBe(false);
});

test("a part that's already on the page trades places; chat is never left without a zone", () => {
  const l = defaultLayout();
  const chat = zoneOf(l, "chat")!.id, files = zoneOf(l, "files")!.id;
  expect(show(assign(l, files, "history"))).toContain("row(files:300 chat history:272 notes:320)"); // each takes its size with it
  expect(show(assign(l, chat, "files"))).toContain("row(history:272 files:300 chat notes:320)");
  expect(show(assign(l, files, null))).toContain("row(history:272 chat empty:300 notes:320)");
  expect(placed(assign(l, files, null), "files")).toBe(false);
  expect(canAssign(l, chat, null)).toBe(false);
  expect(assign(l, chat, null)).toBe(l);
  const noFiles = assign(l, files, null);
  expect(canAssign(noFiles, chat, "files")).toBe(false); // files is nowhere, so chat would be too
  expect(show(assign(noFiles, files, "files"))).toBe(show(l));
});

test("dragging the line: fixed zones take pixels, and two that share space trade shares", () => {
  const l = defaultLayout();
  const [history, chat, files] = ["history", "chat", "files"].map((p) => zoneOf(l, p as "chat")!.id);
  expect(show(drag(l, history, chat, 272, 800, 48))).toContain("row(history:320 chat files:300 notes:320)");
  expect(show(drag(l, chat, files, 800, 300, 60))).toContain("row(history:272 chat files:240 notes:320)");
  expect(show(drag(l, history, chat, 272, 800, -500))).toContain("history:160 "); // no smaller than it can work in
  expect(show(drag(l, chat, files, 800, 300, 900))).toContain("files:160 ");
  expect(show(drag(l, history, chat, 272, 800, 900))).toContain("history:792 "); // nor is Chat squeezed below what it can
  expect(show(drag(l, history, chat, 272, 800, -500, 80))).toContain("history:80 ");
  const roster = zoneOf(l, "roster")!.id;
  expect(show(drag(l, roster, "s2", 76, 500, 24))).toBe("col(roster:100 row(history:272 chat files:300 notes:320) terminal:280)");

  const two = addZone(l, chat, "right");
  expect(show(drag(two.layout, chat, two.id!, 400, 400, 200))).toContain("chat*1.5 empty*0.5");
  expect(drag(l, history, "z5", 272, 280, 10)).toBe(l); // not neighbours in one split
});

test("a panel's own line is the one on its far side from the shared space", () => {
  // A row of five, history chat files notes and one more: Chat (1) shares the space.
  expect([1, 2, 3, 4].map((i) => lineOwner(i, [1]))).toEqual(["a", "b", "b", "b"]);
  // Chat and the last both share it: a line beside one of them is the fixed panel's own, and
  // one between two fixed panels in the middle trades between them.
  expect([1, 2, 3, 4].map((i) => lineOwner(i, [1, 4]))).toEqual(["a", "b", "pair", "a"]);
  expect(lineOwner(1, [0, 1])).toBe("pair"); // two sharers side by side trade
  expect(lineOwner(2, [])).toBe("pair");
});

test("resizing one panel: never below what it can work in, nor past the room the shared space has", () => {
  expect(resizeOne({ px: 560 }, 560, 200)).toEqual({ px: 760 });
  expect(resizeOne({ px: 560 }, 560, 200, 320, 120)).toEqual({ px: 680 }); // Chat had only 120 to give
  expect(resizeOne({ px: 560 }, 560, -400, 320)).toEqual({ px: 320 });
  expect(resizeOne({ px: 560 }, 560, 50, 320, -10)).toEqual({ px: 560 });
  expect(resizeOne({ grow: 1 }, 400, 100)).toEqual({ grow: 1 });
  const l = defaultLayout(), notes = zoneOf(l, "notes")!.id;
  expect(show(resetOne(setSize(l, notes, { px: 900 }), notes))).toContain("notes:320)");
});

test("past what Chat can give, a growing panel squeezes the ones it pushes, nearest Chat first", () => {
  const filesThenNotes = [{ px: 300, min: 160 }, { px: 320, min: 180 }];
  expect(squeeze(filesThenNotes, 0)).toEqual([300, 320]);
  expect(squeeze(filesThenNotes, 100)).toEqual([200, 320]);
  expect(squeeze(filesThenNotes, 200)).toEqual([160, 260]);
  expect(squeeze(filesThenNotes, 9999)).toEqual([160, 180]); // never below what they can work in
});

test("a zone's size can be set outright", () => {
  const l = defaultLayout();
  expect(show(setSize(l, zoneOf(l, "roster")!.id, { px: 120 }))).toContain("roster:120");
  expect(show(setSize(l, zoneOf(l, "history")!.id, { grow: 1 }))).toContain("row(history chat");
});

test("a saved layout is used only if the page can show it", () => {
  const l: Layout = addZone(defaultLayout(), "z3", "below").layout;
  expect(parseLayout(JSON.stringify(l))).toEqual(l);
  const bad = (change: (x: any) => void) => { const x = structuredClone(l) as any; change(x); return parseLayout(JSON.stringify(x)); };
  expect(parseLayout(null)).toBeNull();
  expect(parseLayout("{not json")).toBeNull();
  expect(parseLayout(JSON.stringify(l.items[0]))).toBeNull();                 // a lone zone isn't a layout
  expect(bad((x) => { x.items[0].part = "chat"; })).toBeNull();               // chat twice
  expect(bad((x) => { x.items[0].part = "weather"; })).toBeNull();            // no such part
  expect(bad((x) => { x.items[1].items[1].items[1].part = null; x.items[1].items[1].items[0].part = null; })).toBeNull(); // no chat
  expect(bad((x) => { x.items[0].size = { px: -4 }; })).toBeNull();
  expect(bad((x) => { x.items[0].id = "z5"; })).toBeNull();                   // two items, one id
  expect(bad((x) => { x.items[1].dir = "diagonal"; })).toBeNull();
  expect(bad((x) => { x.items[1].items = []; })).toBeNull();
});

test("focus mode closes the panels that are open, and used again brings those back", () => {
  expect(focusPlan(["history", "terminal"], null)).toEqual({ close: ["history", "terminal"], reopen: [] });
  expect(focusPlan(["files"], "history,terminal")).toEqual({ close: ["files"], reopen: [] }); // what's open now is what counts
  expect(focusPlan([], "history,terminal")).toEqual({ close: [], reopen: ["history", "terminal"] });
  expect(focusPlan([], null)).toEqual({ close: [], reopen: ["history"] });                 // nothing remembered: history, at least
  expect(focusPlan([], "roster,,nonsense")).toEqual({ close: [], reopen: ["history"] });  // only panels come back
});

test("a layout kept from before Notes is given a zone for them, right of Files (or of Chat)", () => {
  const old = removeZone(defaultLayout(), zoneOf(defaultLayout(), "notes")!.id);
  expect(show(withNotes(old))).toBe(show(defaultLayout()));
  expect(withNotes(defaultLayout())).toEqual(defaultLayout()); // already there: left alone
  const bare = removeZone(old, zoneOf(old, "files")!.id);
  expect(show(withNotes(bare))).toContain("row(history:272 chat notes:320)");
  // Asked for once: a layout kept since by a page that has Notes is yours as it is.
  localStorage.setItem("camp-layout", JSON.stringify(old));
  expect(placed(loadLayout(), "notes")).toBe(true);
  saveLayout(old);
  expect(placed(loadLayout(), "notes")).toBe(false);
  localStorage.clear();
});

// Layouts as the page kept them while the browser had a zone (written out by that build's own
// defaultLayout, drag, setSize and dropPart).
const ZONE = (id: string, part: string | null, size: string) => `{"kind":"zone","id":"${id}","part":${part ? `"${part}"` : "null"},"size":${size}}`;
const TOP = '{"kind":"split","id":"s1","dir":"col","size":{"grow":1},"items":[{"kind":"zone","id":"z1","part":"roster","size":{"auto":true}},';
const ROW = '{"kind":"split","id":"s2","dir":"row","size":{"grow":1},"items":[';
const SIDE = `${ZONE("z2", "history", '{"px":272}')},${ZONE("z3", "chat", '{"grow":1}')},${ZONE("z4", "files", '{"px":300}')}`;
const TERMINAL = ZONE("z5", "terminal", '{"px":280}');
const KEPT = {
  // The default of the time: the browser right of Notes, 560 wide.
  standard: `${TOP}${ROW}${SIDE},${ZONE("z6", "notes", '{"px":320}')},${ZONE("z7", "browser", '{"px":560}')}]},${TERMINAL}]}`,
  // History and the browser dragged wider.
  resized: `${TOP}${ROW}${ZONE("z2", "history", '{"px":320}')},${ZONE("z3", "chat", '{"grow":1}')},${ZONE("z4", "files", '{"px":300}')},${ZONE("z6", "notes", '{"px":320}')},${ZONE("z7", "browser", '{"px":900}')}]},${TERMINAL}]}`,
  // The browser's zone taken out in the layout editor: nothing to do.
  without: `${TOP}${ROW}${SIDE},${ZONE("z6", "notes", '{"px":320}')}]},${TERMINAL}]}`,
  // The browser dropped under Notes: the two in a column of their own.
  underNotes: `${TOP}${ROW}${SIDE},{"kind":"split","id":"s3","dir":"col","size":{"px":320},"items":[${ZONE("z6", "notes", '{"grow":1}')},${ZONE("z8", "browser", '{"px":420}')}]}]},${TERMINAL}]}`,
  // The browser dropped beside the terminal: the two in a row along the bottom.
  besideTerminal: `${TOP}${ROW}${SIDE},${ZONE("z6", "notes", '{"px":320}')}]},{"kind":"split","id":"s3","dir":"row","size":{"px":280},"items":[${ZONE("z5", "terminal", '{"grow":1}')},${ZONE("z8", "browser", '{"px":560}')}]}]}`,
  // A split holding the browser and nothing else (no page made one, but a kept layout is only text).
  alone: `${TOP}${ROW}${SIDE},{"kind":"split","id":"s3","dir":"col","size":{"px":560},"items":[${ZONE("z7", "browser", '{"grow":1}')}]}]},${TERMINAL}]}`,
  // The same, two splits deep, beside Notes.
  nested: `${TOP}${ROW}${SIDE},{"kind":"split","id":"s3","dir":"col","size":{"px":400},"items":[${ZONE("z6", "notes", '{"grow":1}')},{"kind":"split","id":"s4","dir":"row","size":{"px":300},"items":[${ZONE("z7", "browser", '{"grow":1}')}]}]}]},${TERMINAL}]}`,
};
const STANDARD = "col(roster:auto row(history:272 chat files:300 notes:320) terminal:280)";

test("a layout kept while the browser had a zone loses that zone and nothing else", () => {
  const after = (text: string) => { const l = parseLayout(withoutBrowser(text)); return l && show(l); };
  // What the page did before, with the same text: thrown away whole, for a part it doesn't know.
  expect(parseLayout(KEPT.standard)).toBeNull();
  expect(after(KEPT.standard)).toBe(STANDARD);
  expect(after(KEPT.resized)).toBe("col(roster:auto row(history:320 chat files:300 notes:320) terminal:280)"); // the sizes you set are kept
  expect(withoutBrowser(KEPT.without)).toBe(KEPT.without); // none to take out: the text itself, untouched
  expect(after(KEPT.without)).toBe(STANDARD);
  // A split left with one item closes up around it, and the item has the split's size.
  expect(after(KEPT.underNotes)).toBe(STANDARD);
  expect(after(KEPT.besideTerminal)).toBe(STANDARD);
  expect(after(KEPT.alone)).toBe("col(roster:auto row(history:272 chat files:300) terminal:280)"); // (this one had no Notes)
  expect(after(KEPT.nested)).toBe("col(roster:auto row(history:272 chat files:300 notes:400) terminal:280)");
  // Every zone keeps the id it had, so nothing that names a zone is left pointing at another.
  expect(zonesOf(parseLayout(withoutBrowser(KEPT.underNotes))!).map((z) => `${z.id}=${z.part}`)).toEqual(["z1=roster", "z2=history", "z3=chat", "z4=files", "z6=notes", "z5=terminal"]);
  // A full layout (eight zones, the browser one of them) is still a layout afterwards.
  const full = KEPT.standard.replace(ZONE("z4", "files", '{"px":300}'), `${ZONE("z4", "files", '{"px":300}')},${ZONE("z8", null, '{"grow":1}')}`);
  expect(zonesOf(JSON.parse(full)).length).toBe(8);
  expect(after(full)).toBe("col(roster:auto row(history:272 chat files:300 empty notes:320) terminal:280)");
});

test("what isn't a layout is left for the page to turn down, as before", () => {
  expect(withoutBrowser(null)).toBeNull();
  expect(withoutBrowser("")).toBe("");
  expect(withoutBrowser('{not json "browser"')).toBe('{not json "browser"');
  expect(withoutBrowser('"browser"')).toBe('"browser"');
  // No Chat left once the browser is gone: not a layout the page can show.
  const only = `{"kind":"split","id":"s1","dir":"row","size":{"grow":1},"items":[${ZONE("z7", "browser", '{"grow":1}')}]}`;
  expect(parseLayout(withoutBrowser(only))).toBeNull();
  // Broken in some other way too (two zones, one id): returned as it was.
  const twice = KEPT.standard.replace('"id":"z6"', '"id":"z2"');
  expect(withoutBrowser(twice)).toBe(twice);
  expect(parseLayout(withoutBrowser(twice))).toBeNull();
});

test("the page loads a layout kept with a browser zone as it was arranged, once, and keeps it without the zone", () => {
  localStorage.clear();
  localStorage.setItem("camp-layout", KEPT.underNotes);
  localStorage.setItem("camp-layout-notes", "1");
  localStorage.setItem("camp-layout-browser", "1"); // (the old page's own mark: it means nothing now)
  localStorage.setItem("camp-browser-open", "1");
  expect(show(loadLayout())).toBe(STANDARD);
  expect(localStorage.getItem("camp-layout")).not.toContain("browser");
  expect(localStorage.getItem("camp-layout-browser-out")).toBe("1");
  expect(localStorage.getItem("camp-browser-open")).toBe("1"); // open or not is the stage's switch now: untouched
  expect(show(loadLayout())).toBe(STANDARD);
  // Resized, not reset: a layout that would have been thrown away comes back with its sizes.
  localStorage.clear();
  localStorage.setItem("camp-layout", KEPT.resized);
  localStorage.setItem("camp-layout-notes", "1");
  expect(show(loadLayout())).toContain("row(history:320 chat files:300 notes:320)");
  // From before Notes as well as the browser's stage: Notes are still given their zone.
  localStorage.clear();
  localStorage.setItem("camp-layout", KEPT.standard.replace(`,${ZONE("z6", "notes", '{"px":320}')}`, ""));
  expect(show(loadLayout())).toBe(STANDARD);
  // Nothing kept: the default, and the mark is set all the same.
  localStorage.clear();
  expect(show(loadLayout())).toBe(STANDARD);
  expect(localStorage.getItem("camp-layout-browser-out")).toBe("1");
  localStorage.clear();
});

test("any part can go in any zone, and is sized for where it lands", () => {
  const l = defaultLayout();
  const id = (p: Part) => zoneOf(l, p)!.id;
  // Chat and the roster trade places: Chat can't fit its content, so along the top it shares the
  // space; the roster, beside other zones, is a list with a width.
  expect(show(assign(l, id("roster"), "chat"))).toBe("col(chat row(history:272 roster:260 files:300 notes:320) terminal:280)");
  // A side panel moved along the bottom starts at its height for there, and the terminal at its width.
  expect(show(assign(l, id("terminal"), "notes"))).toBe("col(roster:auto row(history:272 chat files:300 terminal:480) notes:260)");
  // Back again, the roster's bar fits its content once more.
  const back = assign(assign(l, id("roster"), "chat"), id("roster"), "roster");
  expect(show(back)).toBe("col(roster:auto row(history:272 chat files:300 notes:320) terminal:280)");
});

test("a size a part can't have where it is gets put right", () => {
  const l = defaultLayout();
  if (l.items[1].kind !== "split") throw new Error("the default has a row in the middle");
  l.items[1].items[1].size = { auto: true };
  l.items[1].items[0].size = { px: 30 };
  l.items[0].size = { px: 57 };
  expect(show(normalize(l))).toBe("col(roster:auto row(history:160 chat files:300 notes:320) terminal:280)");
  expect(minOf(l, "row")).toBe(160 + 280 + 160 + 180); // a row needs room for all of its zones
  expect(minOf(l, "col")).toBe(40 + 200 + 100);
  expect([wanted("chat", "row"), wanted("terminal", "col"), wanted("roster", "col"), wanted(null, "row")]).toEqual([{ grow: 1 }, { px: 280 }, { auto: true }, { grow: 1 }]);
});

test("a part dropped on a zone goes into it, or into a new zone on the side it was dropped", () => {
  const l = defaultLayout();
  const id = (p: Part) => zoneOf(l, p)!.id;
  expect(show(dropPart(l, "notes", id("chat"), "into").layout)).toContain("row(history:272 notes:320 files:300 chat)");
  const beside = dropPart(l, "notes", id("terminal"), "left");
  expect(show(beside.layout)).toBe("col(roster:auto row(history:272 chat files:300) row(notes:320 terminal):280)");
  expect(zoneOf(beside.layout, "notes")!.id).toBe(beside.id);
  expect(show(dropPart(l, "terminal", id("files"), "below").layout)).toBe("col(roster:auto row(history:272 chat col(files terminal:280):300 notes:320))");
  expect(show(dropPart(l, "chat", id("history"), "left").layout)).toContain("row(chat history:272 files:300 notes:320)"); // Chat moves too
  expect(dropPart(l, "notes", id("notes"), "left").layout).toBe(l); // beside itself
  expect(dropPart(l, "notes", "nope", "into").layout).toBe(l);

  // A full layout still has room for a move, but not for a part that isn't on the page.
  let full = l;
  for (const side of ["right", "right"] as const) full = addZone(full, id("chat"), side).layout;
  expect(zonesOf(full).length).toBe(8);
  expect(zonesOf(dropPart(full, "notes", id("terminal"), "left").layout).length).toBe(8);
  const without = removeZone(full, id("files"));
  const refilled = addZone(without, id("chat"), "left").layout;
  expect(dropPart(refilled, "files", id("terminal"), "left").layout).toBe(refilled);
});

test("a line between two zones: what each side becomes, and how it's set back", () => {
  // A fixed zone beside one that shares the space: only the fixed one is given a size.
  expect(resizePair({ px: 272 }, { grow: 1 }, 272, 800, 100)).toEqual([{ px: 372 }, { grow: 1 }]);
  expect(resizePair({ grow: 1 }, { px: 300 }, 800, 300, 100)).toEqual([{ grow: 1 }, { px: 200 }]);
  // Two fixed zones trade the pixels between them; neither goes below its least.
  expect(resizePair({ px: 300 }, { px: 300 }, 300, 300, 500, 100, 120)).toEqual([{ px: 480 }, { px: 120 }]);
  expect(resizePair({ px: 300 }, { px: 300 }, 300, 300, -500, 100, 120)).toEqual([{ px: 100 }, { px: 500 }]);

  const l = defaultLayout();
  const id = (p: Part) => zoneOf(l, p)!.id;
  const moved = drag(drag(l, id("history"), id("chat"), 272, 800, 100), id("files"), id("notes"), 300, 320, 60);
  expect(show(moved)).toContain("row(history:372 chat files:360 notes:260)");
  expect(show(resetPair(moved, id("files"), id("notes")))).toContain("row(history:372 chat files:300 notes:320)");
  expect(show(resetPair(moved, id("history"), id("chat")))).toContain("row(history:272 chat files:360 notes:260)");
});
