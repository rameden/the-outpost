// Where on the page each thing Velocity does is, so the ring goes round the control that was used.
// One list: the hooks the app's controls carry (data-velocity="…", put on with hook()), and for
// each command and action, the controls to ring, best first. A control is found by its hook, its
// zone (data-part, which the layout gives every zone) or a part's own class, never by its words,
// which change with the theme pack.
//
// What a control inside a menu does is rung on what opened the menu (the menu has shut by then).

// The hooks, and the control each is on. A new one goes here first, then onto its control.
export const HOOKS = {
  today: "the logo, the way to Today (Header.tsx)",
  views: "the Views menu's button: Orbit, the trail map, the constellation, Standup (Header.tsx)",
  more: "the ··· menu's button: the browser, focus, the layout (Header.tsx)",
  settings: "the gear (Header.tsx)",
  status: "the status menu's button, beside the pause (Header.tsx)",
  new: "New conversation (History.tsx)",
  tickets: "Tickets in the Workspace (History.tsx)",
  memory: "Memory in the Workspace (History.tsx)",
  composer: "the message box, with Send, Stop and Steer in it (Composer.tsx)",
  conversation: "a conversation's row in the Workspace, as conversation:<id> (History.tsx)",
  project: "a project's name in the Workspace, as project:<id> (History.tsx)",
} as const;
export type Hook = keyof typeof HOOKS;

// What goes on a control: hook("new"), hook("conversation", c.id).
export const hook = (name: Hook, id?: string): { "data-velocity": string } => ({ "data-velocity": id ? `${name}:${id}` : name });
const at = (name: Hook, id?: string) => `[data-velocity="${id ? `${name}:${id}` : name}"]`;
const zone = (part: string) => `.zone[data-part="${part}"]`;
// The section Settings is open on, in its list (on a narrow window, its picker).
const SECTION = `.pc-settings__item[aria-current="page"], .pc-settings select`;

// The controls each known command uses, best first: the first one on the page is rung.
const COMMANDS: Record<string, string[]> = {
  today: [at("today")],
  new: [at("new")],
  orbit: [at("views")], trail: [at("views")], constellation: [at("views")], standup: [at("views")],
  terminal: [zone("terminal")], files: [zone("files")], history: [zone("history")], notes: [zone("notes")],
  note: [zone("notes"), ".pc-toaster"],
  browser: [".browser-stage", at("more")], focus: [at("more")], layout: [at("more")],
  pause: [".pc-topchip--paused", at("status")], resume: [at("status")],
  next: [".pc-ask:not(.pc-ask--resolved)"],
  find: [".pc-palette__search", ".pc-palette"], help: [".pc-palette__search", ".pc-palette"],
  shortcuts: [".pc-dialog"],
  tickets: [at("tickets")], ticket: [".pc-dialog", at("tickets")],
  memory: [at("memory")], wiki: [at("memory")],
  settings: [SECTION, at("settings")], connectors: [SECTION, at("settings")], folders: [SECTION, at("settings")],
  week: [".pc-viewer"],
  good: [at("composer")], bad: [at("composer")],
  btw: [at("composer")],
};

// The control a known command used.
export function commandControls(name: string): string[] {
  return COMMANDS[name] ?? [];
}

// The control a page action used: a command's, or where a go went.
export function goControls(to: string, id: string): string[] {
  switch (to) {
    case "conversation": return [at("conversation", id)];
    case "project": return [at("project", id)];
    case "ticket": return [".pc-dialog", at("tickets")];
    case "setting": return [SECTION, at("settings")];
    case "file": return [".pc-viewer"];
    case "card": return [`#ask-${cssId(id)}`, ".pc-ask:not(.pc-ask--resolved)"];
    default: return [];
  }
}

// What the server did (a send, a steer, a stop, an answer): the control that would have done it.
export function didControls(what: string, card?: string): string[] {
  const box = at("composer");
  switch (what) {
    case "sent": return [`${box} .pc-send__solo`, `${box} .pc-send`, box];
    case "steered": return [`${box} .pc-send__more`, `${box} .pc-send`, box];
    case "stopped": return [`${box} .pc-send__main`, `${box} .pc-stop-round`, `${box} .pc-send`, box];
    case "answered": return card ? [`#ask-${cssId(card)}`] : [".pc-ask"];
    default: return [];
  }
}

const cssId = (id: string) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id.replace(/[^\w-]/g, "\\$&"));

// The first of these on the page, drawn with a size.
export function findControl(selectors: readonly string[]): Element | null {
  for (const s of selectors) {
    let els: NodeListOf<Element>;
    try { els = document.querySelectorAll(s); } catch { continue; }
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width || r.height) return el;
    }
  }
  return null;
}
