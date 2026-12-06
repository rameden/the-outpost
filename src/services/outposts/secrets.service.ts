// Secrets: a token the camp has to keep (your Jira API token, to begin with) goes in the
// operating system's own credential store, not in a readable file under camp/.
//
// Where a secret is kept, by machine:
//   - macOS: your login keychain, through /usr/bin/security (a "generic password").
//   - Linux: the system keyring (GNOME Keyring, KWallet…), through secret-tool, when it's
//     installed and there's a session bus for it to talk over.
//   - Windows: a file under camp/ whose contents are encrypted for your Windows account (DPAPI,
//     through PowerShell). Only that account, on that machine, can turn it back into the secret.
//   - None of those: a file under camp/ that only you can read. That is no better than where the
//     token was before, so secretBackend() says "file" and the page says so too.
// OUTPOST_SECRETS=file (or CAMP_SECRETS=file) makes any machine use the file: for a server with
// no keychain to unlock.
//
// What this does and doesn't protect. The secret is no longer plain text on disk: it isn't in a
// backup or a synced folder, a stray `cat` or `grep` can't show it, and on macOS a sandboxed crew
// command can't reach the keychain at all. A program running as you, outside the sandbox, can
// still ask the keychain for it, as it could have read the file.
//
// Outposts: several outposts run this same code, each in its own folder. A secret's item is named
// for the folder (outpost.<folder>.<hash of its full path>), so two outposts never read or
// overwrite each other's. The name comes from the folder, not the outpost's name, so renaming an
// outpost keeps its secrets; moving its folder doesn't (link the account again).
//
// Nothing here throws, and nothing runs when the file is loaded. A keychain that's locked or
// can't be reached (an ssh session, a job started before you've logged in) reads as
// { state: "unreachable", why }, which is not the same as { state: "missing" }.
//
// The secret's value never goes on a command line, where `ps` would show it: it's handed to the
// tool on its standard input (to PowerShell, in an environment variable of that one run). Every
// value read or written is told to redact.ts, so it's replaced in the camp's records wherever it
// turns up.
//
// No imports from the rest of the camp but redact.ts and atomic.ts.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { basename, delimiter, join, resolve } from "node:path";
import { writeJsonAtomic } from "../../utils/atomic.js";
import { registerSecret } from "../../utils/redact.js";
import { campFile } from "../../config/paths.js";

export type SecretStore = "keychain" | "libsecret" | "dpapi" | "file";
export type SecretRead =
  | { state: "found"; value: string }
  | { state: "missing"; value?: undefined }                 // the store answered: there's no such secret
  // The store couldn't be asked (locked, not running, damaged). slow: it didn't answer in time.
  | { state: "unreachable"; value?: undefined; why: string; slow?: true };
export type SecretWrite = { ok: true } | { ok: false; why: string };

// One secret in one outpost: `service` names the outpost's folder, `name` the secret.
export type SecretItem = { service: string; name: string };
// A place secrets are kept. get never throws; set and remove throw an Error whose message says,
// in plain words, why not. `cached`: asking costs a program run, so an answer is remembered a while.
export type SecretBackend = {
  store: SecretStore;
  cached: boolean;
  get(item: SecretItem): SecretRead;
  set(item: SecretItem, value: string): void;
  remove(item: SecretItem): void; // (a secret that isn't there is not an error)
};

// ---------- Names ----------
const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/; // nothing a command line or a JSON key needs quoted

// The folder this outpost runs in, by its real path (so a symlinked way in is the same outpost).
function folderOf(dir: string): string {
  let real: string;
  try { real = realpathSync.native(dir); } catch { real = resolve(dir); }
  return process.platform === "win32" ? real.toLowerCase() : real; // Windows: C:\Camp and c:\camp are one folder
}
const services = new Map<string, string>();
// The item name every secret of the outpost in `dir` is kept under: readable (the folder's name)
// and its own (a hash of the folder's whole path).
export function secretService(dir = process.cwd()): string {
  const asked = resolve(dir);
  let service = services.get(asked);
  if (!service) {
    const folder = folderOf(asked);
    const slug = basename(folder).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").slice(0, 32).replace(/^-+|-+$/g, "") || "folder";
    service = `outpost.${slug}.${createHash("sha256").update(folder).digest("hex").slice(0, 10)}`;
    services.set(asked, service);
  }
  return service;
}

// ---------- How a value is written down ----------
// The keychain and the keyring hand a value back as text on a line, and macOS prints anything
// but plain ASCII as hex. So a value of printable ASCII (every API token) is kept as it is, and
// anything else as "b64:" and its base64, which reads back unmistakably.
const PLAIN = /^[\x20-\x7e]+$/;
const armor = (value: string) => (PLAIN.test(value) && !value.startsWith("b64:") ? value : `b64:${Buffer.from(value, "utf8").toString("base64")}`);
const unarmor = (text: string) => (text.startsWith("b64:") ? Buffer.from(text.slice(4), "base64").toString("utf8") : text);
// The longest secret kept, as written down. It's the keychain's limit (see LINE_MAX), held to
// everywhere so a secret that fits on one machine fits on all of them.
export const SECRET_MAX = 1800;

// ---------- Running the system's tools ----------
export type Ran = { status: number | null; stdout: string; stderr: string; failed?: "timeout" | "missing" | string };
// `input` is the program's standard input; `env` is added to this process's environment for it.
export type Run = (file: string, args: string[], opts?: { input?: string; timeout?: number; env?: Record<string, string> }) => Ran;
// How long a store is given to answer a read. The camp waits while it does (these calls are
// synchronous, as Jira's are), so a keychain showing an unlock window can hold it up this long.
const READ_MS = 5000;
const spawn: Run = (file, args, opts = {}) => {
  try {
    const r = spawnSync(file, args, { input: opts.input ?? "", encoding: "utf8", timeout: opts.timeout ?? READ_MS, windowsHide: true, maxBuffer: 1 << 20, ...(opts.env ? { env: { ...process.env, ...opts.env } } : {}) });
    const code = (r.error as NodeJS.ErrnoException | undefined)?.code;
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", ...(r.error ? { failed: code === "ETIMEDOUT" ? "timeout" : code === "ENOENT" ? "missing" : String(code ?? r.error.message) } : {}) };
  } catch (e) {
    return { status: null, stdout: "", stderr: "", failed: e instanceof Error ? e.message : String(e) };
  }
};
const unreachable = (r: Ran, why: string): SecretRead => ({ state: "unreachable", why, ...(r.failed === "timeout" ? { slow: true as const } : {}) });
// What a tool said went wrong, short, with anything that could be a value taken out.
function said(r: Ran, what: string): string {
  if (r.failed === "timeout") return `${what} didn't answer (it may be waiting to be unlocked)`;
  if (r.failed === "missing") return `${what} isn't there to ask`;
  if (r.failed) return `${what} couldn't be asked (${r.failed})`;
  const line = r.stderr.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  const clean = line.replace(/^security: (Sec\w+(?: \([^)]*\))?: )?/, "").replace(/[A-Za-z0-9+/=_-]{24,}/g, "…").replace(/\.$/, "").slice(0, 200);
  return clean ? `${what} said: ${clean}` : `${what} gave an error (${r.status ?? "stopped"})`;
}

// ---------- macOS: the login keychain ----------
const SECURITY = "/usr/bin/security";
const ITEM_NOT_FOUND = 44; // what `security` exits with when there's no such item
// `security -i` reads each command into 4,096 bytes and runs whatever didn't fit as a command of
// its own (measured on macOS 15: a longer line stores a cut-off value). A line never gets near it.
const LINE_MAX = 4000;
export function keychainStore(run: Run = spawn): SecretBackend {
  const why = (r: Ran) => (/interaction is not allowed/i.test(r.stderr)
    ? "the keychain is locked (as it is over ssh, or before you've logged in at the Mac)"
    : said(r, "the keychain"));
  return {
    store: "keychain", cached: true,
    get({ service, name }) {
      const r = run(SECURITY, ["find-generic-password", "-a", name, "-s", service, "-w"]);
      if (r.status === 0) {
        const text = r.stdout.replace(/\r?\n$/, "");
        return text ? { state: "found", value: unarmor(text) } : { state: "missing" };
      }
      return r.status === ITEM_NOT_FOUND ? { state: "missing" } : unreachable(r, why(r));
    },
    // The value goes in on standard input, as hex (-X), so nothing in it needs quoting and it's
    // never an argument. -U: replace the item if it's already there.
    set({ service, name }, value) {
      const line = `add-generic-password -a ${name} -s ${service} -X ${Buffer.from(armor(value), "latin1").toString("hex")} -U\n`;
      if (Buffer.byteLength(line) > LINE_MAX) throw new Error("it's too long for the keychain");
      const r = run(SECURITY, ["-i"], { input: line, timeout: 15_000 });
      if (r.status !== 0) throw new Error(why(r));
    },
    remove({ service, name }) {
      const r = run(SECURITY, ["delete-generic-password", "-a", name, "-s", service]);
      if (r.status !== 0 && r.status !== ITEM_NOT_FOUND) throw new Error(why(r));
    },
  };
}

// ---------- Linux: the system keyring ----------
export function libsecretStore(run: Run = spawn, tool = "secret-tool"): SecretBackend {
  const why = (r: Ran) => said(r, "the keyring");
  const attrs = ({ service, name }: SecretItem) => ["service", service, "account", name];
  return {
    store: "libsecret", cached: true,
    get(item) {
      const r = run(tool, ["lookup", ...attrs(item)]);
      const text = r.stdout.replace(/\r?\n$/, "");
      if (r.status === 0 && text) return { state: "found", value: unarmor(text) };
      // Nothing found is exit 1 with nothing said; a keyring it can't reach says why.
      if (!r.failed && !r.stderr.trim() && (r.status === 0 || r.status === 1)) return { state: "missing" };
      return unreachable(r, why(r));
    },
    set(item, value) { // secret-tool reads the value from standard input
      const r = run(tool, ["store", `--label=Outpost ${item.name} (${item.service})`, ...attrs(item)], { input: armor(value), timeout: 15_000 });
      if (r.status !== 0) throw new Error(why(r));
    },
    remove(item) {
      const r = run(tool, ["clear", ...attrs(item)]);
      if (r.status !== 0) throw new Error(why(r));
    },
  };
}
function onPath(tool: string): boolean {
  return (process.env.PATH ?? "").split(delimiter).some((dir) => dir && existsSync(join(dir, tool)));
}
// secret-tool talks to the keyring over your session's message bus: with none (a bare server, a
// container) it can do nothing, so the file is used and said to be.
const sessionBus = () => !!process.env.DBUS_SESSION_BUS_ADDRESS || (!!process.env.XDG_RUNTIME_DIR && existsSync(join(process.env.XDG_RUNTIME_DIR, "bus")));

// ---------- The file: plain where there's no store, encrypted on Windows ----------
// Named like a .env file on purpose: the crew's file tools, the Files page and the sandbox
// already refuse every .env* file wherever it is, so this one is off limits from the start.
export const SECRETS_FILE = campFile(".env.secrets.json");
const ABOUT = "Secrets kept by Outpost (src/services/outposts/secrets.service.ts). 'plain' is the secret itself; 'dpapi' is encrypted for one Windows account. Don't share this file.";
type Kept = { plain?: string; dpapi?: string };
function keptItems(): { items: Record<string, Kept>; damaged?: true } {
  if (!existsSync(SECRETS_FILE)) return { items: {} };
  try {
    const items = (JSON.parse(readFileSync(SECRETS_FILE, "utf8")) as { items?: unknown })?.items;
    return { items: items && typeof items === "object" ? { ...(items as Record<string, Kept>) } : {} };
  } catch { return { items: {}, damaged: true }; } // (why isn't kept: a parse error quotes the file)
}
function keepItems(items: Record<string, Kept>) {
  if (!Object.keys(items).length) return rmSync(SECRETS_FILE, { force: true });
  writeJsonAtomic(SECRETS_FILE, { about: ABOUT, items }, { mode: 0o600 }); // a new file each time, so the mode always holds
}
// The file as it is, to change: a damaged one is set aside first (under a name that's still off limits).
function itemsToChange(): Record<string, Kept> {
  const { items, damaged } = keptItems();
  if (damaged) try { copyFileSync(SECRETS_FILE, `${SECRETS_FILE}.damaged-${new Date().toISOString().replace(/[:.]/g, "-")}`); } catch { /* it went away meanwhile */ }
  return items;
}
const DAMAGED = `${SECRETS_FILE} can't be read (it isn't the JSON it should be)`;
const removeKept = ({ name }: SecretItem) => {
  const items = itemsToChange();
  if (!(name in items)) return;
  delete items[name];
  keepItems(items);
};

export function fileStore(): SecretBackend {
  return {
    store: "file", cached: false, // reading a file is cheap, and another process may have changed it
    get({ name }) {
      const { items, damaged } = keptItems();
      if (damaged) return { state: "unreachable", why: DAMAGED };
      const kept = items[name];
      if (typeof kept?.plain === "string" && kept.plain) return { state: "found", value: kept.plain };
      if (kept?.dpapi) return { state: "unreachable", why: `it's in ${SECRETS_FILE} encrypted for a Windows account, which can't be undone here` };
      return { state: "missing" };
    },
    set({ name }, value) { keepItems({ ...itemsToChange(), [name]: { plain: value } }); },
    remove: removeKept,
  };
}

// Windows: DPAPI, through the PowerShell that every Windows has. The script is the same each
// time and holds no secret. The value goes in as base64 in an environment variable of that one
// PowerShell (not its command line, which Windows can log, and not its standard input, which
// PowerShell reads in ways that differ between versions) and comes back as base64 on its output.
const PS_DATA = "OUTPOST_SECRET_B64";
const PS_READ = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String($env:${PS_DATA});`;
const psScript = (verb: "Protect" | "Unprotect") =>
  `${PS_READ}[Console]::Out.Write([Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::${verb}($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)))`;
const powershell = () => join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
export function dpapiStore(run: Run = spawn, exe = powershell()): SecretBackend {
  // base64 in, base64 out. (-EncodedCommand: the script as base64 of UTF-16, so no quoting can go wrong.)
  const dpapi = (verb: "Protect" | "Unprotect", data: string): string => {
    const r = run(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(psScript(verb), "utf16le").toString("base64")], { env: { [PS_DATA]: data }, timeout: 30_000 });
    const out = r.stdout.replace(/^\uFEFF/, "").trim();
    if (r.status === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(out)) return out;
    if (r.status === 0) throw new Error("Windows data protection gave back something that isn't what was asked for");
    if (!r.failed && verb === "Unprotect") throw new Error("Windows couldn't decrypt it (it was kept by another Windows account, or on another machine)");
    throw new Error(said(r, "Windows data protection"));
  };
  return {
    store: "dpapi", cached: true,
    get({ name }) {
      const { items, damaged } = keptItems();
      if (damaged) return { state: "unreachable", why: DAMAGED };
      const kept = items[name];
      if (kept?.dpapi) {
        try { return { state: "found", value: Buffer.from(dpapi("Unprotect", kept.dpapi), "base64").toString("utf8") }; }
        catch (e) { return { state: "unreachable", why: (e as Error).message }; }
      }
      // (One kept plain, from a time PowerShell couldn't be run, still reads; the next save encrypts it.)
      return typeof kept?.plain === "string" && kept.plain ? { state: "found", value: kept.plain } : { state: "missing" };
    },
    set({ name }, value) {
      const sealed = dpapi("Protect", Buffer.from(value, "utf8").toString("base64"));
      keepItems({ ...itemsToChange(), [name]: { dpapi: sealed } });
    },
    remove: removeKept,
  };
}

// ---------- Which one this machine uses ----------
let injected: SecretBackend | null = null;
let found: { at: string; backend: SecretBackend } | null = null;
// For tests: a store of your own (one that fails, one that counts). null goes back to the machine's.
export function useSecretBackend(backend: SecretBackend | null) { injected = backend; cache.clear(); }

function backend(): SecretBackend {
  if (injected) return injected;
  const asked = (process.env.OUTPOST_SECRETS ?? process.env.CAMP_SECRETS ?? "").trim().toLowerCase();
  // A test run never touches your real keychain: under node's test runner or vitest it's the
  // file, in the test's own folder, unless the test asks for the system's store by name.
  // (Or when the program being run is a test file, started without the runner: `tsx tests/x.test.ts`.)
  const testing = !!process.env.NODE_TEST_CONTEXT || !!process.env.VITEST || process.argv.slice(1, 4).some((a) => /\.test\.[cm]?[jt]sx?$/.test(a));
  const file = asked === "file" || (testing && asked !== "os");
  const at = `${file ? "file" : "os"}\n${process.platform}\n${process.env.PATH ?? ""}\n${process.env.DBUS_SESSION_BUS_ADDRESS ?? ""}`;
  if (found?.at === at) return found.backend;
  let chosen: SecretBackend | undefined;
  if (!file) {
    try {
      if (process.platform === "darwin" && existsSync(SECURITY)) chosen = keychainStore();
      else if (process.platform === "linux" && onPath("secret-tool") && sessionBus()) chosen = libsecretStore();
      else if (process.platform === "win32" && existsSync(powershell())) chosen = dpapiStore();
    } catch { /* can't tell: the file */ }
  }
  found = { at, backend: chosen ?? fileStore() };
  return found.backend;
}
// Where secrets are kept on this machine. "file" means no better than a file only you can read.
export const secretBackend = (): SecretStore => backend().store;
// The same, in words for a sentence: "kept in <this>".
export function secretPlace(store: SecretStore = secretBackend()): string {
  return store === "keychain" ? "the macOS keychain"
    : store === "libsecret" ? "the system keyring"
    : store === "dpapi" ? `${SECRETS_FILE}, encrypted for your Windows account`
    : `${SECRETS_FILE}, a file only you can read`;
}

// ---------- Reading and writing ----------
// An answer is remembered for a minute, so a page that asks for Jira's status on every refresh
// doesn't run a program each time. An unreachable store is remembered too, and one that didn't
// answer at all for five minutes: each time it's asked the camp waits READ_MS for nothing.
const CACHE_MS = 60_000, SLOW_CACHE_MS = 5 * 60_000;
const keptFor = (read: SecretRead) => (read.state === "unreachable" && read.slow ? SLOW_CACHE_MS : CACHE_MS);
const cache = new Map<string, { read: SecretRead; at: number }>();
const keyOf = (b: SecretBackend, item: SecretItem) => `${b.store}\n${item.service}\n${item.name}`;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const badName = (name: string) => `"${String(name).slice(0, 40)}" isn't a name a secret can be kept under`;

// A secret of this outpost, and if there's none, whether that's because it isn't set or because
// the store couldn't be read. `fresh` asks the store again whatever is remembered.
export function readSecret(name: string, opts: { fresh?: boolean; now?: number } = {}): SecretRead {
  if (!NAME.test(name)) return { state: "unreachable", why: badName(name) };
  const now = opts.now ?? Date.now();
  let b: SecretBackend, item: SecretItem;
  try { b = backend(); item = { service: secretService(), name }; } catch (e) { return { state: "unreachable", why: message(e) }; }
  const key = keyOf(b, item), hit = cache.get(key);
  if (hit && !opts.fresh && now >= hit.at && now - hit.at < keptFor(hit.read)) return hit.read;
  let read: SecretRead;
  try { read = b.get(item); } catch (e) { read = { state: "unreachable", why: message(e) }; }
  if (read.state === "found") registerSecret(read.value, name);
  if (b.cached) cache.set(key, { read, at: now });
  return read;
}
// Just the value: undefined when it isn't set or can't be read (readSecret says which).
export const getSecret = (name: string): string | undefined => readSecret(name).value;

// Keep a secret. It's read back before this says ok, so ok means it's really there.
export function setSecret(name: string, value: string): SecretWrite {
  if (!NAME.test(name)) return { ok: false, why: badName(name) };
  if (typeof value !== "string" || !value) return { ok: false, why: "there's nothing to keep" };
  if (armor(value).length > SECRET_MAX) return { ok: false, why: `it's too long to keep (the most is ${SECRET_MAX.toLocaleString("en")} characters)` };
  registerSecret(value, name);
  let key: string | undefined;
  try {
    const b = backend(), item = { service: secretService(), name };
    key = keyOf(b, item);
    cache.delete(key);
    b.set(item, value);
    const back = b.get(item);
    if (back.state === "found" && back.value === value) {
      if (b.cached) cache.set(key, { read: back, at: Date.now() });
      return { ok: true };
    }
    if (back.state === "found") try { b.remove(item); } catch { /* what's there is wrong, and stays */ }
    return { ok: false, why: back.state === "unreachable" ? `it couldn't be read back (${back.why})` : "it didn't read back as it was written" };
  } catch (e) {
    if (key) cache.delete(key);
    return { ok: false, why: message(e) };
  }
}

// Forget a secret. ok when it's gone, including when it was never there.
export function deleteSecret(name: string): SecretWrite {
  if (!NAME.test(name)) return { ok: false, why: badName(name) };
  let key: string | undefined;
  try {
    const b = backend(), item = { service: secretService(), name };
    key = keyOf(b, item);
    cache.delete(key);
    b.remove(item);
    if (b.cached) cache.set(key, { read: { state: "missing" }, at: Date.now() });
    return { ok: true };
  } catch (e) {
    if (key) cache.delete(key);
    return { ok: false, why: message(e) };
  }
}

export function forgetSecretCacheForTests() { cache.clear(); services.clear(); found = null; }
