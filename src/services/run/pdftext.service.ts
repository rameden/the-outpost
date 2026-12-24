// The words in a PDF, for where the PDF itself can't go: a tool's result on its way to Claude Code
// or a runner (MCP carries words and pictures, not documents), and anything sent to another
// provider's model. Claude on the API loop is sent the PDF as it is and never comes here.
//
// Reading one takes a moment and the places that need the words build their messages in one go, so
// the words are read ahead (pdfText, readPdfs) and kept by the PDF's own bytes: pdfTextKnown then
// has them for as long as this process lives, and readPdfs reads again after a restart.
import { createHash } from "node:crypto";
import { later } from "../../utils/later.js";

// (With the reader it loads for itself when the first PDF is opened.)
const unpdf = later(async () => { const m = await import("unpdf"); await m.getResolvedPDFJS(); return m; });

// About 50,000 tokens: a long report whole, and a book's opening with a line saying where it stops.
export const MAX_PDF_TEXT = 200_000;
const KEPT = 16;
export const PDF_UNREAD = "[A PDF was attached. It can't be shown here and its text couldn't be read: say so, or ask for what's in it another way.]";

const kept = new Map<string, string>();
const reading = new Map<string, Promise<string>>();
const keyOf = (data: string) => createHash("sha1").update(data).digest("hex");

// What stands in for the PDF: its text page by page under a line saying what's missing, or a line
// saying there was no text to read.
export function pdfAsText(pages: string[]): string {
  const count = `${pages.length} ${pages.length === 1 ? "page" : "pages"}`;
  const texts = pages.map((p) => p.trim());
  if (!texts.some(Boolean)) return `[A PDF of ${count} with no text in it (scanned pages or pictures, most likely). It can't be shown here: say so, or ask for what's in it another way.]`;
  const out: string[] = [];
  let length = 0, shown = 0;
  for (const [i, text] of texts.entries()) {
    const part = `--- Page ${i + 1} ---\n${text || "(no text on this page)"}`;
    if (shown && length + part.length > MAX_PDF_TEXT) break;
    out.push(part.slice(0, MAX_PDF_TEXT));
    length += part.length;
    shown++;
  }
  const cut = shown < texts.length || length > MAX_PDF_TEXT;
  return `[A PDF of ${count}, as its text: the pages themselves can't be shown here, so its pictures, charts and layout are missing.` +
    `${cut ? ` Cut after ${shown === texts.length ? `${MAX_PDF_TEXT.toLocaleString()} characters` : `page ${shown}`}: say so if the rest matters.` : ""}]\n\n${out.join("\n\n")}`;
}

async function read(data: string): Promise<string> {
  try {
    const { extractText, getDocumentProxy } = await unpdf();
    const pdf = await getDocumentProxy(new Uint8Array(Buffer.from(data, "base64")), { verbosity: 0 }); // (its warnings stay out of the log)
    const { text } = await extractText(pdf, { mergePages: false });
    return pdfAsText(text);
  } catch {
    return PDF_UNREAD;
  }
}

// The text of a PDF given as base64. Never throws: one that can't be read gives a line saying so.
export function pdfText(data: string): Promise<string> {
  const key = keyOf(data);
  const known = kept.get(key);
  if (known !== undefined) return Promise.resolve(known);
  let going = reading.get(key);
  if (!going) {
    going = read(data).then((text) => {
      kept.set(key, text);
      for (const old of kept.keys()) { if (kept.size <= KEPT) break; kept.delete(old); }
      return text;
    }).finally(() => reading.delete(key));
    reading.set(key, going);
  }
  return going;
}

// The same, if it has been read already.
export const pdfTextKnown = (data: unknown): string | undefined => (typeof data === "string" ? kept.get(keyOf(data)) : undefined);

const dataOf = (b: any): string | null => (b?.type === "document" && b.source?.type === "base64" && typeof b.source.data === "string" ? b.source.data : null);

// Reads every PDF in these messages (one attached, or one a tool returned), so pdfTextKnown has each.
export async function readPdfs(messages: readonly { content: unknown }[]): Promise<void> {
  const found = new Set<string>();
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      const own = dataOf(b);
      if (own) found.add(own);
      if (b?.type === "tool_result" && Array.isArray(b.content)) for (const x of b.content) { const d = dataOf(x); if (d) found.add(d); }
    }
  }
  for (const data of found) await pdfText(data);
}
