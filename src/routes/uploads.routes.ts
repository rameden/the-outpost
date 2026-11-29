// Uploads: files attached to a message, kept under camp/uploads/, and how much of that is kept.

import { readFileSync, existsSync } from "node:fs";
import { normalize, resolve, sep } from "node:path";
import { uploadKeepDays, setUploadKeepDays } from "../services/outposts/settings.service.js";
import { pruneUploads, uploadsUsage } from "../services/outposts/uploads.service.js";
import { CAMP_ROOT } from "../tools/tools.tool.js";
import { imageType, saveUpload, saveZipFolder, UPLOADS_DIR } from "../services/run/attachments.service.js";
import { send, MAX_UPLOAD_BODY } from "../utils/http.js";
import { get, post, type Route } from "./router.js";

export const uploadsRoutes: Route[] = [
  // Uploads: how much is kept, and how much of it nothing uses any more (?days= how old that must be).
  get("/api/uploads/usage", ({ res, url }) => send(res, 200, { ...uploadsUsage(Number(url.searchParams.get("days")) || undefined), keepDays: uploadKeepDays() })),

  // Uploaded images, for thumbnails in the feed and the composer. Images only, from camp/uploads/.
  get("/api/upload", ({ res, url }) => {
    const abs = resolve(CAMP_ROOT, normalize(url.searchParams.get("path") ?? ""));
    const media = imageType(abs);
    if (!abs.startsWith(resolve(CAMP_ROOT, UPLOADS_DIR) + sep) || !media || !existsSync(abs)) return send(res, 404, { error: "No such image" });
    res.writeHead(200, { "content-type": media, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" });
    return res.end(readFileSync(abs));
  }, { keyInAddress: true }),

  post("/api/upload", ({ res, body }) => {
    if (typeof body.data !== "string" || typeof body.name !== "string") return send(res, 400, { error: "Missing file" });
    return send(res, 200, saveUpload({ name: body.name, data: body.data, batch: body.batch, relPath: body.relPath }));
  }, { bodyLimit: MAX_UPLOAD_BODY }),

  // A folder sent as a .zip ({ name, data, batch }): unpacked into the batch, and attached as a folder.
  post("/api/upload/zip", ({ res, body }) => {
    if (typeof body.data !== "string" || typeof body.name !== "string") return send(res, 400, { error: "Missing file" });
    try { return send(res, 200, saveZipFolder({ name: body.name, data: body.data, batch: body.batch })); }
    catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
  }, { bodyLimit: MAX_UPLOAD_BODY }),

  // { days }: delete uploads nothing uses that are at least that old (a day at the least). For good.
  post("/api/uploads/clear", ({ res, body }) => send(res, 200, { ok: true, cleared: pruneUploads(Number(body.days) || undefined) })),

  // { days: 30 | null }: from now on, delete them by themselves at that age; null stops that.
  post("/api/uploads/keep", ({ res, body }) => {
    const days = body.days === null ? null : Number(body.days);
    if (days !== null && !(Number.isFinite(days) && days >= 1)) return send(res, 400, { error: "Give a number of days (1 or more), or turn it off." });
    setUploadKeepDays(days);
    return send(res, 200, { ok: true, keepDays: uploadKeepDays() });
  }),
];
