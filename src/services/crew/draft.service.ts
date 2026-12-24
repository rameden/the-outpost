// A crew member drafted from a line about them, for the crew dialog's "Fill in the rest": the small
// model writes who they are (name, role, how they work, what they may do) and draws the icon for their
// ring, and the dialog shows all of it for you to change before anyone is added. Nothing is saved here.
//
// What comes back is a model's words, so each field is held to the dialog's own limits, the icon goes
// through markFrom (shared/crewmark.ts), and a draft never pairs reading the web with changing things:
// that's a choice the dialog warns about, and it stays yours to make.
//
// The prompts say "team": they mean the same under every theme pack, so they don't take the pack's word.

import { askSmall } from "../../providers/small.provider.js";
import { jsonIn } from "../../utils/helpers.js";
import { oneLine as line } from "../../utils/text.js";
import { markFrom, type Mark } from "../../shared/crewmark.js";
import { CREW, CREW_COLORS, takesQuests, type Abilities } from "./crew.service.js";
import { a } from "./words.service.js";

export type MemberDraft = {
  name: string; emoji: string; color: string; role: string; persona: string; personality: string; handles: string; notFor: string;
  abilities: Abilities; mark: Mark | null;
};
export type IconDraft = { mark: Mark; emoji: string };

export const ABOUT_MAX = 600; // the most of a description that's sent

const ICON = `a line drawing in a 24 by 24 box (x to the right, y down), drawn as 2-wide lines with round ends and no fill, like the symbol on a road sign: one plain object that stands for the job, recognisable at 20 pixels. Use 2 to 6 shapes, keep every point between 3 and 21, centre the drawing on (12, 12), and draw no letters, digits or faces. Each shape is one of:
  {"path": "M5 19 L12 5 L19 19 Z"} (an SVG path's d, using M, L, H, V, C, Q, A and Z)
  {"circle": [cx, cy, r]}
  {"ellipse": [cx, cy, rx, ry]}
  {"rect": [x, y, width, height, cornerRadius]}
  {"line": [x1, y1, x2, y2]}
  Two examples. A shield with a tick: [{"path":"M12 3 L19.5 6 V11.5 C19.5 16.2 16.4 19.4 12 21 C7.6 19.4 4.5 16.2 4.5 11.5 V6 Z"},{"path":"M8.8 11.9 L11.2 14.3 L15.4 9.9"}]. A magnifying glass: [{"circle":[10.5,10.5,6]},{"line":[15,15,20.5,20.5]}].`;

const MEMBER = `You set up a new member of a small team of AI agents from a short description of the job. Reply with one JSON object and nothing else:
{"name": "", "emoji": "", "color": "", "role": "", "persona": "", "personality": "", "handles": "", "notFor": "", "abilities": {"web": false, "write": "outputs", "shell": false, "wiki": true}, "icon": []}
- name: a job title of one or two words, at most 24 characters, such as Cartographer, Tester or Analyst. Not a name anyone on the team has already.
- emoji: one emoji for the job.
- color: one of ${CREW_COLORS.join(", ")}.
- role: one line of at most 160 characters on what they're for. Whoever plans the work reads it when choosing who to send. For example: "Testing: writes and runs tests, and reports what fails and why."
- persona: how they work, said to them as "you", in 3 to 6 plain sentences: what to check first, what a good result looks like, what to hand back.
- personality: one line of at most 240 characters on how they sound.
- handles: what is theirs, as a short list with commas.
- notFor: what isn't theirs, naming who on the team should take it instead.
- abilities: only what the job needs. Everyone can already read and search files and keeps their own memory. "web" is searching the web and fetching pages. "write" is "outputs" for files of their own (reports, drafts), "project" only when the job is changing a project's files, and "none" when they write nothing. "shell" is running commands. "wiki" is saving findings to the shared notes. Someone who reads the web gets neither "project" nor "shell".
- icon: ${ICON}
Write plainly: no marketing words and no exclamation marks.`;

const ICON_ONLY = `You draw the icon for a member of a small team of AI agents, from a line on what they do. Reply with one JSON object and nothing else:
{"icon": [], "emoji": ""}
- icon: ${ICON}
- emoji: one emoji for the same job, shown where a drawing can't be.`;

const UNREADABLE = "the small model's answer couldn't be read. Try once more.";
const emojiIn = (v: unknown) => [...String(v ?? "").trim()].slice(0, 4).join("");
const objectIn = (reply: string): Record<string, unknown> => {
  const o = jsonIn(reply, "{");
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error(UNREADABLE);
  return o as Record<string, unknown>;
};

// The draft in a reply: each field cut to what the dialog takes. Throws when there's no one in it.
export function draftFrom(reply: string): MemberDraft {
  const o = objectIn(reply);
  const name = line(o.name, 24), role = line(o.role, 160);
  if (!name || !role) throw new Error(UNREADABLE);
  const a = (o.abilities && typeof o.abilities === "object" ? o.abilities : {}) as Record<string, unknown>;
  const write = a.write === "project" || a.write === "outputs" ? a.write : undefined;
  const changes = write === "project" || a.shell === true;
  return {
    name, role,
    emoji: emojiIn(o.emoji),
    color: (CREW_COLORS as readonly string[]).includes(String(o.color)) ? String(o.color) : CREW_COLORS[0],
    persona: String(o.persona ?? "").trim().slice(0, 4000),
    personality: line(o.personality, 240),
    handles: line(o.handles, 300),
    notFor: line(o.notFor, 300),
    abilities: {
      ...(a.web === true && !changes ? { web: true } : {}),
      ...(write ? { write } : {}),
      ...(a.shell === true ? { shell: true } : {}),
      ...(a.wiki === true ? { wiki: true } : {}),
    },
    mark: markFrom(o.icon) ?? null,
  };
}

// The icon in a reply. Throws when nothing in it can be drawn.
export function iconFrom(reply: string): IconDraft {
  const o = objectIn(reply);
  const mark = markFrom(o.icon);
  if (!mark) throw new Error(UNREADABLE);
  return { mark, emoji: emojiIn(o.emoji) };
}

const about = (said: string) => said.trim().slice(0, ABOUT_MAX);

// Who a new member would be, from a line about them. The crew as it stands goes with it, so the name
// is a new one and "not theirs" can name who should take the rest.
export async function draftMember(said: string): Promise<MemberDraft> {
  const crew = Object.values(CREW).filter((c) => takesQuests(c.id)).map((c) => `- ${c.name}: ${c.role}`).join("\n");
  const reply = await askSmall(MEMBER, `The team now:\n${crew}\n\nThe new member, as described:\n${about(said)}`, 1800, { what: `Drafting ${a("crew")} member` });
  return draftFrom(reply);
}

// Their icon alone, from their name and what they're for: for someone you've filled in yourself, or
// when the first drawing wasn't the one.
export async function drawIcon(said: string): Promise<IconDraft> {
  return iconFrom(await askSmall(ICON_ONLY, about(said), 700, { what: `Drawing ${a("crew")} member's icon` }));
}
