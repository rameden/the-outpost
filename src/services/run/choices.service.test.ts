// Choices the Quartermaster offers to be picked with a button: plain ways forward and design options,
// what the tool takes and turns away, and the replies the card sends.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("choices");
const dir = "camp/agents/artificer/outputs/files-view";
mkdirSync(dir, { recursive: true });
for (const l of ["a", "b", "c"]) { writeFileSync(`${dir}/${l}.png`, "png"); writeFileSync(`${dir}/${l}.html`, "<p>hi</p>"); }
mkdirSync("notes", { recursive: true });
writeFileSync("notes/elsewhere.png", "png");
// A maker's options.json, in the skill's words (pitch for the line on what it is).
const design = (l: string, label: string) => ({ label, pitch: `Option ${l}.`, tradeoff: "Gives something up.", picture: `${dir}/${l}.png`, page: `${dir}/${l}.html` });
writeFileSync(`${dir}/options.json`, JSON.stringify({ title: "Files view", options: [design("a", "Flat list"), design("b", "Folder tree")] }));
const plain = (label: string, more: object = {}) => ({ label, detail: `${label}, in a line.`, ...more });

const { makeOfferChoices, readChoices, MOST_CHOICES } = await import("./choices.service.ts");
const { pickText, otherText, letterOf, choicesThen } = await import("../../shared/choices.ts");
type Offer = import("../../shared/choices.ts").ChoicesOffer;
const { rl } = await import("./terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which these imports open: it holds the process otherwise

const err = (input: Parameters<typeof readChoices>[0]) => { const r = readChoices(input); return "error" in r ? r.error : ""; };

test("plain choices need no pictures; one may be marked as the pick", () => {
  const read = readChoices({ choices: [plain("Switch the model", { pick: true }), plain("Send the Artificer"), plain("Skip it")] });
  assert.ok(!("error" in read), JSON.stringify(read));
  assert.equal(read.kind, "choice");
  assert.equal(read.title, "");
  assert.deepEqual(read.choices.map((c) => c.label), ["Switch the model", "Send the Artificer", "Skip it"]);
  assert.equal(read.choices[0].pick, true);
  assert.equal(read.choices[1].pick, undefined);
  assert.equal(read.choices[0].picture, undefined);
});

test("design options are read from the maker's options.json, with paths as the feed shows them", () => {
  const read = readChoices({ manifest: `${dir}/options.json` });
  assert.ok(!("error" in read), JSON.stringify(read));
  assert.equal(read.kind, "design");
  assert.equal(read.title, "Files view");
  assert.equal(read.choices[1].detail, "Option b.");
  assert.equal(read.choices[1].picture, `${dir}/b.png`);
  assert.equal(read.choices[1].page, `${dir}/b.html`);
});

test("it turns away too few or too many, pictures on some but not all, a bad picture, two picks and two of one name", () => {
  assert.match(err({ choices: [plain("One")] }), /at least two/);
  assert.match(err({ choices: Array.from({ length: MOST_CHOICES + 1 }, (_, i) => plain(`N${i}`)) }), /at most 4/);
  assert.match(err({ choices: [design("a", "One"), plain("Two")] }), /every choice a picture, or none/);
  assert.match(err({ choices: [design("a", "One"), { ...design("b", "Two"), picture: `${dir}/gone.png` }] }), /isn't there/);
  assert.match(err({ choices: [design("a", "One"), { ...design("b", "Two"), picture: `${dir}/b.html` }] }), /isn't a picture/);
  assert.match(err({ choices: [design("a", "One"), { ...design("b", "Two"), picture: "notes/elsewhere.png" }] }), /outside the crew's outputs/);
  assert.match(err({ choices: [plain("One"), { label: "Two" }] }), /has no detail/);
  assert.match(err({ choices: [plain("One", { pick: true }), plain("Two", { pick: true })] }), /one pick at most/);
  assert.match(err({ choices: [plain("Same"), plain("same")] }), /same label/);
  assert.match(err({ manifest: `${dir}/missing.json` }), /isn't there/);
});

test("the tool keeps one offer, the last; design options must say who drew them", async () => {
  const exp: { choices?: Offer } = {};
  const tool = makeOfferChoices(exp);
  assert.match(String(await tool.run!({ choices: [plain("One")] })), /^Not offered: a choice needs/);
  assert.match(String(await tool.run!({ manifest: `${dir}/options.json` })), /^Not offered: name the .* who drew them/);
  assert.match(String(await tool.run!({ manifest: `${dir}/options.json`, adventurer: "quartermaster" })), /No .* named quartermaster/);
  assert.equal(exp.choices, undefined);
  assert.match(String(await tool.run!({ manifest: `${dir}/options.json`, adventurer: "artificer" })), /^Offered: 2 choices \(Flat list, Folder tree\)/);
  assert.equal(exp.choices!.kind, "design");
  assert.equal(exp.choices!.who, "artificer");
  const first = exp.choices!.id;
  await tool.run!({ title: "Next step", choices: [plain("One"), plain("Two")] });
  assert.notEqual(exp.choices!.id, first);
  assert.deepEqual({ kind: exp.choices!.kind, title: exp.choices!.title, who: exp.choices!.who }, { kind: "choice", title: "Next step", who: undefined });
});

test("a plain pick goes with the choice; anything else is the user's own answer", () => {
  const offer: Offer = { id: "o", kind: "choice", choices: [plain("Switch the model"), plain("Send the Artificer")] };
  assert.equal(pickText(offer, 1), 'Go with option B, "Send the Artificer".');
  assert.equal(pickText({ ...offer, title: "Design Officer" }, 0), 'Go with option A of the Design Officer options, "Switch the model".');
  assert.equal(otherText(offer, "  try Gemini instead "), "None of those options: try Gemini instead");
});

test("a design pick builds from it, a tweak names the option and its files and goes back to who drew them", () => {
  const read = readChoices({ manifest: `${dir}/options.json` });
  assert.ok(!("error" in read));
  const offer: Offer = { id: "o", kind: "design", title: read.title, who: "artificer", choices: read.choices };
  assert.equal(letterOf(1), "B");
  const build = pickText(offer, 1);
  assert.match(build, /^Build option B of the Files view options, "Folder tree"\./);
  assert.ok(build.includes(`${dir}/b.html`) && build.includes(`${dir}/b.png`));
  const one = otherText(offer, "  with A's header ", 1);
  assert.match(one, /^Tweak option B of the Files view options, "Folder tree" \(.*\): with A's header\n/);
  assert.match(one, /back to artificer.*offer_choices/s);
  assert.match(otherText(offer, "darker"), /^Tweak all the Files view options: darker/);
});

test("what the next message in the conversation made of them", () => {
  assert.deepEqual(choicesThen('Build option B of the Files view options, "Folder tree". Its mockup: x.png.'), { picked: "B" });
  assert.deepEqual(choicesThen('Go with option C, "Skip it".'), { picked: "C" });
  assert.deepEqual(choicesThen("Tweak all the Files view options: darker"), { other: true });
  assert.deepEqual(choicesThen('Tweak option A of the Files view options, "Flat list" (a.png): more room'), { other: true });
  assert.deepEqual(choicesThen("None of those options: try Gemini"), { other: true });
  assert.deepEqual(choicesThen("Actually, let's do something else"), { moved: true });
});
