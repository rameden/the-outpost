// A stand-in language server for code/lsp.service.ts's tests: speaks the protocol over stdio and
// finds "errors" by rule, so no real one has to be installed.
// - A line with ERR(message) is an error there; WARN(message) a warning.
// - A line that imports "./x" is an error if x (open, or else on disk) has a line with BREAK(message).
// After any change it publishes every open file, after STUB_LSP_DELAY_MS (default 10). It appends
// "start <pid>" to STUB_LSP_LOG, if set, when it starts.
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const delay = Number(process.env.STUB_LSP_DELAY_MS ?? 10);
if (process.env.STUB_LSP_LOG) appendFileSync(process.env.STUB_LSP_LOG, `start ${process.pid}\n`);
const docs = new Map(); // uri → { version, text }
let buf = Buffer.alloc(0);

const send = (msg) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...msg }));
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
};
const textOf = (uri) => {
  if (docs.has(uri)) return docs.get(uri).text;
  for (const ext of ["", ".ts", ".js", ".tsx"]) { try { return readFileSync(fileURLToPath(uri) + ext, "utf8"); } catch { /* next */ } }
  return "";
};
function diagnose(uri) {
  const out = [];
  textOf(uri).split("\n").forEach((line, i) => {
    for (const [, kind, message] of line.matchAll(/\b(ERR|WARN)\(([^)]*)\)/g)) out.push({ range: { start: { line: i, character: line.indexOf(kind) }, end: { line: i, character: line.length } }, severity: kind === "ERR" ? 1 : 2, message, code: 1000 });
    const imp = /from\s+["'](\.{1,2}\/[^"']+)["']/.exec(line);
    if (imp) {
      const target = pathToFileURL(resolve(dirname(fileURLToPath(uri)), imp[1])).href;
      const known = [...docs.keys()].find((u) => u.replace(/\.[jt]sx?$/, "") === target.replace(/\.[jt]sx?$/, "")) ?? target;
      const broke = /BREAK\(([^)]*)\)/.exec(textOf(known));
      if (broke) out.push({ range: { start: { line: i, character: 0 }, end: { line: i, character: line.length } }, severity: 1, message: broke[1], code: 2000 });
    }
  });
  return out;
}
let timer;
const publishAll = () => {
  clearTimeout(timer);
  timer = setTimeout(() => { for (const [uri, d] of docs) send({ method: "textDocument/publishDiagnostics", params: { uri, version: d.version, diagnostics: diagnose(uri) } }); }, delay);
};

function handle(msg) {
  const { method, params, id } = msg;
  if (method === "initialize") return send({ id, result: { capabilities: { textDocumentSync: 1 } } });
  if (method === "shutdown") return send({ id, result: null });
  if (method === "exit") process.exit(0);
  if (method === "textDocument/didOpen") { docs.set(params.textDocument.uri, { version: params.textDocument.version, text: params.textDocument.text }); publishAll(); }
  if (method === "textDocument/didChange") { docs.set(params.textDocument.uri, { version: params.textDocument.version, text: params.contentChanges.at(-1).text }); publishAll(); }
  if (method === "textDocument/didClose") docs.delete(params.textDocument.uri);
}

process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const head = buf.indexOf("\r\n\r\n");
    if (head < 0) return;
    const len = Number(/content-length:\s*(\d+)/i.exec(buf.subarray(0, head).toString())[1]);
    if (buf.length < head + 4 + len) return;
    const msg = JSON.parse(buf.subarray(head + 4, head + 4 + len).toString());
    buf = buf.subarray(head + 4 + len);
    handle(msg);
  }
});
process.stdin.on("end", () => process.exit(0));
