// The code that runs in a page for bug reports: describing an element as a locator while you
// record (RECORDER_SCRIPT), and finding it again on replay (actExpression).
//
// It's kept as source text because it runs in the page, not here: the recorder in a world of its
// own (the page's scripts can't see it or call its binding), the finder in the page itself. Both
// share one description of an element (PAGE_LOCATORS), so what recording calls a button's name is
// what replay looks for.
//
// A page built of web components keeps its elements in shadow roots, where a css path is only one
// thing's within its own root and document.querySelectorAll doesn't look. So a locator carries the
// chain of hosts it's inside (hosts), and finding it walks their (open) shadow roots. A closed
// root can't be seen into by anyone: what's done in one is recorded as done to its host.
//
// A frame is another page, and its own page isn't followed: what's done in one isn't recorded. The
// recorder says when focus goes into one, so the report has a note where steps may be missing.

import type { StepLocator } from "../../shared/bugreport.js";
import { SHOWING_GLOBAL } from "../../shared/reportbuild.js";
export { sayLocator } from "../../shared/bugreport.js";

export const RECORDER_WORLD = "outpost_recorder";
export const RECORDER_BINDING = "__outpostRecord";

// roleOf, labelOf, nameOf, cssOf, hostsOf, rootAt, describe, fieldOf, visible, focused: plain ES2019,
// no page globals trusted beyond the DOM's own.
export const PAGE_LOCATORS = String.raw`
const clean = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 80);
// The root an element is in: the document, or the shadow root of the element that hosts it.
const rootOf = (e) => { const r = e.getRootNode ? e.getRootNode() : null; return r && r.querySelectorAll ? r : document; };
// The root a chain of hosts leads to (the document, for none), or nothing when one of them isn't
// there or has no open shadow root.
function rootAt(hosts) {
  let root = document;
  for (const h of hosts || []) {
    let host = null;
    try { host = root.querySelector(h); } catch (e) { return null; }
    if (!host || !host.shadowRoot) return null;
    root = host.shadowRoot;
  }
  return root;
}
// The page and every open shadow root on it (up to a good many).
function openRoots() {
  const roots = [document];
  for (let i = 0; i < roots.length && roots.length < 500; i++) for (const e of roots[i].querySelectorAll("*")) if (e.shadowRoot && roots.length < 500) roots.push(e.shadowRoot);
  return roots;
}
// The element with focus, through shadow roots.
function focused() {
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  return a;
}
const INPUT_ROLES = { checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button", image: "button", range: "slider", number: "spinbutton", search: "searchbox" };
const TAG_ROLES = { BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", SUMMARY: "button", IMG: "img", OPTION: "option" };
function roleOf(e) {
  const r = e.getAttribute("role");
  if (r) return r.trim().split(/\s+/)[0];
  const t = e.tagName;
  if (t === "INPUT") {
    const ty = (e.getAttribute("type") || "text").toLowerCase();
    return INPUT_ROLES[ty] || (/^(text|email|tel|url|password)$/.test(ty) ? "textbox" : "");
  }
  if (t === "A") return e.hasAttribute("href") ? "link" : "";
  if (/^H[1-6]$/.test(t)) return "heading";
  return TAG_ROLES[t] || "";
}
function labelOf(e) {
  const al = e.getAttribute("aria-label");
  if (clean(al)) return clean(al);
  const lb = e.getAttribute("aria-labelledby");
  if (lb) {
    const root = rootOf(e), ids = root.getElementById ? root : document;
    const s = clean(lb.split(/\s+/).map((id) => { const n = ids.getElementById(id); return n ? n.textContent : ""; }).join(" "));
    if (s) return s;
  }
  // (A label's words, without those of a field it wraps: a select's options aren't its name.)
  if (e.labels && e.labels.length) {
    const c = e.labels[0].cloneNode(true);
    c.querySelectorAll("select,textarea,input,button").forEach((x) => x.remove());
    return clean(c.textContent);
  }
  return "";
}
const NAMED_BY_TEXT = /^(button|link|heading|tab|menuitem|menuitemcheckbox|menuitemradio|option|switch|treeitem)$/;
function nameOf(e, role) {
  const l = labelOf(e);
  if (l) return l;
  if (NAMED_BY_TEXT.test(role)) {
    if (e.tagName === "INPUT") return clean(e.value || e.getAttribute("alt"));
    const t = clean(e.innerText || e.textContent);
    if (t) return t;
    const img = e.querySelector("img[alt]");
    if (img) return clean(img.getAttribute("alt"));
  }
  return clean(e.getAttribute("alt") || e.getAttribute("title"));
}
function cssOf(e) {
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, "\\$&"));
  const parts = [], root = rootOf(e);
  let n = e;
  while (n && n.nodeType === 1 && parts.length < 6) {
    if (n.id && root.querySelectorAll("#" + esc(n.id)).length === 1) { parts.unshift("#" + esc(n.id)); break; }
    const tag = n.tagName.toLowerCase();
    if (tag === "html" || tag === "body") { parts.unshift(tag); break; }
    const p = n.parentElement;
    const nm = n.getAttribute("name");
    let part = tag;
    if (nm && /^(input|select|textarea|button)$/.test(tag)) part += '[name="' + nm.replace(/["\\]/g, "\\$&") + '"]';
    if (p) {
      const same = Array.prototype.filter.call(p.children, (c) => c.tagName === n.tagName);
      const alone = part !== tag && Array.prototype.filter.call(p.children, (c) => c.matches(part)).length === 1;
      if (same.length > 1 && !alone) part += ":nth-of-type(" + (same.indexOf(n) + 1) + ")";
    }
    parts.unshift(part);
    n = p;
  }
  return parts.join(" > ");
}
// The elements whose shadow roots it's inside, outermost first, each by its css in its own root.
function hostsOf(e) {
  const hosts = [];
  let r = rootOf(e);
  while (r && r.host && hosts.length < 8) { hosts.unshift(cssOf(r.host)); r = rootOf(r.host); }
  return r && r.host ? null : hosts; // (deeper than a locator goes: it's described without them)
}
function describe(e) {
  const role = roleOf(e);
  const d = { tag: e.tagName.toLowerCase(), css: cssOf(e) };
  const hosts = hostsOf(e);
  if (hosts && hosts.length) d.hosts = hosts;
  const id = e.getAttribute("data-testid");
  if (id) d.testId = String(id).slice(0, 120);
  if (role) d.role = role;
  const name = nameOf(e, role);
  if (role && name) d.name = name;
  const field = /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) || e.isContentEditable;
  if (field) {
    const l = labelOf(e);
    if (l) d.label = l;
    const ph = clean(e.getAttribute("placeholder"));
    if (ph) d.placeholder = ph;
  } else if (!d.name) {
    const t = clean(e.innerText || e.textContent);
    if (t && e.querySelectorAll("*").length <= 3) d.text = t;
  }
  return d;
}
// What sort of field it is, for the server to judge (sensitiveField in browser.service.ts).
function fieldOf(e) {
  return { tag: e.tagName.toLowerCase(), type: (e.getAttribute("type") || "").toLowerCase(), auto: (e.getAttribute("autocomplete") || "").toLowerCase(),
    name: (e.getAttribute("name") || "") + " " + (e.id || ""), editable: !!(e.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !e.disabled && !e.readOnly)) };
}
function visible(e) {
  const r = e.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const s = getComputedStyle(e);
  return s.visibility !== "hidden" && s.display !== "none";
}
// Could what's in its shadow root be drawn? An element's own box says nothing of that: a host with
// no height, or with display: contents, holds a dialog fixed to the window all the same. Only
// display: none, on it or on anything it's inside, draws nothing of it.
function drawn(e) {
  for (let n = e, i = 0; n && n.nodeType === 1 && i < 200; i++) {
    if (getComputedStyle(n).display === "none") return false;
    n = n.parentElement || (rootOf(n) && rootOf(n).host) || null;
  }
  return true;
}
// Asked before a picture of the page is kept: is something showing that isn't kept? Answers
// { held: true } if one of these fields is showing what it holds: each is named by its key
// (fieldKey in reportbuild.ts), a line each: the page it's on, the shadow hosts it's inside there,
// then its css. A password field shows dots; one turned to text by "show password", a card number
// or a one-time code can be read. A frame kept among them (one that takes a payment or a sign-in)
// shows whatever was typed in it, which nobody here can see: it counts whenever it's on the page.
// Otherwise { held: false, fields }: every other field on the page (in its open shadow roots too)
// that's showing something, as fieldOf describes it, for whoever asked to judge by (a card number
// typed before the recording began was never heard, and a field the page drew again is at another
// path). Too many to list is answered as held.
//
// A masked field of this page that isn't on it any more has been lost track of: the page may have
// taken it away, or drawn it again as another element (a password field turned to text, under a
// new id and a name that says nothing). Which can't be told, so from then on any field of the
// page that's showing something counts, whatever it calls itself.
function showing(keys) {
  const here = location.origin + location.pathname;
  let lost = false;
  for (const key of keys) {
    const path = String(key).split("\n"), page = path.shift(), css = path.pop();
    if (page !== here || !css) continue;
    const root = rootAt(path);
    if (!root) { lost = true; continue; }
    let found = [];
    try { found = root.querySelectorAll(css); } catch (e) { continue; }
    if (!found.length) lost = true;
    for (const e of found) {
      // (An element keys were typed at with no field to be seen, or a frame went into unseen: what's in it can't be seen from here.)
      const field = e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName), frame = e.tagName === "IFRAME" || e.tagName === "FRAME";
      if (!field && !frame) { if (drawn(e)) return { held: true }; continue; }
      if (!visible(e)) continue;
      if (frame) return { held: true };
      const held = e.isContentEditable ? e.innerText : e.value;
      if (held && !(e.tagName === "INPUT" && String(e.type).toLowerCase() === "password")) return { held: true };
    }
  }
  const fields = [], seen = {};
  for (const root of openRoots()) for (const e of root.querySelectorAll("input,textarea")) {
    if (!e.value || (e.tagName === "INPUT" && /^(password|hidden|checkbox|radio|button|submit|reset|file|image|range|color)$/i.test(e.type)) || !visible(e)) continue;
    if (lost) return { held: true };
    const f = fieldOf(e), k = f.type + "|" + f.auto + "|" + f.name;
    if (seen[k]) continue;
    seen[k] = true;
    if (fields.length >= 200) return { held: true };
    fields.push(f);
  }
  return { held: false, fields };
}
`;

// The recorder: listens for what you do and tells the server through its binding, one JSON message
// per thing done. Only the top page records: a frame inside it isn't followed, and focus going into
// one is told as that ("frame"), so the report can say steps may be missing there. A click made by
// the keyboard or by a label (detail 0) isn't one: the key or the label's own click already is.
// (Put in by recorderScript, which says first which setting-up of the page it belongs to: a script
// left over from an earlier one, in a world of its own, is told apart by that and not heard.)
export const RECORDER_SCRIPT = String.raw`(() => {
  if (window !== window.top || globalThis.__outpostRecorder) return;
  globalThis.__outpostRecorder = true;
  ${PAGE_LOCATORS}
  globalThis.${SHOWING_GLOBAL} = showing;
  const tell = (o) => { try { o.url = location.href; o.t = Date.now(); o.g = globalThis.__outpostEar; globalThis.${RECORDER_BINDING}(JSON.stringify(o)); } catch (e) { /* not recording any more */ } };
  const targetOf = (ev) => {
    const p = ev.composedPath ? ev.composedPath() : [];
    let e = p[0] || ev.target;
    if (e && e.nodeType !== 1) e = e.parentElement;
    return e && e.nodeType === 1 ? e : null;
  };
  const ACTIONABLE = 'button,a[href],input,select,textarea,summary,label,[role],[data-testid],[contenteditable=""],[contenteditable="true"]';
  // Could the key have gone to a field this can't see? A closed shadow root hides what's in it: the
  // key is told as pressed at the element holding the root. A custom element can hold one, and so
  // can these plain ones; anything else can't, and what it is can be seen. An extension's script
  // can ask Chrome outright. Otherwise a closed root can't be told from none, so it goes by focus:
  // such an element that has the focus, or holds it, may be hiding the field that's being typed in.
  // (The page itself with nothing focused takes keys too, and doesn't match :focus.)
  // Answers nothing, or { sure }: sure when it can't have been the element itself that took the
  // key (it has no tabindex and doesn't scroll, so the focus is inside it), when it's a custom
  // element, or when Chrome said there's a closed root.
  const CAN_HOST = /^(ARTICLE|ASIDE|BLOCKQUOTE|BODY|DIV|FOOTER|H[1-6]|HEADER|MAIN|NAV|P|SECTION|SPAN)$/;
  const unseen = (e) => {
    if (!e) return null;
    const custom = e.tagName.indexOf("-") > 0;
    if (!custom && !CAN_HOST.test(e.tagName)) return null;
    if (e.shadowRoot) return null; // (an open one: a key typed in it is told at the field)
    try {
      const dom = typeof chrome !== "undefined" && chrome && chrome.dom;
      if (dom && dom.openOrClosedShadowRoot) return dom.openOrClosedShadowRoot(e) ? { sure: true } : null;
    } catch (x) { /* not an extension's script after all */ }
    try { if (!e.matches(":focus")) return null; } catch (x) { return { sure: true }; }
    if (custom || !e.hasAttribute("tabindex")) {
      const s = getComputedStyle(e);
      const scrolls = /auto|scroll/.test(s.overflowX + " " + s.overflowY) && (e.scrollHeight > e.clientHeight || e.scrollWidth > e.clientWidth);
      if (custom || !scrolls) return { sure: true };
    }
    return { sure: false };
  };
  const textField = (e) => e.isContentEditable || e.tagName === "TEXTAREA" || (e.tagName === "INPUT" && !/^(checkbox|radio|button|submit|reset|file|image|range|color)$/i.test(e.type));
  // What a field holds that nobody typed: filled in by the browser, a password manager or the
  // page's own script, with no input event to hear it by. It's told as typing is, before a click
  // or an Enter that may send it, so it's known as something to take out of what's sent. Only a
  // field that says by its type or its autocomplete that its contents aren't kept: what every
  // other field holds isn't the recorder's to be told.
  const told = new WeakMap();
  const SAYS = /(^|\s)(current-password|new-password|one-time-code|cc-[a-z-]+)(\s|$)/;
  const unheard = () => {
    let n = 0;
    for (const root of openRoots()) for (const e of root.querySelectorAll("input")) {
      if (n >= 20) return;
      if (!e.value || told.get(e) === e.value) continue;
      if (String(e.type).toLowerCase() !== "password" && !SAYS.test(String(e.getAttribute("autocomplete") || "").toLowerCase())) continue;
      told.set(e, e.value); n++;
      tell({ kind: "type", target: describe(e), field: fieldOf(e), text: String(e.value).slice(0, 5000) });
    }
  };
  document.addEventListener("click", (ev) => {
    if (!ev.isTrusted || ev.detail === 0) return;
    const e = targetOf(ev);
    if (!e) return;
    unheard();
    tell({ kind: "click", target: describe(e.closest(ACTIONABLE) || e), x: Math.round(ev.clientX), y: Math.round(ev.clientY) });
  }, true);
  const chose = (e) => {
    const o = e.selectedOptions && e.selectedOptions[0];
    tell({ kind: "select", target: describe(e), value: String(e.value).slice(0, 500), option: o ? clean(o.textContent) : "" });
  };
  // (A select tells of a choice twice, by input and by change, and they're kept as one step. Only
  // input comes out of a shadow root, so it's the one a web component's select is heard by.)
  // What a field held before the first edit heard in it goes with that edit: a field the page drew
  // in a masked one's place holds what that one held, and is known by it whatever is typed over
  // it. The recorder compares it and keeps none of it.
  const began = new WeakMap();
  document.addEventListener("beforeinput", (ev) => {
    const e = targetOf(ev);
    if (e && !began.has(e) && textField(e) && !e.isContentEditable) began.set(e, String(e.value).slice(0, 5000));
  }, true);
  document.addEventListener("input", (ev) => {
    const e = targetOf(ev);
    if (!e) return;
    if (e.tagName === "SELECT") return chose(e);
    if (!textField(e)) return;
    if (!e.isContentEditable) told.set(e, e.value);
    const was = began.get(e);
    began.set(e, "");
    tell({ kind: "type", target: describe(e), field: fieldOf(e), text: String(e.isContentEditable ? e.innerText : e.value).slice(0, 5000), ...(was ? { was } : {}) });
  }, true);
  document.addEventListener("change", (ev) => {
    const e = targetOf(ev);
    if (e && e.tagName === "SELECT") chose(e);
  }, true);
  // Focus gone into a frame: the page loses it (blur) or the element that had it does (focusout),
  // and the frame is then the page's active element. Told once each time focus goes in.
  let inFrame = null;
  const frameCheck = (ev) => setTimeout(() => {
    const a = focused();
    // The page lost the keyboard and the window still has it, with no frame to be seen holding it:
    // it's in a frame inside a closed root, and the element that has the root is all there is to
    // tell of.
    if (a && ev && ev.type === "blur" && a !== inFrame && a.tagName !== "IFRAME" && a.tagName !== "FRAME" && document.hasFocus() && !a.shadowRoot && (a.tagName.indexOf("-") > 0 || CAN_HOST.test(a.tagName))) {
      inFrame = a;
      return tell({ kind: "frame", target: describe(a), hidden: true });
    }
    if (!a || (a.tagName !== "IFRAME" && a.tagName !== "FRAME")) { inFrame = null; return; }
    if (a === inFrame) return;
    inFrame = a;
    tell({ kind: "frame", target: describe(a), title: clean(a.getAttribute("title")), name: clean(a.getAttribute("name")), src: String(a.src || "").slice(0, 2000) });
  }, 0);
  window.addEventListener("blur", frameCheck);
  document.addEventListener("focusout", frameCheck, true);
  document.addEventListener("focusin", () => { inFrame = null; }, true);
  document.addEventListener("keydown", (ev) => {
    if (!ev.isTrusted || ev.repeat) return;
    const k = ev.key;
    if (k === "Shift" || k === "Control" || k === "Alt" || k === "Meta" || k === "Dead" || k === "Process") return;
    const e = targetOf(ev);
    const typing = !!e && textField(e);
    // A key that types a character: one character, and not a shortcut. (Ctrl and Alt together are
    // AltGr, which types; Alt alone types too, on a Mac.)
    const types = Array.from(k).length === 1 && !ev.metaKey && (!ev.ctrlKey || ev.altKey);
    // What a field takes is heard as its text, masked or not: never as keys.
    if (typing && types) return;
    const held = ev.ctrlKey || ev.metaKey || ev.altKey;
    const multiline = !!e && (e.tagName === "TEXTAREA" || e.isContentEditable);
    const worth = held ? true : k === "Enter" ? !multiline : k === "Tab" || k === "Escape" ? true : !typing;
    if (!worth) return;
    if (k === "Enter") unheard();
    const mods = [];
    if (ev.altKey) mods.push("alt"); if (ev.ctrlKey) mods.push("ctrl"); if (ev.metaKey) mods.push("meta"); if (ev.shiftKey) mods.push("shift");
    // Typed where there may be a field that can't be seen: which key isn't told, only that one was.
    const blind = types ? unseen(e) : null;
    const at = e && (blind || (e !== document.body && e !== document.documentElement)) ? { target: describe(e) } : {};
    if (blind) return tell(Object.assign({ kind: "key", key: "", code: "", modifiers: [], blind: true, sure: blind.sure, hint: [e.id, e.getAttribute("class"), e.getAttribute("name"), e.getAttribute("aria-label")].join(" ").slice(0, 400) }, at));
    tell(Object.assign({ kind: "key", key: k, code: ev.code || "", modifiers: mods, blind: false }, at));
  }, true);
  let scrolled = null, timer = 0;
  document.addEventListener("scroll", (ev) => {
    scrolled = ev.target;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const t = scrolled;
      if (!t) return;
      if (t === document || t === document.documentElement || t === document.body) tell({ kind: "scroll", x: Math.round(window.scrollX), y: Math.round(window.scrollY) });
      else if (t.nodeType === 1) tell({ kind: "scroll", x: Math.round(t.scrollLeft), y: Math.round(t.scrollTop), target: describe(t) });
    }, 300);
  }, true);
})()`;

// Find the element a locator names and do one thing with it, in the page. Answers
// { found, by, many, x, y, field } (the middle of it, once scrolled into view), or { found: false }.
// It's looked for in the root the recording had it in (the page, or the shadow root its hosts lead
// to). Not there, it's looked for in every other open shadow root and the page, by what it is
// (test id, role and name, label, placeholder, text) and never by its css path, which outside its
// own root is some other element's: found that way, the answer says so (moved).
// what: "point" just finds it; "focus" focuses it and selects what it holds; "select" chooses an
// option by value; "scroll" scrolls it to value's x, y.
export function actExpression(loc: StepLocator, what: "point" | "focus" | "keys" | "select" | "scroll", value?: unknown): string {
  return String.raw`(() => {
  ${PAGE_LOCATORS}
  const loc = ${JSON.stringify(loc)}, what = ${JSON.stringify(what)}, value = ${JSON.stringify(value ?? null)};
  const quote = (s) => String(s).replace(/["\\]/g, "\\$&");
  const ROLE_TAGS = "[role],a,button,input,select,textarea,summary,h1,h2,h3,h4,h5,h6,img,option";
  let el = null, by = "", many = 0, moved = false;
  // Look in these roots: css says whether its css path means anything there.
  const look = (roots, css) => {
    const all = (sel) => { const out = []; for (const r of roots) { try { out.push.apply(out, Array.from(r.querySelectorAll(sel))); } catch (e) { /* not a selector */ } } return out; };
    const tries = [];
    if (loc.testId) tries.push(["test id", () => all('[data-testid="' + quote(loc.testId) + '"]')]);
    if (loc.role && loc.name) tries.push(["role and name", () => all(ROLE_TAGS).filter((e) => roleOf(e) === loc.role && nameOf(e, loc.role) === loc.name)]);
    if (loc.label) tries.push(["label", () => all("input,textarea,select,[contenteditable]").filter((e) => labelOf(e) === loc.label)]);
    if (loc.placeholder) tries.push(["placeholder", () => all("input,textarea").filter((e) => clean(e.getAttribute("placeholder")) === loc.placeholder)]);
    if (loc.text) tries.push(["text", () => all(loc.tag || "*").filter((e) => clean(e.innerText || e.textContent) === loc.text)]);
    if (css && loc.css) tries.push(["css", () => all(loc.css)]);
    const byCss = css && loc.css ? all(loc.css)[0] : null;
    for (const [name, find] of tries) {
      const got = find();
      const shown = got.filter(visible);
      const pool = shown.length ? shown : got;
      if (!pool.length) continue;
      el = pool.length > 1 && byCss && pool.includes(byCss) ? byCss : pool[0];
      by = name; many = pool.length;
      return true;
    }
    return false;
  };
  const home = rootAt(loc.hosts);
  if (!(home && look([home], true))) {
    // Every open shadow root on the page, and the page (but not where it's been looked for).
    const others = openRoots().filter((r) => r !== home);
    moved = others.length > 0 && look(others, false);
  }
  if (!el) return { found: false };
  if (el.scrollIntoView) el.scrollIntoView({ block: "center", inline: "center" });
  // Nothing is done to a thing that isn't showing: whoever recorded the step couldn't have.
  // (Focus is asked for all the same. A thing that's hidden doesn't take it, and one that takes
  // the keyboard with no size of its own, as a terminal's or an editor's does, is typed into.)
  const shown = visible(el);
  const FRAME = /^(IFRAME|FRAME|OBJECT|EMBED)$/;
  // (A frame is never given the keyboard: what's typed then goes to the page inside it. keys: the
  // keyboard for a key that was pressed at it, with what it holds left as it is.)
  if ((what === "focus" || what === "keys") && !FRAME.test(el.tagName) && focused() !== el) el.focus();
  if (what === "focus") {
    if (focused() === el) {
      if (el.select) { try { el.select(); } catch (e) { /* not a field with a selection */ } }
      else if (el.isContentEditable) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    }
  }
  if (what === "select") {
    if (el.tagName !== "SELECT") return { found: true, by, many, wrong: "not a select" };
    if (shown) {
      el.value = String(value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  if (what === "scroll" && value && shown) el.scrollTo(value.x || 0, value.y || 0);
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  // What a click at its centre would land on, through open shadow roots: the thing itself, a part
  // of it, or what it's a part of (a click goes on up to it). Anything else is in front of it.
  // out: its centre isn't in what the tab shows, even after scrolling to it.
  // frame: what's there is a frame, so a click goes to the page inside it, which is another page.
  // self: it's a frame itself.
  const self = FRAME.test(el.tagName);
  let covered = "", out = false, frame = self;
  if (shown) {
    let hit = document.elementFromPoint(x, y);
    for (let i = 0; hit && hit.shadowRoot && i < 20; i++) { const inner = hit.shadowRoot.elementFromPoint(x, y); if (!inner || inner === hit) break; hit = inner; }
    const within = (a, b) => { for (let n = a; n; n = n.assignedSlot || n.parentNode || n.host) if (n === b) return true; return false; };
    if (!hit) out = true;
    else if (FRAME.test(hit.tagName)) frame = true;
    if (hit && !within(hit, el) && !within(el, hit)) { const tag = hit.tagName.toLowerCase(); covered = /^[a-z][a-z0-9-]{0,30}$/.test(tag) ? "<" + tag + ">" : "something"; }
  }
  return { found: true, by, many, moved, x, y, shown, covered, out, frame, self, has: focused() === el, field: fieldOf(el), value: "value" in el ? String(el.value).slice(0, 5000) : "" };
})()`;
}

// Asked of a page before a picture of it is kept: is one of the recording's masked fields (by
// key) showing what it holds, and what other fields are showing something? The answer is judged
// by showsSecret (reportbuild.ts).
export const showingExpression = (keys: string[]): string => `(() => {
${PAGE_LOCATORS}
return showing(${JSON.stringify(keys)});
})()`;

// Is the keyboard in a frame? A key pressed then goes to the page inside it, which is another page.
export const focusInFrameExpression = `(() => {
${PAGE_LOCATORS}
const a = focused();
return !!a && /^(IFRAME|FRAME|OBJECT|EMBED)$/.test(a.tagName);
})()`;

// Set what the element with focus holds, where typing into it didn't (a date, a range): in the
// page, through shadow roots.
export const setFocusedExpression = (text: string): string => `(() => {
${PAGE_LOCATORS}
const e = focused();
if (!e || !("value" in e)) return;
const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value");
if (set && set.set) set.set.call(e, ${JSON.stringify(text)}); else e.value = ${JSON.stringify(text)};
e.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
e.dispatchEvent(new Event("change", { bubbles: true }));
})()`;

// The same locator as Playwright writes it, in the order replay tries them.
export function playwrightLocator(l: StepLocator): string {
  const q = (s: string) => JSON.stringify(s);
  if (l.testId) return `page.getByTestId(${q(l.testId)})`;
  if (l.role && l.name) return `page.getByRole(${q(l.role)}, { name: ${q(l.name)}, exact: true })`;
  if (l.label) return `page.getByLabel(${q(l.label)}, { exact: true })`;
  if (l.placeholder) return `page.getByPlaceholder(${q(l.placeholder)}, { exact: true })`;
  if (l.text) return `page.getByText(${q(l.text)}, { exact: true })`;
  // (Playwright looks into open shadow roots by itself, but a css path is one root's: each host is named in turn.)
  return `page${[...(l.hosts ?? []), l.css].map((css) => `.locator(${q(css)})`).join("")}`;
}

// What the page said a locator is, kept only if it has the right shape: shared with the recorder extension.
export { tidyLocator } from "../../shared/reportbuild.js";

// The recorder as it's put into a page: tagged with ear, the setting-up of the page it belongs to.
export const recorderScript = (ear: string) => `globalThis.__outpostEar = ${JSON.stringify(ear)};\n${RECORDER_SCRIPT}`;
