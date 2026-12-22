// Uploads: files attached to a message, kept under camp/uploads/, and how much of that is kept.

import { readFileSync } from "node:fs";
import { normalize, resolve } from "node:path";
import { realUnder } from "../utils/paths.js";
import { uploadKeepDays, setUploadKeepDays } from "../services/outposts/settings.service.js";
import { holdUploads, pruneUploads, uploadsUsage } from "../services/outposts/uploads.service.js";
import { CAMP_ROOT } from "../tools/tools.tool.js";
import { attachInPlace, imageType, MAX_UPLOAD_BYTES, saveUploadStream, saveZipFolder, tooBigToUpload, UPLOADS_DIR } from "../services/run/attachments.service.js";
import { fixableOr, refuse, send, MAX_UPLOAD_BODY } from "../utils/http.js";
import { sent, text } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

// A header's value as it was before it was URI-encoded to travel in one. Nothing, if it isn't there or isn't that.
function said(header: string | string[] | undefined): string | undefined {
  if (typeof header !== "string" || !header) return undefined;
  try { return decodeURIComponent(header); } catch { throw refuse(400, "Bad file name"); }
}

export const uploadsRoutes: Route[] = [
  // Uploads: how much is kept, and how much of it nothing uses any more (?days= how old that must be).
  get("/api/uploads/usage", async ({ res, url }) => send(res, 200, { ...await uploadsUsage(Number(url.searchParams.get("days")) || undefined), keepDays: uploadKeepDays() })),

  // Uploaded images, for thumbnails in the feed and the composer. Images only, from camp/uploads/.
  get("/api/upload", ({ res, url }) => {
    // (Where it really is: a symlink in the uploads, from an unpacked folder say, isn't followed out of them.)
    const abs = realUnder(resolve(CAMP_ROOT, normalize(url.searchParams.get("path") ?? "")), resolve(CAMP_ROOT, UPLOADS_DIR));
    const media = abs && imageType(abs);
    if (!abs || !media) throw refuse(404, "No such image");
    res.writeHead(200, { "content-type": media, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" });
    return res.end(readFileSync(abs));
  }, { keyInAddress: true }),

  // The file is the request's body, as it is (application/octet-stream), written to disk as it
  // arrives. Its name, and its batch and its place in a folder if it has them, come in headers,
  // URI-encoded; saveUploadStream cleans them as it does any upload's.
  post("/api/upload", async ({ req, res }) => {
    const name = said(req.headers["x-upload-name"]);
    if (!name) throw refuse(400, "Missing file");
    if (Number(req.headers["content-length"]) > MAX_UPLOAD_BYTES) throw refuse(413, tooBigToUpload().message);
    return send(res, 200, await saveUploadStream(req, { name, batch: said(req.headers["x-upload-batch"]), relPath: said(req.headers["x-upload-path"]) }));
  }, { raw: true, fails: (e) => ((e as { tooBig?: unknown } | null)?.tooBig ? 413 : fixableOr(500)(e)) }),

  // { path }: a file or folder to attach where it is, by its own path on this machine (the desktop
  // app, for a big file or a folder): nothing is copied. Answers what it is, or why it can't be read.
  post("/api/upload/path", { path: text }, ({ res, body }) => send(res, 200, attachInPlace(body.path)), { localOnly: true, fails: fixableOr(500) }),

  // A folder sent as a .zip ({ name, data, batch }): unpacked into the batch, and attached as a folder.
  post("/api/upload/zip", { name: sent, data: sent, batch: sent }, ({ res, body }) => {
    if (typeof body.data !== "string" || typeof body.name !== "string") throw refuse(400, "Missing file");
    return send(res, 200, saveZipFolder({ name: body.name, data: body.data, batch: body.batch as string | undefined }));
  }, { bodyLimit: MAX_UPLOAD_BODY, fails: fixableOr(500) }),

  // { days }: delete uploads nothing uses that are at least that old (a day at the least). For good.
  post("/api/uploads/clear", { days: sent }, async ({ res, body }) => send(res, 200, { ok: true, cleared: await pruneUploads(Number(body.days) || undefined) })),

  // { batches }: files attached in a page to a message not sent yet: still wanted (holdUploads).
  post("/api/uploads/hold", { batches: sent }, ({ res, body }) => send(res, 200, { ok: true, held: holdUploads(Array.isArray(body.batches) ? body.batches.slice(0, 500).map(String) : []) })),

  // { days: 30 | null }: from now on, delete them by themselves at that age; null stops that.
  post("/api/uploads/keep", { days: sent }, ({ res, body }) => {
    const days = body.days === null ? null : Number(body.days);
    if (days !== null && !(Number.isFinite(days) && days >= 1)) throw refuse(400, "Give a number of days (1 or more), or turn it off.");
    setUploadKeepDays(days);
    return send(res, 200, { ok: true, keepDays: uploadKeepDays() });
  }),
];
