// The secret store (src/services/outposts/secrets.service.ts): a secret goes in, comes back and is forgotten; "it isn't
// set" and "the store couldn't be read" are told apart; two outposts never see each other's; the
// value is never an argument of a command; and nothing throws when a store's tool is missing or
// broken. Every test here runs in a throwaway folder against the file or a stand-in for the
// system's tool: none of them asks your real keychain anything.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WINDOWS = process.platform === "win32";
process.env.OUTPOST_SECRETS = "file";
const camp = (name: string) => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), `mae-secrets-${name}-`)));
  mkdirSync(join(dir, "camp"));
  return dir;
};
const HOME = camp("a");
process.chdir(HOME);

const s = await import("./secrets.service.ts");
const { redact } = await import("../../utils/redact.ts");
type Ran = import("./secrets.service.ts").Ran;
type Run = import("./secrets.service.ts").Run;

const TOKEN = "ATATT-not-a-real-token-0001";
beforeEach(() => { process.chdir(HOME); process.env.OUTPOST_SECRETS = "file"; s.useSecretBackend(null); s.forgetSecretCacheForTests(); });
after(() => { s.useSecretBackend(null); });

// ---------- Stand-ins for the system's tools ----------
type Call = { file: string; args: string[]; input?: string; env?: Record<string, string> };
const OK: Ran = { status: 0, stdout: "", stderr: "" };
// /usr/bin/security, as it was measured to behave on a Mac: add reads its command from standard
// input, find prints the password and a newline, and a missing item is exit 44.
function fakeSecurity(broken?: Ran) {
  const items = new Map<string, string>();
  const calls: Call[] = [];
  const NOT_FOUND: Ran = { status: 44, stdout: "", stderr: "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.\n" };
  const run: Run = (file, args, opts = {}) => {
    calls.push({ file, args, input: opts.input });
    if (broken) return broken;
    if (args[0] === "-i") {
      const m = /^add-generic-password -a (\S+) -s (\S+) -X ([0-9a-f]+) -U\n$/.exec(opts.input ?? "");
      if (!m) return { status: 2, stdout: "", stderr: "usage\n" };
      items.set(`${m[2]}\n${m[1]}`, Buffer.from(m[3]!, "hex").toString("latin1"));
      return OK;
    }
    const key = `${args[args.indexOf("-s") + 1]}\n${args[args.indexOf("-a") + 1]}`;
    if (args[0] === "find-generic-password") return items.has(key) ? { status: 0, stdout: `${items.get(key)}\n`, stderr: "" } : NOT_FOUND;
    if (args[0] === "delete-generic-password") return items.delete(key) ? OK : NOT_FOUND;
    return { status: 2, stdout: "", stderr: "usage\n" };
  };
  return { run, items, calls };
}
const everywhere = (calls: Call[]) => calls.flatMap((c) => [c.file, ...c.args]).join(" ");

test("a secret goes in, comes back and is forgotten; the file is the last resort and says so", () => {
  assert.equal(s.secretBackend(), "file");
  assert.match(s.secretPlace(), /camp\/\.env\.secrets\.json, a file only you can read/);
  assert.deepEqual(s.readSecret("jira-token"), { state: "missing" });
  assert.equal(s.getSecret("jira-token"), undefined);

  assert.deepEqual(s.setSecret("jira-token", TOKEN), { ok: true });
  assert.deepEqual(s.readSecret("jira-token"), { state: "found", value: TOKEN });
  assert.equal(s.getSecret("jira-token"), TOKEN);
  if (!WINDOWS) assert.equal(statSync(s.SECRETS_FILE).mode & 0o777, 0o600); // (Windows has no owner-only mode)
  assert.deepEqual(s.setSecret("other.one", "second-secret-value"), { ok: true });
  assert.deepEqual(s.setSecret("jira-token", `${TOKEN}-new`), { ok: true });
  assert.equal(s.getSecret("jira-token"), `${TOKEN}-new`, "kept again, it's replaced");
  assert.equal(s.getSecret("other.one"), "second-secret-value");

  assert.deepEqual(s.deleteSecret("jira-token"), { ok: true });
  assert.deepEqual(s.readSecret("jira-token"), { state: "missing" });
  assert.equal(s.getSecret("other.one"), "second-secret-value", "forgetting one leaves the others");
  assert.deepEqual(s.deleteSecret("jira-token"), { ok: true }, "forgetting what isn't there is fine");
  assert.deepEqual(s.deleteSecret("other.one"), { ok: true });
  assert.equal(existsSync(s.SECRETS_FILE), false, "with nothing left to keep there's no file");
});

test("under a test runner the file is used whatever the machine has, unless the test asks for the system's store", () => {
  const was = { secrets: process.env.OUTPOST_SECRETS, camp: process.env.CAMP_SECRETS, ctx: process.env.NODE_TEST_CONTEXT };
  delete process.env.OUTPOST_SECRETS; delete process.env.CAMP_SECRETS;
  process.env.NODE_TEST_CONTEXT = was.ctx ?? "child-v8";
  try { assert.equal(s.secretBackend(), "file"); }
  finally {
    process.env.OUTPOST_SECRETS = was.secrets;
    if (was.camp !== undefined) process.env.CAMP_SECRETS = was.camp;
    if (was.ctx === undefined) delete process.env.NODE_TEST_CONTEXT;
  }
});

test("the switch has a CAMP_ name too, as every setting read from the environment does", () => {
  const was = process.env.OUTPOST_SECRETS;
  delete process.env.OUTPOST_SECRETS;
  process.env.CAMP_SECRETS = "file";
  try {
    assert.equal(s.secretBackend(), "file");
    assert.deepEqual(s.setSecret("camp-named", "kept-in-the-file-000001"), { ok: true });
    assert.ok(readFileSync(s.SECRETS_FILE, "utf8").includes("kept-in-the-file-000001"));
    assert.deepEqual(s.deleteSecret("camp-named"), { ok: true });
  } finally { delete process.env.CAMP_SECRETS; process.env.OUTPOST_SECRETS = was; }
});

test("every value kept or read is told to the redactor", () => {
  const value = "a-value-only-this-test-knows-7731";
  assert.ok(redact(`token ${value}`).includes(value), "not known before it's kept");
  s.setSecret("jira-token", value);
  assert.equal(redact(`token ${value}`), "token [redacted:jira-token]");
  // One this process didn't write (another run did) is known as soon as it's read.
  const other = "written-by-another-process-5520";
  writeFileSync(s.SECRETS_FILE, JSON.stringify({ items: { "jira-token": { plain: other } } }));
  assert.equal(s.getSecret("jira-token"), other);
  assert.equal(redact(`Basic ${other}`), "Basic [redacted:jira-token]");
  s.deleteSecret("jira-token");
});

test("what can't be kept is refused with a reason, never thrown", () => {
  for (const bad of ["", "Jira Token", "../x", "-x", "a".repeat(65), "a b"]) {
    assert.equal(s.setSecret(bad, TOKEN).ok, false, bad);
    assert.equal(s.readSecret(bad).state, "unreachable", bad);
    assert.equal(s.deleteSecret(bad).ok, false, bad);
  }
  assert.deepEqual(s.setSecret("jira-token", ""), { ok: false, why: "there's nothing to keep" });
  const long = s.setSecret("jira-token", "x".repeat(s.SECRET_MAX + 1));
  assert.ok(!long.ok && /too long to keep/.test(long.why));
  assert.equal(existsSync(s.SECRETS_FILE), false);
});

test("a damaged file reads as 'couldn't be read', not 'not set', and is set aside before it's replaced", () => {
  writeFileSync(s.SECRETS_FILE, '{ "items": { "jira-token": { "plain": "half-a-tok');
  const read = s.readSecret("jira-token");
  assert.equal(read.state, "unreachable");
  assert.match((read as { why: string }).why, /camp\/\.env\.secrets\.json can't be read/);
  assert.ok(!JSON.stringify(read).includes("half-a-tok"), "the reason never quotes the file");
  assert.deepEqual(s.setSecret("jira-token", TOKEN), { ok: true });
  assert.equal(s.getSecret("jira-token"), TOKEN);
  const aside = readdirSync("camp").filter((f) => f.startsWith(".env.secrets.json.damaged-"));
  assert.equal(aside.length, 1, "what was there is kept beside it, under a name that's still off limits");
  assert.match(readFileSync(join("camp", aside[0]!), "utf8"), /half-a-tok/);
  s.deleteSecret("jira-token");
});

test("two outposts never read or overwrite each other's secret", () => {
  const other = camp("b");
  assert.notEqual(s.secretService(HOME), s.secretService(other));
  assert.match(s.secretService(HOME), /^outpost\.mae-secrets-a-[a-z0-9-]+\.[0-9a-f]{10}$/);
  // Same folder name, different place: still two outposts.
  const twinA = join(camp("c"), "work"), twinB = join(camp("d"), "work");
  mkdirSync(twinA); mkdirSync(twinB);
  assert.notEqual(s.secretService(twinA), s.secretService(twinB));
  assert.equal(s.secretService(twinA), s.secretService(join(twinA, ".")), "one folder, however it's written");

  // The file: each outpost has its own.
  assert.ok(s.setSecret("jira-token", "token-of-outpost-a-0001").ok);
  process.chdir(other);
  assert.deepEqual(s.readSecret("jira-token"), { state: "missing" });
  assert.ok(s.setSecret("jira-token", "token-of-outpost-b-0002").ok);
  process.chdir(HOME);
  assert.equal(s.getSecret("jira-token"), "token-of-outpost-a-0001");
  s.deleteSecret("jira-token");
  process.chdir(other);
  assert.equal(s.getSecret("jira-token"), "token-of-outpost-b-0002");
  s.deleteSecret("jira-token");

  // One keychain shared by every outpost on the machine: an item each.
  const mac = fakeSecurity();
  s.useSecretBackend(s.keychainStore(mac.run));
  process.chdir(HOME);
  assert.ok(s.setSecret("jira-token", "token-of-outpost-a-0001").ok);
  process.chdir(other);
  assert.deepEqual(s.readSecret("jira-token"), { state: "missing" }, "the other outpost's token isn't this one's");
  assert.ok(s.setSecret("jira-token", "token-of-outpost-b-0002").ok);
  assert.equal(mac.items.size, 2);
  assert.deepEqual(s.deleteSecret("jira-token"), { ok: true });
  process.chdir(HOME);
  assert.deepEqual(s.readSecret("jira-token", { fresh: true }), { state: "found", value: "token-of-outpost-a-0001" });
  assert.deepEqual([...mac.items.keys()], [`${s.secretService(HOME)}\njira-token`]);
});

test("the keychain: the value goes in on standard input, never as an argument", () => {
  const mac = fakeSecurity();
  s.useSecretBackend(s.keychainStore(mac.run));
  assert.equal(s.secretBackend(), "keychain");
  assert.equal(s.secretPlace(), "the macOS keychain");
  assert.deepEqual(s.readSecret("jira-token"), { state: "missing" });
  assert.deepEqual(s.setSecret("jira-token", TOKEN), { ok: true });
  assert.deepEqual(s.readSecret("jira-token", { fresh: true }), { state: "found", value: TOKEN });

  assert.ok(mac.calls.every((c) => c.file === "/usr/bin/security"));
  const add = mac.calls.find((c) => c.args[0] === "-i")!;
  assert.deepEqual(add.args, ["-i"]);
  assert.equal(add.input, `add-generic-password -a jira-token -s ${s.secretService()} -X ${Buffer.from(TOKEN).toString("hex")} -U\n`);
  const argv = everywhere(mac.calls);
  assert.ok(!argv.includes(TOKEN) && !argv.includes(Buffer.from(TOKEN).toString("hex")), "nothing `ps` could show");
  assert.ok(!existsSync(s.SECRETS_FILE), "and nothing in a file");

  // Anything but plain ASCII is kept as base64, so it reads back exactly (security prints such a value as hex).
  for (const odd of ["pässwörd with spaces ✓ and more", "b64:looks-like-ours-already", "two\nlines of secret text"]) {
    assert.deepEqual(s.setSecret("odd", odd), { ok: true }, odd);
    assert.match(mac.items.get(`${s.secretService()}\nodd`)!, /^b64:[A-Za-z0-9+/=]+$/);
    assert.equal(s.readSecret("odd", { fresh: true }).value, odd);
  }
  assert.deepEqual(s.deleteSecret("jira-token"), { ok: true });
  assert.deepEqual(s.readSecret("jira-token", { fresh: true }), { state: "missing" });
  assert.deepEqual(s.deleteSecret("jira-token"), { ok: true }, "forgetting what isn't there is fine");
});

test("the keychain: a line too long for `security -i` is refused, not cut short", () => {
  const mac = fakeSecurity();
  const store = s.keychainStore(mac.run);
  // (The store-wide limit stops this sooner; the keychain's own check is what stands behind it.)
  assert.throws(() => store.set({ service: s.secretService(), name: "jira-token" }, "x".repeat(2100)), /too long for the keychain/);
  assert.equal(mac.calls.length, 0, "nothing was run");
  s.useSecretBackend(store);
  assert.equal(s.setSecret("jira-token", "x".repeat(s.SECRET_MAX)).ok, true, "the longest secret allowed fits");
  assert.ok(Buffer.byteLength(mac.calls.find((c) => c.args[0] === "-i")!.input!) < 4000);
});

test("a locked or unreachable keychain reads as 'couldn't be read', with why, and nothing throws", () => {
  const locked = fakeSecurity({ status: 36, stdout: "", stderr: "security: SecKeychainSearchCopyNext: User interaction is not allowed.\n" });
  s.useSecretBackend(s.keychainStore(locked.run));
  const read = s.readSecret("jira-token");
  assert.equal(read.state, "unreachable");
  assert.match((read as { why: string }).why, /the keychain is locked \(as it is over ssh/);
  assert.equal(s.getSecret("jira-token"), undefined);
  const kept = s.setSecret("jira-token", TOKEN);
  assert.ok(!kept.ok && /the keychain is locked/.test(kept.why));
  const gone = s.deleteSecret("jira-token");
  assert.ok(!gone.ok && /the keychain is locked/.test(gone.why));

  s.useSecretBackend(s.keychainStore(fakeSecurity({ status: null, stdout: "", stderr: "", failed: "timeout" }).run));
  assert.match((s.readSecret("jira-token") as { why: string }).why, /the keychain didn't answer/);
  s.useSecretBackend(s.keychainStore(fakeSecurity({ status: 50, stdout: "", stderr: "security: SecKeychainSearchCopyNext: The specified keychain could not be found.\n" }).run));
  assert.deepEqual(s.readSecret("jira-token"), { state: "unreachable", why: "the keychain said: The specified keychain could not be found" });
  // What a tool prints is never passed on if it could be a value.
  s.useSecretBackend(s.keychainStore(fakeSecurity({ status: 1, stdout: "", stderr: `security: bad value ${"abcDEF123456".repeat(4)}\n` }).run));
  assert.ok(!JSON.stringify(s.readSecret("jira-token")).includes("abcDEF123456"));
});

test("a store whose tool isn't installed says so; a store that throws is an answer, not a crash", () => {
  // The real runner, pointed at programs that don't exist.
  for (const store of [s.libsecretStore(undefined, "/nonexistent/secret-tool"), s.dpapiStore(undefined, "/nonexistent/powershell.exe")]) {
    s.useSecretBackend(store);
    const kept = s.setSecret("jira-token", TOKEN);
    assert.ok(!kept.ok && /isn't there to ask/.test(kept.why), JSON.stringify(kept));
  }
  assert.match((s.libsecretStore(undefined, "/nonexistent/secret-tool").get({ service: "outpost.x.0", name: "jira-token" }) as { why: string }).why, /the keyring isn't there to ask/);
  assert.equal(existsSync(s.SECRETS_FILE), false, "a secret that couldn't be encrypted isn't written plain instead");

  const boom = () => { throw new Error("the store fell over"); };
  s.useSecretBackend({ store: "keychain", cached: true, get: boom, set: boom, remove: boom });
  assert.deepEqual(s.readSecret("jira-token"), { state: "unreachable", why: "the store fell over" });
  assert.deepEqual(s.setSecret("jira-token", TOKEN), { ok: false, why: "the store fell over" });
  assert.deepEqual(s.deleteSecret("jira-token"), { ok: false, why: "the store fell over" });
});

test("kept means it read back: a store that loses or changes the value isn't trusted", () => {
  const held = new Map<string, string>();
  const lossy = (change: (v: string) => string | undefined) => s.useSecretBackend({
    store: "keychain", cached: true,
    get: ({ name }) => (held.has(name) ? { state: "found", value: held.get(name)! } : { state: "missing" }),
    set: ({ name }, value) => { const v = change(value); if (v === undefined) held.delete(name); else held.set(name, v); },
    remove: ({ name }) => { held.delete(name); },
  });
  lossy((v) => v.slice(0, 10)); // (what `security -i` does to a line that's too long)
  assert.deepEqual(s.setSecret("jira-token", TOKEN), { ok: false, why: "it didn't read back as it was written" });
  assert.equal(held.has("jira-token"), false, "the wrong value isn't left behind");
  assert.deepEqual(s.readSecret("jira-token"), { state: "missing" });
  lossy(() => undefined);
  assert.equal(s.setSecret("jira-token", TOKEN).ok, false);
  lossy((v) => v);
  assert.deepEqual(s.setSecret("jira-token", TOKEN), { ok: true });
});

test("an answer from a slow store is remembered for a minute, so the page's refreshes don't each run a program", () => {
  let asked = 0;
  let answer: import("./secrets.service.ts").SecretRead = { state: "found", value: TOKEN };
  s.useSecretBackend({ store: "keychain", cached: true, get: () => { asked++; return answer; }, set: () => {}, remove: () => {} });
  const t0 = 1_000_000;
  for (let i = 0; i < 5; i++) assert.equal(s.readSecret("jira-token", { now: t0 + i * 1000 }).value, TOKEN);
  assert.equal(asked, 1);
  s.readSecret("jira-token", { now: t0 + 59_000 });
  assert.equal(asked, 1);
  s.readSecret("jira-token", { now: t0 + 61_000 });
  assert.equal(asked, 2, "asked again after a minute");
  s.readSecret("jira-token", { now: t0 + 62_000, fresh: true });
  assert.equal(asked, 3, "and whenever a fresh answer is wanted");
  s.readSecret("another", { now: t0 + 62_000 });
  assert.equal(asked, 4, "each secret is remembered by itself");

  // A locked keychain is remembered too: nothing waits on it more than once a minute.
  answer = { state: "unreachable", why: "the keychain is locked" };
  assert.equal(s.readSecret("jira-token", { now: t0 + 200_000 }).state, "unreachable");
  assert.equal(s.readSecret("jira-token", { now: t0 + 201_000 }).state, "unreachable");
  assert.equal(asked, 5);

  // Keeping and forgetting change what's remembered at once.
  const held = new Map<string, string>();
  let gets = 0;
  s.useSecretBackend({
    store: "keychain", cached: true,
    get: ({ name }) => { gets++; return held.has(name) ? { state: "found", value: held.get(name)! } : { state: "missing" }; },
    set: ({ name }, value) => { held.set(name, value); },
    remove: ({ name }) => { held.delete(name); },
  });
  assert.equal(s.readSecret("jira-token").state, "missing");
  assert.ok(s.setSecret("jira-token", TOKEN).ok);
  const after = gets;
  assert.equal(s.getSecret("jira-token"), TOKEN, "not the 'missing' remembered from before");
  assert.ok(s.deleteSecret("jira-token").ok);
  assert.equal(s.readSecret("jira-token").state, "missing");
  assert.equal(gets, after, "and neither needed the store asked again");
});

test("the keyring (secret-tool): the value on standard input; nothing found isn't the same as no keyring", () => {
  const items = new Map<string, string>();
  const calls: Call[] = [];
  let down = false;
  const run: Run = (file, args, opts = {}) => {
    calls.push({ file, args, input: opts.input });
    if (down) return { status: 1, stdout: "", stderr: "secret-tool: Cannot autolaunch D-Bus without X11 $DISPLAY\n" };
    const key = args.slice(-4).join(" ");
    if (args[0] === "store") { items.set(key, opts.input ?? ""); return OK; }
    if (args[0] === "lookup") return items.has(key) ? { status: 0, stdout: items.get(key)!, stderr: "" } : { status: 1, stdout: "", stderr: "" };
    if (args[0] === "clear") { items.delete(key); return OK; }
    return { status: 2, stdout: "", stderr: "usage\n" };
  };
  s.useSecretBackend(s.libsecretStore(run));
  assert.equal(s.secretBackend(), "libsecret");
  assert.deepEqual(s.readSecret("jira-token"), { state: "missing" });
  assert.deepEqual(s.setSecret("jira-token", TOKEN), { ok: true });
  assert.deepEqual(s.readSecret("jira-token", { fresh: true }), { state: "found", value: TOKEN });
  assert.deepEqual(calls.find((c) => c.args[0] === "store")!.args.slice(-4), ["service", s.secretService(), "account", "jira-token"]);
  assert.equal(calls.find((c) => c.args[0] === "store")!.input, TOKEN);
  assert.ok(!everywhere(calls).includes(TOKEN), "nothing `ps` could show");
  down = true;
  assert.deepEqual(s.readSecret("jira-token", { fresh: true }), { state: "unreachable", why: "the keyring said: secret-tool: Cannot autolaunch D-Bus without X11 $DISPLAY" });
  down = false;
  assert.deepEqual(s.deleteSecret("jira-token"), { ok: true });
  assert.deepEqual(s.readSecret("jira-token", { fresh: true }), { state: "missing" });
});

// A stand-in for PowerShell's DPAPI calls: "encrypts" by wrapping, and only for one account.
function fakeDpapi(account = "me") {
  const calls: Call[] = [];
  const run: Run = (file, args, opts = {}) => {
    calls.push({ file, args, input: opts.input, env: opts.env });
    const script = Buffer.from(args[args.indexOf("-EncodedCommand") + 1]!, "base64").toString("utf16le");
    const data = Buffer.from(opts.env?.OUTPOST_SECRET_B64 ?? "", "base64").toString("latin1");
    if (script.includes("::Protect(")) return { status: 0, stdout: Buffer.from(`sealed for ${account}:${data}`, "latin1").toString("base64"), stderr: "" };
    if (script.includes("::Unprotect(") && data.startsWith(`sealed for ${account}:`)) return { status: 0, stdout: Buffer.from(data.slice(`sealed for ${account}:`.length), "latin1").toString("base64"), stderr: "" };
    return { status: 1, stdout: "", stderr: 'Exception calling "Unprotect" with "3" argument(s): "Key not valid for use in specified state."\n' };
  };
  return { run, calls };
}

test("Windows: the file holds only what's encrypted for your account, and the value is never an argument", () => {
  const win = fakeDpapi();
  s.useSecretBackend(s.dpapiStore(win.run, "powershell.exe"));
  assert.equal(s.secretBackend(), "dpapi");
  assert.match(s.secretPlace(), /camp\/\.env\.secrets\.json, encrypted for your Windows account/);
  const value = "pässwörd-or-token-✓-0001";
  assert.deepEqual(s.setSecret("jira-token", value), { ok: true });
  const file = readFileSync(s.SECRETS_FILE, "utf8");
  assert.ok(!file.includes(value) && !file.includes(Buffer.from(value).toString("base64")), "not the value, nor its base64");
  assert.deepEqual(Object.keys(JSON.parse(file).items["jira-token"]), ["dpapi"]);
  assert.deepEqual(s.readSecret("jira-token", { fresh: true }), { state: "found", value });
  const argv = everywhere(win.calls);
  assert.ok(!argv.includes(Buffer.from(value).toString("base64")) && !argv.includes(value), "nothing a process list could show");
  assert.ok(win.calls.every((c) => c.args.includes("-NonInteractive") && c.args.includes("-NoProfile")));

  // Another account (or the folder copied to another machine) can't undo it, and that's said.
  s.useSecretBackend(s.dpapiStore(fakeDpapi("someone else").run, "powershell.exe"));
  assert.deepEqual(s.readSecret("jira-token"), { state: "unreachable", why: "Windows couldn't decrypt it (it was kept by another Windows account, or on another machine)" });
  // Nor can the plain-file store pass it off as not set.
  s.useSecretBackend(null);
  assert.equal(s.readSecret("jira-token").state, "unreachable");
  s.useSecretBackend(s.dpapiStore(win.run, "powershell.exe"));
  assert.deepEqual(s.deleteSecret("jira-token"), { ok: true });
  assert.equal(existsSync(s.SECRETS_FILE), false);
});

test("Windows: a real round trip through DPAPI", { skip: WINDOWS ? false : "only Windows has DPAPI" }, () => {
  s.useSecretBackend(s.dpapiStore());
  const value = "real-dpapi-round-trip-✓-0001";
  assert.deepEqual(s.setSecret("selftest", value), { ok: true });
  assert.ok(!readFileSync(s.SECRETS_FILE, "utf8").includes("real-dpapi-round-trip"));
  assert.deepEqual(s.readSecret("selftest", { fresh: true }), { state: "found", value });
  assert.deepEqual(s.deleteSecret("selftest"), { ok: true });
  assert.deepEqual(s.readSecret("selftest", { fresh: true }), { state: "missing" });
});
