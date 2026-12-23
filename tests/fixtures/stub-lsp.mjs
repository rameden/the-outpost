// A stand-in language server for code/lsp.service.ts's tests: speaks the protocol over stdio and
// finds "errors" by rule, so no real one has to be installed.
// - A line with ERR(message) is an error there; WARN(message) a warning.
// - A line that imports "./x" is an error if x (open, or else on disk) has a line with BREAK(message).
// - A line with READ(path) is an error that says what the server could read there: "read <path>: <its
//   first line, or the names in it>", or "couldn't read <path>".
// After any change it publishes every open file, after STUB_LSP_DELAY_MS (default 10); a file that
// imports another, STUB_LSP_IMPORTER_DELAY_MS later than that (default 0), as a slow project-wide
// check would. It appends
// "start <pid>" to STUB_LSP_LOG, if set, when it starts, and "init <initializationOptions>".
// With STUB_LSP_ASK_CONFIG=<section> it asks for that section's settings once initialized, and logs
// "config <answer>".
// STUB_LSP_DIE=start: it says why on stderr and exits before it answers; =open: once a file is
// opened (it had come up by then).
// Navigation, by rule (so it differs from finding names): references to a word are the word, in
// every .ts/.js/.py file under the root, and in a file that imports it `as` another name, that name;
// its definition is the first line that declares it (function/class/const/let/type/interface/def);
// hover says "(stub) <word>: <its declaring line>". STUB_LSP_NO_NAV=1 leaves all three out.
import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const delay = Number(process.env.STUB_LSP_DELAY_MS ?? 10);
const importerDelay = Number(process.env.STUB_LSP_IMPORTER_DELAY_MS ?? 0);
if (process.env.STUB_LSP_LOG) appendFileSync(process.env.STUB_LSP_LOG, `start ${process.pid}\n`);
const die = () => { process.stderr.write("stub: loading\nFATAL ERROR: the stub ran out of memory\n    at stub (stub.mjs:1:1)\n"); process.exit(134); };
if (process.env.STUB_LSP_DIE === "start") die();
const docs = new Map(); // uri → { version, text }
let buf = Buffer.alloc(0);
let root = "";
const log = (line) => { if (process.env.STUB_LSP_LOG) appendFileSync(process.env.STUB_LSP_LOG, line + "\n"); };

const files = () => {
  const out = [];
  const walk = (dir) => {
    for (const n of readdirSync(dir)) {
      if (n === "node_modules" || n.startsWith(".")) continue;
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|js|py)$/.test(n)) out.push(p);
    }
  };
  if (root) walk(root);
  return out.sort();
};
const linesOf = (abs) => textOf(pathToFileURL(abs).href).split("\n");
const wordAt = (uri, pos) => {
  const line = textOf(uri).split("\n")[pos.line] ?? "";
  let a = pos.character, b = pos.character;
  while (a > 0 && /\w/.test(line[a - 1])) a--;
  while (b < line.length && /\w/.test(line[b])) b++;
  return line.slice(a, b);
};
const range = (line, character, len) => ({ start: { line, character }, end: { line, character: character + len } });
const DECL = (w) => new RegExp(`\\b(?:function|class|const|let|type|interface|def)\\s+${w}\\b`);
function declOf(word) {
  for (const f of files()) {
    const lines = linesOf(f);
    for (let i = 0; i < lines.length; i++) {
      const m = DECL(word).exec(lines[i]);
      if (m) return { uri: pathToFileURL(f).href, line: i, character: lines[i].indexOf(word, m.index), text: lines[i].trim() };
    }
  }
  return null;
}
function referencesOf(word, includeDeclaration) {
  const out = [];
  const decl = declOf(word);
  for (const f of files()) {
    const lines = linesOf(f);
    const names = [word];
    for (const l of lines) { const m = new RegExp(`\\b${word}\\s+as\\s+(\\w+)`).exec(l); if (m) names.push(m[1]); }
    lines.forEach((l, i) => {
      for (const n of names) {
        for (const m of l.matchAll(new RegExp(`\\b${n}\\b`, "g"))) {
          const uri = pathToFileURL(f).href;
          if (!includeDeclaration && decl && decl.uri === uri && decl.line === i && decl.character === m.index) continue;
          out.push({ uri, range: range(i, m.index, n.length) });
        }
      }
    });
  }
  return out;
}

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
    for (const [, path] of line.matchAll(/\bREAD\(([^)]*)\)/g)) {
      let message = `couldn't read ${path}`;
      try { message = `read ${path}: ${statSync(path).isDirectory() ? readdirSync(path).join(" ") || "(nothing)" : readFileSync(path, "utf8").split("\n")[0] || "(nothing)"}`; } catch { /* as it says */ }
      out.push({ range: { start: { line: i, character: 0 }, end: { line: i, character: line.length } }, severity: 1, message, code: 3000 });
    }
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
let timer, later;
const importsOne = (uri) => /from\s+["']\.{1,2}\//.test(textOf(uri));
const publish = (uri, d) => send({ method: "textDocument/publishDiagnostics", params: { uri, version: d.version, diagnostics: diagnose(uri) } });
const publishAll = () => {
  clearTimeout(timer);
  clearTimeout(later);
  timer = setTimeout(() => {
    for (const [uri, d] of docs) if (!importerDelay || !importsOne(uri)) publish(uri, d);
    if (importerDelay) later = setTimeout(() => { for (const [uri, d] of docs) if (importsOne(uri)) publish(uri, d); }, importerDelay);
  }, delay);
};

function handle(msg) {
  const { method, params, id } = msg;
  if (method === undefined && id === "cfg") return log(`config ${JSON.stringify(msg.result)}`);
  if (method === "initialize") {
    root = params.rootUri ? fileURLToPath(params.rootUri) : "";
    log(`init ${JSON.stringify(params.initializationOptions ?? null)}`);
    const nav = process.env.STUB_LSP_NO_NAV ? {} : { definitionProvider: true, referencesProvider: true, hoverProvider: true };
    return send({ id, result: { capabilities: { textDocumentSync: 1, ...nav } } });
  }
  if (method === "initialized" && process.env.STUB_LSP_ASK_CONFIG) return send({ id: "cfg", method: "workspace/configuration", params: { items: [{ section: process.env.STUB_LSP_ASK_CONFIG }] } });
  if (method === "textDocument/references") return send({ id, result: referencesOf(wordAt(params.textDocument.uri, params.position), params.context?.includeDeclaration) });
  if (method === "textDocument/definition") {
    const d = declOf(wordAt(params.textDocument.uri, params.position));
    return send({ id, result: d ? [{ uri: d.uri, range: range(d.line, d.character, 1) }] : [] });
  }
  if (method === "textDocument/hover") {
    const w = wordAt(params.textDocument.uri, params.position);
    const d = declOf(w);
    return send({ id, result: d ? { contents: { kind: "markdown", value: "```typescript\n(stub) " + w + ": " + d.text + "\n```" } } : null });
  }
  if (method === "shutdown") return send({ id, result: null });
  if (method === "exit") process.exit(0);
  if (method === "textDocument/didOpen" && process.env.STUB_LSP_DIE === "open") die();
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
process.stdin.on("end", () => {
  if (!process.env.STUB_LSP_KEEP_ON_END) process.exit(0);
  setInterval(() => {}, 1000); // one that doesn't end with its stdin
});
