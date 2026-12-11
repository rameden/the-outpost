// A stand-in for the machine's keychain (a SecretBackend for secrets.service.ts's useSecretBackend),
// so a test can see where a secret was kept without touching a real one. It can be locked (nothing
// reads or writes), or refuse to keep anything while it still reads.
import type { SecretBackend, SecretItem } from "../../src/services/outposts/secrets.service.ts";

export type StandInKeychain = SecretBackend & {
  items: Map<string, string>; // by "<service> / <name>"
  locked: boolean; refuses: boolean;
  has(name: string): string | undefined; // the value kept under this name, for any outpost
};

export function standInKeychain(): StandInKeychain {
  const items = new Map<string, string>();
  const id = (i: SecretItem) => `${i.service} / ${i.name}`;
  const k: StandInKeychain = {
    items, locked: false, refuses: false,
    store: "keychain", cached: false,
    get(i) {
      if (k.locked) return { state: "unreachable", why: "the keychain is locked" };
      const value = items.get(id(i));
      return value === undefined ? { state: "missing" } : { state: "found", value };
    },
    set(i, value) {
      if (k.locked || k.refuses) throw new Error("the keychain is locked");
      items.set(id(i), value);
    },
    remove(i) {
      if (k.locked) throw new Error("the keychain is locked");
      items.delete(id(i));
    },
    has(name) {
      for (const [key, value] of items) if (key.endsWith(` / ${name}`)) return value;
      return undefined;
    },
  };
  return k;
}
