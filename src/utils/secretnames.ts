// The names that say something is a secret: of files (.env, id_rsa, *.pem…) and of environment
// variables (GITHUB_TOKEN, DATABASE_URL…). This is the one list of each. The file tools, the git
// tool, the Files page, checkpoints, commits, attachments and promoted files go by the first; what
// the crew's commands and connectors are started without, and what the redactor learns the value
// of, by the second. tests/integration/secret-names.test.ts feeds every one of them the same table.
//
// Not here: the sandbox's list of your home folder's private places (PRIVATE_HOME in
// sandbox.service.ts). Those are places, not names: ~/.docker and ~/.codex hold sign-ins, while a
// repository's own .docker/ or .codex/ is ordinary code.
//
// No imports, so anything can use it.

// ---------- Files and folders ----------
// `*` stands for anything within a name. Any case: a disk that ignores case opens .ENV for .env
// (and, on a Mac, .ſsh for .ssh: hence the u flag, which folds those letters as well).
const FILES = [
  ".env*", "*.pem", "*.key", "*.p12", "*.pfx", "id_rsa*", "id_dsa*", "id_ed25519*", "id_ecdsa*",
  ".netrc", ".npmrc", ".pypirc", ".pgpass", ".git-credentials", ".vault-token", "credentials", "credentials.json",
];
const FOLDERS = [".ssh", ".aws", ".gnupg"];

const glob = (g: string) => g.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^]*");
const SECRET_NAME = new RegExp(`^(${[...FILES, ...FOLDERS].map(glob).join("|")})$`, "iu");

// Whether one part of a path (a file's name or a folder's) is a secret's.
export const secretName = (name: string): boolean => SECRET_NAME.test(name);
// Whether any part of a path is: a file kept in a folder with such a name is as secret as the folder.
export const secretPath = (path: string): boolean => path.split(/[\\/]+/).some(secretName);

// The same as git pathspecs, to put after "--".
const spec = (magic: string, globs: string[]) => globs.map((g) => `:(${magic},icase)**/${g}`);
const inside = (g: string) => `${g}/**`;
// For what the crew reads: whatever secretPath refuses, folders by those names included. From the top
// of the repository: git run in a folder inside it shows the whole of it when all it is given are
// excludes, and an exclude without "top" is only looked for under that folder.
export const SECRETS_UNREAD = spec("exclude,top,glob", [...FILES, ...FOLDERS].flatMap((g) => [g, inside(g)]));
// For what is saved (a commit, a checkpoint). Of the names in FILES only files, not what is in a
// folder called that: src/credentials/ or .envoy/ can be a project's own code, and leaving it out
// of a commit without a word would lose the work.
const SAVED = [...FILES, ...FOLDERS, ...FOLDERS.map(inside)];
export const SECRETS_UNSAVED = spec("exclude,glob", SAVED);
export const SECRETS_TRACKED = spec("glob", SAVED); // the same files, to find rather than leave out

// ---------- Environment variables ----------
// By the words in the name, wherever they stand (AWS_SECRET_ACCESS_KEY, PGPASSWORD, KEY_FOR_X), with
// the ordinary words that contain one left alone (AUTHOR, KEYBOARD, TOKENIZERS, ASKPASS, COMPAT).
const SECRET_VAR = new RegExp([
  "KEY(?!BOARD|MAP|TIMEOUT)", "TOKEN(?!IZ)", "SECRET", "CREDENTIAL", "(?<![A-Z])CREDS?(?![A-Z])",
  "PASSWORD", "PASSWD", "PASSPHRASE", "PASSCODE", "(?<!ASK|BY|COM)PASS(?![A-Z])", "_PWD$",
  "AUTH(?!ORS?(?![A-Z]))", "(?<!COM)PAT(?![A-Z])", "BEARER", "COOKIE", "JWT", "WEBHOOK",
  // Addresses that usually carry a password.
  "DSN", "CONN(ECTION)?_?STR", "(DATABASE|DB|POSTGRES(QL)?|PG|MYSQL|MARIADB|MONGO(DB)?|REDIS|VALKEY|AMQP|RABBITMQ|CLICKHOUSE)(_\\w+)?_?UR[IL](?![A-Z])",
].join("|"), "i");
// Named like one, and not: where a socket or a file is, and the names (not the values) of git settings.
const NOT_SECRET = /^(SSH_AUTH_SOCK|XAUTHORITY|GIT_CONFIG_KEY_\d+)$/i;

export const secretVar = (name: string): boolean => SECRET_VAR.test(name) && !NOT_SECRET.test(name);

// The password in an address (postgres://me:pass@host/db), whatever the variable is called.
export const passwordIn = (value: string): string | undefined =>
  /^\s*[a-z][a-z0-9+.-]*:\/\/[^\s/?#]*?:([^\s/?#]+)@/i.exec(value)?.[1];
