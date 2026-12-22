// Files: the explorer (folders, previews, search, diffs, images) and the names offered after an @.

import { CAMP_ROOT } from "../tools/tools.tool.js";
import { w as word } from "../services/crew/words.service.js";
import { searchFiles } from "../services/run/attachments.service.js";
import { CAMP_FILES, campFile, explorerRoot, listFolder, previewFile, imageFile, changedFiles, findFiles, fileDiff, videoFile, pdfFile, pageAsset, saveFile, explorerFails } from "../services/projects/explorer.service.js";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { byteRange, refuse, send } from "../utils/http.js";
import { get, post, type Route } from "./router.js";
import { ACCESS, fromHere } from "../services/outposts/here.service.js";
import { isTrue, text } from "../utils/body.js";
import { askedFor, askerOf, heldPage, holdPage, pageAddress, PREVIEW_CSP } from "../services/projects/pagepreview.service.js";
import type http from "node:http";

// A file sent a piece at a time, and by the part asked for (a Range header): what lets a video
// player seek (and what Safari needs to play one at all), and how the PDF viewer pages through.
async function sendRanged(req: http.IncomingMessage, res: http.ServerResponse, { media, abs, size }: { media: string; abs: string; size: number }, more: Record<string, string> = {}) {
  const range = byteRange(req.headers.range, size);
  const head = { "content-type": media, "cache-control": "no-store", "x-content-type-options": "nosniff", "accept-ranges": "bytes", ...more };
  if (range === "unsatisfiable") { res.writeHead(416, { ...head, "content-range": `bytes */${size}` }); return res.end(); }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  res.writeHead(range ? 206 : 200, { ...head, "content-length": end - start + 1, ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}) });
  if (!size) return res.end();
  // The reader drops the connection whenever it seeks: that's no failure.
  await pipeline(createReadStream(abs, { start, end }), res).catch(() => {});
}

// The Files flyout: one folder's contents inside a linked folder (or one of its worktrees), a
// file to preview, or an image's bytes. link: the linked folder; root: a worktree of it; path:
// where, from the top of that folder.
// Where a request points: the folder it's about, and the path inside it. link "@camp" is a file
// the camp keeps for you (a crew member's output, a wiki page, an upload): opened, never listed.
async function place(url: URL, opens = false) {
  const q = url.searchParams;
  const own = q.get("link") === CAMP_FILES ? campFile(q.get("path") ?? "", CAMP_ROOT) : null;
  if (own && !opens) throw refuse(400, `The ${word("camp")}'s own files can be opened, not listed.`);
  return { root: own?.root ?? await explorerRoot(String(q.get("link") ?? ""), q.get("root") || undefined), path: own?.path ?? q.get("path") ?? "" };
}

// What git reports as changed, sent with the top folder's listing. When git fails the files are still
// listed, and the page is told so in place of being told nothing has changed.
const marks = (root: string) => changedFiles(root).then((changed) => ({ changed }), (e) => ({ unmarked: String(e?.message ?? e) }));

// What isn't there is a 404, what the explorer couldn't find out a 500, and whatever else it can't
// do with what it was given is the request's fault: a 400 (explorerFails).
export const filesRoutes: Route[] = [
  // An address under /api/tree that isn't one of those below: not found, once the folder it names has been.
  get("/api/tree", async ({ url }) => { await place(url); throw refuse(404, "Not found"); }, { match: "prefix", fails: explorerFails }),
  get("/api/tree", async ({ res, url }) => { const { root, path } = await place(url); return send(res, 200, { ...listFolder(root, path), ...(path ? {} : await marks(root)) }); }, { fails: explorerFails }),
  get("/api/tree/file", async ({ res, url }) => { const { root, path } = await place(url, true); return send(res, 200, previewFile(root, path)); }, { fails: explorerFails }),
  // Your own edit of a file in a linked folder (the camp's own files are read here, not written).
  // A file that changed since the page read it isn't written: 409, with the file as it is now.
  // From the camp's own machine only: another device reads files, and doesn't write them.
  post("/api/tree/file", { text, was: text, over: isTrue }, async ({ req, res, url, body }) => {
    if (!fromHere(req)) throw refuse(403, `A file is edited only on the ${word("camp")}'s own machine. From here you can read it.`);
    const { root, path } = await place(url);
    const done = saveFile(root, path, body.text, body.was, body.over);
    return "saved" in done ? send(res, 200, done.saved) : send(res, 409, { error: "This file changed on disk since you opened it.", now: done.conflict });
  }, { fails: explorerFails }),
  get("/api/tree/find", async ({ res, url }) => { const { root } = await place(url); return send(res, 200, { files: await findFiles(root, url.searchParams.get("q") ?? "") }); }, { fails: explorerFails }),
  get("/api/tree/diff", async ({ res, url }) => { const { root, path } = await place(url); return send(res, 200, await fileDiff(root, path)); }, { fails: explorerFails }),
  get("/api/tree/raw", async ({ res, url }) => {
    const { root, path } = await place(url, true);
    const { media, bytes } = imageFile(root, path);
    res.writeHead(200, { "content-type": media, "cache-control": "no-store", "x-content-type-options": "nosniff" });
    return res.end(bytes);
  }, { keyInAddress: true, fails: explorerFails }),
  // A video, for the viewer's <video>, and a PDF, for the browser's own viewer in a frame.
  get("/api/tree/video", async ({ req, res, url }) => { const { root, path } = await place(url, true); await sendRanged(req, res, videoFile(root, path)); }, { keyInAddress: true, fails: explorerFails }),
  get("/api/tree/pdf", async ({ req, res, url }) => { const { root, path } = await place(url, true); await sendRanged(req, res, pdfFile(root, path)); }, { keyInAddress: true, fails: explorerFails }),
  // An HTML file shown as a page (pagepreview.service.ts): its text held under a name, then the
  // viewer's frame loading it, and what it links to beside it, by that name: sandboxed, with no key.
  post("/api/preview", { text }, async ({ req, res, url, body }) => {
    const { root, path } = await place(url, true);
    const { path: rel } = pageAsset(root, path);
    const asker = askerOf(req.socket.remoteAddress, req.headers, ACCESS.proxied);
    if (!asker) throw refuse(400, "No preview here: the proxy this page came through doesn't say who is asking, so a preview couldn't be kept to you. Have it send X-Forwarded-For, or open the file on the outpost's own machine.");
    return send(res, 200, { page: pageAddress(holdPage({ text: body.text, root, path: rel }, asker), rel) });
  }, { fails: explorerFails }),
  get("/api/preview/", async ({ req, res, url }) => {
    const asked = askedFor(url.pathname);
    const asker = askerOf(req.socket.remoteAddress, req.headers, ACCESS.proxied);
    const page = asked && asker && heldPage(asked.id, asker);
    if (!asked || !page) throw refuse(404, "That preview has gone: open the file again.");
    const head = { "content-security-policy": PREVIEW_CSP, "referrer-policy": "no-referrer" };
    if (asked.path === page.path) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...head });
      return res.end(page.text);
    }
    let file;
    try { file = pageAsset(page.root, asked.path); } catch { throw refuse(404, "Not found"); }
    await sendRanged(req, res, file, head);
  }, { public: true, match: "prefix" }),

  // Project files for @ autocomplete.
  get("/api/files", ({ res, url }) => {
    return send(res, 200, { files: searchFiles(url.searchParams.get("q") ?? "") });
  }),
];
