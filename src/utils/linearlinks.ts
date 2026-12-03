// Linear's issue links: which issue a link points at.
//
//   https://linear.app/<workspace>/issue/ENG-123/<the-title-as-words>
//   https://linear.app/<workspace>/issue/ENG-123
//
// Anything else on linear.app (a project, a view, a team's board) isn't an issue and is left alone.

import { figmaLines } from "./figmalinks.js";

export type LinearLink = { url: string; workspace: string; key: string };

const KEY = /^[A-Za-z][A-Za-z0-9]{0,9}-\d{1,7}$/;
const WORKSPACE = /^[a-z0-9][a-z0-9-]{0,63}$/i;

export function parseLinearLink(raw: string): LinearLink | null {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { return null; }
  if (u.protocol !== "https:" || !/^(www\.)?linear\.app$/i.test(u.hostname)) return null;
  const [workspace, kind, key] = u.pathname.split("/").filter(Boolean);
  if (kind !== "issue" || !WORKSPACE.test(workspace ?? "") || !KEY.test(key ?? "")) return null;
  return { url: u.href, workspace, key: key.toUpperCase() };
}

// Every Linear issue link in a piece of text, once each, in order.
export function linearLinksIn(text: string, max = 10): LinearLink[] {
  const out: LinearLink[] = [], seen = new Set<string>();
  for (const m of String(text ?? "").matchAll(/https:\/\/(?:www\.)?linear\.app\/[^\s)\]>"'`]+/gi)) {
    const l = parseLinearLink(m[0].replace(/[.,;:!?]+$/, ""));
    if (!l || seen.has(l.key)) continue;
    seen.add(l.key); out.push(l);
    if (out.length >= max) break;
  }
  return out;
}

// The links in a text, as lines telling the crew how to read each issue with the linear tool.
const lineOf = (l: LinearLink) => `- Linear issue ${l.key} (${l.url}). Read it with the linear tool: {action: "get", key: "${l.key}"}.`;
export const linearLines = (text: string): string[] => linearLinksIn(text).map(lineOf);

// What a ticket's text links to that the crew opens with a tool of its own: its Figma designs and
// the Linear issues it names (not itself), as sections to put near the top, where they're never cut
// off for length. "" when it links to neither.
export function linkSections(body: string, self?: string): string {
  const designs = figmaLines(body);
  const issues = linearLinksIn(body).filter((l) => l.key !== self?.toUpperCase()).map(lineOf);
  return [designs.length ? `## Figma designs\n${designs.join("\n")}` : "", issues.length ? `## Linear issues\n${issues.join("\n")}` : ""].filter(Boolean).join("\n\n");
}
