// Plain text with light Markdown → Jira's rich text (the Atlassian Document Format), for what the
// crew writes to a ticket with your approval (tools/jirawrite.tool.ts). The other way round is
// adfToText in jira.service.ts, and the two agree: what this makes reads back as the same words,
// which is what an approval card shows.
//
// A small subset on purpose, each piece a shape Jira is known to take: headings, paragraphs (a
// line break stays a line break), bullet and numbered lists (one level), fenced code, quotes, a
// rule, and in a line `code`, **bold**, [links](https://…) and bare https addresses. Anything
// else (a table, a nested list's indent, an image) stays as the text it was typed as.

type Mark = { type: "strong" | "code" } | { type: "link"; attrs: { href: string } };
type Inline = { type: "text"; text: string; marks?: Mark[] } | { type: "hardBreak" };
type Block = { type: string; attrs?: Record<string, unknown>; content?: (Block | Inline)[] };
export type AdfDoc = { type: "doc"; version: 1; content: Block[] };

const text = (t: string, ...marks: Mark[]): Inline => ({ type: "text", text: t, ...(marks.length ? { marks } : {}) });
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()\]]+)/g;

// One line's text, with its code, bold and links marked.
function inlineOf(line: string): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const m of line.matchAll(INLINE)) {
    let whole = m[0];
    // A sentence's full stop or comma after a bare address isn't part of it.
    if (m[5]) whole = whole.replace(/[.,;:!?]+$/, "");
    if (m.index! > at) out.push(text(line.slice(at, m.index)));
    if (m[1]) out.push(text(whole.slice(1, -1), { type: "code" }));
    else if (m[2]) out.push(text(whole.slice(2, -2), { type: "strong" }));
    else if (m[3]) out.push(text(m[3], { type: "link", attrs: { href: m[4] } }));
    else out.push(text(whole, { type: "link", attrs: { href: whole } }));
    at = m.index! + whole.length;
  }
  if (at < line.length) out.push(text(line.slice(at)));
  return out;
}
// Several lines as one paragraph's content, each line break kept.
function linesOf(lines: string[]): Inline[] {
  const out: Inline[] = [];
  lines.forEach((l, i) => { if (i) out.push({ type: "hardBreak" }); out.push(...inlineOf(l)); });
  return out;
}
const paragraph = (lines: string[]): Block => ({ type: "paragraph", content: linesOf(lines) });

const FENCE = /^\s*```\s*([\w+#.-]*)\s*$/, HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/, BULLET = /^\s*[-*+]\s+(.*)$/, NUMBERED = /^\s*\d{1,9}[.)]\s+(.*)$/, QUOTE = /^\s*>\s?(.*)$/, RULE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const starts = (l: string) => FENCE.test(l) || HEADING.test(l) || BULLET.test(l) || NUMBERED.test(l) || QUOTE.test(l) || RULE.test(l);

export function textToAdf(source: string): AdfDoc {
  const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
  const content: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = line.match(FENCE);
    if (fence) {
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) code.push(lines[i]);
      i++; // the closing fence (or the end, for one never closed)
      const body = code.join("\n");
      content.push({ type: "codeBlock", ...(fence[1] ? { attrs: { language: fence[1] } } : {}), ...(body ? { content: [text(body)] } : {}) });
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) { content.push({ type: "heading", attrs: { level: heading[1].length }, content: inlineOf(heading[2]) }); i++; continue; }
    if (RULE.test(line)) { content.push({ type: "rule" }); i++; continue; }
    const list = BULLET.test(line) ? ([BULLET, "bulletList"] as const) : NUMBERED.test(line) ? ([NUMBERED, "orderedList"] as const) : null;
    if (list) {
      const [kind, type] = list, items: Block[] = [];
      for (; i < lines.length && kind.test(lines[i]); i++) {
        const said = lines[i].match(kind)![1].trim();
        items.push({ type: "listItem", content: [paragraph([said || "-"])] });
      }
      content.push({ type, content: items });
      continue;
    }
    if (QUOTE.test(line)) {
      const said: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++) said.push(lines[i].match(QUOTE)![1]);
      const kept = said.filter((l) => l.trim());
      if (kept.length) content.push({ type: "blockquote", content: [paragraph(kept)] });
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && lines[i].trim() && !(para.length && starts(lines[i])); i++) para.push(lines[i].trimEnd());
    content.push(paragraph(para));
  }
  return { type: "doc", version: 1, content };
}

// What a description holds that text can't carry, so replacing it would drop them: pictures and
// files set in the text, and people mentioned (a mention becomes a plain name).
export function notCarried(doc: unknown): { media: number; mentions: number } {
  const found = { media: 0, mentions: 0 };
  const walk = (n: any) => {
    if (!n || typeof n !== "object") return;
    if (n.type === "media" || n.type === "mediaInline") found.media++;
    if (n.type === "mention") found.mentions++;
    if (Array.isArray(n.content)) n.content.forEach(walk);
  };
  walk(doc);
  return found;
}
