import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { keychainStore, libsecretStore, secretBackend, secretService, type SecretBackend } from "../outposts/secrets.service.js";
import type { TokenSet, TokenStore } from "./contracts.js";

function unavailable(): never { throw new Error("Protected credentials unavailable"); }
function osStore() {
  switch (secretBackend()) {
    case "keychain": return keychainStore();
    case "libsecret": return libsecretStore(undefined, "/usr/bin/secret-tool");
    default: return unavailable();
  }
}

// One SQLite write lock per registration. No synchronous busy wait while the holder awaits HTTP;
// closing the connection (including process death) releases the lock without a stale lease.
async function exclusive<T>(path: string, work: () => Promise<T>) {
  const lock = new DatabaseSync(path);
  try {
    const until = Date.now() + 60_000;
    for (;;) {
      try { lock.exec("BEGIN IMMEDIATE"); break; }
      catch (error) {
        if (!(error instanceof Error && "errcode" in error && error.errcode === 5) || Date.now() >= until) throw error;
        await delay(20);
      }
    }
    return await work();
  } finally { lock.close(); }
}

function valid(value: unknown): value is TokenSet {
  return !!value && typeof value === "object" && "epoch" in value && Number.isSafeInteger(value.epoch)
    && "expiresAtMs" in value && Number.isSafeInteger(value.expiresAtMs)
    && "accessToken" in value && typeof value.accessToken === "string" && /^[!-~]+$/.test(value.accessToken)
    && "refreshToken" in value && typeof value.refreshToken === "string" && /^[!-~]+$/.test(value.refreshToken)
    && "grantedScopes" in value && Array.isArray(value.grantedScopes) && value.grantedScopes.every(s => typeof s === "string");
}

// Token pairs can exceed the Mac keychain adapter's line limit. Keep only a per-profile sealing
// key there (uncached); replace the entire authenticated ciphertext in one SQLite statement.
export function protectedTokens(dir: string, db: DatabaseSync, store = osStore(), service = secretService(dir)): TokenStore {
  if (store.store === "file") unavailable();
  db.exec("CREATE TABLE IF NOT EXISTS sealed (ref TEXT PRIMARY KEY, envelope BLOB NOT NULL) STRICT");
  const item = (ref: string) => ({ service, name: `chatgpt-${ref}` });
  function key(ref: string, create: boolean) {
    let result = store.get(item(ref));
    if (create && result.state === "missing") {
      store.set(item(ref), randomBytes(32).toString("hex"));
      result = store.get(item(ref));
    }
    if (result.state !== "found" || !/^[a-f0-9]{64}$/.test(result.value)) unavailable();
    return Buffer.from(result.value, "hex");
  }
  function check(ref: string) { if (!/^[a-f0-9-]{36}$/.test(ref)) unavailable(); }
  return {
    async exclusive(ref, work) { check(ref); return exclusive(join(dir, `${ref}.lock`), work); },
    async read(ref) {
      check(ref);
      const row = db.prepare("SELECT envelope FROM sealed WHERE ref=?").get(ref);
      if (!row) return null;
      try {
        const data = row.envelope;
        if (!(data instanceof Uint8Array)) unavailable();
        const cipher = createDecipheriv("aes-256-gcm", key(ref, false), data.slice(0, 12));
        cipher.setAAD(Buffer.from(ref));
        cipher.setAuthTag(data.slice(12, 28));
        const value: unknown = JSON.parse(Buffer.concat([cipher.update(data.slice(28)), cipher.final()]).toString());
        return valid(value) ? value : unavailable();
      } catch { return unavailable(); }
    },
    async replace(ref, next) {
      check(ref);
      try {
        if (!next) {
          db.prepare("DELETE FROM sealed WHERE ref=?").run(ref);
          store.remove(item(ref));
          return;
        }
        if (!valid(next)) unavailable();
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", key(ref, true), iv);
        cipher.setAAD(Buffer.from(ref));
        const encrypted = Buffer.concat([cipher.update(JSON.stringify(next)), cipher.final()]);
        const result = db.prepare(`INSERT OR REPLACE INTO sealed SELECT registrationRef, ? FROM profiles
          WHERE registrationRef=? AND epoch=? AND state!='signed_out'`).run(Buffer.concat([iv, cipher.getAuthTag(), encrypted]), ref, next.epoch);
        if (!result.changes) unavailable();
      } catch { unavailable(); }
    },
  };
}
