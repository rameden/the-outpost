// The Files flyout: your own view of a linked folder (or one of its git worktrees) from the page.
// Folders are listed one level at a time as you open them, and a file can be previewed.
//
// It reads only inside folders you linked:
//  - The folder is named by its link, never by a path from the page. A worktree is accepted only
//    if git says it belongs to that linked repository.
//  - Paths can't climb out, and a symlink that leads outside is shown but not followed.
//  - Git's own data (.git) is left out, and secrets (.env, keys, credentials) are listed but
//    never read, the same files that are off limits to the crew.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, posix, relative, resolve, sep } from "node:path";
import { imageType } from "../run/attachments.service.js";
import { findLink, inside } from "./links.service.js";
import { secretFolder, secretName, secretPath } from "../../utils/secretnames.js";
import { otherCampOf } from "../outposts/camps.service.js";
import { fail, worktreesOf } from "./repos.service.js";
import { samePath } from "../../utils/platform.js";
import { gitFilterOverrides, gitSafeEnv } from "../run/sandbox.service.js";
import { w } from "../crew/words.service.js";
import { CAMP, outpostDir } from "../../config/paths.js";
import { writeAtomic } from "../../utils/atomic.js";
import { refuse } from "../../utils/http.js";

// secret: listed, but not opened. outside: a symlink that leads out of the folder.
export type TreeEntry = { name: string; dir: boolean; size?: number; secret?: true; outside?: true };
// changed: files git reports as changed, by path from the top of the folder ("M" modified,
// "A" added, "D" deleted, "U" untracked). A path ending in / is a whole untracked folder.
// unmarked: why there are none, when git couldn't say.
export type Listing = { root: string; entries: TreeEntry[]; more?: number; changed?: Record<string, string>; unmarked?: string };
// version: what the text was when it was read, which a save sends back (saveFile).
export type FilePreview = { path: string; abs: string; size: number } & ({ text: string; version: string } | { image: true } | { video: true } | { pdf: true } | { binary: true } | { tooLarge: true });

const MAX_ENTRIES = 1500;           // per folder; the rest is counted, not listed
const MAX_PREVIEW = 512 * 1024;     // text shown in the page
const MAX_IMAGE = 15 * 1024 * 1024;
const MAX_CHANGED = 3000;
const HIDDEN = new Set([".git", ".DS_Store"]);

// "It isn't there" (404) is kept apart from "couldn't find out" (500: git failed, or the disk
// wouldn't say), since the page looks in the next folder after the first and must stop at the
// second: a file of the same name somewhere else isn't the one asked for. What is there and isn't
// opened (a secret, a path that leads out) is neither, and is the route's 400.
const GONE = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG"]);
export const explorerFails = (e: unknown): number => {
  const { code, syscall } = (e ?? {}) as NodeJS.ErrnoException;
  return typeof code !== "string" || !syscall ? 400 : GONE.has(code) ? 404 : 500;
};
function mustBeThere(path: string, gone: string) {
  try { statSync(path); } catch (e) { throw explorerFails(e) === 404 ? refuse(404, gone) : e; }
}

// The real folder behind a link, or behind one of that repository's worktrees.
export async function explorerRoot(linkName: string, worktree?: string): Promise<string> {
  const link = findLink(linkName);
  if (!link) throw refuse(404, `No linked folder named "${linkName}".`);
  mustBeThere(link.path, `${link.path} isn't there any more.`);
  if (!worktree || samePath(worktree, link.path)) return link.path;
  const trees = await worktreesOf(link.path).catch((e) => { throw refuse(500, `Git couldn't list the worktrees of links/${link.name}: ${fail(e).message}`); });
  const hit = trees.find((w) => samePath(w.path, worktree));
  if (!hit) throw refuse(404, `That isn't a worktree of links/${link.name}.`);
  return hit.path;
}

// What the camp itself keeps for you to read, opened in the same viewer: a crew member's outputs,
// the wiki, what you uploaded, and the weekly reviews (weekly.service.ts). The page names it "@camp" (no linked folder can be called
// that) and a path under camp/. Nothing else in camp/ is opened this way: not its settings, its
// connectors, its Jira token, or anyone's memory. The path is tidied before it's checked, so
// "outputs/../../settings.json" is judged as what it is.
export const CAMP_FILES = "@camp";
const CAMP_READABLE = /^(agents\/[A-Za-z0-9_-]+\/outputs|wiki|uploads|reviews)\/./;
// The root is the readable folder itself, not all of camp/: so a symlink in an output that leads
// to camp/.token or camp/providers.json resolves outside the root and is refused.
export function campFile(rel: string, campRoot = process.cwd()): { root: string; path: string } {
  const path = posix.normalize(String(rel).replace(/\\/g, "/")).replace(/^\.\//, "");
  const hit = CAMP_READABLE.exec(path);
  if (!hit) throw new Error(`Only the ${w("crew")}'s outputs, the wiki, your uploads and the weekly reviews are opened from the outpost's folder.`);
  return { root: resolve(campRoot, CAMP, hit[1]), path: path.slice(hit[1].length + 1) };
}

// Real paths as the system names them. Node's plain realpathSync keeps the letter case it was given
// on a case-insensitive disk (macOS), so "CAMP/.token" would come back as written and not
// as camp/.token; the native one answers with the name on disk.
const realOf = (p: string) => realpathSync.native(p);
// Names compared the way the disk does: without regard to case where the disk usually ignores it.
// (On a case-sensitive macOS volume that refuses a little more than it must, never less.)
const caseBlind = process.platform === "darwin";
const fold = (p: string) => (caseBlind ? p.toLowerCase() : p);
const isGit = (parts: string[]) => parts.some((p) => p.toLowerCase() === ".git");

// Is this real path one of the outpost's own private files or folders? A linked folder may hold the
// outpost (Tosche Station's checkout), or a symlink into it: only what campFile would open is opened there.
// dir: a folder to list, which is readable when it's one of campFile's folders or inside one.
function inPrivateCamp(real: string, dir = false): boolean {
  let camp: string;
  try { camp = realOf(resolve(outpostDir(), CAMP)); } catch { return false; }
  if (!inside(fold(real), fold(camp))) return false;
  const rel = relative(fold(camp), fold(real)).split(sep).join("/");
  return !CAMP_READABLE.test(dir && rel ? `${rel}/.` : rel);
}

// A path inside the folder, checked: it stays inside (symlinks included) and isn't git's own data,
// judged both by the path as written and by where it really leads (realParts).
function locate(root: string, rel: string): { abs: string; real: string; parts: string[]; realParts: string[] } {
  const abs = resolve(root, rel || ".");
  if (!inside(abs, root)) throw new Error("That path leaves the folder.");
  const parts = relative(root, abs).split(sep).filter(Boolean);
  if (isGit(parts)) throw new Error("Git's own data isn't shown here.");
  mustBeThere(abs, "That's no longer there.");
  const realRoot = realOf(root), real = realOf(abs);
  if (!inside(real, realRoot)) throw new Error("That points outside the folder.");
  const realParts = relative(realRoot, real).split(sep).filter(Boolean);
  if (isGit(realParts)) throw new Error("Git's own data isn't shown here.");
  return { abs, real, parts, realParts };
}
// (A last part of "" makes the one before it a folder.)
const secretIn = (...lists: string[][]) => lists.some((l) => secretPath(l.join("/")));

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// One folder's contents: folders first, then files, by name.
export function listFolder(root: string, rel = ""): Listing {
  const { abs, real: realDir, parts, realParts } = locate(root, rel);
  if (secretIn(parts.concat(""), realParts.concat(""))) throw new Error("That folder holds secrets (keys, credentials) and isn't shown here.");
  if (otherCampOf(abs) || otherCampOf(realDir)) throw new Error("That's another outpost's own private folder (its keys, settings and conversations), so it isn't shown here.");
  if (inPrivateCamp(realDir, true)) throw new Error("That's the outpost's own private folder (its token, keys, records), so it isn't shown here.");
  if (!statSync(abs).isDirectory()) throw new Error("That's a file, not a folder.");
  const realRoot = realOf(root);
  const entries: TreeEntry[] = [];
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (HIDDEN.has(e.name) || e.name.toLowerCase() === ".git") continue;
    const path = join(abs, e.name);
    const entry: TreeEntry = { name: e.name, dir: e.isDirectory() };
    try {
      if (e.isSymbolicLink()) {
        const real = realOf(path);
        if (!inside(real, realRoot)) entry.outside = true;
        else entry.dir = statSync(path).isDirectory();
        // An innocent name that leads to a secret is marked as one.
        if (secretIn(relative(realRoot, real).split(sep))) entry.secret = true;
      }
      if (!entry.dir && !entry.outside) entry.size = statSync(path).size;
    } catch { entry.outside = true; } // a broken symlink, or something that vanished meanwhile
    if ((entry.dir ? secretFolder : secretName)(e.name)) entry.secret = true;
    entries.push(entry);
  }
  entries.sort((a, b) => Number(b.dir) - Number(a.dir) || byName.compare(a.name, b.name));
  const more = entries.length - MAX_ENTRIES;
  return { root, entries: more > 0 ? entries.slice(0, MAX_ENTRIES) : entries, ...(more > 0 ? { more } : {}) };
}

function checkedFile(root: string, rel: string) {
  const { abs, real, parts, realParts } = locate(root, rel);
  if (secretIn(parts, realParts)) throw new Error("That looks like a secret (keys, .env, credentials), so it isn't opened here.");
  if (otherCampOf(abs) || otherCampOf(real)) throw new Error("That's another outpost's own private folder (its keys, settings and conversations), so it isn't shown here.");
  if (inPrivateCamp(real)) throw new Error("That's one of the outpost's own private files (its token, keys, records), so it isn't opened here.");
  const st = statSync(abs);
  if (!st.isFile()) throw refuse(404, "That isn't a file.");
  return { abs, real, size: st.size, mode: st.mode, path: parts.join("/") };
}
const versionOf = (buf: Buffer) => createHash("sha256").update(buf).digest("hex").slice(0, 16);

// A file, for the page to show: its text, or what it is when it can't be shown as text.
export function previewFile(root: string, rel: string): FilePreview {
  const { abs, size, path } = checkedFile(root, rel);
  const about = { path, abs, size };
  if (imageType(abs)) return { ...about, image: true };
  if (videoType(abs)) return { ...about, video: true };
  if (isPdf(abs)) return { ...about, pdf: true };
  if (size > MAX_PREVIEW) return { ...about, tooLarge: true };
  const buf = readFileSync(abs);
  return buf.includes(0) ? { ...about, binary: true } : { ...about, text: buf.toString("utf8"), version: versionOf(buf) };
}

// Your own edit of a file, from the page: a text file the page could show, written in place (a
// symlink inside the folder stays one, and the file keeps its mode). was: the version the page
// read. If the file is no longer that (the crew, or you elsewhere, wrote it since), nothing is
// written and the answer is the file as it is now, for the page to offer in place of what you
// typed; over: write over whatever is there.
export function saveFile(root: string, rel: string, text: string, was: string, over = false): { saved: FilePreview } | { conflict: FilePreview } {
  const { abs, real, mode } = checkedFile(root, rel);
  if (imageType(abs) || videoType(abs) || isPdf(abs)) throw new Error("Only text files are edited here.");
  const next = Buffer.from(text, "utf8");
  if (next.length > MAX_PREVIEW) throw new Error("That's more text than is edited here.");
  if (next.includes(0)) throw new Error("Only text files are edited here.");
  const now = previewFile(root, rel);
  if (!("text" in now)) throw new Error("tooLarge" in now ? "This file is too large to edit here." : "Only text files are edited here.");
  if (!over && now.version !== was) return { conflict: now };
  writeAtomic(real, next, { mode: mode & 0o777 });
  return { saved: previewFile(root, rel) };
}

// An image's own bytes (the preview's <img> fetches these).
export function imageFile(root: string, rel: string): { media: string; bytes: Buffer } {
  const { abs, size } = checkedFile(root, rel);
  const media = imageType(abs);
  if (!media) throw new Error("That isn't an image.");
  if (size > MAX_IMAGE) throw new Error("That image is too large to show here.");
  return { media, bytes: readFileSync(abs) };
}

// A video the page can play, told by its name: the kinds a browser plays itself.
const VIDEO: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm" };
export const videoType = (name: string): string | null => VIDEO[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? null;
// A video, for the preview's <video> to play: where it is and how long, not its bytes, since the
// route sends it a piece at a time (so no limit on its size).
export function videoFile(root: string, rel: string): { media: string; abs: string; size: number } {
  const { abs, size } = checkedFile(root, rel);
  const media = videoType(abs);
  if (!media) throw new Error("That isn't a video.");
  return { media, abs, size };
}

// A PDF, for the browser's own PDF viewer in the preview's frame: where it is and how long, sent
// a piece at a time like a video (the viewer asks by Range as you page through).
const isPdf = (name: string) => /\.pdf$/i.test(name);
export function pdfFile(root: string, rel: string): { media: string; abs: string; size: number } {
  const { abs, size } = checkedFile(root, rel);
  if (!isPdf(abs)) throw new Error("That isn't a PDF.");
  return { media: "application/pdf", abs, size };
}

// A file beside an HTML page shown in the viewer's frame (its styles, scripts, pictures, fonts,
// or another page it links to), for the frame to load: by the kind its name says, since the
// frame is sent everything with nosniff. Checked as any file the viewer opens is: never a secret,
// never out of the folder.
const PAGE_ASSET: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  json: "application/json", map: "application/json", txt: "text/plain; charset=utf-8", xml: "application/xml", svg: "image/svg+xml",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg",
};
export function pageAsset(root: string, rel: string): { media: string; abs: string; size: number; path: string } {
  const { abs, size, path } = checkedFile(root, rel);
  return { media: PAGE_ASSET[abs.slice(abs.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream", abs, size, path };
}

// Git here runs as you, outside the sandbox, in a folder whose git config a sandboxed command may
// have written. So nothing that config names is run: no fsmonitor, hooks, external diff or
// textconv (gitSafeEnv, and the flags on each call), and for the calls that compare working files
// (status, diff) no clean/smudge filters and no look inside submodules. No secrets are passed on.
// A call that fails throws, settings that couldn't be read included (utils/gitsafe.ts): no answer
// isn't the answer "nothing". (LC_ALL: its own words are read below, so they're asked for in English.)
const run = async (cwd: string, args: string[], filters = false): Promise<string> => {
  const env = { ...gitSafeEnv(filters ? await gitFilterOverrides(cwd) : []), LC_ALL: "C" };
  return new Promise((done, failed) => {
    execFile("git", args, { cwd, timeout: 8000, maxBuffer: 8 * 1024 * 1024, env }, (err, stdout) => (err ? failed(err) : done(String(stdout))));
  });
};
const gitSaid = (e: unknown) => String((e as Error | null)?.message ?? e);
// In no repository at all, where nothing can have changed. (A worktree whose repository is gone is
// worded otherwise, and is a failure.)
const noRepo = (e: unknown) => /not a git repository \(or any/.test(gitSaid(e));
const noCommits = (e: unknown) => /(ambiguous argument|bad revision) 'HEAD'/.test(gitSaid(e));
// What git says of the working files: null when the folder isn't in a repository.
const status = (root: string, args: string[]): Promise<string | null> =>
  run(root, ["status", "--porcelain=v1", "--ignore-submodules=dirty", ...args], true)
    .catch((e) => { if (noRepo(e)) return null; throw refuse(500, `Git couldn't say what changed: ${fail(e).message}`); });

// Files under the folder whose path matches what was typed, best first. Git's own list is used
// where there is one (quick, and it leaves out what .gitignore leaves out); otherwise the folder
// is walked. Secrets and git's own data never come back.
const MAX_FOUND = 40;
const MAX_WALK = 20_000;
export async function findFiles(root: string, query: string): Promise<string[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  let all = (await run(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "."]).catch(() => "")).split("\0").filter(Boolean);
  if (!all.length) {
    const stack = [""];
    while (stack.length && all.length < MAX_WALK) {
      const dir = stack.pop()!;
      let entries;
      try { entries = readdirSync(join(root, dir), { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        if (HIDDEN.has(e.name) || e.name === "node_modules") continue;
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.isDirectory()) stack.push(rel); else if (e.isFile()) all.push(rel);
      }
    }
  }
  const words = q.split(/\s+/);
  const hits: { path: string; score: number }[] = [];
  for (const path of all) {
    const low = path.toLowerCase();
    if (!words.every((w) => low.includes(w))) continue;
    if (secretPath(path) || path.split("/").includes(".git") || otherCampOf(join(root, path))) continue;
    const name = low.slice(low.lastIndexOf("/") + 1);
    // The name itself matching beats a folder matching; a name that starts with it beats that; shorter paths first.
    const score = (name === q ? 0 : name.startsWith(words[0]) ? 1 : words.every((w) => name.includes(w)) ? 2 : 3) * 1000 + path.length;
    hits.push({ path, score });
  }
  return hits.sort((a, b) => a.score - b.score).slice(0, MAX_FOUND).map((h) => h.path);
}

// What has changed in one file since the last commit, as a unified diff ("" when nothing has,
// or the folder isn't a repository). A file git doesn't know yet is all additions, as is one in a
// repository with no commit yet. When git fails, so does this: that isn't "nothing has changed".
const MAX_DIFF = 400_000;
export async function fileDiff(root: string, rel: string): Promise<{ diff: string; untracked: boolean }> {
  const { path } = checkedFile(root, rel);
  const allNew = () => {
    const { abs, size } = checkedFile(root, rel);
    if (size > MAX_DIFF) return { diff: "", untracked: true };
    const lines = readFileSync(abs, "utf8").replace(/\n$/, "").split("\n");
    return { diff: `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join("\n")}`, untracked: true };
  };
  const said = await status(root, ["--", path]);
  if (said === null) return { diff: "", untracked: false };
  if (said.startsWith("??")) return allNew();
  let diff: string;
  try { diff = await run(root, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty", "HEAD", "--", path], true); }
  catch (e) {
    if (noCommits(e)) return said ? allNew() : { diff: "", untracked: false };
    throw refuse(500, `Git couldn't say what changed: ${fail(e).message}`);
  }
  return { diff: diff.length > MAX_DIFF ? "" : diff, untracked: false };
}

// What git reports as changed under the folder, or nothing when it isn't a repository. Throws when git fails.
export async function changedFiles(root: string): Promise<Record<string, string>> {
  const out = await status(root, ["-z", "--", "."]);
  if (!out) return {};
  // Git names paths from the top of the repository; the folder may sit below it.
  const prefix = (await run(root, ["rev-parse", "--show-prefix"])).trim();
  const changed: Record<string, string> = {};
  const fields = out.split("\0");
  for (let i = 0, n = 0; i < fields.length && n < MAX_CHANGED; i++) {
    const f = fields[i];
    if (f.length < 4) continue;
    const xy = f.slice(0, 2);
    if (/[RC]/.test(xy)) i++; // a rename or copy is followed by the name it came from
    const path = f.slice(3);
    if (prefix && !path.startsWith(prefix)) continue;
    changed[path.slice(prefix.length)] = xy === "??" ? "U" : xy.includes("D") ? "D" : xy.includes("A") ? "A" : "M";
    n++;
  }
  return changed;
}
