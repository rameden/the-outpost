// A service linked with one personal key (Linear's API key, Figma's access token): who's linked is
// kept in a small file under camp/, the key itself in the secret store (secrets.service.ts), in
// an item of this outpost's own. An environment variable, when it's set, is used instead.
//
// It's the same arrangement Jira's link has (jira.service.ts), less what Jira needs on its own: an
// address to check, and a token that once lived in its file and has to be moved out of it.
//
// The key is never sent to the page or put in a prompt, and wherever its value turns up in the
// camp's records it's replaced (src/utils/redact.ts).

import { existsSync, readFileSync, rmSync } from "node:fs";
import { writeJsonAtomic } from "../../utils/atomic.js";
import { registerSecret } from "../../utils/redact.js";
import { deleteSecret, readSecret, secretBackend, secretPlace, secretService, setSecret, type SecretStore } from "../outposts/secrets.service.js";

// What the page is told about a link: never the key.
export type KeyStatus<R> = {
  connected: boolean; source: "saved" | "environment" | null; who: R | null;
  tokenStore?: SecretStore; tokenPlace?: string; problem?: string;
};

// label: the service's name, as it's said ("Linear"). path: the record (camp/linear.json).
// secret: the key's name in the secret store. env: the environment variable that's used instead.
// keyName: what the key is called there ("API key", "access token").
export type KeyLinkSpec = { label: string; path: string; secret: string; env: string; keyName: string };

const TRY_AGAIN_MS = 10 * 60_000;

export function keyLink<R extends object>(spec: KeyLinkSpec) {
  const { label, path, secret, env, keyName } = spec;
  // A key that couldn't be taken out of the store when the link was undone: tried again now and
  // then, and said until it's gone. Kept per folder, as everything about a link is.
  const leftBehind = new Map<string, { at: number; why: string }>();

  function record(): R | null {
    if (!existsSync(path)) return null;
    try {
      const r = JSON.parse(readFileSync(path, "utf8")) as R | null;
      return r && typeof r === "object" ? r : null;
    } catch { return null; }
  }
  const fromEnvironment = (): string | null => process.env[env]?.trim() || null;

  // The key to call with, or why there isn't one.
  function key(now = Date.now()): { key?: string; problem?: string; who: R | null; source: KeyStatus<R>["source"] } {
    const e = fromEnvironment();
    if (e) { registerSecret(e, secret); return { key: e, who: null, source: "environment" }; }
    const who = record();
    if (!who) return { who: null, source: null };
    const read = readSecret(secret, { now });
    if (read.state === "found") { registerSecret(read.value, secret); return { key: read.value, who, source: "saved" }; }
    if (read.state === "unreachable") return { who, source: "saved", problem: `${label} is linked, but its ${keyName} can't be read from ${secretPlace()}: ${read.why}. Once that's put right ${label} works again by itself, within a few minutes; or link ${label} again in Settings → Connectors.` };
    return { who, source: "saved", problem: `${label} was linked, but its ${keyName} isn't in ${secretPlace()} any more. (It's kept for this folder on this machine, so it doesn't follow a folder that's moved or copied.) Link ${label} again in Settings → Connectors.` };
  }

  function stillThere(now = Date.now()): string | undefined {
    const here = process.cwd(), left = leftBehind.get(here);
    if (!left) return undefined;
    if (now - left.at >= TRY_AGAIN_MS) {
      const gone = deleteSecret(secret);
      if (gone.ok) { leftBehind.delete(here); return undefined; }
      leftBehind.set(here, { at: now, why: gone.why });
    }
    return `${label} is unlinked, but its ${keyName} couldn't be removed from ${secretPlace()}: ${leftBehind.get(here)!.why}. It's tried again every few minutes; you can also remove it there yourself (the item "${secretService()}").`;
  }

  function status(): KeyStatus<R> {
    const k = key();
    if (k.source === "environment") return { connected: true, source: "environment", who: null };
    const where = { tokenStore: secretBackend(), tokenPlace: secretPlace() };
    if (k.who) return { connected: !!k.key, source: "saved", who: k.who, ...where, ...(k.problem ? { problem: k.problem } : {}) };
    const problem = stillThere();
    return { connected: false, source: null, who: null, ...where, ...(problem ? { problem } : {}) };
  }

  // Keep a key that's been checked with the service: the key in the store, who it is in the file.
  // Throws (a message to show) if it can't be kept; then nothing is linked.
  function keep(who: R, value: string) {
    const kept = setSecret(secret, value); // (it's read back before this says ok)
    if (!kept.ok) {
      throw new Error(`${label} accepted that ${keyName}, but it couldn't be kept in ${secretPlace()}: ${kept.why}. Nothing was linked.`
        + (secretBackend() === "file" ? "" : " (To keep it in a file only you can read instead, start the camp with OUTPOST_SECRETS=file.)"));
    }
    try { writeJsonAtomic(path, who, { mode: 0o600 }); }
    catch (e) { deleteSecret(secret); throw e; } // (no link without its record: the key isn't left behind)
    registerSecret(value, secret);
    leftBehind.delete(process.cwd());
  }

  // Forget the link: who was linked, and the key.
  function forget() {
    const here = process.cwd();
    rmSync(path, { force: true });
    const gone = deleteSecret(secret);
    if (gone.ok) leftBehind.delete(here); else leftBehind.set(here, { at: Date.now(), why: gone.why });
  }

  // Whether it's linked at all (a key in the environment, or a link kept here), without reading the
  // store: a link whose key can't be read is still linked, and its tools say why when they're used.
  const linked = (): boolean => !!fromEnvironment() || !!record();

  return { key, status, keep, forget, record, linked, forgetTriesForTests: () => leftBehind.clear() };
}
