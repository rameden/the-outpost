// The code that runs in a page for bug reports: describing an element as a locator while you
// record (RECORDER_SCRIPT), and finding it again on replay (actExpression).
//
// It's kept as source text because it runs in the page, not here: the recorder in a world of its
// own (the page's scripts can't see it or call its binding), the finder in the page itself. Both
// share one description of an element (PAGE_LOCATORS), so what recording calls a button's name is
// what replay looks for.

import type { StepLocator } from "../../shared/bugreport.js";
import { SHOWING_GLOBAL } from "../../shared/reportbuild.js";
export { sayLocator } from "../../shared/bugreport.js";

export const RECORDER_WORLD = "outpost_recorder";
export const RECORDER_BINDING = "__outpostRecord";

// roleOf, labelOf, nameOf, cssOf, describe, fieldOf, visible: plain ES2019, no page globals trusted
// beyond the DOM's own.
export const PAGE_LOCATORS = String.raw`
const clean = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 80);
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
    const s = clean(lb.split(/\s+/).map((id) => { const n = document.getElementById(id); return n ? n.textContent : ""; }).join(" "));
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
  const parts = [];
  let n = e;
  while (n && n.nodeType === 1 && parts.length < 6) {
    if (n.id && document.querySelectorAll("#" + esc(n.id)).length === 1) { parts.unshift("#" + esc(n.id)); break; }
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
function describe(e) {
  const role = roleOf(e);
  const d = { tag: e.tagName.toLowerCase(), css: cssOf(e) };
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
// Asked before a picture of the page is kept: is something showing that isn't kept? Answers
// { held: true } if one of these fields is showing what it holds: each is named by its key
// (fieldKey in reportbuild.ts), the page it's on and then its css, a line each. A password field
// shows dots; one turned to text by "show password", a card number or a one-time code can be read.
// Otherwise { held: false, fields }: every other field on the page that's showing something, as
// fieldOf describes it, for whoever asked to judge by (a card number typed before the recording
// began was never heard, and a field the page drew again is at another path). Too many to list is
// answered as held.
function showing(keys) {
  const here = location.origin + location.pathname;
  for (const key of keys) {
    const at = String(key).indexOf("\n");
    if (at < 0 || key.slice(0, at) !== here) continue;
    let found = [];
    try { found = document.querySelectorAll(key.slice(at + 1)); } catch (e) { continue; }
    for (const e of found) {
      const held = e.isContentEditable ? e.innerText : e.value;
      if (held && !(e.tagName === "INPUT" && String(e.type).toLowerCase() === "password") && visible(e)) return { held: true };
    }
  }
  const fields = [], seen = {};
  for (const e of document.querySelectorAll("input,textarea")) {
    if (!e.value || (e.tagName === "INPUT" && /^(password|hidden|checkbox|radio|button|submit|reset|file|image|range|color)$/i.test(e.type)) || !visible(e)) continue;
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
// per thing done. Only the top page records (frames inside it aren't followed yet). A click made by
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
  const textField = (e) => e.isContentEditable || e.tagName === "TEXTAREA" || (e.tagName === "INPUT" && !/^(checkbox|radio|button|submit|reset|file|image|range|color)$/i.test(e.type));
  document.addEventListener("click", (ev) => {
    if (!ev.isTrusted || ev.detail === 0) return;
    const e = targetOf(ev);
    if (!e) return;
    tell({ kind: "click", target: describe(e.closest(ACTIONABLE) || e), x: Math.round(ev.clientX), y: Math.round(ev.clientY) });
  }, true);
  document.addEventListener("input", (ev) => {
    const e = targetOf(ev);
    if (!e || e.tagName === "SELECT" || !textField(e)) return;
    tell({ kind: "type", target: describe(e), field: fieldOf(e), text: String(e.isContentEditable ? e.innerText : e.value).slice(0, 5000) });
  }, true);
  document.addEventListener("change", (ev) => {
    const e = targetOf(ev);
    if (!e || e.tagName !== "SELECT") return;
    const o = e.selectedOptions && e.selectedOptions[0];
    tell({ kind: "select", target: describe(e), value: String(e.value).slice(0, 500), option: o ? clean(o.textContent) : "" });
  }, true);
  document.addEventListener("keydown", (ev) => {
    if (!ev.isTrusted || ev.repeat) return;
    const k = ev.key;
    if (k === "Shift" || k === "Control" || k === "Alt" || k === "Meta" || k === "Dead" || k === "Process") return;
    const e = targetOf(ev);
    const typing = !!e && textField(e);
    const held = ev.ctrlKey || ev.metaKey || ev.altKey;
    const multiline = !!e && (e.tagName === "TEXTAREA" || e.isContentEditable);
    const worth = held ? true : k === "Enter" ? !multiline : k === "Tab" || k === "Escape" ? true : !typing;
    if (!worth) return;
    const mods = [];
    if (ev.altKey) mods.push("alt"); if (ev.ctrlKey) mods.push("ctrl"); if (ev.metaKey) mods.push("meta"); if (ev.shiftKey) mods.push("shift");
    const at = e && e !== document.body && e !== document.documentElement ? { target: describe(e) } : {};
    tell(Object.assign({ kind: "key", key: k, code: ev.code || "", modifiers: mods }, at));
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
// what: "point" just finds it; "focus" focuses it and selects what it holds; "select" chooses an
// option by value; "scroll" scrolls it to value's x, y.
export function actExpression(loc: StepLocator, what: "point" | "focus" | "select" | "scroll", value?: unknown): string {
  return String.raw`(() => {
  ${PAGE_LOCATORS}
  const loc = ${JSON.stringify(loc)}, what = ${JSON.stringify(what)}, value = ${JSON.stringify(value ?? null)};
  const all = (sel) => { try { return Array.from(document.querySelectorAll(sel)); } catch (e) { return []; } };
  const quote = (s) => String(s).replace(/["\\]/g, "\\$&");
  const ROLE_TAGS = "[role],a,button,input,select,textarea,summary,h1,h2,h3,h4,h5,h6,img,option";
  const tries = [];
  if (loc.testId) tries.push(["test id", () => all('[data-testid="' + quote(loc.testId) + '"]')]);
  if (loc.role && loc.name) tries.push(["role and name", () => all(ROLE_TAGS).filter((e) => roleOf(e) === loc.role && nameOf(e, loc.role) === loc.name)]);
  if (loc.label) tries.push(["label", () => all("input,textarea,select,[contenteditable]").filter((e) => labelOf(e) === loc.label)]);
  if (loc.placeholder) tries.push(["placeholder", () => all("input,textarea").filter((e) => clean(e.getAttribute("placeholder")) === loc.placeholder)]);
  if (loc.text) tries.push(["text", () => all(loc.tag || "*").filter((e) => clean(e.innerText || e.textContent) === loc.text)]);
  if (loc.css) tries.push(["css", () => all(loc.css)]);
  const byCss = loc.css ? all(loc.css)[0] : null;
  let el = null, by = "", many = 0;
  for (const [name, find] of tries) {
    const got = find();
    const shown = got.filter(visible);
    const pool = shown.length ? shown : got;
    if (!pool.length) continue;
    el = pool.length > 1 && byCss && pool.includes(byCss) ? byCss : pool[0];
    by = name; many = pool.length;
    break;
  }
  if (!el) return { found: false };
  if (el.scrollIntoView) el.scrollIntoView({ block: "center", inline: "center" });
  if (what === "focus") {
    el.focus();
    if (el.select) { try { el.select(); } catch (e) { /* not a field with a selection */ } }
    else if (el.isContentEditable) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  }
  if (what === "select") {
    if (el.tagName !== "SELECT") return { found: true, by, many, wrong: "not a select" };
    el.value = String(value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (what === "scroll" && value) el.scrollTo(value.x || 0, value.y || 0);
  const r = el.getBoundingClientRect();
  return { found: true, by, many, x: r.left + r.width / 2, y: r.top + r.height / 2, shown: visible(el), field: fieldOf(el), value: "value" in el ? String(el.value).slice(0, 5000) : "" };
})()`;
}

// Asked of a page before a picture of it is kept: is one of the recording's masked fields (by
// key) showing what it holds, and what other fields are showing something? The answer is judged
// by showsSecret (reportbuild.ts).
export const showingExpression = (keys: string[]): string => `(() => {
${PAGE_LOCATORS}
return showing(${JSON.stringify(keys)});
})()`;

// The same locator as Playwright writes it, in the order replay tries them.
export function playwrightLocator(l: StepLocator): string {
  const q = (s: string) => JSON.stringify(s);
  if (l.testId) return `page.getByTestId(${q(l.testId)})`;
  if (l.role && l.name) return `page.getByRole(${q(l.role)}, { name: ${q(l.name)}, exact: true })`;
  if (l.label) return `page.getByLabel(${q(l.label)}, { exact: true })`;
  if (l.placeholder) return `page.getByPlaceholder(${q(l.placeholder)}, { exact: true })`;
  if (l.text) return `page.getByText(${q(l.text)}, { exact: true })`;
  return `page.locator(${q(l.css)})`;
}

// What the page said a locator is, kept only if it has the right shape: shared with the recorder extension.
export { tidyLocator } from "../../shared/reportbuild.js";

// The recorder as it's put into a page: tagged with ear, the setting-up of the page it belongs to.
export const recorderScript = (ear: string) => `globalThis.__outpostEar = ${JSON.stringify(ear)};\n${RECORDER_SCRIPT}`;
