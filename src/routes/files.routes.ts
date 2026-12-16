// Files: the explorer (folders, previews, search, diffs, images) and the names offered after an @.

import { CAMP_ROOT } from "../tools/tools.tool.js";
import { w as word } from "../services/crew/words.service.js";
import { searchFiles } from "../services/run/attachments.service.js";
import { CAMP_FILES, campFile, explorerRoot, listFolder, previewFile, imageFile, changedFiles, findFiles, fileDiff, videoFile, saveFile } from "../services/projects/explorer.service.js";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { byteRange, refuse, send } from "../utils/http.js";
import { get, post, type Route } from "./router.js";
import { fromHere } from "../services/outposts/here.service.js";
import { isTrue, text } from "../utils/body.js";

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

// Whatever the explorer can't do with what it was given is the request's fault: a 400.
export const filesRoutes: Route[] = [
  // An address under /api/tree that isn't one of those below: not found, once the folder it names has been.
  get("/api/tree", async ({ url }) => { await place(url); throw refuse(404, "Not found"); }, { match: "prefix", fails: 400 }),
  get("/api/tree", async ({ res, url }) => { const { root, path } = await place(url); return send(res, 200, { ...listFolder(root, path), ...(path ? {} : { changed: await changedFiles(root) }) }); }, { fails: 400 }),
  get("/api/tree/file", async ({ res, url }) => { const { root, path } = await place(url, true); return send(res, 200, previewFile(root, path)); }, { fails: 400 }),
  // Your own edit of a file in a linked folder (the camp's own files are read here, not written).
  // A file that changed since the page read it isn't written: 409, with the file as it is now.
  // From the camp's own machine only: another device reads files, and doesn't write them.
  post("/api/tree/file", { text, was: text, over: isTrue }, async ({ req, res, url, body }) => {
    if (!fromHere(req)) throw refuse(403, `A file is edited only on the ${word("camp")}'s own machine. From here you can read it.`);
    const { root, path } = await place(url);
    const done = saveFile(root, path, body.text, body.was, body.over);
    return "saved" in done ? send(res, 200, done.saved) : send(res, 409, { error: "This file changed on disk since you opened it.", now: done.conflict });
  }, { fails: 400 }),
  get("/api/tree/find", async ({ res, url }) => { const { root } = await place(url); return send(res, 200, { files: await findFiles(root, url.searchParams.get("q") ?? "") }); }, { fails: 400 }),
  get("/api/tree/diff", async ({ res, url }) => { const { root, path } = await place(url); return send(res, 200, await fileDiff(root, path)); }, { fails: 400 }),
  get("/api/tree/raw", async ({ res, url }) => {
    const { root, path } = await place(url, true);
    const { media, bytes } = imageFile(root, path);
    res.writeHead(200, { "content-type": media, "cache-control": "no-store", "x-content-type-options": "nosniff" });
    return res.end(bytes);
  }, { keyInAddress: true, fails: 400 }),
  // A video, for the viewer's <video>: sent a piece at a time, and by the part asked for (a Range
  // header), which is what lets the player seek and what Safari needs to play it at all.
  get("/api/tree/video", async ({ req, res, url }) => {
    const { root, path } = await place(url, true);
    const { media, abs, size } = videoFile(root, path);
    const range = byteRange(req.headers.range, size);
    const head = { "content-type": media, "cache-control": "no-store", "x-content-type-options": "nosniff", "accept-ranges": "bytes" };
    if (range === "unsatisfiable") { res.writeHead(416, { ...head, "content-range": `bytes */${size}` }); return res.end(); }
    const { start, end } = range ?? { start: 0, end: size - 1 };
    res.writeHead(range ? 206 : 200, { ...head, "content-length": end - start + 1, ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}) });
    if (!size) return res.end();
    // The player drops the connection whenever it seeks: that's no failure.
    await pipeline(createReadStream(abs, { start, end }), res).catch(() => {});
  }, { keyInAddress: true, fails: 400 }),

  // Project files for @ autocomplete.
  get("/api/files", ({ res, url }) => {
    return send(res, 200, { files: searchFiles(url.searchParams.get("q") ?? "") });
  }),
];
