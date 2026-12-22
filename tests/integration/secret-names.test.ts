// One list of names that say "secret" (src/utils/secretnames.ts), and everything that goes by it. Each
// place is given the same table and must refuse all of it: a name one of them lets through is how a
// key gets out by the side door (there were seven lists once, and they disagreed).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("secret-names");

const SECRET_FILES = [
  ".env", ".env.local", ".envrc", ".ENV", "server.pem", "Server.PEM", "tls.key", "store.p12", "store.pfx", "id_rsa", "id_rsa.old", "id_dsa", "id_ed25519", "id_ecdsa",
  ".netrc", ".npmrc", ".pypirc", ".pgpass", ".git-credentials", ".vault-token", "credentials", "credentials.json",
  ".ssh/config", ".aws/config", ".gnupg/pubring.kbx", ".SSH/known_hosts",
  "prod.env", ".dev.vars", "release.keystore", "upload.jks", "putty.ppk", "vault.kdbx", "service-account-prod.json", "client_secret_12.json", "kubeconfig",
  "terraform.tfstate", "prod.tfvars", "secrets.yml", ".htpasswd", "wp-config.php", ".my.cnf", ".env.example.local", "id_rsa.pub.old",
];
const PLAIN_FILES = ["app.ts", "env.ts", "keyboard.ts", "key.ts", "credentials.ts", "ssh/config", "pem.md", "environment.json", "rsa.ts",
  // What an env file is copied from, a key's public half, and folders of code that share a file's name.
  ".env.example", ".env.sample", ".env.template", ".env.local.example", "id_rsa.pub", "id_ed25519_work.pub", ".envoy/envoy.yaml", "kubeconfig/loader.go"];

const SECRET_VARS = [
  "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "DATABASE_URL", "DATABASE_URI", "PGPASSWORD", "GITHUB_PAT", "PRIVATE_KEY", "MYSQL_PASSWD", "DB_PASSWD", "SUDO_PASS", "REDIS_URL", "MONGODB_URI",
  "SENTRY_DSN", "ANTHROPIC_API_KEY", "GH_TOKEN", "npm_config__authToken", "BASIC_AUTH", "GOOGLE_APPLICATION_CREDENTIALS", "SLACK_WEBHOOK", "KEY_FOR_X", "SSH_KEY_PASSPHRASE", "SESSION_COOKIE", "MY_JWT", "AZURE_STORAGE_CONNECTION_STRING",
  "BW_SESSION", "OP_SESSION_team", "STRIPE_SK", "ADMIN_PW", "TOTP_SEED", "MNEMONIC", "AWS_ACCESS_KEY_ID", "API_KEY2", "OPENAIKEY",
];
const PLAIN_VARS = ["PATH", "PWD", "OLDPWD", "HOME", "LANG", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "KEYBOARD_LAYOUT", "TOKENIZERS_PARALLELISM", "SSH_ASKPASS", "GIT_ASKPASS", "NODE_ENV", "EDITOR", "COMPAT_MODE", "PATTERN", "XAUTHORITY",
  "MONKEY", "HOCKEY", "LESSKEY", "KEYCHAIN", "MAX_TOKENS", "MAX_OUTPUT_TOKENS", "TOKEN_LIMIT", "CACHE_KEY_PREFIX", "PRIMARY_KEY_COLUMN", "OAUTH_CLIENT_ID",
  "COOKIE_DOMAIN", "NEXTAUTH_URL", "PASSWORD_STORE_DIR", "SSH_KEY_PATH", "PYTHONHASHSEED", "XDG_SESSION_ID"];

// ---------- A repository with every one of them, committed, then changed ----------
const box = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-names-")));
const repo = join(box, "names");
const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" });
// One folder each, since a disk that ignores case has only one of .env and .ENV.
const at = (name: string, i: number) => `d${i}/${name}`;
const files = SECRET_FILES.map(at), plain = PLAIN_FILES.map((n, i) => `p${i}/${n}`);
const fill = (word: string) => { for (const f of [...files, ...plain]) { mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), `${plain.includes(f) ? "plain" : "hidden"}-${word}\n`); } };
mkdirSync(repo);
git("init", "-q", "-b", "main");

const { addLink } = await import("../../src/services/projects/links.service.ts");
const { listFolder, previewFile, findFiles } = await import("../../src/services/projects/explorer.service.ts");
const { listFiles, searchText, useRipgrepForTests } = await import("../../src/services/projects/search.service.ts");
const { handEdits } = await import("../../src/services/projects/handedits.service.ts");
const { outsideFile } = await import("../../src/services/run/attachments.service.ts");
const { workingTree, snapshotBeforeShell, sealSnapshots } = await import("../../src/services/run/checkpoints.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { placeIn } = await import("../../src/services/reports/promote.service.ts");
const { withoutSecrets } = await import("../../src/tools/prtool.tool.ts");
const { gitFor } = await import("../../src/tools/git.tool.ts");
const { childEnv } = await import("../../src/services/run/sandbox.service.ts");
const { redact, forgetSecretsForTests } = await import("../../src/utils/redact.ts");
const { rememberSecrets } = await import("../../src/services/integrations/mcp.service.ts");
const { passwordIn, secretFolder, secretName, secretPath, secretUnread, secretVar, SECRETS_UNREAD } = await import("../../src/utils/secretnames.ts");
const { campPath, rl } = await import("../../src/tools/tools.tool.ts");
after(() => { rl.close(); rmSync(box, { recursive: true, force: true }); });
const link = addLink(repo, "write");
fill("one");
const untracked = await workingTree(repo);
git("add", "-A", "-f"); git("commit", "-qm", "one");

const refuses = (what: string, refused: (file: string) => boolean) => {
  assert.deepEqual(files.filter((f) => !refused(f)), [], `${what} let these through`);
  assert.deepEqual(plain.filter(refused), [], `${what} refused these, which are ordinary`);
};
const throws = (f: () => unknown, why: RegExp) => { try { f(); return false; } catch (e: any) { assert.match(e.message, why); return true; } };

test("the list itself: a part of a path, and the whole of it", () => {
  refuses("secretPath", secretPath);
  refuses("secretName and secretFolder", (f) => f.split("/").some((part, i, all) => (i < all.length - 1 ? secretFolder : secretName)(part)));
  // Git leaves out by its own reading of the patterns; what the git tool says it left out is by ours.
  const shown = new Set(git("ls-files", "-z", "--", ...SECRETS_UNREAD).split("\0"));
  assert.deepEqual([...files, ...plain].filter((f) => shown.has(f) === secretUnread(f)), []);
});

test("a folder that only shares a secret file's name: its code is in the diff, and the file tools say why they won't open it", () => {
  for (const f of ["src/credentials/login.ts", "certs.key/index.ts", "id_rsa/notes.md"]) {
    assert.equal(secretUnread(f), false, f);
    assert.equal(secretPath(f), true, f);
  }
  for (const f of ["x/.ssh/config", ".aws/sso/cache.json", "a/.gnupg/b/c"]) assert.equal(secretUnread(f), true, f);
});

test("file tools: reading and writing in a linked folder", () => {
  for (const mode of ["read", "write"] as const) refuses(`campPath (${mode})`, (f) => throws(() => campPath(`links/${link.name}/${f}`, mode), /secret/));
});

test("the Files page: marked in a listing, never opened, never found", async () => {
  refuses("listFolder", (f) => {
    const parts = f.split("/");
    return parts.some((name, i) => i > 0 && listFolder(repo, parts.slice(0, i).join("/")).entries.some((e) => e.name === name && e.secret === true)) || throws(() => previewFile(repo, f), /secret/);
  });
  refuses("previewFile", (f) => throws(() => previewFile(repo, f), /secret/));
  const found = new Set<string>();
  for (const f of [...files, ...plain]) for (const hit of await findFiles(repo, f.split("/").pop()!)) found.add(hit);
  refuses("findFiles", (f) => !found.has(f));
});

for (const rg of [true, false]) test(`search and file lists, with ripgrep ${rg ? "if it's here" : "off"}`, async () => {
  useRipgrepForTests(rg);
  try {
    const listed = new Set((await listFiles(repo)).files);
    refuses("listFiles", (f) => !listed.has(f));
    const hits = new Set((await searchText(repo, { pattern: "one", accept: () => true, max: 1000 } as any)).matches.map((m) => m.file));
    refuses("searchText", (f) => !hits.has(f));
  } finally { useRipgrepForTests(true); }
});

test("attaching a file from outside the outpost", () => {
  const loose = join(box, "loose"); // (a linked folder's files go by that folder's own rules)
  for (const f of [...files, ...plain]) { mkdirSync(dirname(join(loose, f)), { recursive: true }); writeFileSync(join(loose, f), "x\n"); }
  refuses("outsideFile", (f) => throws(() => outsideFile(join(loose, f)), /secret/));
});

test("what's copied into a kept test case", () => {
  refuses("placeIn", (f) => "why" in placeIn(`links/${link.name}/${f}`));
});

test("checkpoints and commits: new files, and ones already committed", async () => {
  const inTree = (tree: string) => new Set(git("ls-tree", "-r", "--name-only", "-z", tree).split("\0"));
  const fresh = inTree(untracked);
  refuses("a checkpoint of new files", (f) => !fresh.has(f));
  const tracked = inTree(await workingTree(repo));
  refuses("a checkpoint of committed ones", (f) => !tracked.has(f));
  // A project's own code in a folder that only shares a name with a secret file is kept.
  mkdirSync(join(repo, "src/credentials"), { recursive: true });
  writeFileSync(join(repo, "src/credentials/form.ts"), "export {};\n");
  assert.ok(inTree(await workingTree(repo)).has("src/credentials/form.ts"));
  rmSync(join(repo, "src"), { recursive: true });
});

test("the git tool: a path, rev:path, the index, and a whole commit", async () => {
  const run = async (subcommand: string, args: string[]) => String(await gitFor("scribe").run!({ subcommand, args, in: `links/${link.name}` }));
  for (const args of [(f: string) => [`HEAD:${f}`], (f: string) => [`:0:${f}`]]) {
    const said = new Map<string, string>();
    for (const f of [...files, ...plain]) said.set(f, await run("show", args(f)));
    refuses(`git show ${args("<file>")[0]}`, (f) => /off limits/.test(said.get(f)!));
    for (const f of files) assert.doesNotMatch(said.get(f)!, /hidden-/);
  }
  for (const [sub, args] of [["show", ["HEAD"]], ["log", ["-p"]]] as const) {
    const all = await run(sub, [...args]);
    refuses(`git ${sub}`, (f) => !all.includes(`b/${f}\n`));
    assert.doesNotMatch(all, /hidden-/);
  }
});

test("a pull request's diff, and what you changed by hand", async () => {
  await withExpedition({ id: "names-1" }, async () => { await snapshotBeforeShell(repo, () => `links/${link.name}`); writeFileSync(join(repo, "by-crew.ts"), "\n"); await sealSnapshots("names-1"); });
  fill("two");
  const kept = withoutSecrets(git("diff", "HEAD"));
  refuses("withoutSecrets", (f) => !kept.includes(`b/${f}\n`) || !kept.split("diff --git ").some((part) => part.includes(`b/${f}\n`) && /-two/.test(part)));
  assert.doesNotMatch(kept, /hidden-/);
  git("add", "-A", "-f"); git("commit", "-qm", "two");
  const edited = new Set((await handEdits(repo, link.name, ["names-1"])).files.map((f) => f.path));
  refuses("handEdits", (f) => !edited.has(f));
});

// ---------- Environment variables ----------
const refusesVars = (what: string, refused: (name: string) => boolean) => {
  assert.deepEqual(SECRET_VARS.filter((n) => !refused(n)), [], `${what} let these through`);
  assert.deepEqual(PLAIN_VARS.filter(refused), [], `${what} took these for secrets`);
};
// Set for the test, and put back as they were.
const withVars = (vars: Record<string, string>, work: () => void) => {
  const was = Object.fromEntries(Object.keys(vars).map((n) => [n, process.env[n]]));
  Object.assign(process.env, vars);
  try { work(); } finally { for (const [n, v] of Object.entries(was)) if (v === undefined) delete process.env[n]; else process.env[n] = v; }
};

test("variables: the list, and what commands, language servers and connectors are started with", () => {
  refusesVars("secretVar", secretVar);
  const value = (n: string) => `value-of-${n.toLowerCase()}`;
  withVars(Object.fromEntries([...SECRET_VARS, ...PLAIN_VARS.filter((n) => n !== "PATH" && n !== "HOME")].map((n) => [n, value(n)])), () => {
    const env = childEnv();
    refusesVars("childEnv", (n) => !(n in env));
    // Yours to let through, one at a time, by name.
    withVars({ CAMP_SHELL_ENV_ALLOW: "DATABASE_URL, GITHUB_PAT" }, () => {
      assert.deepEqual(SECRET_VARS.filter((n) => n in childEnv()), ["DATABASE_URL", "GITHUB_PAT"]);
    });
  });
  // Git's numbered settings: one with a secret goes whole, and the rest are numbered again.
  const pairs = [["user.name", "t"], ["http.https://example.com/.extraHeader", "Authorization: Basic aHVudGVyMg=="], ["url.https://me:hunter2hunter2@example.com/.insteadOf", "https://example.com/"], ["core.abbrev", "9"]];
  withVars({ GIT_CONFIG_COUNT: "4", ...Object.fromEntries(pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])) }, () => {
    const env = childEnv();
    assert.deepEqual(Object.keys(env).filter((n) => n.startsWith("GIT_CONFIG_")).sort().map((n) => env[n]), ["2", "user.name", "core.abbrev", "t", "9"]);
    assert.match(execFileSync("git", ["config", "--list"], { env, cwd: box, encoding: "utf8" }), /core\.abbrev=9/);
  });
  // An address with a password in it, under a name that says nothing.
  withVars({ NAMES_UPSTREAM: "https://me:hunter2hunter2@example.com/x", NAMES_PLAIN: "https://example.com/x" }, () => {
    assert.deepEqual(["NAMES_UPSTREAM", "NAMES_PLAIN"].map((n) => n in childEnv()), [false, true]);
  });
});

test("the secret in a value, whatever the variable is called", () => {
  for (const [value, secret] of [
    ["postgres://me:hunter2@db/x", "hunter2"], ["https://ghp_abcdefghijklmnop12@github.com/x", "ghp_abcdefghijklmnop12"], ["https://me@github.com/x", undefined],
    ["host=db user=me password=hunter2", "hunter2"], ["https://x.test/?a=1&token=abc123&b=2", "abc123"], ["https://x.test/?password=hunter2", "hunter2"],
    ["-Xmx1g -Djavax.net.ssl.trustStorePassword=changeit", "changeit"], ["password=/a+b/c", "/a+b/c"],
    ["max_tokens=5", undefined], ["PWD=/home/me", undefined], ["tokenizer=fast", undefined], ["a word about a token = a thing", undefined], ["password=$PGPASSWORD", undefined],
  ] as const) assert.equal(passwordIn(value), secret, value);
});

test("variables: the redactor learns the value of each, the environment's and a connector's", () => {
  const value = (n: string, at = "") => `${at}${n.toLowerCase()}-zq81-value`;
  forgetSecretsForTests();
  withVars(Object.fromEntries([...SECRET_VARS, ...PLAIN_VARS.filter((n) => n !== "PATH" && n !== "HOME")].map((n) => [n, value(n)])), () => {
    redact("");
    const known = (n: string) => !redact(`it is ${value(n)} here`).includes(value(n));
    refusesVars("redact", known);
  });
  forgetSecretsForTests();
  rememberSecrets({ command: "x", env: Object.fromEntries([...SECRET_VARS, ...PLAIN_VARS].map((n) => [n, value(n, "/srv/")])) } as any); // (a path: only the name says it's a secret)
  refusesVars("a connector's env", (n) => !redact(`it is ${value(n, "/srv/")} here`).includes(value(n, "/srv/")));
  forgetSecretsForTests();
});
