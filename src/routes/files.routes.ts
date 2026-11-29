// Files: the explorer (folders, previews, search, diffs, images) and the names offered after an @.

import { CAMP_ROOT } from "../tools/tools.tool.js";
import { w as word } from "../services/crew/words.service.js";
import { searchFiles } from "../services/run/attachments.service.js";
import { CAMP_FILES, campFile, explorerRoot, listFolder, previewFile, imageFile, changedFiles, findFiles, fileDiff } from "../services/projects/explorer.service.js";
import { send } from "../utils/http.js";
import { get, type Handler, type Route } from "./router.js";

// The Files flyout: one folder's contents inside a linked folder (or one of its worktrees), a
// file to preview, or an image's bytes. link: the linked folder; root: a worktree of it; path:
// where, from the top of that folder.
const tree: Handler = async ({ res, url }) => {
  const q = url.searchParams;
  try {
    // link "@camp": a file the camp keeps for you (a crew member's output, a wiki page, an upload). Opened, never listed.
    const own = q.get("link") === CAMP_FILES ? campFile(q.get("path") ?? "", CAMP_ROOT) : null;
    if (own && url.pathname !== "/api/tree/file" && url.pathname !== "/api/tree/raw") return send(res, 400, { error: `The ${word("camp")}'s own files can be opened, not listed.` });
    const root = own?.root ?? await explorerRoot(String(q.get("link") ?? ""), q.get("root") || undefined);
    const path = own?.path ?? q.get("path") ?? "";
    if (url.pathname === "/api/tree") return send(res, 200, { ...listFolder(root, path), ...(path ? {} : { changed: await changedFiles(root) }) });
    if (url.pathname === "/api/tree/file") return send(res, 200, previewFile(root, path));
    if (url.pathname === "/api/tree/find") return send(res, 200, { files: await findFiles(root, q.get("q") ?? "") });
    if (url.pathname === "/api/tree/diff") return send(res, 200, await fileDiff(root, path));
    if (url.pathname === "/api/tree/raw") {
      const { media, bytes } = imageFile(root, path);
      res.writeHead(200, { "content-type": media, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      return res.end(bytes);
    }
  } catch (e: any) { return send(res, 400, { error: e.message }); }
  return send(res, 404, { error: "Not found" });
};

export const filesRoutes: Route[] = [
  get("/api/tree", tree, { match: "prefix" }),
  get("/api/tree", tree),
  get("/api/tree/file", tree),
  get("/api/tree/find", tree),
  get("/api/tree/diff", tree),
  get("/api/tree/raw", tree, { keyInAddress: true }),

  // Project files for @ autocomplete.
  get("/api/files", ({ res, url }) => {
    return send(res, 200, { files: searchFiles(url.searchParams.get("q") ?? "") });
  }),
];
