// Velocity's settings, kept in camp/velocity.json: whether it's on, the model its crew member
// thinks on, the talk key, whether a send or an answer is read back first, which kinds of card a
// spoken yes may answer, and whether the one-line reply is spoken.
//
// Each part is read as it should be, so a file written by hand, or by an Outpost from before a
// setting was there, still reads: anything missing or wrong is the default. No imports from the
// crew or the run loop: crew.service.ts reads this as it loads, to know whether Velocity's crew
// member is with the crew.

import { campFile } from "../config/paths.js";
import { readJsonFile, writeJsonAtomic } from "../utils/atomic.js";
import { fixable } from "../utils/errors.js";

export const VELOCITY_PATH = campFile("velocity.json");

// A key with what's held down with it, as the page reads one from a key press (ui/src/config/shortcuts.ts,
// Binding): code is the key's place on the keyboard ("Space", "KeyV"), whatever it types.
export type TalkKey = { code: string; ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean };
export const TALK_KEY: TalkKey = { code: "Space", ctrl: true, alt: true }; // Ctrl+Alt+Space

// The kinds of card a spoken yes may ever answer. A shell command, a connector's write, a post
// under your name and the rest stay clicks whatever is kept here.
export const SPOKEN_YES = ["plan", "question"] as const;
export type SpokenYes = (typeof SPOKEN_YES)[number];

export type VelocitySettings = {
  on: boolean;            // off to begin with
  model: string | null;   // null: the smallest Claude model (velocity.service.ts says which)
  talkKey: TalkKey;       // Ctrl+Alt+Space to begin with
  readBack: boolean;      // a send or an answer is read back and waits for your yes: on to begin with
  spokenYes: SpokenYes[]; // the kinds of card a spoken yes may answer: both to begin with
  spokenReplies: boolean; // the one-line reply is read aloud: off to begin with
};
export const VELOCITY_DEFAULTS: VelocitySettings = { on: false, model: null, talkKey: TALK_KEY, readBack: true, spokenYes: [...SPOKEN_YES], spokenReplies: false };

const isKind = (v: unknown): v is SpokenYes => (SPOKEN_YES as readonly unknown[]).includes(v);
const MODS = ["ctrl", "alt", "shift", "meta"] as const;

// A talk key as it should be, or nothing: a key's code, with Ctrl, Alt or ⌘ held (Shift alone
// would be a capital letter, and a bare key would be every time you typed it).
function talkKeyFrom(v: unknown): TalkKey | null {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (typeof o.code !== "string" || !/^[A-Za-z][A-Za-z0-9]{0,23}$/.test(o.code)) return null;
  if (!o.ctrl && !o.alt && !o.meta) return null;
  return { code: o.code, ...Object.fromEntries(MODS.filter((m) => o[m] === true).map((m) => [m, true])) };
}

export function velocitySettings(): VelocitySettings {
  const k = readJsonFile<Record<string, unknown>>(VELOCITY_PATH, {}) as Record<string, unknown> | null;
  const o = k && typeof k === "object" ? k : {};
  const d = VELOCITY_DEFAULTS;
  return {
    on: o.on === true,
    model: typeof o.model === "string" && o.model.trim() ? o.model.trim().slice(0, 120) : null,
    talkKey: talkKeyFrom(o.talkKey) ?? { ...d.talkKey },
    readBack: o.readBack !== false,
    spokenYes: Array.isArray(o.spokenYes) ? SPOKEN_YES.filter((kind) => (o.spokenYes as unknown[]).includes(kind)) : [...d.spokenYes],
    spokenReplies: o.spokenReplies === true,
  };
}
export const velocityOn = (): boolean => velocitySettings().on;

// What a change may hold: any of the settings, each as the page sends it. model: null or "" puts
// the default back, and so does talkKey: null.
export type VelocityChange = { on?: unknown; model?: unknown; talkKey?: unknown; readBack?: unknown; spokenYes?: unknown; spokenReplies?: unknown };

// Keep a change. Only what's named changes; anything that isn't what it should be is refused with a
// line for the page, and nothing is kept. (Whether the model is one the outpost has is the caller's
// to check: velocity.service.ts, which can ask.)
export function keepVelocity(change: VelocityChange): VelocitySettings {
  const next = velocitySettings();
  const flag = (key: "on" | "readBack" | "spokenReplies", what: string) => {
    const v = change[key];
    if (v === undefined) return;
    if (typeof v !== "boolean") throw fixable(`${what} is on or off: true or false.`);
    next[key] = v;
  };
  flag("on", "Velocity");
  flag("readBack", "Read-back");
  flag("spokenReplies", "Spoken replies");
  if (change.model !== undefined) {
    if (change.model !== null && typeof change.model !== "string") throw fixable("Velocity's model is a model's name, or nothing for the default.");
    next.model = change.model?.trim() ? change.model.trim().slice(0, 120) : null;
  }
  if (change.talkKey !== undefined) {
    const key = change.talkKey === null ? { ...TALK_KEY } : talkKeyFrom(change.talkKey);
    if (!key) throw fixable("The talk key is a key with Ctrl, Alt or ⌘ held, like Ctrl+Alt+Space.");
    next.talkKey = key;
  }
  if (change.spokenYes !== undefined) {
    const kinds = change.spokenYes;
    if (!Array.isArray(kinds) || !kinds.every(isKind)) throw fixable("A spoken yes may answer plan cards, question cards, both or neither. Every other card stays a click.");
    next.spokenYes = SPOKEN_YES.filter((kind) => kinds.includes(kind));
  }
  writeJsonAtomic(VELOCITY_PATH, next);
  return next;
}
