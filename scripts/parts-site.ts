// Writes the Parts Catalog's own site, docs/parts.html: one page with every card of the design
// system running in it, group by group, beside its notes, the guidelines and the tokens.
//
//   npm run parts:site -- <the catalog's project folder>
//
// The folder is the design system's `project/` as saved from its artifact ("The Parts Catalog"),
// the same one scripts/parts-sync.ts reads: README.md, tokens.css, tokens.json, design-system.json,
// components/bundle.css, components/src/index.tsx, assets/Icons/icons.json and, for each card,
// components/<Card>/preview.html with its README.md. Run it after the catalog changes, with the sync.
//
// The page is the catalog as it was saved, not the app's copy of it: the cards are the catalog's
// own previews, run against its own parts (bundled here with the React the app uses). The page's
// frame is scripts/parts-site/page.jsx and page.css, built from the same parts. Everything is in
// the one file (the fonts and the mark as data), so it opens from disk, the site puts up that one
// file (scripts/site.sh, at /parts) and an outpost serves it at /parts (page.routes.ts). Its links
// to the Tour and the landing page are the files beside it; each of those two points them at its own.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build, transform } from "esbuild";

if (!process.argv[2]) throw new Error("Usage: npm run parts:site -- <the catalog's project folder>");
const from = resolve(process.argv[2]);
const root = join(import.meta.dirname, "..");
const out = join(root, "docs/parts.html");
const read = (...at: string[]) => readFileSync(join(...at), "utf8");
const dataUri = (file: string, type: string) => `data:${type};base64,${readFileSync(file).toString("base64")}`;

// ---------------------------------------------------------------------------
// Markdown, as the catalog's notes write it: headings, paragraphs, lists, code fences, `code`,
// **bold** and links. Anything else in a note comes through as a paragraph.
// ---------------------------------------------------------------------------
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function inline(s: string): string {
  return s.split(/(`[^`]+`)/).map((part) =>
    /^`[^`]+`$/.test(part) ? `<code>${esc(part.slice(1, -1))}</code>`
      : esc(part).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, words: string, to: string) => (/^https?:\/\//.test(to) ? `<a href="${to}" target="_blank" rel="noopener noreferrer">${words}</a>` : words)),
  ).join("");
}
// `under` is the heading level a note's own "## " becomes (3: an h3 under the card's h2).
function markdown(text: string, under = 3): string {
  const lines = text.replace(/\r/g, "").split("\n"), html: string[] = [];
  let para: string[] = [], list: { kind: "ul" | "ol"; items: string[] } | null = null;
  const flush = () => {
    if (para.length) html.push(`<p>${inline(para.join(" "))}</p>`);
    if (list) html.push(`<${list.kind}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.kind}>`);
    para = []; list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("```")) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !lines[i].startsWith("```")) code.push(lines[i]);
      html.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }
    const head = /^(#{2,4})\s+(.*)$/.exec(line), item = /^(?:[-*]|(\d+)\.)\s+(.*)$/.exec(line);
    if (head) { flush(); const n = Math.min(6, under + head[1].length - 2); html.push(`<h${n}>${inline(head[2])}</h${n}>`); }
    else if (item) {
      const kind = item[1] ? "ol" : "ul";
      if (para.length || (list && list.kind !== kind)) flush();
      (list ??= { kind, items: [] }).items.push(item[2]);
    }
    else if (!line.trim()) flush();
    else if (list && /^\s+\S/.test(line)) list.items[list.items.length - 1] += " " + line.trim(); // a list item's next line
    else { if (list) flush(); para.push(line.trim()); }
  }
  flush();
  return html.join("\n");
}
const plainText = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// ---------------------------------------------------------------------------
// The cards. Each folder under components/ with a preview.html is one; its first line says where
// it goes: <!-- @dsCard group="Layout" height=220 width=900 subtitle="Layout. …" -->. A group's
// heading card ("The heading for this group") names its cards in order; the page draws its own
// headings, so those cards are read for the order and left out.
// ---------------------------------------------------------------------------
type Card = { title: string; group: string; sub: string; h: number; w?: number; lead: string; leadText: string; notes: string; html: string };
const marks = {
  light: dataUri(join(root, "docs/brand/outpost-mark-on-light.svg"), "image/svg+xml"),
  dark: dataUri(join(root, "docs/brand/outpost-mark-on-dark.svg"), "image/svg+xml"),
};
// The catalog's pictures live in its artifact's own store (/_blob/<id>); here they are the same
// files from docs/brand, written into the page once and put into a card as its frame is made.
// design-system.json says which id is which.
const design = JSON.parse(read(from, "design-system.json")) as { assetGroups?: Record<string, { files?: Record<string, { blob: string; name: string }> }>; lastChange?: { at?: string } };
const blobs: Record<string, string> = {};
for (const g of Object.values(design.assetGroups ?? {})) for (const f of Object.values(g.files ?? {})) {
  const file = join(root, "docs/brand", f.name);
  if (f.name.endsWith(".svg") && existsSync(file)) blobs[f.blob] = dataUri(file, "image/svg+xml");
}
// A card's preview as the page carries it: every picture it uses known, and the bundler's marks gone.
const preview = (html: string, card: string) => {
  for (const [all, id] of html.matchAll(/\/_blob\/([a-f0-9]+)/g)) if (!blobs[id]) throw new Error(`${card}'s preview uses a picture (${all}) that isn't in docs/brand: add it there, or to this script.`);
  return html.replace(/\/\* @__PURE__ \*\/ /g, "");
};

const attr = (marker: string, name: string) => new RegExp(`${name}=(?:"([^"]*)"|(\\d+))`).exec(marker)?.slice(1).find((v) => v !== undefined);
const spaced = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^(.)(.*)$/, (_, a: string, b: string) => a + b.toLowerCase());
const folders = readdirSync(join(from, "components"), { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(from, "components", d.name, "preview.html"))).map((d) => d.name).sort();

const groups: { id: string; name: string; cards: string[] }[] = [], cards: Record<string, Card> = {};
const headings = new Set<string>();
let cover: { html: string; h: number; w: number } | null = null;
const previews = new Map(folders.map((name) => {
  const html = read(from, "components", name, "preview.html"), marker = /^<!--\s*@dsCard([^>]*)-->\s*/.exec(html);
  if (!marker) throw new Error(`${name}/preview.html doesn't start with its @dsCard line.`);
  return [name, { marker: marker[1], html: preview(html.slice(marker[0].length), name) }] as const;
}));
for (const [name, p] of previews) {
  const group = attr(p.marker, "group"), sub = attr(p.marker, "subtitle") ?? "";
  if (!group) { cover = { html: p.html, h: Number(attr(p.marker, "height") ?? 288), w: Number(attr(p.marker, "width") ?? 960) }; headings.add(name); continue; }
  if (!sub.includes("The heading for this group")) continue;
  const names = /var names = (\[[^\]]*\])/.exec(p.html);
  if (!names) throw new Error(`${name} is ${group}'s heading card, but its list of cards (var names = […]) isn't where it was.`);
  headings.add(name);
  groups.push({ id: slug(group), name: group, cards: JSON.parse(names[1]) as string[] });
}
if (!cover) throw new Error("The catalog's Cover card (the one with no group) is missing.");
// The groups in the catalog's own order: each heading card says "Group 03 of 15".
const place = (g: { name: string }) => Number(/Group (\d+) of/.exec([...previews].find(([n, p]) => headings.has(n) && attr(p.marker, "group") === g.name)![1].html)?.[1] ?? 99);
groups.sort((a, b) => place(a) - place(b));

for (const [name, p] of previews) {
  if (headings.has(name)) continue;
  const groupName = attr(p.marker, "group")!, group = groups.find((g) => g.name === groupName);
  if (!group) throw new Error(`${name} is in the group "${groupName}", which has no heading card.`);
  if (!group.cards.includes(name)) { group.cards.push(name); console.warn(`${name} isn't in ${groupName}'s list of cards: put at the end of the group.`); }
  const notesAt = join(from, "components", name, "README.md");
  const notes = existsSync(notesAt) ? read(notesAt).trim() : "";
  const title = /^#\s+(.+)$/m.exec(notes)?.[1].trim() ?? spaced(name);
  const body = markdown(notes.replace(/^#\s+.+$/m, "").trim());
  const first = /^<p>([^]*?)<\/p>\n?/.exec(body);
  const sub = attr(p.marker, "subtitle") ?? "";
  cards[name] = {
    title, group: group.id, html: p.html,
    sub: sub === groupName || sub === title ? "" : sub.replace(new RegExp(`^${groupName}\\.\\s*`), ""), // "Layout. Files and folders" → what comes after the group's name
    h: Number(attr(p.marker, "height") ?? 320), w: attr(p.marker, "width") ? Number(attr(p.marker, "width")) : undefined,
    lead: first ? first[1] : "", leadText: first ? plainText(first[1]) : "", notes: first ? body.slice(first[0].length) : body,
  };
}
for (const g of groups) {
  const missing = g.cards.filter((n) => !cards[n]);
  if (missing.length) console.warn(`${g.name} lists ${missing.join(", ")}, which the folder has no preview for: left out.`);
  g.cards = g.cards.filter((n) => cards[n]);
}

// ---------------------------------------------------------------------------
// The README: the idea on the overview, the rest as the Guidelines page. What it says about the
// artifact's own side menu and its generated index is left out; the page has its own menu.
// ---------------------------------------------------------------------------
const readme = read(from, "README.md").split(/^## /m).slice(1).map((s) => ({ title: s.slice(0, s.indexOf("\n")).trim(), body: s.slice(s.indexOf("\n") + 1) }));
const kept = readme.filter((s) => !/generated|How the cards are grouped/.test(s.title));
if (!kept.length || !/^The idea/.test(kept[0].title)) throw new Error("The README no longer opens with \"The idea\": check which section the overview should show.");
const idea = { title: kept[0].title.replace(/^The idea:\s*/, ""), html: markdown(kept[0].body) };
const guide = kept.slice(1).map((s) => ({ id: slug(s.title), title: s.title, html: markdown(s.body) }));

// The tokens, as tokens.json has them (with what each is for); the font files' list is not needed.
const tokens = JSON.parse(read(from, "tokens.json")) as Record<string, unknown> & { type?: { fonts?: unknown } };
if (tokens.type) delete tokens.type.fonts;
const icons = Object.keys((JSON.parse(read(from, "assets/Icons/icons.json")) as { icons: object }).icons).length;
const versionAt = join(from, "../VERSION.txt");
const version = existsSync(versionAt) ? /Catalog version ([\w-]+)/.exec(read(versionAt))?.[1] ?? "" : "";

// ---------------------------------------------------------------------------
// The stylesheet: the catalog's tokens and parts, with its fonts written in (the app's own copies
// of the same files, ui/src/styles/fonts).
// ---------------------------------------------------------------------------
const partsCss = (read(from, "tokens.css") + "\n" + read(from, "components/bundle.css")).replace(/url\("fonts\/([\w-]+\.woff2)"\)/g, (_, file: string) => {
  const at = join(root, "ui/src/styles/fonts", file);
  if (!existsSync(at)) throw new Error(`The catalog uses the font ${file}, which isn't in ui/src/styles/fonts.`);
  return `url("${dataUri(at, "font/woff2")}")`;
});
if (/url\("?fonts\//.test(partsCss)) throw new Error("A font in the catalog's stylesheet wasn't written in: has its url() changed shape?");

// ---------------------------------------------------------------------------
// The script: React and every part, on the window as the previews expect them (React, ReactDOM,
// PartCatalog). Each card's frame runs its own copy, so a dialog's keys and focus stay in its card.
// ---------------------------------------------------------------------------
const bundled = await build({
  stdin: {
    contents: `import * as React from "react"; import * as ReactDOM from "react-dom"; import { createRoot, hydrateRoot } from "react-dom/client";
import * as PartCatalog from ${JSON.stringify(join(from, "components/src/index.tsx"))};
Object.assign(window, { React, ReactDOM: { ...ReactDOM, createRoot, hydrateRoot }, PartCatalog });`,
    resolveDir: root, loader: "ts",
  },
  bundle: true, write: false, minify: true, format: "iife", target: "es2022", legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' }, nodePaths: [join(root, "node_modules")],
});
const partsJs = bundled.outputFiles[0].text;
const pageJs = (await transform(read(root, "scripts/parts-site/page.jsx"), { loader: "jsx", minify: true, target: "es2022" })).code;
const pageCss = read(root, "scripts/parts-site/page.css");

// Inside a <script> the only thing that can end it early is "</script" (and "<!--" changes how the
// rest is read), so neither may appear as written: in script they sit in strings, where <\/ is </.
const inScript = (js: string, what: string) => {
  if (js.includes("<!--")) throw new Error(`${what} has "<!--" in it, which a script in a page can't carry as it is.`);
  return js.replace(/<\/(script)/gi, "<\\/$1");
};
const data = JSON.stringify({ version, changed: design.lastChange?.at ?? "", icons, marks, blobs, cover, idea, guide, groups, cards, tokens })
  .replace(/<\//g, "<\\/").replace(/<!--/g, "\\u003c!--"); // JSON in a script element: nothing in it may close the element or open a comment

const count = Object.keys(cards).length;
const page = `<!doctype html>
<!-- The Parts Catalog's site. Written by scripts/parts-site.ts from the design system's saved project
     folder${version ? ` (catalog version ${version})` : ""}: don't edit it by hand. The frame round the cards is scripts/parts-site/. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Parts Catalog</title>
<meta name="description" content="Outpost's design system: ${count} cards in ${groups.length} groups, each part running beside its notes, with the guidelines and the tokens.">
<link rel="canonical" href="https://outpostmae.app/parts">
<link rel="icon" type="image/svg+xml" href="${dataUri(join(root, "docs/brand/favicon.svg"), "image/svg+xml")}">
<script>
// The look before the first paint: the theme kept here, else the app's, else the system's; and the palette the catalog keeps.
(function () {
  var theme = null, palette = null;
  try { theme = localStorage.getItem("pc-catalog-theme") || localStorage.getItem("camp-theme"); palette = localStorage.getItem("pc-catalog-palette"); } catch (e) {}
  if (theme !== "light" && theme !== "dark") theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", theme);
  if (palette && /^[a-z]+$/.test(palette) && palette !== "camp") document.documentElement.setAttribute("data-palette", palette);
})();
</script>
<style id="ps-parts-css">
${partsCss}
</style>
<style>
${pageCss}
</style>
</head>
<body>
<div id="ps-app"></div>
<nav id="ps-links" hidden><a data-to="tour" href="index.html">Tour</a><a data-to="promo" href="landing.html">Promo</a></nav>
<noscript><p style="padding:24px">The Parts Catalog shows each part running, so it needs JavaScript.</p></noscript>
<script type="application/json" id="ps-data">${data}</script>
<script id="ps-parts-js">${inScript(partsJs, "The parts' bundle")}</script>
<script>${inScript(pageJs, "The page's script")}</script>
</body>
</html>
`;
writeFileSync(out, page);
console.log(`Wrote docs/parts.html: ${count} cards in ${groups.length} groups${version ? `, catalog version ${version}` : ""} (${page.length.toLocaleString("en-US")} bytes).`);
