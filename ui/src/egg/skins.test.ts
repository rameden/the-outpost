import { expect, test } from "vitest";
import { PACKS } from "../../../src/shared/packs.ts";
import { GREMLIN_PAINT, QUOTES as GREMLIN_QUOTES } from "./gremlins.ts";
import { SKINS, bareOf, lookOf, quiet, skinFor, type Art, type Paint } from "./skins.ts";

const KINDS = ["scout", "leader", "ace", "heavy", "ferry", "dart", "chaser", "mine", "hauler", "gunship", "balloon", "flagship", "carrier", "boat"];
// The letters the game's own picture of each of these uses: a skin that only repaints one has to paint them all.
const REPAINTED: Record<string, string> = { mine: "DMRS", balloon: "DSLR", carrier: "DHKWIYT", boat: "DHKIYT" };

// A picture that can be drawn: every row as wide as the first, and a colour for every letter in it.
function drawable(what: string, { rows, paint }: Art) {
  expect(rows.length, what).toBeGreaterThan(0);
  for (const row of rows) {
    expect(row.length, `${what}: "${row}"`).toBe(rows[0].length);
    for (const ch of row) if (ch !== ".") expect(paint[ch], `${what}: "${ch}" in "${row}"`).toMatch(/^#[0-9a-f]{6}$/);
  }
}

test("every pack the camp comes with, but Guild, has a look for the game; Guild and packs of your own keep the plane", () => {
  expect(Object.keys(SKINS).sort()).toEqual(PACKS.map((p) => p.id).filter((id) => id !== "guild").sort());
  for (const id of Object.keys(SKINS)) expect(skinFor(id)).toBe(SKINS[id]);
  expect(["guild", "pirates", "", "constructor", "toString"].map(skinFor)).toEqual(Array(5).fill(null));
});

test("every picture in every skin can be drawn, and nothing in the game is left without one", () => {
  for (const [id, skin] of Object.entries(SKINS)) {
    expect(skin.craft, id).toMatch(/^[A-Z]+$/);
    expect(skin.boss, id).toMatch(/^[A-Z' -]+$/);
    drawable(`${id} player`, skin.player);
    for (const frame of skin.player.side ?? []) {
      drawable(`${id} player side-on`, { rows: frame, paint: skin.player.paint });
      expect([frame[0].length, frame.length], `${id}: every side-on frame the same size`).toEqual([skin.player.side![0][0].length, skin.player.side![0].length]);
    }
    for (const c of skin.player.trail ?? []) expect(c, `${id} trail`).toMatch(/^#[0-9a-f]{6}$/);
    drawable(`${id} shot`, skin.shot);
    if (skin.player.flicker) expect(skin.player.rows.join(""), `${id}: its flicker`).toContain(skin.player.flicker);
    expect(Object.keys(skin.enemies).sort(), id).toEqual([...KINDS].sort());
    for (const [kind, look] of Object.entries(skin.enemies)) {
      if (look.rows) drawable(`${id} ${kind}`, { rows: look.rows, paint: look.paint });
      else for (const ch of REPAINTED[kind] ?? "?") expect(look.paint[ch], `${id} ${kind}: "${ch}"`).toMatch(/^#[0-9a-f]{6}$/);
    }
    // A gunship's shield is the letter S, so there's something to show when it's turned away.
    expect(skin.enemies.gunship.rows?.join(""), `${id} gunship`).toContain("S");
    // A ship drawn its own way is the game's ship's size, so it's hit where it's drawn.
    for (const [kind, wide, long] of [["carrier", 17, 41], ["boat", 9, 21]] as const) {
      const rows = skin.enemies[kind].rows;
      if (rows) expect([rows[0].length, rows.length], `${id} ${kind}`).toEqual([wide, long]);
    }
    // The Wreck's crew: the skin's own, and any guests, each in the dwarves' letters, drawable, with lines to spare.
    const looks = [{ paint: skin.builder, crew: skin.crew, quotes: skin.quotes }, ...(skin.guests ?? []).map((g) => ({ paint: g.paint, crew: g, quotes: g.quotes }))];
    for (const look of looks) {
      expect(Object.keys(look.paint).sort(), `${id} builders`).toEqual(Object.keys(GREMLIN_PAINT).sort());
      for (const rows of look.crew ? [...look.crew.frames, look.crew.duck] : []) drawable(`${id} crew`, { rows, paint: look.paint });
      for (const [kind, lines] of Object.entries(look.quotes ?? {})) {
        expect(Object.keys(GREMLIN_QUOTES), `${id} quotes`).toContain(kind);
        expect(lines?.length, `${id} ${kind} lines`).toBeGreaterThan(1); // (so there's never the same one twice running)
      }
    }
    expect((skin.guests ?? []).reduce((n, g) => n + g.share, 0), `${id} guests`).toBeLessThan(1); // (some of the skin's own are left)
  }
});

test("a builder's roll picks a guest in that guest's share of the crew, and the skin's own crew for the rest", () => {
  const skin = SKINS.starship;
  const guest = skin.guests![0];
  expect(lookOf(skin, 0).paint).toBe(guest.paint);
  expect(lookOf(skin, guest.share - 0.01)).toEqual({ paint: guest.paint, crew: guest, quotes: guest.quotes });
  expect(lookOf(skin, guest.share)).toEqual({ paint: skin.builder, crew: skin.crew, quotes: skin.quotes });
  expect(lookOf(SKINS.pirate, 0)).toEqual({ paint: SKINS.pirate.builder, crew: undefined, quotes: undefined });
});

test("a gunship with its shield turned away, and a flame that's out, are the same paint with one letter changed", () => {
  const paint: Paint = { D: "#000000", S: "#ffffff", f: "#ff0000" };
  expect(bareOf(paint, "#123456")).toEqual({ D: "#000000", S: "#123456", f: "#ff0000" });
  expect(bareOf(paint, "#123456")).toBe(bareOf(paint)); // made once, then kept
  expect(quiet(paint, "f")).toEqual({ D: "#000000", S: "#ffffff" });
  expect(quiet(paint, "f")).toBe(quiet(paint, "f"));
  expect(paint).toEqual({ D: "#000000", S: "#ffffff", f: "#ff0000" });
});
