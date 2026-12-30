// One registry of /commands (src/shared/commands.ts): the terminal's slash commands and /help, the page's
// / menu and command palette all come from it. Here: what it holds, how a typed line is read, and
// how the terminal runs one (dispatch), with its busy policy and required arguments.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  COMMAND_REGISTRY, CATEGORIES, busyProblem, commandsOn, dispatch, findCommand, helpText, joinCommands, parseSlash, promptCommand, promptValues, skillCommands, skillRequest, usageProblem,
  type CommandName, type Handlers, type JoinedCommand, type SkillCommand,
} from "./commands.ts";

test("every command is well formed, and no name or alias is taken twice", () => {
  const seen = new Set<string>();
  for (const c of COMMAND_REGISTRY) {
    assert.match(c.name, /^[a-z][a-z-]*$/, c.name);
    assert.ok(c.description.length > 3, `${c.name} says what it does`);
    assert.ok(c.surfaces.length, `${c.name} is on some surface`);
    assert.ok(CATEGORIES.includes(c.category), `${c.name}'s category is listed`);
    assert.ok(c.busy === "dispatch" || c.busy === "reject");
    for (const n of [c.name, ...("aliases" in c ? c.aliases : [])]) {
      assert.ok(!seen.has(n), `/${n} is only one command`);
      seen.add(n);
    }
  }
});

test("each surface gets its own commands, with its own args and descriptions", () => {
  const cli = commandsOn("cli").map((c) => c.name);
  const ui = commandsOn("ui").map((c) => c.name);
  for (const n of ["link", "budget", "model", "turns", "reply", "undo", "review", "exit"]) assert.ok(cli.includes(n) && !ui.includes(n), n);
  for (const n of ["today", "orbit", "trail", "constellation", "standup", "focus", "files", "note", "next"]) assert.ok(ui.includes(n) && !cli.includes(n), n);
  for (const n of ["help", "good", "bad", "memory"]) assert.ok(cli.includes(n) && ui.includes(n), n);
  // The terminal's /memory needs a name; the page's opens Memory without one.
  assert.equal(findCommand("memory", "cli")?.args, "<name>");
  assert.equal(findCommand("memory", "ui")?.args, "[name]");
  assert.notEqual(findCommand("memory", "cli")?.description, findCommand("memory", "ui")?.description);
  // Hidden ones run but aren't offered.
  assert.ok(!ui.includes("connectors") && !ui.includes("wiki"));
  assert.ok(commandsOn("ui", { hidden: true }).some((c) => c.name === "connectors"));
  assert.ok(findCommand("connectors", "ui"));
  assert.equal(findCommand("link", "ui"), undefined); // not on the page
  // The / menu shows a few words beside each, never the whole sentence.
  for (const c of commandsOn("ui", { hidden: true })) assert.ok(c.brief && c.brief.length <= 28, `/${c.name} has a brief of a few words`);
});

test("/walkthrough is on the terminal and the page, runs beside a run, and is offered in both", () => {
  const def = COMMAND_REGISTRY.find((c) => c.name === "walkthrough")!;
  assert.deepEqual([...def.surfaces], ["cli", "ui"]);
  assert.equal(def.busy, "dispatch", "it's built beside whatever is running");
  assert.equal(def.args, "[folder]", "the folder is optional: without one it's the conversation's own branch");
  assert.ok(commandsOn("ui").some((c) => c.name === "walkthrough" && !c.hidden && c.brief), "the / menu and the palette list it");
  assert.ok(commandsOn("cli").some((c) => c.name === "walkthrough"));
  assert.ok(!commandsOn("gateway").some((c) => c.name === "walkthrough"));
  assert.deepEqual(pick(parseSlash("/walkthrough web", "cli")), { name: "walkthrough", arg: "web" });
  assert.equal(usageProblem(findCommand("walkthrough", "cli")!, ""), null, "typed alone it's the conversation's own branch");
});

test("a typed line: a command, an alias, something mistyped, or not a command at all", () => {
  assert.deepEqual(pick(parseSlash("/good  nice work ", "cli")), { name: "good", arg: "nice work" });
  assert.deepEqual(pick(parseSlash("/projects", "cli")), { name: "project", arg: "" }); // an alias
  assert.deepEqual(pick(parseSlash("/QUIT", "cli")), { name: "exit", arg: "" });
  assert.deepEqual(pick(parseSlash("/good line one\nline two", "cli")), { name: "good", arg: "line one\nline two" });
  assert.deepEqual(parseSlash("/mdoel opus", "cli"), { unknown: "mdoel", suggest: "model" });
  assert.deepEqual(parseSlash("/zzzzzz", "cli"), { unknown: "zzzzzz", suggest: undefined });
  assert.deepEqual(parseSlash("/orbit", "cli"), { unknown: "orbit", suggest: undefined }); // the page's, not the terminal's
  assert.equal(parseSlash("Fix the date test", "cli"), null);
  assert.equal(parseSlash("/etc/hosts is wrong", "cli"), null); // a path, not a command
  assert.equal(parseSlash("@scribe /help", "cli"), null);
});

test("required args, and what waits while a run is going", () => {
  const link = findCommand("link", "cli")!, links = findCommand("links", "cli")!, reply = findCommand("reply", "cli")!, good = findCommand("good", "cli")!;
  assert.equal(usageProblem(link, ""), "Usage: /link <path> [--edit]");
  assert.equal(usageProblem(link, "~/code"), null);
  assert.equal(usageProblem(links, ""), null);
  assert.equal(usageProblem(good, ""), null); // [note] is optional
  assert.match(busyProblem(reply, true)!, /waits until/);
  assert.equal(busyProblem(reply, false), null);
  assert.equal(busyProblem(good, true), null);
  // Filled in the pack's words where it's said.
  assert.match(busyProblem(reply, true, (t) => t.replace("{expedition}", "voyage"))!, /the voyage that's going/);
});

test("/help lists every command on the surface, grouped, in the pack's words", () => {
  const text = helpText("cli", (t) => t.replaceAll("{crew}", "ship's company").replace(/\{[^}]+\}/g, "…"));
  for (const c of commandsOn("cli")) assert.ok(text.includes(c.name === "exit" ? "  exit" : `/${c.name}`), c.name);
  assert.match(text, /\/project \[name \| off\] \(also \/projects\)/);
  assert.match(text, /^Requests:$/m);
  assert.match(text, /^Models & spend:$/m);
  assert.ok(text.includes("ship's company") && !/\{\w+\}/.test(text));
  assert.ok(!text.includes("/today")); // the page's
  // Long heads put the description on the next line, lined up.
  assert.match(text, /\/worktree .+\n {21}Work in a git worktree/);
});

test("dispatch: runs the command's handler, refuses what's wrong, and leaves requests alone", async () => {
  const ran: string[] = [];
  const handlers = Object.fromEntries(commandsOn("cli", { hidden: true }).map((c) => [c.name, (arg: string) => { ran.push(`${c.name}:${arg}`); return c.name; }])) as Handlers<"cli">;
  assert.deepEqual(await dispatch("/budget 2.50", "cli", handlers), { ran: "command", name: "budget", result: "budget" });
  assert.deepEqual(await dispatch("/projects web", "cli", handlers), { ran: "command", name: "project", result: "project" });
  assert.deepEqual(ran, ["budget:2.50", "project:web"]);
  assert.deepEqual(await dispatch("Tidy the README", "cli", handlers), { ran: "none" });
  assert.deepEqual(await dispatch("/link", "cli", handlers), { ran: "refused", message: "Usage: /link <path> [--edit]" });
  assert.deepEqual(await dispatch("/undoo", "cli", handlers), { ran: "refused", message: "There's no /undoo. Did you mean /undo? Type /help for the list." });
  const busy = await dispatch("/undo", "cli", handlers, { busy: true });
  assert.equal(busy.ran, "refused");
  assert.equal(ran.length, 2); // nothing refused ran
  // An async handler is waited for.
  const later = { ...handlers, diff: async () => { await new Promise((r) => setTimeout(r, 5)); return "late"; } };
  assert.deepEqual(await dispatch("/diff", "cli", later), { ran: "command", name: "diff", result: "late" });
});

test("the terminal has a handler for each of its commands, and its /help comes from the registry", () => {
  // The type makes camp.ts list every one (Handlers<"cli">); here, that it's the registry it reads.
  const src = readFileSync(new URL("../camp.ts", import.meta.url), "utf8");
  assert.match(src, /const CLI: Handlers<"cli"> = \{/);
  assert.match(src, /helpText\("cli", say\)/);
  assert.match(src, /dispatch\(cmd, "cli", CLI/);
  for (const c of commandsOn("cli", { hidden: true })) assert.match(src, new RegExp(`\\n  ${c.name}: `), `camp.ts handles /${c.name}`);
  // No slash command matched by hand any more.
  assert.doesNotMatch(src, /cmd\.match\(\/\^\\\//);
  // A compile-time check: these are the terminal's names, and the page's aren't among them.
  const name: CommandName<"cli"> = "worktree";
  // @ts-expect-error  /orbit is the page's
  const notOne: CommandName<"cli"> = "orbit";
  assert.ok(name && notOne);
});

function pick(p: ReturnType<typeof parseSlash>) {
  return p && "command" in p ? { name: p.command.name, arg: p.arg } : p;
}

test("a connector's prompts join the list as /server:prompt, on the terminal and the page but not a gateway", async () => {
  const summarize = promptCommand({ server: "Things", name: "summarize", description: "Summarize a thing", arguments: [{ name: "topic", required: true }, { name: "style", required: false }] });
  assert.equal(summarize.name, "things:summarize");
  assert.equal(summarize.args, "<topic> [style=…]");
  joinCommands("connectors", [summarize]);
  try {
    assert.ok(commandsOn("ui").some((c) => c.name === "things:summarize"));
    assert.ok(commandsOn("cli").some((c) => c.name === "things:summarize"));
    assert.ok(!commandsOn("gateway").some((c) => c.name === "things:summarize"));
    assert.match(helpText("cli"), /Connectors:\n {2}\/things:summarize <topic> \[style=…\]/);
    assert.deepEqual(pick(parseSlash("/Things:Summarize  the week", "ui")), { name: "things:summarize", arg: "the week" });
    // Dispatched to the surface's prompt handler, with its arguments read; a missing required one isn't.
    const ran: unknown[] = [];
    const prompt = (c: JoinedCommand, values: Record<string, string>) => ran.push([c.prompt.server, c.prompt.prompt, values]);
    const handlers = {} as Handlers<"cli">;
    assert.deepEqual(await dispatch("/things:summarize the week", "cli", handlers, { prompt }), { ran: "command", name: "things:summarize", result: 1 });
    assert.deepEqual(ran, [["Things", "summarize", { topic: "the week" }]]);
    const refused = await dispatch("/things:summarize", "cli", handlers, { prompt });
    assert.deepEqual(refused, { ran: "refused", message: "Usage: /things:summarize <topic> [style=…] (it needs topic)" });
    assert.equal(ran.length, 1);
    // A set joined again replaces the last; an empty one takes them away.
    joinCommands("connectors", []);
    assert.equal(findCommand("things:summarize", "ui"), undefined);
  } finally { joinCommands("connectors", []); }
});

test("the skills join the list as /name, or /owner:name when the name is taken, and send a request that names their SKILL.md", async () => {
  const list = skillCommands([
    { owner: "warden", name: "pr-review", description: "Review a pull request.", path: "skills/warden/pr-review/SKILL.md" },
    { owner: "shared", name: "commit-message", description: "", path: "skills/shared/commit-message/SKILL.md" },
    { owner: "scout", name: "review", path: "skills/scout/review/SKILL.md" }, // /review is the terminal's
    { owner: "scout", name: "notes", path: "skills/scout/notes/SKILL.md" },   // and two owners'
    { owner: "scribe", name: "notes", path: "skills/scribe/notes/SKILL.md" },
  ]);
  assert.deepEqual(list.map((c) => [c.name, c.aliases]), [["pr-review", ["warden:pr-review"]], ["commit-message", ["shared:commit-message"]],
    ["scout:review", []], ["scout:notes", []], ["scribe:notes", []]]);
  assert.equal(list[1].brief, "Use the commit-message skill");
  joinCommands("skills", list);
  try {
    assert.ok(commandsOn("ui").some((c) => c.name === "pr-review" && c.category === "Skills"));
    assert.ok(!commandsOn("gateway").some((c) => c.name === "pr-review"));
    assert.equal(findCommand("warden:pr-review", "cli")?.name, "pr-review");
    assert.equal(findCommand("review", "cli")?.category, "Requests", "the registry's own comes first");
    assert.match(helpText("cli"), /Skills:\n {2}\/pr-review \[what to do\] \(also \/warden:pr-review\)/);
    // The request goes to the skill's owner; a shared one to whoever you're talking to, or the one you named.
    const review = list[0] as SkillCommand;
    assert.equal(skillRequest(review, "  #812 "), "@warden Use the pr-review skill: open skills/warden/pr-review/SKILL.md and follow it.\n\n#812");
    assert.equal(skillRequest(list[1], ""), "Use the commit-message skill: open skills/shared/commit-message/SKILL.md and follow it.");
    assert.equal(skillRequest(review, "x", "@scout "), "@scout Use the pr-review skill: open skills/warden/pr-review/SKILL.md and follow it.\n\nx");
    const sent: string[] = [];
    const handlers = {} as Handlers<"cli">;
    assert.deepEqual(await dispatch("/pr-review #812", "cli", handlers, { skill: (_c, request) => sent.push(request) }), { ran: "command", name: "pr-review", result: 1 });
    assert.match(sent[0], /^@warden Use the pr-review skill: .*\n\n#812$/);
    assert.equal((await dispatch("/pr-review", "cli", handlers)).ran, "refused", "a surface that can't send one says so");
  } finally { joinCommands("skills", []); }
});

test("a prompt's arguments: the required ones in order, the last taking the rest, optional ones by name", () => {
  const c = promptCommand({ server: "s", name: "p", arguments: [{ name: "topic", required: true }, { name: "style", required: false }] });
  assert.deepEqual(promptValues(c, "rope"), { values: { topic: "rope" } });
  assert.deepEqual(promptValues(c, "style=terse rope and knots"), { values: { style: "terse", topic: "rope and knots" } });
  assert.deepEqual(promptValues(c, 'style="very brief" rope'), { values: { topic: "rope", style: "very brief" } });
  assert.ok("problem" in promptValues(c, "style=terse"));
  const two = promptCommand({ server: "s", name: "two", arguments: [{ name: "a", required: true }, { name: "b", required: true }] });
  assert.deepEqual(promptValues(two, '"the week" very briefly'), { values: { a: "the week", b: "very briefly" } });
  const loose = promptCommand({ server: "s", name: "loose", arguments: [{ name: "a", required: false }, { name: "b", required: false }] });
  assert.equal(loose.args, "[a] [b]");
  assert.deepEqual(promptValues(loose, "x y z"), { values: { a: "x", b: "y z" } });
  const one = promptCommand({ server: "s", name: "q", arguments: [{ name: "text", required: true }] });
  assert.deepEqual(promptValues(one, "all of this"), { values: { text: "all of this" } });
  assert.equal(promptCommand({ server: "s", name: "none", arguments: [] }).args, undefined);
});
