// Files: the explorer (folders, previews, search, diffs, images) and the names offered after an @.

import { CAMP_ROOT } from "../tools/tools.tool.js";
import { w as word } from "../services/crew/words.service.js";
import { searchFiles } from "../services/run/attachments.service.js";
import { CAMP_FILES, campFile, explorerRoot, listFolder, previewFile, imageFile, changedFiles, findFiles, fileDiff } from "../services/projects/explorer.service.js";
import { refuse, send } from "../utils/http.js";
import { get, type Route } from "./router.js";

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
  get("/api/tree/find", async ({ res, url }) => { const { root } = await place(url); return send(res, 200, { files: await findFiles(root, url.searchParams.get("q") ?? "") }); }, { fails: 400 }),
  get("/api/tree/diff", async ({ res, url }) => { const { root, path } = await place(url); return send(res, 200, await fileDiff(root, path)); }, { fails: 400 }),
  get("/api/tree/raw", async ({ res, url }) => {
    const { root, path } = await place(url, true);
    const { media, bytes } = imageFile(root, path);
    res.writeHead(200, { "content-type": media, "cache-control": "no-store", "x-content-type-options": "nosniff" });
    return res.end(bytes);
  }, { keyInAddress: true, fails: 400 }),

  // Project files for @ autocomplete.
  get("/api/files", ({ res, url }) => {
    return send(res, 200, { files: searchFiles(url.searchParams.get("q") ?? "") });
  }),
];
