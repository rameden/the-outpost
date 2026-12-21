// Velocity's known commands (src/shared/velocity.ts): the plan's 30 phrases and the ways speech
// gives them, the same asks under other packs' names, and what must never come out of it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COMMAND_REGISTRY, commandsOn } from "./commands.ts";
import { PACKS, PACK_CREW, isBuiltInPack, packById } from "./packs.ts";
import { KEPT_FROM_VOICE, VOICE_COMMANDS, matchVelocity, velocityCrew, type VelocityContext, type VelocityMatch } from "./velocity.ts";
import { VELOCITY_GUILD_CREW, VELOCITY_HEARD_NAMES, VELOCITY_NEVER, VELOCITY_PHRASES, VELOCITY_SECTIONS, type VelocityExpect } from "./velocity.fixtures.ts";

const guild: VelocityContext = { crew: VELOCITY_GUILD_CREW, sections: VELOCITY_SECTIONS };
const outcome = (m: VelocityMatch | null): VelocityExpect => (m ? { command: m.command, arg: m.arg, ...(m.want ? { want: m.want } : {}) } : null);

test("the plan's 30 phrases each come out as the table says", () => {
  assert.equal(VELOCITY_PHRASES.length, 30);
  for (const p of VELOCITY_PHRASES) assert.deepEqual(outcome(matchVelocity(p.said, guild)), p.expect, `${p.n}. ${p.said}`);
  assert.deepEqual(VELOCITY_PHRASES.filter((p) => p.expect).map((p) => p.n), Array.from({ length: 22 }, (_, i) => i + 1));
});

test("each phrase said another way comes out the same", () => {
  for (const p of VELOCITY_PHRASES) {
    for (const v of p.variants) assert.deepEqual(outcome(matchVelocity(v, guild)), p.expect, `${p.n}. "${v}"`);
    // Case, a full stop, "please" and "can you" never change what it is.
    for (const v of [p.said.toUpperCase(), p.said.toLowerCase(), `${p.said}.`, `Please ${p.said.toLowerCase()}`, `Can you ${p.said.toLowerCase()}?`, `  ${p.said}  `]) {
      if (p.n === 21 && v.endsWith("?")) continue; // a rating asked as a question isn't one (below)
      const got = outcome(matchVelocity(v, guild));
      // A note keeps the case it was heard in.
      if (p.n === 18) assert.deepEqual({ ...got, arg: got?.arg.toLowerCase() }, { ...p.expect, arg: p.expect?.arg.toLowerCase() }, `${p.n}. "${v}"`);
      else assert.deepEqual(got, p.expect, `${p.n}. "${v}"`);
    }
  }
});

test("each phrase as Gemini heard it, in three voices and live, comes out as the table says", () => {
  for (const p of VELOCITY_PHRASES) {
    assert.equal(p.gemini.length, 4, `${p.n}`);
    for (const g of p.gemini) assert.deepEqual(outcome(matchVelocity(g, guild)), p.expect, `${p.n}. "${g}"`);
  }
  // A note drops the full stop Gemini puts at its end, and keeps the rest as heard.
  assert.equal(matchVelocity("Note: call the plumber on Monday.", guild)?.arg, "call the plumber on Monday");
  // Last week's, with a straight apostrophe or a curly one.
  for (const g of ["Show last week's review.", "Show last week\u2019s review."]) assert.equal(matchVelocity(g, guild)?.arg, "last");
});

test("names as Gemini heard them on their own", () => {
  const seventh = (name: string): VelocityContext => ({ crew: [...VELOCITY_GUILD_CREW, { id: "outrider", name }], sections: VELOCITY_SECTIONS });
  const crewIds: Record<string, string> = Object.fromEntries(VELOCITY_GUILD_CREW.map((c) => [c.name, c.id]));
  const views: Record<string, string | null> = { Orbit: "orbit", Constellation: "constellation", Velocity: null, Whiteout: null };
  for (const { said, gemini } of VELOCITY_HEARD_NAMES) {
    for (const g of gemini) {
      if (said in views) assert.equal(matchVelocity(`open ${g}`, guild)?.command ?? null, views[said], `"open ${g}"`);
      else if (said in crewIds) assert.equal(matchVelocity(`Open memory for the ${g}.`, guild)?.arg, crewIds[said], `"${g}"`);
      // The seventh crew member's name in each pack, with them in the crew under it.
      else assert.equal(matchVelocity(`Open memory for the ${g}.`, seventh(said))?.arg, "outrider", `${said}: "${g}"`);
    }
  }
  // "hair" and "huntsman" are a name only where someone is called Hare or Helmsman, and never anything on their own.
  for (const s of ["hair", "huntsman", "wipeout", "open hair", "open wipeout", "show the huntsman"]) assert.equal(matchVelocity(s, seventh("Hare")), null, s);
  assert.equal(matchVelocity("open memory for the hair", guild), null);
  assert.equal(matchVelocity("open memory for the huntsman", seventh("Hare")), null);
  assert.equal(matchVelocity("open the hair's memory", seventh("Hare"))?.arg, "outrider");
});

test("what it filled in is given back with the words it came from", () => {
  assert.deepEqual(matchVelocity("Open settings on models", guild)?.fill, { kind: "section", value: "models", heard: "models" });
  assert.deepEqual(matchVelocity("Open memory for the Scout", guild)?.fill, { kind: "member", value: "scout", heard: "scout" });
  assert.deepEqual(matchVelocity("Note: call the plumber on Monday.", guild)?.fill, { kind: "text", value: "call the plumber on Monday", heard: "call the plumber on Monday" });
  assert.deepEqual(matchVelocity("Find the parser conversation", guild)?.fill, { kind: "query", value: "parser", heard: "the parser conversation" });
  assert.deepEqual(matchVelocity("Show last week's review", guild)?.fill, { kind: "week", value: "last", heard: "last week" });
  assert.equal(matchVelocity("Open Orbit", guild)?.fill, undefined);
  assert.deepEqual(outcome(matchVelocity("open orbit demo", guild)), { command: "orbit", arg: "demo" });
  assert.equal(matchVelocity("Run the stand up.", guild)?.heard, "run standup");
});

test("a pane asked to show or hide says which, and a toggle says neither", () => {
  assert.equal(matchVelocity("close the terminal", guild)?.want, "hide");
  assert.equal(matchVelocity("open the files", guild)?.want, "show");
  assert.equal(matchVelocity("toggle the notes", guild)?.want, undefined);
  assert.equal(matchVelocity("show the workspace", guild)?.command, "history");
  assert.equal(matchVelocity("bring the side panes back", guild)?.want, "show");
  assert.equal(matchVelocity("turn on focus mode", guild)?.want, "hide");
  assert.equal(matchVelocity("focus mode", guild)?.want, undefined);
});

test("settings sections are matched by id, by label and one letter out, and an unknown one is the agent's", () => {
  const section = (s: string) => matchVelocity(s, guild)?.arg;
  assert.equal(section("open settings on limits and budget"), "limits");
  assert.equal(section("open the automatic work settings"), "automatic");
  assert.equal(section("open settings for notification"), "notifications");
  assert.equal(section("open voice settings"), "voice");
  assert.equal(section("open settings"), "");
  assert.equal(matchVelocity("open settings on the dashboard", guild), null);
  // The page's sections are the ones the fixture names.
  const src = readFileSync(new URL("../../ui/src/settings/sections.ts", import.meta.url), "utf8");
  const ids = [...(src.match(/SETTINGS_SECTIONS = \[([\s\S]*?)\]/)?.[1] ?? "").matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...ids].sort(), VELOCITY_SECTIONS.map((s) => s.id).sort());
});

test("memory for a crew member works with every pack's names for them", () => {
  assert.deepEqual(VELOCITY_GUILD_CREW, velocityCrew(packById("guild").crew));
  for (const pack of PACKS.filter((p) => isBuiltInPack(p.id))) {
    const ctx: VelocityContext = { crew: velocityCrew(pack.crew), sections: VELOCITY_SECTIONS };
    for (const id of PACK_CREW) {
      const { name, short } = pack.crew[id];
      for (const said of [`Open memory for the ${name}`, `open the ${name}'s memory`, `show what the ${name} remembers`, ...(short ?? []).map((s) => `open memory for ${s}`)]) {
        assert.deepEqual(outcome(matchVelocity(said, ctx)), { command: "memory", arg: id }, `${pack.name}: "${said}"`);
      }
    }
  }
});

test("the same asks under the Starship's and the Studio's names", () => {
  const starship: VelocityContext = { crew: velocityCrew(packById("starship").crew), sections: VELOCITY_SECTIONS };
  const studio: VelocityContext = { crew: velocityCrew(packById("studio").crew), sections: VELOCITY_SECTIONS };
  assert.equal(matchVelocity("open memory for the navigator", starship)?.arg, "scout");
  assert.equal(matchVelocity("open memory for the comms officer", starship)?.arg, "scribe");
  assert.equal(matchVelocity("open the commsofficer's memory", starship)?.arg, "scribe");
  assert.equal(matchVelocity("open memory for comms", starship)?.arg, "scribe");
  assert.equal(matchVelocity("open memory for the test pilot", starship)?.arg, "wizard");
  assert.equal(matchVelocity("open memory for the location scout", studio)?.arg, "scout");
  assert.equal(matchVelocity("open memory for the script supervisor", studio)?.arg, "warden");
  // An id still names who it always has, whatever the pack calls them.
  assert.equal(matchVelocity("open memory for the scout", studio)?.arg, "scout");
  assert.equal(matchVelocity("open memory for the quarter master", starship)?.arg, "quartermaster");
  // Nothing else about the phrases changes with the pack.
  for (const ctx of [starship, studio]) for (const p of VELOCITY_PHRASES) if (p.n !== 19) assert.deepEqual(outcome(matchVelocity(p.said, ctx)), p.expect, `${p.n}`);
  // A name one letter out is taken only when it's long and no one else is as near.
  assert.equal(matchVelocity("open memory for the artificr", guild)?.arg, "artificer");
  assert.equal(matchVelocity("open memory for the scot", guild), null);
  assert.equal(matchVelocity("open the folder", guild), null);
  // Someone you added is in the crew like the rest.
  const added: VelocityContext = { crew: [...VELOCITY_GUILD_CREW, { id: "designer", name: "Designer" }], sections: VELOCITY_SECTIONS };
  assert.equal(matchVelocity("open the designer's memory", added)?.arg, "designer");
});

test("nothing that sends, steers, stops, approves, answers or changes a setting comes out of it", () => {
  for (const s of VELOCITY_NEVER) assert.equal(matchVelocity(s, guild), null, `"${s}"`);
  // A note keeps its words and nothing more: what it says is never carried out.
  assert.deepEqual(outcome(matchVelocity("Note: send the invoice to the crew", guild)), { command: "note", arg: "send the invoice to the crew" });
  assert.deepEqual(outcome(matchVelocity("new note", guild)), { command: "note", arg: "" });
  assert.equal(matchVelocity("show my notes", guild)?.command, "notes");
  // A rating asked as a question isn't one.
  assert.equal(matchVelocity("That was a good answer?", guild), null);
});

test("every page command is either matched by voice or kept out, with why", () => {
  const page = commandsOn("ui", { hidden: true }).map((c) => c.name);
  for (const name of page) assert.ok((VOICE_COMMANDS as readonly string[]).includes(name) !== name in KEPT_FROM_VOICE, `/${name} is in one list, not both or neither`);
  for (const name of VOICE_COMMANDS) assert.ok(page.includes(name), `/${name} is a page command`);
  // Only what the plan lists may have an effect beyond going somewhere: the pause and its lifting, a note, a rating, the weekly review.
  const effects = ["pause", "resume", "note", "good", "bad", "week"];
  assert.ok(COMMAND_REGISTRY.length > 0 && effects.every((c) => (VOICE_COMMANDS as readonly string[]).includes(c)));
  for (const kept of ["btw", "goal", "adhd", "prstudy"]) assert.ok(!(VOICE_COMMANDS as readonly string[]).includes(kept), kept);
});

test("words around it in any order don't make a match: the whole of what was said is one ask", () => {
  for (const p of VELOCITY_PHRASES.filter((x) => x.expect && x.n !== 18 && x.n !== 20)) {
    for (const s of [`${p.said} and send it`, `${p.said} then approve the plan`, `${p.said} for the launch plan`, `don't ${p.said}`]) {
      assert.equal(matchVelocity(s, guild), null, `"${s}"`);
    }
  }
});

test("it's quick enough to run on every key-up", () => {
  const all = VELOCITY_PHRASES.flatMap((p) => [p.said, ...p.variants]).concat(VELOCITY_NEVER);
  const t0 = performance.now();
  let n = 0;
  for (let i = 0; i < 50; i++) for (const s of all) { matchVelocity(s, guild); n++; }
  const each = (performance.now() - t0) / n;
  assert.ok(each < 0.5, `${each.toFixed(3)} ms a phrase`);
});
