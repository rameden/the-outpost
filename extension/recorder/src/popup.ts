// Outpost Recorder's popup: Record, a note or "this is where it went wrong" while it runs, Stop,
// and then what to do with the report (save it as a file, or send it with an upload link).
//
// It holds nothing itself: the recording is the service worker's (background.ts), and the popup
// asks it for what to show each time it opens. Opening it from the toolbar is the press that lets
// the extension into the tab in front, so Record always means "this tab".

import { REPORT_ARCHIVE_TYPE } from "../../../src/shared/reportpack.ts";
import type { Form, Summary } from "./background.ts";
import { readLink } from "./capture.ts";

const app = document.getElementById("app")!;
let tab: { id?: number; windowId?: number; url?: string } = {};
let said = ""; // what went wrong, or what was done
let door = ""; // the address to sign in at, when a relay's door turned the upload away
let busy = false;
const form: Required<Form> & { link: string; note: string } = { title: "", actual: "", expected: "", link: "", note: "" };

type Answer = { state?: Summary; error?: string; door?: string; name?: string; data?: string; sent?: string };
const sentTo = (a: Answer) => { said = `Sent to ${a.sent}.`; };
const ask = (m: Record<string, unknown>): Promise<Answer> => chrome.runtime.sendMessage(m).then((a: Answer | undefined) => a ?? {}, (e: unknown) => ({ error: String(e) }));

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props;
  Object.assign(e, rest);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
};
const field = (label: string, key: "title" | "actual" | "expected" | "link" | "note", o: { area?: boolean; placeholder?: string } = {}) => {
  const input = o.area ? el("textarea", { value: form[key], placeholder: o.placeholder ?? "" }) : el("input", { value: form[key], placeholder: o.placeholder ?? "", type: "text" });
  input.addEventListener("input", () => { form[key] = input.value; keep(); });
  return el("label", {}, label, input);
};

// What's been written is kept while the report is: signing in at a relay's door means leaving this
// popup, which closes it, and the title and the link should be there on coming back. It's kept with
// the recording (the session's storage, gone when the browser closes) and thrown away with it.
const FORM_KEY = "form";
const keep = () => void chrome.storage.session.set({ [FORM_KEY]: form });
const forget = () => { Object.assign(form, { title: "", actual: "", expected: "", link: "", note: "" }); void chrome.storage.session.remove(FORM_KEY); };

async function run(m: Record<string, unknown>, after?: (a: Answer) => void | Promise<void>): Promise<void> {
  if (busy) return;
  busy = true; said = ""; door = "";
  const a = await ask(m);
  busy = false;
  if (a.error) { said = a.error; door = a.door ?? ""; } else if (after) await after(a);
  if (m.cmd === "discard" && !a.error) forget(); else keep();
  show(a.state ?? (await ask({ cmd: "state" })).state);
}

function save(a: Answer): void {
  if (!a.data || !a.name) return;
  const bytes = Uint8Array.from(atob(a.data), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: REPORT_ARCHIVE_TYPE }));
  el("a", { href: url, download: a.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  said = `Saved ${a.name} to your downloads. Send that file to whoever asked for the report.`;
}

async function send(): Promise<void> {
  let to: ReturnType<typeof readLink>;
  try { to = readLink(form.link); } catch (e) { said = e instanceof Error ? e.message : String(e); return show((await ask({ cmd: "state" })).state); }
  // Leave to reach that one address, for this upload (the browser asks you; the worker gives it back after).
  const origins = [`${to.origin}/*`];
  if (await chrome.permissions.contains({ origins }).catch(() => false)) return run({ cmd: "send", form, link: form.link }, sentTo);
  // The browser's question can close this popup, and whatever it was about to do with it. So the
  // worker is told first what to send, and sends it when leave is given whether or not this popup
  // is still here to ask (it says how that went the next time the popup opens).
  const told = await ask({ cmd: "sendWhenAllowed", form, link: form.link });
  if (told.error) { said = told.error; return show(told.state ?? (await ask({ cmd: "state" })).state); }
  const may = await chrome.permissions.request({ origins }).catch(() => false);
  if (!may) {
    said = `Without leave to reach ${new URL(to.origin).host} the report can't be sent there. Save it as a file instead.`;
    return show((await ask({ cmd: "sendCancelled" })).state);
  }
  await run({ cmd: "sendAllowed" }, sentTo);
}

function show(s: Summary | undefined): void {
  const out: (Node | string)[] = [];
  const web = /^https?:/i.test(tab.url ?? "");
  if (!s || s.phase === "idle") {
    out.push(el("h1", {}, "Record a bug report"),
      el("p", {}, "Press Record, then do on this tab what shows the bug. Your steps, the page's console and requests, and a picture after each step are kept."),
      el("p", { class: "muted" }, "Only this tab is recorded. What you type into a password or card field is never kept, and nothing leaves this computer until you save or send the report."),
      el("div", { class: "row" }, el("button", { class: "rec", disabled: !web || busy, onclick: () => void run({ cmd: "start", tabId: tab.id, windowId: tab.windowId }) }, "Record this tab")));
    if (!web) out.push(el("p", { class: "muted" }, "This page can't be recorded: open the web page with the bug and press the button there."));
  } else if (s.phase === "recording") {
    const here = s.tabId === tab.id;
    out.push(el("h1", {}, el("span", { class: "dot" }), `Recording ${s.host || "a tab"}`),
      el("p", { class: "muted" }, `${s.steps} ${s.steps === 1 ? "step" : "steps"} so far${s.cut ? " (it's full: stop here)" : ""}.${here ? "" : " It's another tab that's being recorded, not this one."}`));
    if (s.paused) out.push(el("p", { class: "error" }, here ? "The tab went to another site, where recording needs your say again." : "The recorded tab went to another site: open this popup on that tab to carry on."),
      ...(here ? [el("div", { class: "row" }, el("button", { class: "main", onclick: () => void run({ cmd: "resume", tabId: tab.id }) }, "Carry on recording here"))] : []));
    out.push(field("A note for whoever reads the report", "note", { area: true, placeholder: "What you're seeing, in your words" }),
      el("div", { class: "row" },
        el("button", { disabled: busy, onclick: () => void run({ cmd: "note", text: form.note, wrong: false }, () => { form.note = ""; said = "Note added."; }) }, "Add note"),
        el("button", { disabled: busy, onclick: () => void run({ cmd: "note", text: form.note, wrong: true }, () => { form.note = ""; said = "Marked."; }) }, "This is where it went wrong")),
      el("hr"),
      el("div", { class: "row" }, el("button", { class: "rec", disabled: busy, onclick: () => void run({ cmd: "stop" }) }, "Stop"),
        el("button", { disabled: busy, onclick: () => void run({ cmd: "discard" }) }, "Throw away")));
  } else {
    out.push(el("h1", {}, "The report"),
      el("p", { class: "muted" }, `${s.steps} ${s.steps === 1 ? "step" : "steps"} on ${s.host || "the page"}.${s.sent ? ` Sent to ${s.sent}.` : ""}`),
      field("Title", "title", { placeholder: "Save does nothing" }),
      field("What happened", "actual", { area: true }),
      field("What you expected", "expected", { area: true }),
      el("div", { class: "row" }, el("button", { class: "main", disabled: busy, onclick: () => void run({ cmd: "archive", form }, save) }, "Save as a file")),
      el("hr"),
      field("Or send it: paste the upload link you were given", "link", { placeholder: "https://…/api/report-inbox#…" }),
      el("div", { class: "row" }, el("button", { disabled: busy, onclick: () => void send() }, "Send"),
        el("button", { disabled: busy, onclick: () => void run({ cmd: "discard" }) }, s.sent ? "Done" : "Throw away")));
  }
  if (said) out.push(el("p", { class: /^(Saved|Sent|Note added|Marked)/.test(said) ? "muted" : "error", role: "status" }, said));
  if (door) out.push(el("div", { class: "row" }, el("button", { class: "main", onclick: () => void chrome.tabs.create({ url: door }) }, `Open ${new URL(door).host} to sign in`)));
  app.replaceChildren(...out);
}

void (async () => {
  [tab = {}] = await chrome.tabs.query({ active: true, currentWindow: true });
  const kept = (await chrome.storage.session.get(FORM_KEY).catch(() => ({})))[FORM_KEY];
  if (kept && typeof kept === "object") for (const k of Object.keys(form) as (keyof typeof form)[]) if (typeof kept[k] === "string") form[k] = kept[k];
  const now = (await ask({ cmd: "state" })).state;
  // A send that went on after the browser closed the popup: how it ended.
  if (now?.failed) { said = now.failed; door = now.door; }
  show(now);
})();
