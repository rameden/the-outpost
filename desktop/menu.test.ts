import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { MenuItemConstructorOptions } from "electron";
import { asWritten, BROWSER_EVENT, dockTemplate, keysIn, menuTemplate } from "./menu.ts";

const NOTHING = { chart: () => {}, outposts: [], log: () => {}, browser: () => {}, find: () => {}, remote: { on: false, toggle: () => {} }, catchUp: { going: false, run: () => {}, status: "This checkout: not checked yet" } };
const labels = (items: MenuItemConstructorOptions[]) => items.map((i) => i.label);
const under = (items: MenuItemConstructorOptions[], label: string) => (items.find((i) => i.label === label)?.submenu ?? []) as MenuItemConstructorOptions[];

test("the menu bar: the app's own menu on a Mac, and File, Edit, View and Window everywhere", () => {
  assert.deepEqual(labels(menuTemplate("darwin", NOTHING)), ["Outpost", "File", "Edit", "View", "Window"]);
  assert.deepEqual(labels(menuTemplate("linux", NOTHING)), ["File", "Edit", "View", "Window"]);
  // Copy and paste are keys only because Edit is there.
  for (const platform of ["darwin", "linux"] as const) {
    const roles = under(menuTemplate(platform, NOTHING), "Edit").map((i) => i.role);
    for (const role of ["undo", "redo", "cut", "copy", "paste", "selectAll"]) assert.ok(roles.includes(role as never), `${platform}: Edit has ${role}`);
  }
});

test("Window: Star Chart shows the chart, and the open outposts are listed where the system doesn't list them", () => {
  const seen: string[] = [];
  const does = { chart: () => seen.push("chart"), outposts: [{ name: "Outpost: Mae", show: () => seen.push("Mae") }, { name: "Outpost: Work", show: () => seen.push("Work") }], log: () => seen.push("log"), browser: () => seen.push("browser"), find: () => seen.push("find"), remote: NOTHING.remote, catchUp: NOTHING.catchUp };
  const click = (items: MenuItemConstructorOptions[], label: string) => (items.find((i) => i.label === label)?.click as (() => void) | undefined)?.();

  const mac = under(menuTemplate("darwin", does), "Window");
  click(mac, "Star Chart");
  assert.equal(mac.some((i) => i.label === "Outpost: Mae"), false); // macOS lists the windows itself
  const other = under(menuTemplate("linux", does), "Window");
  click(other, "Star Chart"); click(other, "Outpost: Work");
  click(dockTemplate(does), "Star Chart");
  assert.deepEqual(seen, ["chart", "chart", "Work", "chart"]);
});

test("Edit → Find: find, next and previous, on ⌘F, ⌘G and ⇧⌘G (Ctrl elsewhere)", () => {
  for (const platform of ["darwin", "linux"] as const) {
    const asked: string[] = [];
    const find = under(under(menuTemplate(platform, { ...NOTHING, find: (how) => { asked.push(how); } }), "Edit"), "Find");
    assert.deepEqual(find.map((i) => i.accelerator), ["CmdOrCtrl+F", "CmdOrCtrl+G", "Shift+CmdOrCtrl+G"], platform);
    for (const i of find) (i.click as (() => void) | undefined)?.();
    assert.deepEqual(asked, ["open", "next", "previous"], platform);
  }
});

test("View: Show Log opens the log, on every system", () => {
  for (const platform of ["darwin", "linux"] as const) {
    let opened = 0;
    const item = under(menuTemplate(platform, { ...NOTHING, log: () => { opened++; } }), "View").find((i) => i.label === "Show Log");
    (item?.click as (() => void) | undefined)?.();
    assert.equal(opened, 1, platform);
    assert.equal(item?.accelerator, undefined);
  }
});

test("View: Browser shows or hides the browser, on every system, with no key; the page hears the same event", async () => {
  for (const platform of ["darwin", "linux"] as const) {
    let asked = 0;
    const items = under(menuTemplate(platform, { ...NOTHING, browser: () => { asked++; } }), "View");
    const item = items.find((i) => i.label === "Browser");
    assert.equal(items[0], item, `${platform}: first in View`);
    (item?.click as (() => void) | undefined)?.();
    assert.equal(asked, 1, platform);
    assert.equal(item?.accelerator, undefined);
  }
  // The page's side of it, read as it is (bus.service.ts can't be loaded here: it is the page's).
  const bus = await readFile(new URL(["..", "ui", "src", "services", "bus.service.ts"].join("/"), import.meta.url), "utf8");
  assert.ok(bus.includes(`MENU_BROWSER = ${JSON.stringify(BROWSER_EVENT)}`), "the page listens for the event the preload fires");
});

test("Star Chart on Another Machine: a checkbox showing remote mode, in the Outpost menu on a Mac and File elsewhere", () => {
  for (const [platform, menu] of [["darwin", "Outpost"], ["linux", "File"]] as const) {
    for (const on of [true, false]) {
      let toggled = 0;
      const item = under(menuTemplate(platform, { ...NOTHING, remote: { on, toggle: () => { toggled++; } } }), menu).find((i) => i.label === "Star Chart on Another Machine");
      assert.equal(item?.type, "checkbox", platform);
      assert.equal(item?.checked, on, platform);
      (item?.click as (() => void) | undefined)?.();
      assert.equal(toggled, 1, platform);
    }
  }
});

test("Catch Up This Checkout: under it in the same menu, only in remote mode, and not while one is going", () => {
  for (const [platform, menu] of [["darwin", "Outpost"], ["linux", "File"]] as const) {
    let ran = 0;
    const items = (on: boolean, going: boolean) => under(menuTemplate(platform, { ...NOTHING, remote: { on, toggle: () => {} }, catchUp: { going, run: () => { ran++; }, status: "This checkout: up to date with main, checked 14:10" } }), menu);
    const at = labels(items(true, false)).indexOf("Catch Up This Checkout");
    // Where the checkout stands is the line above it, greyed, and only in remote mode.
    assert.deepEqual(labels(items(true, false)).slice(at - 2, at), ["Star Chart on Another Machine", "This checkout: up to date with main, checked 14:10"], platform);
    assert.equal(items(true, false)[at - 1].enabled, false, platform);
    assert.equal(items(true, false)[at].enabled, true, platform);
    const off = items(false, false);
    assert.equal(labels(off).some((l) => l?.startsWith("This checkout")), false, `${platform}: remote mode off`);
    assert.equal(off.find((i) => i.label === "Catch Up This Checkout")?.enabled, false, `${platform}: remote mode off`);
    assert.deepEqual([items(true, true)[at].label, items(true, true)[at].enabled], ["Catching Up This Checkout…", false], platform);
    assert.equal(items(true, false)[at].accelerator, undefined);
    (items(true, false)[at].click as (() => void) | undefined)?.();
    assert.equal(ran, 1, platform);
  }
});

test("asWritten: a menu key the way the page's shortcut sheet writes one", () => {
  assert.equal(asWritten("CmdOrCtrl+Z", true), "⌘Z");
  assert.equal(asWritten("CmdOrCtrl+Z", false), "Ctrl+Z");
  assert.equal(asWritten("Shift+CmdOrCtrl+Z", true), "⌘⇧Z");
  assert.equal(asWritten("Shift+CmdOrCtrl+Z", false), "Ctrl+Shift+Z");
  assert.equal(asWritten("Ctrl+Shift+I", true), "Ctrl+Shift+I");
  assert.equal(asWritten("Alt+Cmd+I", true), "⌥⌘I");
  assert.equal(asWritten("CmdOrCtrl+Plus", true), "⌘+");
  assert.equal(asWritten("F11", false), "F11");
});

test("no key in a menu is one of the page's shortcuts, but for Undo and Redo, which the message box hears either way", async () => {
  // The page's own list, read as it is. Its path is put together here so the desktop's type check
  // (which knows nothing of a page) doesn't follow it.
  const file = new URL(["..", "ui", "src", "config", "shortcuts.ts"].join("/"), import.meta.url).href;
  const { SHORTCUTS } = await import(file) as { SHORTCUTS: { id: string; keys: (mac: boolean) => string[] }[] };
  assert.ok(SHORTCUTS.length > 10);
  const SHARED = new Set(["undo", "redo"]);
  for (const [platform, mac] of [["darwin", true], ["linux", false]] as const) {
    const keys = keysIn(menuTemplate(platform, NOTHING)).map((k) => ({ ...k, key: asWritten(k.key, mac) }));
    assert.equal(new Set(keys.map((k) => k.key)).size, keys.length, `${platform}: a key is in the menus twice`);
    const pages = new Map(SHORTCUTS.flatMap((s) => s.keys(mac).map((k) => [k, s.id] as const)));
    const clashes = keys.filter((k) => pages.has(k.key) && !SHARED.has(pages.get(k.key)!)).map((k) => `${k.key} is ${k.item} in the menu and "${pages.get(k.key)}" on the page`);
    assert.deepEqual(clashes, [], platform);
    // The exception is a real one: the page does have both, on the same keys as the menu.
    for (const id of SHARED) assert.ok(keys.some((k) => pages.get(k.key) === id), `${platform}: ${id} is on the same key in both`);
  }
});
