// One host per local installation, but never share an account or run history between outposts.
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, renameSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { secretService } from "../outposts/secrets.service.js";
import type { Registration, RegistrationStore, Session } from "./contracts.js";
import { protectedTokens } from "./token-store.service.js";
import type { SecretBackend } from "../outposts/secrets.service.js";

function requirePrivate(stat: Stats) {
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) throw new Error("Private storage required");
}

function privateDirectory(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  requirePrivate(lstatSync(path));
  return path;
}

function registration(row: Record<string, SQLOutputValue> | undefined): Registration {
  if (row) {
    const { registrationRef, issuer, subject, clientId, label } = row;
    if (typeof registrationRef === "string" && typeof issuer === "string" && typeof subject === "string"
      && typeof clientId === "string" && typeof label === "string") return { registrationRef, issuer, subject, clientId, label };
  }
  throw new Error("Invalid registration");
}

// Use the same private paths in every launch environment (including desktop and systemd).
// Both are named explicitly in sandbox.service's PRIVATE_HOME.
export function planStorePaths(home = homedir(), platform = process.platform) {
  const mac = platform === "darwin";
  return {
    root: join(home, mac ? "Library/Application Support" : ".local/share", "the-outpost-chatgpt-plan"),
    legacy: join(home, mac ? "Library/Keychains" : ".local/share/keyrings", ".the-outpost-chatgpt-plan"),
  };
}

// Only probes this outpost's store in either place. Opens, creates and migrates nothing.
export function planStoreExists({ root, legacy } = planStorePaths(), outpost = secretService()) {
  try {
    return [root, legacy].some(dir => lstatSync(join(dir, outpost, "profiles.sqlite"), { throwIfNoEntry: false })?.isFile() === true);
  } catch { return false; }
}

// A rollback to an older Outpost and an upgrade again leave both folders. Never merge or pick
// one silently: say which is which, and how to set one aside without deleting anything.
export class PlanStoreConflict extends Error {
  constructor(readonly root: string, readonly legacy: string) {
    super(`Conflicting ChatGPT plan stores: ${root} (this version's) and ${legacy} (made by an older Outpost after you upgraded). `
      + `Outpost won't merge them. To keep this version's, rename ${legacy} (add .old to its name), then choose Retry. `
      + `To keep the older one, rename ${root} instead; it's moved into place when you retry. An account signed in only in the store `
      + "you set aside stays authorized until you remove Outpost's access in your ChatGPT account settings.");
  }
}

// The profiles still holding a session or sealed tokens, for sign-out while the plan is off. Read-only:
// opens no keychain item, and creates or migrates nothing (status must not move the legacy store).
export function planStoreRefs({ root, legacy } = planStorePaths(), outpost = secretService()): string[] {
  const here = [root, legacy].filter(dir => lstatSync(dir, { throwIfNoEntry: false }));
  if (here.length > 1) throw new PlanStoreConflict(root, legacy);
  if (!here.length) return [];
  requirePrivate(lstatSync(here[0]));
  const dir = join(here[0], outpost);
  const folder = lstatSync(dir, { throwIfNoEntry: false });
  if (!folder) return [];
  requirePrivate(folder);
  const file = join(dir, "profiles.sqlite");
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=3000");
    const sealed = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sealed'").get();
    return db.prepare(`SELECT registrationRef FROM profiles WHERE state<>'signed_out'${sealed ? " OR registrationRef IN (SELECT ref FROM sealed)" : ""} ORDER BY rowid`)
      .all().map(r => String(r.registrationRef));
  } finally { db.close(); }
}

function migrate(root: string, legacy: string) {
  const old = lstatSync(legacy, { throwIfNoEntry: false });
  if (!old) return;
  requirePrivate(old);
  if (lstatSync(root, { throwIfNoEntry: false })) throw new PlanStoreConflict(root, legacy);
  mkdirSync(dirname(root), { recursive: true, mode: 0o700 });
  // Move the whole installation, including every outpost and SQLite sidecar, or fail closed.
  renameSync(legacy, root);
}

// Only instantiate after the local-owner gate. A single explicit root isolates test stores.
export function openPlanStores(location: string | ReturnType<typeof planStorePaths> = planStorePaths(), keyring?: SecretBackend) {
  const { root, legacy } = typeof location === "string" ? { root: location, legacy: undefined } : location;
  if (legacy) migrate(root, legacy);
  const host = new DatabaseSync(join(privateDirectory(root), "installation.sqlite"));
  let id: unknown;
  try {
    host.exec("PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS installation (singleton INTEGER PRIMARY KEY, id TEXT NOT NULL)");
    host.prepare("INSERT OR IGNORE INTO installation VALUES (1, ?)").run(`urn:uuid:${randomUUID()}`);
    id = host.prepare("SELECT id FROM installation WHERE singleton=1").get()?.id;
  } finally { host.close(); }
  if (typeof id !== "string" || !/^urn:uuid:[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(id)) throw new Error("Invalid installation");
  const hostId = id;
  const outpost = secretService();
  const dir = privateDirectory(join(root, outpost));
  // The sealing keys' OS item names were hashed from the old absolute paths. Keep that
  // namespace without creating any files there. SQLite and token locks use the new dir.
  let service: string | undefined;
  if (legacy) {
    const parent = dirname(legacy);
    const base = lstatSync(parent, { throwIfNoEntry: false }) ? realpathSync.native(parent) : parent;
    service = secretService(join(base, basename(legacy), outpost));
  }
  const db = new DatabaseSync(join(dir, "profiles.sqlite"));
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS profiles (
      registrationRef TEXT PRIMARY KEY, issuer TEXT NOT NULL, subject TEXT NOT NULL, clientId TEXT NOT NULL, label TEXT NOT NULL,
      epoch INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'signed_out', UNIQUE(issuer, subject, clientId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS selection (singleton INTEGER PRIMARY KEY, ref TEXT REFERENCES profiles(registrationRef));`);
  const registrations: RegistrationStore = {
    async hostId() { return hostId; },
    async register({ issuer, subject, clientId, label }) {
      return registration(db.prepare(`INSERT INTO profiles(registrationRef,issuer,subject,clientId,label) VALUES (?,?,?,?,?)
        ON CONFLICT(issuer,subject,clientId) DO UPDATE SET label=excluded.label RETURNING *`)
        .get(randomUUID(), issuer, subject, clientId, label));
    },
    async list() { return db.prepare("SELECT * FROM profiles ORDER BY rowid").all().map(registration); },
    async selected() {
      const ref = db.prepare("SELECT ref FROM selection WHERE singleton=1").get()?.ref;
      return typeof ref === "string" ? ref : null;
    },
    async select(ref) { db.prepare("INSERT OR REPLACE INTO selection VALUES(1,?)").run(ref); },
    async session(ref) {
      const row = db.prepare("SELECT * FROM profiles WHERE registrationRef=?").get(ref);
      if (!row) return null;
      const { epoch, state } = row;
      if (typeof epoch !== "number" || !Number.isSafeInteger(epoch) || (state !== "signed_out" && state !== "connected" && state !== "paused")) throw new Error("Invalid session");
      return { registration: registration(row), epoch, state };
    },
    async transition(prior: Session, state) {
      if (state === "paused" && prior.state !== "connected") return null;
      const { registrationRef, issuer, subject, clientId, label } = prior.registration;
      const epoch = state === "paused" ? prior.epoch : prior.epoch + 1;
      const result = db.prepare(`UPDATE profiles SET state=?, epoch=? WHERE registrationRef=? AND issuer=? AND subject=?
        AND clientId=? AND label=? AND state=? AND epoch=?`).run(state, epoch, registrationRef, issuer, subject, clientId, label, prior.state, prior.epoch);
      return result.changes ? { ...prior, epoch, state } : null;
    },
  };
  return { db, registrations, tokens: protectedTokens(dir, db, keyring, service), close: () => db.close() };
}
