// The names that say something is a secret: of files (.env, id_rsa, *.pem…) and of environment
// variables (GITHUB_TOKEN, DATABASE_URL…). This is the one list of each. The file tools, the git
// tool, the Files page, checkpoints, commits, attachments, promoted files and the sandbox go by the
// first; what the crew's commands and connectors are started without, and what the redactor learns
// the value of, by the second. tests/integration/secret-names.test.ts feeds every one of them the same table.
//
// Not here: the sandbox's list of your home folder's private places (PRIVATE_HOME in
// sandbox.service.ts). Those are places, not names: ~/.docker and ~/.codex hold sign-ins, while a
// repository's own .docker/ or .codex/ is ordinary code.
//
// No imports, so anything can use it.

// ---------- Files and folders ----------
// `*` stands for anything within a name, `[!x]` for one character that isn't x: what a git pathspec
// and a regular expression can both say, so the two always agree. Any case: a disk that ignores case
// opens .ENV for .env (and, on a Mac, .ſsh for .ssh: hence the u flag, which folds those letters as well).

// Every name that starts so, but for those that end in one of `ends`. Nothing here can say "but not"
// (git can't put back what an exclude took out), so it's written as what the rest look like: a name
// whose end parts from every one of `ends` somewhere.
function startsWithout(start: string, ends: string[]): string[] {
  const out = [start];
  const grow = (tail: string) => {
    if (ends.includes(tail)) return;
    if (tail) out.push(start + tail);
    const before = [...new Set(ends.filter((e) => e.endsWith(tail)).map((e) => e[e.length - tail.length - 1]))];
    out.push(`${start}*[!${before.join("")}]${tail}`);
    for (const c of before) grow(c + tail);
  };
  grow("");
  return out;
}
// What an env file is copied from, committed with the values left blank; and the public half of a key.
const TEMPLATES = [".example", ".sample", ".template", ".dist"];
const FILES = [
  ...startsWithout(".env", TEMPLATES), "*.env", ".dev.vars",
  "*.pem", "*.key", "*.p12", "*.pfx", "*.ppk", "*.keystore", "*.jks", "*.kdbx",
  ...["id_rsa", "id_dsa", "id_ed25519", "id_ecdsa"].flatMap((k) => startsWithout(k, [".pub"])),
  ".netrc", ".npmrc", ".pypirc", ".pgpass", ".my.cnf", ".htpasswd", ".git-credentials", ".vault-token",
  "credentials", "credentials.json", "service-account*.json", "service_account*.json", "client_secret*.json",
  "secrets.yml", "secrets.yaml", "kubeconfig", "*.kubeconfig", "*.tfvars", "*.tfstate", "*.tfstate.backup", "wp-config.php",
];
const FOLDERS = [".ssh", ".aws", ".gnupg"];
// Names a file has when it holds secrets and a folder has when it holds code (pkg/kubeconfig/, .envoy/).
const CODE_FOLDER = /^(kubeconfig|\.envoy)$/i;

const glob = (g: string) => g.replace(/[.+?^${}()|\\]/g, "\\$&").replace(/\*/g, "[^]*").replace(/\[!/g, "[^");
const nameOf = (globs: string[]) => new RegExp(`^(${globs.map(glob).join("|")})$`, "iu");
const SECRET_NAME = nameOf([...FILES, ...FOLDERS]), SECRET_FOLDER = nameOf(FOLDERS);

// Whether one part of a path (a file's name, or a folder's) is a secret's.
export const secretName = (name: string): boolean => SECRET_NAME.test(name);
// The same of a part known to be a folder.
export const secretFolder = (name: string): boolean => SECRET_NAME.test(name) && !CODE_FOLDER.test(name);
// Whether any part of a path is. What's asked for by its path is refused in any folder with such a
// name (credentials/db.txt), code though it may be: whoever asked is told.
export const secretPath = (path: string): boolean => {
  const parts = path.split(/[\\/]+/);
  return parts.some((p, i) => (i < parts.length - 1 ? secretFolder : secretName)(p));
};

// The same as git pathspecs, to put after "--": files by those names, and what is in a folder of
// secrets. Not what is in a folder with a file's name: src/credentials/ or certs.key/ can be a
// project's own code, and leaving it out of a commit would lose the work, and out of a diff would
// hide a change from whoever reviews it.
const spec = (magic: string) => [...FILES, ...FOLDERS, ...FOLDERS.map((g) => `${g}/**`)].map((g) => `:(${magic},icase)**/${g}`);
// For what the crew reads. From the top of the repository: git run in a folder inside it shows the
// whole of it when all it is given are excludes, and an exclude without "top" is only looked for
// under that folder.
export const SECRETS_UNREAD = spec("exclude,top,glob");
// Whether those leave a path out, to say so.
export const secretUnread = (path: string): boolean => {
  const parts = path.split("/");
  return SECRET_NAME.test(parts[parts.length - 1]) || parts.some((p) => SECRET_FOLDER.test(p));
};
// For what is saved (a commit, a checkpoint).
export const SECRETS_UNSAVED = spec("exclude,glob");
export const SECRETS_TRACKED = spec("glob"); // the same files, to find rather than leave out

// ---------- Environment variables ----------
// By the words in the name, wherever they stand (AWS_SECRET_ACCESS_KEY, PGPASSWORD, KEY_FOR_X). KEY,
// PASS and the other short ones have to end a word, since so many ordinary words hold them.
const SECRET_VAR = new RegExp([
  "(?<!MON|HOC|JOC|DON|TUR|WHIS|HOT|LESS)KEYS?(?![A-Z])", "TOKEN(?!IZ)", "SECRET", "CREDENTIAL", "(?<![A-Z])CREDS?(?![A-Z])",
  "PASSWORD", "PASSWD", "PASSPHRASE", "PASSCODE", "(?<!ASK|BY|COM)PASS(?![A-Z])", "_PWD$", "(?<![A-Z])PW(?![A-Z])",
  "AUTH(?!ORS?(?![A-Z]))", "(?<!COM)PAT(?![A-Z])", "BEARER", "COOKIE", "JWT", "WEBHOOK", "_SK$",
  "MNEMONIC", "TOTP", "(OTP|MFA|2FA|WALLET|MASTER)_?SEED", "SEED_?PHRASE", "^(BW|OP)_SESSION(_|$)",
  // Addresses that usually carry a password.
  "DSN", "CONN(ECTION)?_?STR", "(DATABASE|DB|POSTGRES(QL)?|PG|MYSQL|MARIADB|MONGO(DB)?|REDIS|VALKEY|AMQP|RABBITMQ|CLICKHOUSE)(_\\w+)?_?UR[IL](?![A-Z])",
].join("|"), "i");
// Named like one, and not: where a socket, a file or a sign-in page is, a count of tokens, what a
// cache's keys start with, and the names (not the values) of git settings.
const NOT_SECRET = new RegExp(`^(${[
  "SSH_AUTH_SOCK", "XAUTHORITY", "GIT_CONFIG_KEY_\\d+", "SSH_KEY_PATH", "PASSWORD_STORE_DIR",
  "(\\w+_)?MAX_(\\w+_)?TOKENS?", "(\\w+_)?TOKENS?_(LIMIT|COUNT|BUDGET)", "(\\w+_)?KEY_PREFIX", "(\\w+_)?PRIMARY_KEY(_COLUMN)?",
  "(\\w+_)?CLIENT_ID", "(\\w+_)?COOKIE_(DOMAIN|NAME|PATH)", "(\\w+_)?(NEXT)?AUTH_URL",
].join("|")})$`, "i");

export const secretVar = (name: string): boolean => SECRET_VAR.test(name) && !NOT_SECRET.test(name);

// The secret in a value, whatever the variable is called: the password in an address
// (postgres://me:pass@host/db), a token in the place of the name (https://TOKEN@host: twenty
// characters or more, since https://me@host is only a name), and what follows password= or token=
// in an address or a list of settings (host=db password=x, ?token=x, -Dstore.password=x), unless
// that's another variable, or pwd= is followed by a folder.
export const passwordIn = (value: string): string | undefined =>
  /^\s*[a-z][a-z0-9+.-]*:\/\/[^\s/?#]*?:([^\s/?#]+)@/i.exec(value)?.[1]
  ?? /^\s*[a-z][a-z0-9+.-]*:\/\/([^\s/?#:@]{20,})@/i.exec(value)?.[1]
  ?? /(?:^|[^a-z])(?:\w*(?:password|passwd|secret|token|api_?key)|pwd(?!=["']?[/~.]))=(?!["']?\$)("[^"]+"|'[^']+'|[^\s&;,"']+)/i.exec(value)?.[1]?.replace(/^(["'])(.*)\1$/, "$2");
