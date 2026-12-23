// Crew members you add: they join the roster with the abilities you gave them, the
// Quartermaster can send them, you can message them directly, and they persist in camp/crew.json.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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
  assert.deepEqual(toolNames("testrunner"), ["bash", "calendar", "edit_file", "find_references", "git", "glob", "grep", "jira", "linear", "list_dir", "outline", "process_input", "process_list", "process_output", "process_stop", "process_wait", "read_file", "recall", "remember", "symbols", "view_file", "write_file"]);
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
