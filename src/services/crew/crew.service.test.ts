// Crew members you add: they join the roster with the abilities you gave them, the
// Quartermaster can send them, you can message them directly, and they persist in camp/crew.json.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi } from "../../../tests/helpers/fake-api.ts";

enterSandbox("crew");
let script: (body: any) => any = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url;
process.env.CAMP_APPROVE_PLANS = "0";

const crew = await import("./crew.service.ts");
const { ROSTER } = await import("../../config/roster.ts");
const { runDirect, runExpedition, quartermasterSpec } = await import("../run/quartermaster.service.ts");
const { readMemory } = await import("../memory/memory.service.ts");
const { proposeSkill } = await import("../skills/forge.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

const toolNames = (id: string) => ROSTER[id].tools.map((t) => ("name" in t.def ? t.def.name : "")).sort();

test("a new crew member joins the crew and the roster, with the abilities you ticked", () => {
  const m = crew.addMember({
    name: "  Test Runner ", emoji: "🧪", role: "Testing: writes and runs tests, and reports what fails and why.",
    persona: "Reproduce first. Never say a test passed without running it.", abilities: { write: "project", shell: true, bogus: true }, color: "rose", aliases: "qa, tester",
  });
  assert.deepEqual([m.id, m.name, m.color, m.custom], ["testrunner", "Test Runner", "rose", true]);
  assert.deepEqual(m.abilities, { write: "project", shell: true });
  assert.deepEqual(crew.CREW_IDS, ["quartermaster", "scout", "scribe", "artificer", "warden", "wizard", "surveyor", "testrunner"]);
  assert.equal(crew.findCrew("@testrunner")?.id, "testrunner");
  assert.equal(crew.findCrew("QA")?.id, "testrunner", "aliases work");
  assert.deepEqual(toolNames("testrunner"), ["bash", "calendar", "edit_file", "find_references", "git", "glob", "grep", "jira", "linear", "list_dir", "outline", "process_input", "process_list", "process_output", "process_stop", "process_wait", "read_file", "recall", "remember", "symbols", "view_file", "watch_checks", "write_file"]);
  assert.match(ROSTER.testrunner.persona, /Reproduce first[\s\S]*Quest rules:/);
  assert.deepEqual(ROSTER.testrunner.skillDirs, ["skills/shared", "skills/testrunner"]);
  // The rest of the camp knows about them straight away.
  assert.match(crew.identityBlock("scout"), /- 🧪 Test Runner: Testing: writes and runs tests/);
  const dispatch = quartermasterSpec().tools.find((t) => "name" in t.def && t.def.name === "dispatch")!.def as any;
  assert.ok(dispatch.input_schema.properties.adventurer.enum.includes("testrunner"));
  assert.match(dispatch.description, /- Test Runner \(🧪, id: testrunner\): Testing:/);
  assert.ok((proposeSkill.def as any).input_schema.properties.owner.enum.includes("testrunner"), "skills can be proposed for them");
  assert.deepEqual(JSON.parse(readFileSync(crew.CREW_PATH, "utf8")).crew.map((c: any) => c.id), ["testrunner"]);
});

test("abilities decide the kit: a reader with the web keeps to its own outputs folder", () => {
  crew.addMember({ name: "Librarian", role: "Finds and summarizes documents.", abilities: { web: true, write: "outputs", wiki: true } });
  assert.deepEqual(toolNames("librarian"), ["calendar", "find_references", "git", "glob", "grep", "jira", "linear", "list_dir", "outline", "read_file", "recall", "remember", "symbols", "view_file", "web_fetch", "web_search", "wiki_write", "write_file"]);
  assert.match((ROSTER.librarian.tools.find((t) => "name" in t.def && t.def.name === "write_file")!.def as any).description, /You can't write anywhere else/);
  crew.addMember({ name: "Page Looker", role: "Looks at pages in the browser.", abilities: { browser: true } });
  assert.deepEqual(crew.CREW.pagelooker.abilities, { browser: true });
  assert.deepEqual(toolNames("pagelooker").filter((n) => n.startsWith("browser_")),
    ["browser_click", "browser_console", "browser_key", "browser_network", "browser_open", "browser_read", "browser_screenshot", "browser_tabs", "browser_type"]);
  for (const id of ["wizard", "artificer"]) assert.ok(toolNames(id).includes("browser_open"), `the ${id} has the browser`);
  for (const id of ["scout", "scribe", "warden"]) assert.ok(!toolNames(id).includes("browser_open"), `the ${id} doesn't`);
  assert.ok(crew.removeMember("pagelooker"));
  crew.addMember({ name: "Reader", role: "Reads things." });
  assert.deepEqual(toolNames("reader"), ["calendar", "find_references", "git", "glob", "grep", "jira", "linear", "list_dir", "outline", "read_file", "recall", "remember", "symbols", "view_file"], "no abilities: read, search (git history, Jira tickets, Linear issues and the calendar too), recall, remember");
});

test("you can message them directly and the Quartermaster can send them", async () => {
  const seen: any[] = [];
  script = (b) => {
    seen.push(b);
    if (b.system[0].text.includes("You are the Test Runner")) return { text: "REPORT: 3 tests, all pass." };
    const sent = JSON.stringify(b.messages).includes("Test Runner's report");
    return sent ? { text: "The Test Runner says all three pass." } : { tools: [{ name: "dispatch", input: { adventurer: "testrunner", brief: "Run the tests in src/." } }] };
  };
  const direct = await runDirect("testrunner", "Do the tests pass?");
  assert.equal(direct?.text, "REPORT: 3 tests, all pass.");
  assert.match(seen[0].system[0].text, /You are the Test Runner 🧪[\s\S]*Role: Testing: writes and runs tests/);
  assert.match(seen[0].system[0].text, /Reproduce first\. Never say a test passed without running it\./);
  assert.ok(existsSync("camp/agents/testrunner/memory.md"), "they get their own workspace");
  assert.equal(readMemory("testrunner"), "(empty)");
  const r = await runExpedition("Check the tests");
  assert.equal(r.text, "The Test Runner says all three pass.");
});

test("names and handles can't collide, and the original crew can't be changed or removed", () => {
  assert.throws(() => crew.addMember({ name: "Scout", role: "x" }), /already a crew member/);
  assert.throws(() => crew.addMember({ name: "Research", role: "x" }), /already a crew member/, "an existing alias");
  assert.throws(() => crew.addMember({ name: "Other", id: "testrunner", role: "x" }), /already a crew member/);
  assert.throws(() => crew.addMember({ name: "X", role: "x" }), /2 to 20 letters/);
  assert.throws(() => crew.addMember({ name: "Nameless" }), /what they're for/);
  assert.throws(() => crew.addMember({ name: "Links", role: "x" }), /reserved/);
  assert.throws(() => crew.updateMember("scout", { name: "Sneak", role: "x" }), /can't be changed here/);
  assert.ok(!crew.removeMember("artificer"));
  assert.equal(crew.CREW.scout.name, "Scout");
});

test("changing, removing, and reloading", () => {
  const m = crew.updateMember("testrunner", { name: "Test Runner", emoji: "🛩️", role: "Testing, now with flight checks.", abilities: { write: "outputs" }, id: "ignored" });
  assert.deepEqual([m.id, m.emoji, m.role], ["testrunner", "🛩️", "Testing, now with flight checks."]);
  assert.ok(!toolNames("testrunner").includes("bash"), "the kit follows the new abilities");
  assert.ok(crew.removeMember("reader"));
  assert.equal(ROSTER.reader, undefined);
  assert.equal(crew.findCrew("reader"), undefined);
  // Another process (the terminal camp, the watcher) reads the same file.
  crew.loadCrew();
  assert.deepEqual(crew.CREW_IDS, ["quartermaster", "scout", "scribe", "artificer", "warden", "wizard", "surveyor", "testrunner", "librarian"]);
  assert.equal(ROSTER.testrunner.role, "Testing, now with flight checks.");
});

test("a drawing made for them is kept as shapes through a reload, and saving without one takes it off", () => {
  const details = { name: "Test Runner", emoji: "🛩️", role: "Testing, now with flight checks.", abilities: { write: "outputs" } };
  const m = crew.updateMember("testrunner", { ...details, mark: [{ circle: [12, 12, 7] }, { path: 'M0 0"/><script>' }, { line: [8, 12, 16, 12] }] });
  assert.deepEqual(m.mark, [{ circle: [12, 12, 7] }, { line: [8, 12, 16, 12] }]); // what isn't a shape is dropped
  crew.loadCrew();
  assert.deepEqual(crew.CREW.testrunner.mark, [{ circle: [12, 12, 7] }, { line: [8, 12, 16, 12] }]);
  assert.equal(crew.updateMember("testrunner", details).mark, undefined);
  assert.equal("mark" in JSON.parse(readFileSync(crew.CREW_PATH, "utf8")).crew.find((c: { id: string }) => c.id === "testrunner"), false);
});

// ---------- When the camp's own crew grows into a name you use ----------
const inFile = () => JSON.parse(readFileSync(crew.CREW_PATH, "utf8")).crew as { id: string; name: string; persona?: string; aliases?: string[] }[];
const added = () => Object.values(crew.CREW).filter((c) => c.custom).map((c) => c.id);
const them = (id: string, name: string, more = {}) => ({ id, name, role: `${name}'s work.`, persona: `You are ${name}, as I wrote you.`, abilities: { shell: true }, ...more });

test("someone you added before the Surveyor keeps their name and handles, and nothing is lost from the file", () => {
  const team = [
    them("architect", "Ada"), // a handle that is one of the Surveyor's other names
    them("auditor", "Auditor"), // and one that is their name too
    them("mapper", "Surveyor"), // the Surveyor's own name, under another handle
    them("themey", "Themey", { matchTheme: true, themed: { starship: { name: "Senior", emoji: "⭐" } } }), // one of them as a themed name
    them("checker", "Checker", { aliases: ["audit", "qa"] }), // one as a short handle
    them("librarian", "Librarian"),
  ];
  writeFileSync(crew.CREW_PATH, JSON.stringify({ crew: team }));
  crew.loadCrew();
  const ids = team.map((m) => m.id);
  assert.deepEqual(added(), ids);
  assert.deepEqual(crew.crewLeftOut(), []);
  assert.deepEqual(["@architect", "Ada", "auditor", "@mapper", "audit", "qa"].map((n) => crew.findCrew(n)?.id), ["architect", "architect", "auditor", "mapper", "checker", "checker"]);
  assert.deepEqual(["surveyor", "@seniorengineer"].map((n) => crew.findCrew(n)?.id), ["surveyor", "surveyor"], "the Surveyor keeps the rest of their names");
  crew.setPack("starship");
  assert.equal(crew.CREW.themey.name, "Senior");
  assert.equal(crew.findCrew("senior")?.id, "themey");
  crew.setPack("guild");
  // A change to one of them saves the file, and the next start reads it again.
  crew.updateMember("librarian", them("librarian", "Librarian", { role: "Shelves things." }));
  crew.loadCrew();
  assert.deepEqual(added(), ids);
  assert.deepEqual(inFile().map((m) => [m.id, m.persona]), team.map((m) => [m.id, m.persona]));
  assert.deepEqual(inFile().find((m) => m.id === "checker")?.aliases, ["audit", "qa"]);
  // What's typed is still held to everyone's names, and a name let go goes back to the Surveyor.
  assert.throws(() => crew.addMember({ name: "Senior Engineer", role: "x" }), /already a crew member/);
  assert.ok(crew.removeMember("architect"));
  assert.equal(crew.findCrew("architect")?.id, "surveyor");
});

test("an entry that can't be taken on stays in the file as you wrote it, with the reason", () => {
  const mine = them("surveyor", "Land Surveyor"), torn = { id: "norole", name: "No Role", persona: "Half written." };
  writeFileSync(crew.CREW_PATH, JSON.stringify({ crew: [mine, them("architect", "Ada"), torn, { name: "Surveyor", role: "x" }] }));
  const before = readFileSync(crew.CREW_PATH, "utf8");
  crew.loadCrew();
  assert.equal(readFileSync(crew.CREW_PATH, "utf8"), before, "reading the file never writes it");
  assert.deepEqual([crew.CREW.surveyor.name, crew.CREW.surveyor.custom], ["Surveyor", undefined], "the handle is the built-in one's");
  assert.deepEqual(added(), ["architect"]);
  assert.deepEqual(crew.crewLeftOut().map((x) => x.id), ["surveyor", "norole", "Surveyor"]);
  assert.match(crew.crewLeftOut()[0].why, /^The Surveyor has the handle @surveyor now/);
  assert.match(crew.crewLeftOut()[1].why, /what they're for/);
  crew.setPack("starship");
  assert.match(crew.crewLeftOut()[0].why, /^The Chief Engineer has the handle/, "said with the names in use");
  crew.setPack("guild");
  crew.addMember({ name: "Newcomer", role: "Joins later." });
  crew.loadCrew();
  assert.deepEqual(added(), ["architect", "newcomer"]);
  assert.deepEqual(inFile().filter((m) => m.id === "surveyor" || m.id === "norole"), [mine, torn]);
});
