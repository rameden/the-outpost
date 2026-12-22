// Sending a file of yours to the camp, for a message or a ticket's brief. Files that go together
// (one message, one kickoff) share a batch: the first upload starts it, the rest name it.

import { api, ApiError, SLOW_API_TIMEOUT_MS, TOKEN, turnedDown } from "./api.service.ts";
import { pathOf } from "./desktop.service.ts";
import type { InPlace, Uploaded, UploadedZip } from "../types/camp.ts";

export const MAX_FILE = 1024 * 1024 * 1024; // the camp's own cap (attachments.service.ts, MAX_UPLOAD_BYTES)
export const MAX_ZIP = 100 * 1024 * 1024;   // a zip is read whole to be unpacked
// In the desktop app, a file bigger than this isn't copied: it's attached where it is.
export const IN_PLACE_OVER = 25 * 1024 * 1024;
const TOO_BIG = "is over 1 GB, which is the most the page can send. Mention it by its path with @, or drop it on the desktop app, which reads it where it is.";

export function toBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

// The file is the request's body, as it is: the browser reads it from disk as it sends, so it's
// never held whole here, and the camp writes it as it arrives. Its name, batch and place in a
// folder travel in headers. Given as long to answer as any slow call, and longer the bigger it is.
export async function uploadFile(file: File, batch?: string, relPath?: string): Promise<Uploaded> {
  if (file.size > MAX_FILE) throw new Error(`${file.name} ${TOO_BIG}`);
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, Math.max(SLOW_API_TIMEOUT_MS, file.size / 250)); // no slower than 250 KB a second
  const sent = TOKEN;
  try {
    const r = await fetch("/api/upload", {
      method: "POST",
      headers: {
        "x-camp-token": sent, "content-type": "application/octet-stream", "x-upload-name": encodeURIComponent(file.name),
        ...(batch ? { "x-upload-batch": encodeURIComponent(batch) } : {}), ...(relPath ? { "x-upload-path": encodeURIComponent(relPath) } : {}),
      },
      body: file,
      signal: ctl.signal,
    });
    const j = await r.json().catch(() => null);
    if (r.status === 401) turnedDown(sent);
    if (!r.ok) throw new ApiError(j?.error || r.statusText, r.status);
    if (!j) throw new ApiError("That answer was cut off on the way. Try again.", r.status);
    return j as Uploaded;
  } catch (e) {
    if (timedOut) throw new Error(`${file.name} took too long to send. Try again, or attach it another way.`);
    throw e;
  } finally { clearTimeout(timer); }
}

// A file or folder attached where it is, by its own path: nothing is sent but the path, and the
// camp answers what it found there (or why it can't read it). Only the desktop app knows a path.
export const attachInPlace = (path: string) => api<InPlace>("/api/upload/path", { path });
// The path to attach a picked or dropped file by, if it should go that way: a big one, in the desktop app.
export const inPlacePath = (file: File) => (file.size > IN_PLACE_OVER ? pathOf(file) : "");
// A folder picked with Folder…: where it is, from the path of one of its files.
export function folderPath(file: File): string {
  const path = pathOf(file);
  const rel = file.webkitRelativePath;
  if (!path || !rel || !path.endsWith(`/${rel}`)) return "";
  return path.slice(0, path.length - rel.length) + rel.split("/")[0];
}

// The folders among what was dropped, in the desktop app: each goes in where it is. (A browser
// can't say where a dropped folder is: there, Folder… or a .zip.)
export function droppedFolders(data: DataTransfer): { name: string; path: string }[] {
  return [...(data.items ?? [])].flatMap((item) => {
    if (item.kind !== "file" || !item.webkitGetAsEntry?.()?.isDirectory) return [];
    const file = item.getAsFile();
    const path = file ? pathOf(file) : "";
    return file && path ? [{ name: file.name, path }] : [];
  });
}

// A folder sent as a .zip: the camp unpacks it into the batch and it's attached as that folder.
export const isZip = (file: File) => /\.zip$/i.test(file.name);
export async function uploadZip(file: File, batch?: string): Promise<UploadedZip> {
  if (file.size > MAX_ZIP) throw new Error(`${file.name} is over 100 MB`);
  return api<UploadedZip>("/api/upload/zip", { name: file.name, data: await toBase64(file), batch });
}

// A link someone pasted or typed, as an attachment (https:// is assumed). Null if it isn't one.
export function linkAttachment(raw: string): { kind: "url"; url: string; name: string } | null {
  let url = raw.trim();
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  try { if (!new URL(url).hostname.includes(".")) return null; } catch { return null; }
  return { kind: "url", url, name: url.replace(/^https?:\/\//i, "").slice(0, 70) };
}
