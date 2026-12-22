// The names that say something is a secret: of files (.env, id_rsa, *.pem…), of environment
// variables (GITHUB_TOKEN, DATABASE_URL…), and of a page's fields and an address's parameters
// (password, ?access_token=). This is the one list of each. The file tools, the git
// tool, the Files page, checkpoints, commits, attachments, promoted files and the sandbox go by the
// first; what the crew's commands and connectors are started without, and what the redactor learns
// the value of, by the second; what a bug report, a copied request and an address given to a model
// have masked, by the third (src/shared/masking.ts). tests/integration/secret-names.test.ts feeds every one of them the same table.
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

// ---------- Fields of a page, parameters of an address, fields of a body ----------
// Is a field's name a credential's? The page gives a field's name and its id with a space between,
// and each is judged on its own: either saying so is enough. By its words, split where the case
// changes and at anything that isn't a letter: "passenger_name", "businessName" and "footprint"
// hold "pass", "ssn" and "otp" and are none of them. A name written as one lowercase word
// (userpwd, secretkey, creditcardnumber) has no such places to split at, so the stems that are
// nobody's ordinary word are looked for inside a word as well.
//
// The two ways of being wrong don't cost the same. A credential that's missed is in a report for
// whoever reads it; a field masked for nothing loses its value and holds pictures back. So a name
// that could be either is masked, and what's let off is only what says plainly it's something else.
//
// A word that is one, whole:
const CREDENTIAL_WORD = /^(pass|pw|mfa|otp|totp|ssn|cvv|cvc|credentials?|mnemonic|senha|sifre|parola|heslo|haslo|salasana)$/;
// A stem that is one wherever it's written in a word. (secret and token only at a word's end, otp
// at its start or end, and ssn, pass and pin at its start or after a word that says whose:
// "secretary", "tokenizer", "otpimize", "footprint", "businessname", "assn", "lessn", "compass",
// "spinner".)
const WHOSE = "new|old|user|current|confirm|my|your|login|account|admin|member|employee|customer|full|tax";
const CREDENTIAL_STEM = new RegExp([
  "password|passwd|passwort|kennwort|wachtwoord|losenord|contrasen|motdepasse|passcode|passphrase|pwd|apikey|secretkey|authorization|creditcard|cardnumber|verificationcode|securitycode|socialsecurity",
  `secret$|token$|^ssn|^(${WHOSE})ssn$|^(${WHOSE}|root|db)pass$|otp$|^otp(code|token|value|auth|secret|key|pass|pin|sms)$`,
  `^(${WHOSE}|card|atm|verify|security|debit|credit|sim|enter)pin$|pin(number|num|no)$`,
].join("|"));
// Words that are one together, written apart or run together, from where a word starts:
// api_key, accessKey, card-number, credit_card, one_time_code, twoFactorCode, verifyCode, mot_de_passe.
const CREDENTIAL_RUN = /^((api|access|private|secret|auth|encryption|signing)key|card(num|number|cvc|cvv|csc|code|pin)|cc(num|number|cvc|cvv|csc|code)|creditcard|debitcard|onetime|twofactor|motdepasse|socialsecurity|(seed|recovery|backup|mnemonic)phrase|(verify|verification|security|auth|access|sms|mfa|login|confirmation|recovery|backup)code)/;
// A PIN is one where the name ends with it or goes on to say so, and not where it's a pin on a
// map ("map_pin", "drop-pin", "pin-to-top"), nor a PIN code, which is a postcode in India and on
// every address form there. CSC is a card's code alone or as a code, and otherwise most often
// country, state and city; TAN is a bank's code the same way, and otherwise a colour.
const PIN_THEN = /^(number|num|no|confirm|confirmation|again|entry|digits?)$/, NOT_A_PIN = /^(map|drop|dropped|push|location|marker|geo|hair|safety|bowling)$/, CSC_THEN = /^(code|number|num|no)$/;
// What a name ends in when it's about a credential and can't be holding one, as a word or run on
// to the end of one (creditcardtype, pwdless). Only endings whose value is something else by its
// nature: a number of them or of their characters (count, length; and as an API names how many
// it may use: max, total, limit, budget, as in token_limit), a measure (strength), a time
// (expiry, expires, expiration, ttl), a yes or no (enabled, required), which kind out of a few
// (type: bearer, visa), and words that are shown to anyone who asks and aren't the credential (a
// hint, a security question; its answer is masked). Anything else it ends in could be where the
// credential itself goes (secret_url, token_link, otp_email, secret_name, password_mode), and is
// masked.
const ABOUT = "count|max|total|limit|budget|question|hint|length|strength|expiry|expires|expiration|ttl|types?|enabled|required";
const ABOUT_ONE = new RegExp(`^(${ABOUT})$`), ABOUT_RUN = new RegExp(`(password|passwd|pwd|token|secret|creditcard|card|key|otp|pin|mfa|code)(${ABOUT}|less)$`);
// And what only says what the element is: txtPasswordId, secret-input-id, password_field.
const ELEMENT_WORD = /^(id|input|field|box|txt|text|value|ctrl|control|el|elem|element)$/;
// (Written in other letters, where there are no words to split.)
const CREDENTIAL_ELSEWHERE = /пароль|密码|密碼|パスワード|비밀번호|كلمة|סיסמ/;
function credentialToken(token: string): boolean {
  if (CREDENTIAL_ELSEWHERE.test(token.toLowerCase())) return true;
  const latin = token.replace(/ł/g, "l").replace(/Ł/g, "L").replace(/ß/g, "ss").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/2fa/gi, " twofactor ");
  const words = latin.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter(Boolean);
  while (words.length > 1 && ELEMENT_WORD.test(words.at(-1)!)) words.pop();
  while (words.length > 1 && ELEMENT_WORD.test(words[0])) words.shift();
  const last = words.length - 1;
  const is = (w: string, i: number) =>
    CREDENTIAL_WORD.test(w) || CREDENTIAL_STEM.test(w) || CREDENTIAL_RUN.test(words.slice(i, i + 4).join(""))
    || (w === "pin" && (i === last || PIN_THEN.test(words[i + 1])) && !(i > 0 && NOT_A_PIN.test(words[i - 1])))
    || ((w === "csc" || w === "tan") && (i === last || CSC_THEN.test(words[i + 1])));
  const at = words.findIndex(is);
  if (at < 0) return false;
  // What it's about, unless the last word is itself one (password_reset_token).
  if (ABOUT_RUN.test(words[last])) return false;
  return !(at < last && ABOUT_ONE.test(words[last]) && !is(words[last], last));
}
export const credentialName = (name: string): boolean => name.split(/\s+/).some((token) => !!token && credentialToken(token));

// The same of a parameter (of an address, of a posted form) and of a field in a request's or an
// answer's body. Looked for more widely: masking the wrong one costs a value in a report, where
// masking the wrong field of a page costs every picture after it. Some are looked for anywhere in
// the name, some as one of its words, and the ones too short or too ordinary for either (postcode,
// keyword, design) as the whole of it.
const ANYWHERE = /pass(word|wd)?|pwd|secret|token|api[-_ ]?key|authorization|credential|card[-_ ]?(num|number)|cvv|cvc|ssn|otp|signature|sess(ion)?[-_ ]?id/i;
const REQUEST_WORD = /^(session|sess|sid|sessid|auth|jwt|hmac|sig|signature|secrets|csrf|xsrf|cookies?|assertion|samlart|nonce)$/;
// (Policy and Key-Pair-Id are half of what signs a CloudFront link, oobCode is Firebase's emailed
// link, hdnea and hdnts Akamai's, and _wpnonce WordPress's.)
const WHOLE_NAME = /^(code|key|saml_?(request|response)|policy|key-?pair-?id|oob_?code|code_?verifier|hdne[ac]|hdnts|_?wp_?nonce)$/i;
const wordsIn = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
export const wholeParam = (name: string): boolean => WHOLE_NAME.test(name.trim());
export const requestWord = (name: string): boolean => wordsIn(name).some((w) => REQUEST_WORD.test(w));
// The names a sign-in's one-off value goes under that are ordinary words as often: OAuth's state and
// SAML's RelayState, a CAS ticket. Which it is is up to the value: a word or a few (open,
// in_progress), a number, a ticket's key (OUT-12) is what it says; anything else is taken for the
// sign-in's, since what's masked by mistake is only a word lost.
const EITHER = /^(state|relaystate|tickets?)$/;
const spelled = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };
// Words, numbers and the marks between them, with nothing in it that's mixed as a key is.
export const readsAsWords = (value: string): boolean => /^[ ,.:_-]*(?:(?:(?:[A-Z]?[a-z]{1,16}|[A-Z]{1,16}|(?:[A-Z][a-z]{2,16}){1,4})\d{0,3}|r?\d{1,12})(?:[ ,.:_-]+|$))*$/.test(value);
export const signInValue = (name: string, value: string): boolean => {
  const v = spelled(value).trim();
  // (No key has a space in it: a sentence is a body's own words.)
  return !!v && !/^\[(masked|redacted)/.test(v) && EITHER.test(wordsIn(spelled(name)).at(-1) ?? "") && !/\s/.test(v) && !readsAsWords(v);
};
export const secretParam = (name: string): boolean => {
  let n = name;
  try { n = decodeURIComponent(name.replace(/\+/g, " ")); } catch { /* as it is */ }
  return ANYWHERE.test(n) || wholeParam(n) || requestWord(n) || credentialName(n);
};
