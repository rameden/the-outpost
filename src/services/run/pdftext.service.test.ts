// A PDF as its text (pdftext.service.ts): what a model gets where the PDF itself can't go, on the
// way to Claude Code or a runner over MCP and to another provider's model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("pdftext");
const { pdfText, pdfTextKnown, readPdfs, pdfAsText, MAX_PDF_TEXT, PDF_UNREAD } = await import("./pdftext.service.ts");
const { toMcpContent } = await import("../../providers/camptools.provider.ts");
const { toChatMessages, toResponsesInput } = await import("../../providers/providers.provider.ts");

// A small PDF with a page for each line, its page streams compressed as a real one's are.
function pdfOf(lines: string[]): string {
  const objects: string[] = [];
  const kids = lines.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${lines.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  const streams = new Map<number, Buffer>();
  lines.forEach((line, i) => {
    const page = 4 + i * 2, content = page + 1;
    objects[page] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`;
    streams.set(content, deflateSync(Buffer.from(`BT /F1 12 Tf 72 720 Td (${line}) Tj ET`)));
  });
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  const size = () => parts.reduce((n, b) => n + b.length, 0);
  const count = 4 + lines.length * 2;
  for (let n = 1; n < count; n++) {
    offsets[n] = size();
    const stream = streams.get(n);
    if (stream) parts.push(Buffer.from(`${n} 0 obj\n<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`), stream, Buffer.from("\nendstream\nendobj\n"));
    else parts.push(Buffer.from(`${n} 0 obj\n${objects[n]}\nendobj\n`));
  }
  const xref = size();
  parts.push(Buffer.from(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return Buffer.concat(parts).toString("base64");
}
const doc = (data: string) => ({ type: "document", source: { type: "base64", media_type: "application/pdf", data } });

test("a PDF's text comes out page by page, under a line saying what's missing", async () => {
  const data = pdfOf(["Naps ran long on Tuesday.", "Bedtime moved to seven."]);
  assert.equal(pdfTextKnown(data), undefined, "not before it's read");
  const text = await pdfText(data);
  assert.match(text, /^\[A PDF of 2 pages, as its text: the pages themselves can't be shown here/);
  assert.match(text, /--- Page 1 ---\nNaps ran long on Tuesday\.\n\n--- Page 2 ---\nBedtime moved to seven\./);
  assert.equal(pdfTextKnown(data), text, "and it's kept");
});

test("one that isn't a PDF, or has no text, says so instead of throwing", async () => {
  assert.equal(await pdfText(Buffer.from("not a pdf at all").toString("base64")), PDF_UNREAD);
  assert.match(pdfAsText(["", "  "]), /^\[A PDF of 2 pages with no text in it/);
  assert.match(pdfAsText(["only this"]), /^\[A PDF of 1 page, as its text/);
});

test("a long one is cut at a page, and says where", () => {
  const page = "x".repeat(MAX_PDF_TEXT / 2 - 100);
  const text = pdfAsText([page, page, page]);
  assert.match(text, /Cut after page 2: say so if the rest matters\.\]/);
  assert.ok(!text.includes("--- Page 3 ---"));
  assert.match(pdfAsText(["y".repeat(MAX_PDF_TEXT + 500)]), /Cut after 200,000 characters/);
});

test("a tool's PDF goes to Claude Code and a runner as its text", async () => {
  const data = pdfOf(["Seen over MCP."]);
  assert.match(toMcpContent([doc(data)] as any)[0].text, /PDFs can't be shown on this runtime/, "unread, the old line");
  await readPdfs([{ content: [doc(data)] }]);
  assert.match(toMcpContent([doc(data)] as any)[0].text, /--- Page 1 ---\nSeen over MCP\./);
});

test("another provider's model gets a PDF's text, attached or from a tool", async () => {
  const attached = pdfOf(["Attached by the user."]), viewed = pdfOf(["Opened with view_file."]);
  const messages: any[] = [
    { role: "user", content: [doc(attached), { type: "text", text: "Read this." }] },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "view_file", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [doc(viewed)] }] },
  ];
  await readPdfs(messages);
  const chat = toChatMessages("", messages);
  assert.match(chat[0].content, /--- Page 1 ---\nAttached by the user\./);
  assert.match(chat[2].content, /--- Page 1 ---\nOpened with view_file\./);
  const items = toResponsesInput(messages);
  assert.match(items[0].content[0].text, /Attached by the user\./);
  assert.match(items[2].output, /Opened with view_file\./);
});
