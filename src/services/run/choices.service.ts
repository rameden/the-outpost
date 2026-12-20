// Choices the Quartermaster offers at the end of a turn, for the user to pick from with a button
// instead of typing a number back: two to four ways forward, or the design options a {member} drew
// (skills/shared/design-options), each with its picture. The page shows them as rows under the reply
// (feed/ChoicesCard.tsx); a pick, a tweak or an answer of the user's own is an ordinary reply in the
// conversation that names the choice (shared/choices.ts), so the next turn has it in front of it.
// Offered choices are kept on the run's turn (threads.store.ts, choices) and on its end event.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { ROSTER } from "../../config/roster.js";
import { say, w } from "../crew/words.service.js";
import { campPath, displayPath, type Tool } from "../../tools/tools.tool.js";
import type { Choice, ChoicesOffer } from "../../shared/choices.js";

// What the offer is kept on while the run goes: the run's Expedition (expedition.service.ts).
export type ChoiceOffers = { choices?: ChoicesOffer };

export const MOST_CHOICES = 4;
const LABEL_MAX = 48;
const LINE_MAX = 240;
const TITLE_MAX = 60;
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;

const line = (raw: unknown, most: number): string => {
  const s = String(raw ?? "").replace(/\s+/g, " ").trim();
  return s.length > most ? s.slice(0, most - 1).trimEnd() + "…" : s;
};

// A file a design names, as the feed shows it (camp/agents/<id>/outputs/…, or links/<name>/…), or
// why it can't be used. The page can show a picture from only those two places.
function fileOf(raw: unknown, what: "picture" | "page"): { path: string } | { error: string } {
  const given = String(raw ?? "").trim();
  if (what === "picture" && !PICTURE.test(given)) return { error: `${given} isn't a picture (.png, .jpg, .gif or .webp)` };
  if (what === "page" && !/\.html?$/i.test(given)) return { error: `${given} isn't an HTML page` };
  let abs: string;
  try { abs = campPath(given, "read", "quartermaster"); } catch (e) { return { error: (e as Error).message }; }
  if (!existsSync(abs) || !statSync(abs).isFile()) return { error: `${given} isn't there` };
  const path = displayPath(abs);
  if (!/^camp\/agents\/[^/]+\/outputs\/./.test(path) && !/^links\/[A-Za-z0-9_-]+\/./.test(path)) {
    return { error: `${given} is outside the ${w("crew")}'s outputs and the linked folders, so the page can't show it` };
  }
  return { path };
}

type Raw = { label?: unknown; detail?: unknown; pitch?: unknown; tradeoff?: unknown; pick?: unknown; picture?: unknown; page?: unknown };

// The choices as given, or as read from a maker's options.json: checked, and cut to what the card
// shows. Pictures go all or none: with them, they're design options.
export function readChoices(input: { title?: unknown; choices?: unknown; manifest?: unknown }): { kind: ChoicesOffer["kind"]; title: string; choices: Choice[] } | { error: string } {
  let title = input.title;
  let raw = input.choices;
  if (input.manifest) {
    let abs: string;
    try { abs = campPath(String(input.manifest), "read", "quartermaster"); } catch (e) { return { error: (e as Error).message }; }
    if (!existsSync(abs)) return { error: `${input.manifest} isn't there` };
    try {
      const json = JSON.parse(readFileSync(abs, "utf8")) as { title?: unknown; options?: unknown; choices?: unknown };
      title ||= json.title;
      raw = json.options ?? json.choices;
    } catch { return { error: `${input.manifest} isn't JSON` }; }
  }
  if (!Array.isArray(raw)) return { error: "give the choices (or the manifest that lists them)" };
  if (raw.length < 2) return { error: "a choice needs at least two options" };
  if (raw.length > MOST_CHOICES) return { error: `at most ${MOST_CHOICES} choices` };
  const pictured = raw.filter((o: Raw) => o?.picture).length;
  if (pictured && pictured < raw.length) return { error: "give every choice a picture, or none" };
  const choices: Choice[] = [];
  for (const [i, o] of (raw as Raw[]).entries()) {
    const n = `choice ${i + 1}`;
    const label = line(o?.label, LABEL_MAX);
    const detail = line(o?.detail ?? o?.pitch, LINE_MAX); // (a maker's options.json says pitch)
    if (!label) return { error: `${n} has no label` };
    if (!detail) return { error: `${n} (${label}) has no detail` };
    const tradeoff = line(o.tradeoff, LINE_MAX);
    const c: Choice = { label, detail, ...(tradeoff ? { tradeoff } : {}), ...(o.pick === true ? { pick: true as const } : {}) };
    if (pictured) {
      const picture = fileOf(o.picture, "picture");
      if ("error" in picture) return { error: `${n} (${label}): ${picture.error}` };
      c.picture = picture.path;
      if (o.page) {
        const page = fileOf(o.page, "page");
        if ("error" in page) return { error: `${n} (${label}): ${page.error}` };
        c.page = page.path;
      }
    }
    choices.push(c);
  }
  if (choices.filter((c) => c.pick).length > 1) return { error: "mark one pick at most" };
  if (new Set(choices.map((c) => c.label.toLowerCase())).size < choices.length) return { error: "two choices have the same label" };
  return { kind: pictured ? "design" : "choice", title: line(title, TITLE_MAX), choices };
}

export function makeOfferChoices(exp: ChoiceOffers): Tool {
  const crew = Object.entries(ROSTER).filter(([id]) => id !== "quartermaster");
  return {
    def: {
      name: "offer_choices",
      description: say(
        "When your turn ends with two to four ways forward for the user to pick from, offer them here, then end your turn. The page shows them " +
        "as rows under your reply with a button on each, and a box to answer another way; the pick comes back as a message naming it. " +
        "Say in your reply what you're asking, but don't number the choices for a number to be typed back. Mark your recommendation as pick. " +
        "For design options a {member} drew (the design-options skill): their options.json as manifest, and who drew them. " +
        "Not for one yes (offer_next_step) or a question you need answered before you can plan (ask_user)."),
      input_schema: {
        type: "object",
        properties: {
          title: { type: "string", description: "What they're for, in a few words." },
          choices: {
            type: "array", maxItems: MOST_CHOICES,
            items: {
              type: "object",
              properties: { label: { type: "string" }, detail: { type: "string" }, tradeoff: { type: "string" }, pick: { type: "boolean" } },
              required: ["label", "detail"],
            },
          },
          manifest: { type: "string" },
          adventurer: { type: "string", enum: crew.map(([id]) => id) },
        },
      },
    },
    run: async ({ title, choices, manifest, adventurer }) => {
      const read = readChoices({ title, choices, manifest });
      if ("error" in read) return `Not offered: ${read.error}.`;
      const spec = adventurer ? ROSTER[String(adventurer)] : undefined;
      if (adventurer && (!spec || spec.id === "quartermaster")) return `No ${w("member")} named ${adventurer}.`;
      if (read.kind === "design" && !spec) return say("Not offered: name the {member} who drew them, who redraws them on a tweak.");
      exp.choices = { id: randomUUID(), kind: read.kind, ...(read.title ? { title: read.title } : {}), ...(spec ? { who: spec.id } : {}), choices: read.choices };
      return `Offered: ${read.choices.length} choices (${read.choices.map((c) => c.label).join(", ")}) show as rows under your reply. End your turn now.`;
    },
  };
}
