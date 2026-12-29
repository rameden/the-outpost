// Attachments: files, folders, images, PDFs, and URLs you hand the camp with a request.
// Uploads are stored in camp/uploads/<batch>/. Project files can be referenced in place with @path.
// Images and PDFs go to the model as real image/document blocks (it can see them); everything
// else is listed by path so the crew can open it with read_file or view_file.

import { accessSync, constants, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { campPath, CAMP_ROOT, displayPath, type Tool } from "../../tools/tools.tool.js";
import { CREW, findCrew } from "../crew/crew.service.js";
import { inside, linkRoot, loadLinks, realTarget, type Link } from "../projects/links.service.js";
import { privateHome } from "./sandbox.service.js";
import { inRun } from "./context.service.js";
import { notesHeldFrom, trustedIn, webAccessOf } from "./webaccess.service.js";
import { secretPath } from "../../utils/secretnames.js";
import { otherCampOf } from "../outposts/camps.service.js";
import { readArchive, type ArchiveLimits } from "../../utils/zip.js";
import { fixable } from "../../utils/errors.js";
import { figmaLines } from "../../utils/figmalinks.js";
import { linearLines } from "../../utils/linearlinks.js";
import { slackLines, type SlackReaders } from "../../shared/slacklinks.js";
import { slackGiven } from "../integrations/mcp.service.js";
import { campDir } from "../../config/paths.js";
import { MAX_INLINE_CHARS } from "./compaction.service.js";

export const UPLOADS_DIR = campDir("uploads");
export type Attachment = { kind: "file" | "folder" | "url"; name: string; path?: string; url?: string };
export type RequestContent = string | Anthropic.ContentBlockParam[];

const IMAGE_TYPES: Record<string, "image/png" | "image/jpeg" | "image/gif" | "image/webp"> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
};
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;   // the API's per-image limit
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_VISUAL_BLOCKS = 8;               // images + PDFs shown inline per request
const SKIP_DIRS = new Set(["node_modules", ".git", "sessions"]);

export function imageType(path: string) {
  return IMAGE_TYPES[extname(path).toLowerCase()];
}
const isPdf = (path: string) => extname(path).toLowerCase() === ".pdf";

function kb(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ---------- Uploads ----------
function cleanSegment(s: string) {
  return s.replace(/[^\w.\- ()]/g, "_").replace(/^\.+/, "").slice(0, 120);
}

export function newBatch() {
  return `${new Date().toISOString().slice(0, 10)}-${randomBytes(3).toString("hex")}`;
}

// Where an upload goes: its batch's folder, under a name made of cleaned segments. relPath keeps
// a folder's structure (from the browser's folder picker).
function uploadPlace(u: { name: string; batch?: string; relPath?: string }) {
  const batch = u.batch && /^[\w-]{6,40}$/.test(u.batch) ? u.batch : newBatch();
  const segments = String(u.relPath || u.name).split(/[\\/]+/).map(cleanSegment).filter(Boolean);
  if (segments.length === 0) throw fixable("Bad file name");
  const path = join(UPLOADS_DIR, batch, ...segments);
  mkdirSync(dirname(path), { recursive: true });
  return { path, name: segments[segments.length - 1], batch };
}

// Save one uploaded file, sent whole (a ticket's text, a screenshot the camp took).
export function saveUpload(u: { name: string; data: string; batch?: string; relPath?: string }) {
  const { path, name, batch } = uploadPlace(u);
  const bytes = Buffer.from(u.data, "base64");
  writeFileSync(path, bytes);
  return { path, name, size: bytes.length, batch, image: !!imageType(path) };
}

// Save one uploaded file as it arrives (the page's uploads: the request's body is the file), so
// it's never held whole in memory. It's written beside its place and moved there once it's all
// in: a file over the limit, or cut off half-way, leaves nothing behind.
export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;
export const tooBigToUpload = (limit = MAX_UPLOAD_BYTES) =>
  Object.assign(fixable(`That file is over ${kb(limit)}, which is the most the page can send. Mention it by its path with @ (if it's in the outpost's folder or a linked one), or drop it on the desktop app, which reads it where it is.`), { tooBig: true });
export async function saveUploadStream(body: AsyncIterable<Buffer>, u: { name: string; batch?: string; relPath?: string }, limit = MAX_UPLOAD_BYTES): Promise<ReturnType<typeof saveUpload>> {
  const { path, name, batch } = uploadPlace(u);
  const part = `${path}.${randomBytes(4).toString("hex")}.part`;
  const out = createWriteStream(part);
  const failed = new Promise<never>((_, no) => out.once("error", no));
  failed.catch(() => {}); // heard below, or not at all
  let size = 0;
  try {
    for await (const chunk of body) {
      size += chunk.length;
      if (size > limit) throw tooBigToUpload(limit);
      if (!out.write(chunk)) await Promise.race([once(out, "drain"), failed]);
    }
    await Promise.race([new Promise<void>((ok) => out.end(ok)), failed]);
    renameSync(part, path);
  } catch (e) {
    out.destroy();
    rmSync(part, { force: true });
    throw e;
  }
  return { path, name, size, batch, image: !!imageType(path) };
}

// ---------- Files where they are ----------
// A file or folder outside the outpost's folder and its linked ones, attached by its own path
// (the desktop app does this for a big file or a folder: nothing is copied). The camp has to be
// able to read it, and it can't be a secret or one of your credential folders. What comes back is
// where it really is (symlinks followed): the run it's sent with may read exactly that, a folder's
// files included, and nothing beside it (tools.tool.ts, campPath).
export function outsideFile(path: string): { path: string; name: string; kind: "file" | "folder"; size?: number } {
  if (!isAbsolute(path)) throw fixable("That isn't a full path.");
  let real: string;
  try { real = realpathSync.native(resolve(path)); } catch { throw fixable(`${path} isn't there.`); }
  if (secretPath(real) || privateHome().some((p) => real === p || real.startsWith(p + sep))) throw fixable(`${path} looks like a secret (keys, .env, credentials), so it isn't attached.`);
  if (otherCampOf(real)) throw fixable(`${path} is another outpost's own records (its keys, settings and conversations), so it isn't attached.`);
  // The outpost's own folder and the linked ones keep their own rules (campPath): what those turn
  // down isn't let in this way.
  if ([CAMP_ROOT, ...loadLinks().map(linkRoot)].some((root) => inside(real, realTarget(root)))) throw fixable(`${path} is off limits.`);
  const stat = statSync(real);
  if (!stat.isFile() && !stat.isDirectory()) throw fixable(`${path} isn't a file or a folder.`);
  try { accessSync(real, stat.isDirectory() ? constants.R_OK | constants.X_OK : constants.R_OK); } catch { throw fixable(`${path} can't be read from here.`); }
  return { path: real, name: basename(real), kind: stat.isDirectory() ? "folder" : "file", ...(stat.isFile() ? { size: stat.size } : {}) };
}

// A path to attach where it is: one inside the outpost's folder or a linked one goes by the name
// the crew knows it by, under those rules; any other is an outside file.
export function attachInPlace(path: string): ReturnType<typeof outsideFile> {
  if (!isAbsolute(path)) throw fixable("That isn't a full path.");
  let abs: string | undefined;
  try { abs = campPath(path, "read"); } catch { /* outside, or off limits there */ }
  if (abs === undefined || !existsSync(abs)) return outsideFile(path);
  const stat = statSync(abs);
  return { path: displayPath(abs), name: basename(abs), kind: stat.isDirectory() ? "folder" : "file", ...(stat.isFile() ? { size: stat.size } : {}) };
}

// The outside files among what a request has attached: what its run may read (context.service.ts).
export const outsidePaths = (attached: Attachment[] = []) => attached.flatMap((a) => (a.path && isAbsolute(a.path) ? [a.path] : []));

// A folder sent as a .zip: unpacked into the message's upload folder, as if picked with Folder….
// The archive is read entry by entry (zip.ts), never by an unzip program, and every path is
// rebuilt here from cleaned segments, so nothing in it can climb out of the folder or plant a link.
// Folder… sends a request per file, so it stops at 200; a zip comes in one request and is
// unpacked here, so it can hold a whole site or design system. (A big folder reaches the crew as
// an overview, not a list of every file: see describeFolder.) Entries count the zip's folders and
// macOS's __MACOSX copies too, which can double it.
export const MAX_ZIP_FILES = 5000;
const ZIP_LIMITS: ArchiveLimits = {
  archive: 100 * 1024 * 1024, entries: 20_000, file: 100 * 1024 * 1024, total: 400 * 1024 * 1024,
  what: "a folder", notOne: "That isn't a .zip file.",
};
const SKIP_IN_ZIP = /(^|\/)(node_modules|\.git)(\/|$)/;

export function saveZipFolder(u: { name: string; data: string; batch?: string }) {
  const entries = readArchive(Buffer.from(u.data, "base64"), ZIP_LIMITS)
    .filter((e) => !SKIP_IN_ZIP.test(e.path.replace(/\\/g, "/")))
    .map((e) => ({ segments: e.path.split(/[\\/]+/).map(cleanSegment).filter(Boolean), data: e.data }))
    .filter((e) => e.segments.length);
  if (!entries.length) throw fixable("That zip has no files in it.");
  if (entries.length > MAX_ZIP_FILES) throw fixable(`That zip has ${entries.length} files. Attach one with up to ${MAX_ZIP_FILES}.`);
  // Zipping a folder puts everything under that folder's name: then that's the folder. Otherwise
  // the files sit loose in the zip, and the folder is named after the zip.
  const tops = new Set(entries.map((e) => e.segments[0]));
  const wrapped = tops.size === 1 && entries.every((e) => e.segments.length > 1);
  const root = wrapped ? [...tops][0] : cleanSegment(u.name.replace(/\.zip$/i, "")) || "folder";
  const batch = u.batch && /^[\w-]{6,40}$/.test(u.batch) ? u.batch : newBatch();
  const dir = join(UPLOADS_DIR, batch, root);
  let count = 0;
  for (const e of entries) {
    const path = join(dir, ...(wrapped ? e.segments.slice(1) : e.segments));
    try { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, e.data); count++; }
    catch { /* a name that's both a file and a folder in the zip: the first one wins */ }
  }
  return { path: dir, name: root, count, batch };
}

// ---------- Finding project files (for @ autocomplete) ----------
// What's in the outpost's folder that @ may suggest: a walk, with a path check for each entry, that
// holds the server up while it runs. The page asks at every pause in typing, so the list is kept for
// ten seconds (as filelist.service.ts keeps a folder's) and a lookup only searches it: a file made,
// renamed or deleted since is known by then, and a linked folder added or removed makes the list
// anew at once. Only a lookup from outside a run is kept (the page's, Velocity's): inside one the
// check goes by that run's own folders and notes, so it's walked each time. Uploads aren't walked:
// @ is for the project's files, a message's uploads go with it as attachments, and one attached
// folder could fill the 6,000 entries the walk stops at before the project's own were reached.
const KEEP_WALK_MS = 10_000;
type Walked = { rel: string; folder: boolean };
let keptWalk: { at: number; links: string; entries: Walked[] } | undefined;
export const walked = { walks: 0 }; // how many times the folder was walked (for tests)
function projectFiles(links: Link[]): Walked[] {
  const key = links.map((l) => `${l.name}\0${l.path}`).join("\n");
  const keep = !inRun() && !notesHeldFrom();
  const age = keptWalk ? Date.now() - keptWalk.at : -1;
  if (keep && keptWalk?.links === key && age >= 0 && age < KEEP_WALK_MS) return keptWalk.entries;
  walked.walks++;
  const entries: Walked[] = [];
  let seen = 0;
  const walk = (dir: string) => {
    if (seen > 6000) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (++seen > 6000) return;
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      const abs = join(dir, entry.name);
      const rel = relative(CAMP_ROOT, abs).split(sep).join("/");
      if (rel === UPLOADS_DIR) continue;
      try { campPath(rel, "read"); } catch { continue; } // secrets and private memory stay hidden
      entries.push({ rel, folder: entry.isDirectory() });
      if (entry.isDirectory()) walk(abs);
    }
  };
  walk(CAMP_ROOT);
  if (keep) keptWalk = { at: Date.now(), links: key, entries };
  return entries;
}

export function searchFiles(query: string, limit = 20): string[] {
  const q = query.toLowerCase();
  const links = loadLinks();
  const hits: { path: string; score: number }[] = [];
  for (const { rel, folder } of projectFiles(links)) {
    if (q && !rel.toLowerCase().includes(q)) continue;
    hits.push(folder ? { path: rel + "/", score: score(rel, q) + 1 } : { path: rel, score: score(rel, q) });
  }
  // Linked folders show up as links/<name>/ (type @links/ to see them all).
  for (const l of links) {
    const p = `links/${l.name}/`;
    if (!q || p.includes(q) || l.name.includes(q)) hits.push({ path: p, score: q && l.name.startsWith(q.replace(/^links\//, "")) ? -1 : 0 });
  }
  return hits.sort((a, b) => a.score - b.score || a.path.length - b.path.length).slice(0, limit).map((h) => h.path);
}

function score(rel: string, q: string) {
  const base = rel.split("/").pop()!.toLowerCase();
  if (!q) return rel.split("/").length;
  return base.startsWith(q) ? 0 : base.includes(q) ? 1 : 2;
}

// @path references in a message: anything after @ that looks like a path and exists in the project.
export function findFileRefs(text: string): Attachment[] {
  const out: Attachment[] = [];
  for (const m of text.matchAll(/(?:^|\s)@([\w][\w./-]*[\w/])(?=$|[\s,;:!?)])/g)) {
    const ref = m[1];
    if (!/[./]/.test(ref)) continue; // @scout is a crew mention, not a file
    try {
      const abs = campPath(ref, "read");
      if (!existsSync(abs)) continue;
      const kind = statSync(abs).isDirectory() ? "folder" : "file";
      out.push({ kind, name: ref.replace(/\/$/, "").split("/").pop()!, path: displayPath(abs) });
    } catch { /* not readable: leave it as plain text */ }
  }
  return out;
}

// ---------- Building the request ----------
// What an agent sees for an attached folder. Small folders are listed file by file; big ones
// (a linked repo with hundreds of files) get an overview, so the prompt stays small and the agent
// explores with list_dir, glob, and grep.
const LIST_ALL_UP_TO = 40;
function describeFolder(root: string): string {
  const shown = displayPath(root);
  const files: string[] = [];
  let total = 0;
  const stack = [root];
  while (stack.length && total < 50_000) {
    const dir = stack.pop()!;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.name.startsWith(".") || SKIP_DIRS.has(e.name) || e.name === "dist" || e.name === "build") continue;
      const abs = join(dir, e.name);
      if (e.isDirectory()) stack.push(abs);
      else if (e.isFile()) {
        total++;
        if (files.length <= LIST_ALL_UP_TO) files.push(`${displayPath(abs)} (${kb(statSync(abs).size)})`);
      }
    }
  }
  if (total <= LIST_ALL_UP_TO) {
    return `- Folder: ${shown} (${total} file${total === 1 ? "" : "s"})\n${files.sort().map((f) => `    - ${f}`).join("\n")}`;
  }
  // Overview: top-level entries, with a file count for each subfolder.
  const top: string[] = [];
  for (const e of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
    if (top.length >= 40) { top.push("…"); break; }
    if (e.isDirectory()) {
      let n = 0;
      const s = [join(root, e.name)];
      while (s.length && n < 50_000) {
        const d = s.pop()!;
        try {
          for (const x of readdirSync(d, { withFileTypes: true })) {
            if (x.name.startsWith(".") || SKIP_DIRS.has(x.name)) continue;
            if (x.isDirectory()) s.push(join(d, x.name)); else if (x.isFile()) n++;
          }
        } catch { /* unreadable folder */ }
      }
      top.push(`${e.name}/ (${n} files)`);
    } else if (e.isFile()) top.push(e.name);
  }
  return (
    `- Folder: ${shown} (${total}${total >= 50_000 ? "+" : ""} files; too many to list, so here's the top level)\n` +
    top.map((t) => `    - ${t}`).join("\n") +
    `\n    Explore it with list_dir("${shown}"), glob("${shown}/**/*.ext"), and grep(pattern, path: "${shown}").`
  );
}

// Who a message is for, as far as it's known when its request is built: the crew member it names
// (@scout …), when it names one, and the project it's filed under.
export type RequestFor = { agent?: string; project?: string };
// Who reads a Slack link typed in a message: Slack's server, when the project uses it and the
// crew member the message names is given it; with nobody named (the lead's, a chat's), the ones
// who are, by name. Null when that's nobody: then the link is said nothing about.
function slackReaders(to: RequestFor): SlackReaders | null {
  const given = slackGiven(webAccessOf(to.project), trustedIn(to.project));
  if (!given?.agents.length) return null;
  if (to.agent && to.agent !== "quartermaster") return given.agents.includes(to.agent) ? { server: given.server } : null;
  const names = given.agents.flatMap((id) => findCrew(id)?.name ?? []);
  return names.length ? { server: given.server, who: `the ${names.join(" or the ")}` } : null;
}

// Turn text + attachments into what the agent receives: visual blocks first, then the text with
// an attachment list it can act on. Returns the content and a tidy summary for the feed.
export function buildRequest(text: string, attachments: Attachment[] = [], inlineCap = MAX_INLINE_CHARS, to: RequestFor = {}): { content: RequestContent; attached: Attachment[] } {
  const slack = slackReaders(to);
  const all = [...attachments, ...findFileRefs(text)];
  const unique = all.filter((a, i) => all.findIndex((b) => (b.path ?? b.url) === (a.path ?? a.url)) === i);
  const blocks: Anthropic.ContentBlockParam[] = [];
  const lines: string[] = [];
  const attached: Attachment[] = [];
  // Shown inline only while they fit one request together (inlineCap, in base64: the most any
  // provider here takes, and the run trims to its own provider's before each request); the first always is.
  let inline = 0;
  const fits = (size: number) => !blocks.length || inline + Math.ceil(size / 3) * 4 <= inlineCap;

  for (let a of unique) {
    if (a.kind === "url") {
      if (!a.url || !/^https?:\/\//i.test(a.url)) continue;
      // A Figma link is a design to open with the figma tool, a Linear issue's link an issue to
      // read with the linear tool, and a Slack link a thread to read with Slack's: none is a page to fetch.
      const design = [...figmaLines(a.url), ...linearLines(a.url), ...slackLines(a.url, slack)];
      lines.push(...(design.length ? design : [`- Link: ${a.url} (the ${CREW.scout.name} can fetch it with web_fetch)`]));
      attached.push(a);
      continue;
    }
    if (!a.path) continue;
    let abs: string;
    try { abs = campPath(a.path, "read"); }
    catch {
      // Not in the outpost's folder or a linked one: a file attached by its own path, if it's one
      // of the attachments (never a path that was only typed) and the camp may read it.
      if (!attachments.includes(a) || !isAbsolute(a.path)) continue;
      try { abs = outsideFile(a.path).path; a = { ...a, path: abs }; } catch { continue; }
    }
    if (!existsSync(abs)) continue;
    attached.push(a);
    if (a.kind === "folder" || statSync(abs).isDirectory()) {
      lines.push(describeFolder(abs));
      continue;
    }
    const size = statSync(abs).size;
    const media = imageType(abs);
    if (media && size <= MAX_IMAGE_BYTES && blocks.length < MAX_VISUAL_BLOCKS && fits(size)) {
      inline += Math.ceil(size / 3) * 4;
      blocks.push({ type: "image", source: { type: "base64", media_type: media, data: readFileSync(abs).toString("base64") } });
      lines.push(`- Image: ${a.path} (${kb(size)}, shown above)`);
    } else if (isPdf(abs) && size <= MAX_PDF_BYTES && blocks.length < MAX_VISUAL_BLOCKS && fits(size)) {
      inline += Math.ceil(size / 3) * 4;
      blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: readFileSync(abs).toString("base64") }, title: a.name });
      lines.push(`- PDF: ${a.path} (${kb(size)}, shown above)`);
    } else if (media || isPdf(abs)) {
      lines.push(`- ${media ? "Image" : "PDF"}: ${a.path} (${kb(size)}; too large to show inline, open with view_file)`);
    } else {
      lines.push(`- File: ${a.path} (${kb(size)}; open with read_file)`);
    }
  }

  // Figma, Linear and Slack links typed in the message itself: each said once, with how to open it.
  for (const l of [...figmaLines(text), ...linearLines(text), ...slackLines(text, slack)]) if (!lines.includes(l)) lines.push(l);
  if (lines.length === 0) return { content: text, attached };
  const full =
    `${text}\n\nAttachments from the user:\n${lines.join("\n")}\n` +
    `(When you brief a teammate, pass along the paths or links they need. Anyone can open images ` +
    `and PDFs with view_file and text with read_file.)`;
  return { content: blocks.length ? [...blocks, { type: "text", text: full }] : full, attached };
}

// What the user typed, without attachment blocks or the attachment list: for the feed and quest log.
export function requestDisplay(content: RequestContent): string {
  const text = typeof content === "string" ? content : content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
  return text.split("\n\nAttachments from the user:")[0];
}

// Plain text of a request, for session history and logs.
export function requestText(content: RequestContent): string {
  if (typeof content === "string") return content;
  return content.map((b) => (b.type === "text" ? b.text : `[${b.type}]`)).join("\n");
}

// ---------- Letting agents look at images and PDFs ----------
export function viewFileFor(self: string): Tool {
  return {
    def: {
      name: "view_file",
      description:
        "Look at an image (png, jpg, gif, webp) or a PDF inside the outpost's folder, such as one the user " +
        "attached. Text files are returned as text. For plain text, read_file is fine too.",
      input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    },
    run: async ({ path }) => {
      const abs = campPath(path, "read", self);
      const size = statSync(abs).size;
      const media = imageType(abs);
      if (media) {
        if (size > MAX_IMAGE_BYTES) return `That image is ${kb(size)}; the limit is 5 MB.`;
        return [{ type: "image", source: { type: "base64", media_type: media, data: readFileSync(abs).toString("base64") } }];
      }
      if (isPdf(abs)) {
        if (size > MAX_PDF_BYTES) return `That PDF is ${kb(size)}; the limit is 20 MB.`;
        return [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: readFileSync(abs).toString("base64") } }];
      }
      return readFileSync(abs, "utf8");
    },
  };
}

// A ticket (Jira's or the Outpost's) attached to the message being written: saved as a file in that
// message's uploads, so it's read like any other attachment and stays as it was when attached.
export const attachTicket = (key: string, text: string, batch: unknown) =>
  ({ ...saveUpload({ name: `${key}.md`, data: Buffer.from(text).toString("base64"), batch: batch as string | undefined }), key });
