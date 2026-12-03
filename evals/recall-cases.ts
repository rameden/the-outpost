// A labelled set for memory recall: one crew member's memory, as a camp's might read, and
// questions about it, each with the line (or lines) a careful person would point to. evals/recall.ts
// asks each question of recall by words alone and of recall by words and meaning, and scores both.
//
// Three kinds of question. "paraphrase": asked the way someone would ask who doesn't remember how
// the line was put, so the right line shares few or none of its words (this is what finding by
// meaning is for). "words": asked with the line's own words, where words alone already work.
// "partial": a word or two of the right line, and words that other lines have too, so several lines
// are plausible by words and the right one may not come first: here meaning can move it either way.
// The labels come from the question, not from what either way returns.

export type RecallLine = { id: string; text: string };
export type RecallCase = { id: string; kind: "paraphrase" | "words" | "partial"; query: string; expect: string[] };

export const RECALL_LINES: RecallLine[] = [
  { id: "staging-vault", text: "Credentials for staging live in the vault under team/staging" },
  { id: "ship-day", text: "Ship on Tuesdays, after the release freeze lifts" },
  { id: "gpg", text: "Sign every commit with the GPG key on the YubiKey" },
  { id: "login-cookie", text: "The login form posts to /session and sets an httpOnly cookie" },
  { id: "token-expiry", text: "Auth tokens expire after 15 minutes; the refresh endpoint renews them" },
  { id: "no-main", text: "Never push straight to main: open a pull request and wait for review" },
  { id: "test-first", text: "Run npm test before opening a PR; CI is slow on Fridays" },
  { id: "palette", text: "The design palette uses teal for primary actions and amber for warnings" },
  { id: "pr-style", text: "PR descriptions stay short, with no headings" },
  { id: "prisma", text: "Database migrations go through Prisma; never edit the SQL by hand" },
  { id: "backup", text: "The nightly backup job writes to the S3 bucket outpost-backups" },
  { id: "pnpm", text: "Use pnpm in the web repo, npm everywhere else" },
  { id: "dates", text: "Dates in the UI are shown month first" },
  { id: "analytics-cron", text: "The analytics dashboard is fed by a cron job that runs at 3am UTC" },
  { id: "sentry", text: "Error reports go to Sentry; the project is called outpost-server" },
  { id: "flags", text: "Feature flags live in LaunchDarkly, keyed by the ticket number" },
  { id: "ios-min", text: "The mobile app's minimum iOS version is 17" },
  { id: "invoices", text: "Invoices are numbered by quarter, e.g. 2026-Q3-014" },
  { id: "lunch", text: "Lunch orders go in before eleven" },
  { id: "screenshots", text: "Screenshots for bug reports are taken at 2x and cropped to the window" },
  { id: "fts", text: "The search index is SQLite with FTS5, rebuilt if it's damaged" },
  { id: "rate-limit", text: "Rate limit on the public API is 100 requests a minute per key" },
  { id: "locales", text: "Translations are kept in locales/ as JSON, English is the source" },
  { id: "flaky", text: "When a test is flaky, quarantine it with a ticket rather than deleting it" },
  { id: "on-call", text: "Pager duty rotates weekly; the handover is Monday at ten" },
  { id: "staging-reset", text: "Staging's data is wiped every Sunday night" },
  // (Lines that share words with the ones above, so that words alone have more than one to choose from.)
  { id: "release-notes", text: "Release notes are drafted by the Scribe from the merged PRs" },
  { id: "staging-deploy", text: "Every merge to main deploys to staging on its own" },
  { id: "review-comments", text: "Review comments on a PR are answered before it's merged" },
  { id: "test-db", text: "The test database is reset before each CI run" },
  { id: "api-keys", text: "Keys for the public API are issued from the admin page" },
  { id: "consent-cookie", text: "The cookie consent banner's text is owned by legal" },
];

export const RECALL_CASES: RecallCase[] = [
  // Asked another way.
  { id: "cant-sign-in", kind: "paraphrase", query: "why do people keep getting logged out", expect: ["token-expiry", "login-cookie"] },
  { id: "test-secrets", kind: "paraphrase", query: "where are the passwords for the test environment kept", expect: ["staging-vault"] },
  { id: "deploy-day", kind: "paraphrase", query: "what day of the week do we deploy to production", expect: ["ship-day"] },
  { id: "verified-commits", kind: "paraphrase", query: "how do I get my commits to show as verified", expect: ["gpg"] },
  { id: "skip-review", kind: "paraphrase", query: "can I merge my change directly without anyone looking at it", expect: ["no-main"] },
  { id: "button-colour", kind: "paraphrase", query: "which colour should the buttons be", expect: ["palette"] },
  { id: "schema-change", kind: "paraphrase", query: "how do I alter the structure of the tables", expect: ["prisma"] },
  { id: "data-loss", kind: "paraphrase", query: "are we protected if the data gets lost", expect: ["backup"] },
  { id: "website-installer", kind: "paraphrase", query: "which package manager does the website use", expect: ["pnpm"] },
  { id: "crash-logs", kind: "paraphrase", query: "where do crashes get logged", expect: ["sentry"] },
  { id: "toggles", kind: "paraphrase", query: "how are unfinished features switched on and off", expect: ["flags"] },
  { id: "oldest-iphone", kind: "paraphrase", query: "what's the oldest iPhone software we still support", expect: ["ios-min"] },
  { id: "throttling", kind: "paraphrase", query: "how often can a customer hit our endpoints before being throttled", expect: ["rate-limit"] },
  { id: "intermittent", kind: "paraphrase", query: "a check fails only sometimes, what should I do about it", expect: ["flaky"] },
  { id: "food-cutoff", kind: "paraphrase", query: "what's the cutoff for getting food at midday", expect: ["lunch"] },
  { id: "other-languages", kind: "paraphrase", query: "where does the app's text in other languages come from", expect: ["locales"] },
  { id: "who-is-on-call", kind: "paraphrase", query: "who answers alerts at night this week", expect: ["on-call"] },
  { id: "date-format", kind: "paraphrase", query: "should it say 3/12 or 12/3", expect: ["dates"] },
  // Asked with the line's own words.
  { id: "w-staging-credentials", kind: "words", query: "staging credentials", expect: ["staging-vault"] },
  { id: "w-gpg", kind: "words", query: "GPG key", expect: ["gpg"] },
  { id: "w-prisma", kind: "words", query: "Prisma migrations", expect: ["prisma"] },
  { id: "w-sentry", kind: "words", query: "Sentry project name", expect: ["sentry"] },
  { id: "w-flags", kind: "words", query: "LaunchDarkly feature flags", expect: ["flags"] },
  { id: "w-invoices", kind: "words", query: "invoices numbered", expect: ["invoices"] },
  { id: "w-backup", kind: "words", query: "S3 backup bucket", expect: ["backup"] },
  { id: "w-rate-limit", kind: "words", query: "rate limit public API", expect: ["rate-limit"] },
  { id: "w-pnpm", kind: "words", query: "pnpm web repo", expect: ["pnpm"] },
  { id: "w-fts", kind: "words", query: "FTS5 search index", expect: ["fts"] },
  { id: "w-cron", kind: "words", query: "analytics cron job", expect: ["analytics-cron"] },
  { id: "w-screenshots", kind: "words", query: "bug report screenshots", expect: ["screenshots"] },
  // Some of the right line's words, and some of other lines'.
  { id: "p-release-day", kind: "partial", query: "when does a release go out", expect: ["ship-day"] },
  { id: "p-staging-data", kind: "partial", query: "what happens to the data on staging", expect: ["staging-reset"] },
  { id: "p-api-key", kind: "partial", query: "how do I get a key for the API", expect: ["api-keys"] },
  { id: "p-after-merge", kind: "partial", query: "what happens after I merge to main", expect: ["staging-deploy"] },
  { id: "p-ci-database", kind: "partial", query: "is the database cleaned between CI runs", expect: ["test-db"] },
  { id: "p-review", kind: "partial", query: "do I have to reply to every review comment", expect: ["review-comments"] },
  { id: "p-session-cookie", kind: "partial", query: "which cookie keeps someone logged in", expect: ["login-cookie"] },
  { id: "p-signing-key", kind: "partial", query: "which key signs a commit", expect: ["gpg"] },
  { id: "p-backup-time", kind: "partial", query: "when is the backup taken", expect: ["backup"] },
  { id: "p-before-pr", kind: "partial", query: "what should I run before a PR", expect: ["test-first"] },
  { id: "p-login-length", kind: "partial", query: "how long does a login last", expect: ["token-expiry"] },
  { id: "p-server-errors", kind: "partial", query: "where are the server's errors reported", expect: ["sentry"] },
  { id: "p-merged-notes", kind: "partial", query: "who writes up what was merged", expect: ["release-notes"] },
  // Short, with a word three or four lines have: words alone rank those by how new they are.
  { id: "p-staging-password", kind: "partial", query: "staging password", expect: ["staging-vault"] },
  { id: "p-reset-staging", kind: "partial", query: "reset staging", expect: ["staging-reset"] },
  { id: "p-staging-deployed", kind: "partial", query: "when is staging deployed", expect: ["staging-deploy"] },
  { id: "p-cookie-owner", kind: "partial", query: "who owns the cookie wording", expect: ["consent-cookie"] },
  // Words point at one line; another means much the same: meaning could pull the wrong one up.
  { id: "p-merged-prs", kind: "partial", query: "merged PRs", expect: ["release-notes"] },
  { id: "p-nightly-job", kind: "partial", query: "nightly job", expect: ["backup"] },
  { id: "p-ci-flaky", kind: "partial", query: "CI flaky", expect: ["test-first", "flaky"] },
];
