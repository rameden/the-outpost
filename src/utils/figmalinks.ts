// Figma's links: which file, and which part of it, a link points at.
//
//   https://www.figma.com/design/<file>/<name>?node-id=12-345
//   https://www.figma.com/file/<file>/<name>?node-id=12%3A345      (the older form)
//   https://www.figma.com/proto/<file>/<name>?node-id=…            (a prototype)
//   https://www.figma.com/design/<file>/branch/<branch>/<name>     (a branch: its own file)
//   https://www.figma.com/board/<file>/…                           (FigJam)
//
// A node's id is written 12-345 in a link and 12:345 everywhere in Figma's API.

export type FigmaLink = { url: string; fileKey: string; nodeId: string | null };

const KINDS = new Set(["file", "design", "proto", "board", "slides"]);
const KEY = /^[A-Za-z0-9]{10,64}$/;
const NODE = /^I?\d+[:-]\d+(?:;\d+[:-]\d+)*$/;

// A node id as Figma's API wants it (12:345), or null if it isn't one.
export function nodeId(raw: string | null | undefined): string | null {
  const v = String(raw ?? "").trim();
  return NODE.test(v) ? v.replace(/-/g, ":") : null;
}

export function parseFigmaLink(raw: string): FigmaLink | null {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { return null; }
  if (u.protocol !== "https:" || !/^(www\.)?figma\.com$/i.test(u.hostname)) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (!KINDS.has(parts[0]) || !KEY.test(parts[1] ?? "")) return null;
  const fileKey = parts[2] === "branch" && KEY.test(parts[3] ?? "") ? parts[3] : parts[1];
  return { url: u.href, fileKey, nodeId: nodeId(u.searchParams.get("node-id")) };
}

// A link as it was found in a sentence, without what follows it there: the ")" that closes a
// bracket (or a Markdown link) round it, and anything after that ("**", "|", "/[next](…)"), then a
// full stop. A file's name can hold brackets of its own ("Kit-(Community)"), so the link is cut
// only at a ")" with no "(" before it in the link to match it.
export function trimLink(raw: string): string {
  let depth = 0, end = raw.length;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "(") depth++;
    else if (raw[i] === ")" && --depth < 0) { end = i; break; }
  }
  return raw.slice(0, end).replace(/[.,;:!?*_~|]+$/, "");
}

// Every Figma link in a piece of text, once each, in order.
export function figmaLinksIn(text: string, max = 10): FigmaLink[] {
  const out: FigmaLink[] = [], seen = new Set<string>();
  for (const m of String(text ?? "").matchAll(/https:\/\/(?:www\.)?figma\.com\/[^\s\]>"'`]+/gi)) {
    const l = parseFigmaLink(trimLink(m[0]));
    if (!l) continue;
    const id = `${l.fileKey}|${l.nodeId ?? ""}`;
    if (seen.has(id)) continue;
    seen.add(id); out.push(l);
    if (out.length >= max) break;
  }
  return out;
}

// The links in a text, as lines telling the crew how to open each one with the figma tool.
export function figmaLines(text: string): string[] {
  return figmaLinksIn(text).map((l) =>
    `- Figma design: file ${l.fileKey}${l.nodeId ? `, node ${l.nodeId}` : ""} (${l.url}). Open it with the figma tool: {action: "${l.nodeId ? "nodes" : "file"}", url: "${l.url}"}${l.nodeId ? `, or {action: "render", url: "${l.url}"} to see it` : ""}.`);
}
