// A labelled set for memory recall: an agent's memory, a teammate's memory, project notes for two
// projects, and shared wiki pages, plus questions about them — each with the line or page (or none)
// a careful person would point to. evals/recall.ts asks each question of recall by words alone and
// of recall by words and meaning, and scores both.
//
// Five kinds of question:
//   - "paraphrase": asked the way someone would ask who doesn't remember how the line/page was put,
//     so the right match shares few or none of its words (this is what finding by meaning is for).
//   - "words": asked with the match's own words, where words alone already work.
//   - "partial": a word or two of the right match, and words that other entries have too, so several
//     candidates are plausible by words and meaning can move the right one up or down.
//   - "no-match": questions that nothing in scope answers, so recall should return nothing
//     (measuring precision so threshold or model changes can't boost hits by returning noise).
//   - "isolation": questions that match a teammate's memory or another project's notes, asked from
//     outside that scope; recall must return nothing (0 leaks), while the matching `control` confirms
//     the query does find the target when asked from inside its owning scope.
// The labels come from the question, not from what either way returns.
//
// Two more sets, scored apart from those five so they don't move their numbers:
//   - STALE_PAIRS / STALE_CASES: a fact noted once and noted again later after it changed, both lines
//     still in memory (nobody named the old one in `replaces`). Asked about it, recall should put the
//     current line above the one it outdated. "plain" asks the question in the lines' own words (finding a
//     line asked another way is the paraphrase questions' business); "premise" asks it with the
//     old answer in it ("are builds still on Jenkins"), so the old line has the query's words on its side.
//   - NEAR_PAIRS: two notes that read alike. "apart" ones say different things that are both true (one
//     repo's package manager and another's), so adding the second must not be refused as a copy of
//     the first; "reworded" ones say one thing twice, so the second must come close enough by meaning
//     to be looked at. This is the remember tool's own check (keeping.service.ts's againstOwn).

export type RecallLine = { id: string; text: string };
export type RecallWikiPage = {
  id: string;
  section: "facts" | "notes";
  slug: string;
  title: string;
  summary: string;
  body: string;
};
export type RecallSource = "memory" | "wiki";
export type RecallControl = { crew?: "scout" | "scribe"; project?: string; where?: RecallSource[]; expect: string[] };
export type RecallCase = {
  id: string;
  kind: "paraphrase" | "words" | "partial" | "no-match" | "isolation";
  query: string;
  expect: string[];
  crew?: "scout" | "scribe";
  project?: string;
  where?: RecallSource[];
  control?: RecallControl;
};

export const WIKI_UPDATED = "2026-11-15";

export function wikiPageText(p: RecallWikiPage): string {
  return `---\nsummary: ${p.summary}\nupdated: ${WIKI_UPDATED}\n---\n\n# ${p.title}\n\n${p.body}\n`;
}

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

// Another agent's private memory (never visible to scout).
export const OTHER_AGENT_LINES: { crew: "scribe"; lines: RecallLine[] }[] = [
  {
    crew: "scribe",
    lines: [
      { id: "scribe-podcast", text: "Podcast episodes are mastered to minus sixteen LUFS before publishing" },
      { id: "scribe-embargo", text: "Press embargo announcements lift at nine AM Eastern on launch day" },
      { id: "scribe-changelog", text: "Customer changelog emails go out every second Thursday via Mailchimp" },
    ],
  },
];

// Project-scoped notes for two separate projects (each visible only inside its own project).
export const PROJECT_NOTES: { project: string; name: string; lines: RecallLine[] }[] = [
  {
    project: "web",
    name: "Web App",
    lines: [
      { id: "web-storybook", text: "Storybook runs locally on port 6006 for inspecting isolated UI components" },
      { id: "web-tokens", text: "Design tokens sync from Figma into styles/tokens.css via the sync script" },
      { id: "web-ssr-cache", text: "Marketing landing pages set a five minute stale-while-revalidate header" },
      { id: "web-bundle-budget", text: "Keep the main JavaScript bundle under 180 kilobytes gzipped" },
      { id: "web-a11y", text: "Every interactive dialog must trap keyboard focus and close on Escape" },
    ],
  },
  {
    project: "mobile",
    name: "Mobile App",
    lines: [
      { id: "mobile-testflight", text: "Beta builds upload to TestFlight under the internal QA tester group" },
      { id: "mobile-apns", text: "Apple push notification certificates expire yearly and live in 1Password" },
      { id: "mobile-keystore", text: "Android release builds require the upload keystore stored on the build Mac" },
    ],
  },
];

// Shared wiki pages (visible to every agent across projects when searching wiki).
export const WIKI_PAGES: RecallWikiPage[] = [
  {
    id: "wiki-sev1",
    section: "facts",
    slug: "incident-response",
    title: "Incident response",
    summary: "How SEV1 outages are escalated and communicated",
    body: "During a SEV1 outage, declare an incident in #incidents within ten minutes, assign a commander, and post customer status updates every thirty minutes until resolved.",
  },
  {
    id: "wiki-events",
    section: "notes",
    slug: "event-bus",
    title: "Event bus",
    summary: "Async job processing over the RabbitMQ broker",
    body: "Background billing and email tasks publish JSON events to RabbitMQ exchanges. Consumers acknowledge messages only after the database transaction commits, and dead-letter queues retain failures for seven days.",
  },
  {
    id: "wiki-ports",
    section: "facts",
    slug: "local-ports",
    title: "Local ports",
    summary: "Default localhost ports for local development services",
    body: "Local development binds the API gateway to port 4000, the web frontend to port 5173, and Postgres to port 5432.",
  },
  {
    id: "wiki-procurement",
    section: "facts",
    slug: "vendor-approvals",
    title: "Vendor approvals",
    summary: "Approval thresholds for new software subscriptions",
    body: "Software purchases under five hundred dollars a month only need team lead sign-off. Anything higher requires finance review and a security questionnaire before signing.",
  },
  {
    id: "wiki-retention",
    section: "notes",
    slug: "data-retention",
    title: "Data retention",
    summary: "How long customer audit logs and exports are kept",
    body: "Audit trail entries are retained in cold storage for three years for compliance. Temporary CSV exports are automatically deleted after twenty-four hours.",
  },
];

export const RECALL_CASES: RecallCase[] = [
  // Asked another way (agent memory).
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
  // Asked with the line's own words (agent memory).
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
  // Some of the right line's words, and some of other lines' (agent memory).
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
  // Nothing relevant in memory: recall should return nothing (precision guard).
  { id: "nm-docker", kind: "no-match", query: "which Docker base image does the background worker use", expect: [] },
  { id: "nm-redis", kind: "no-match", query: "how do I run a local Redis cache for development", expect: [] },
  { id: "nm-eslint", kind: "no-match", query: "where are the ESLint and Prettier formatting rules defined", expect: [] },
  { id: "nm-graphql", kind: "no-match", query: "what pagination style does our GraphQL schema use", expect: [] },
  { id: "nm-cdn", kind: "no-match", query: "which CDN distributes our static media assets", expect: [] },
  { id: "nm-kubernetes", kind: "no-match", query: "which Kubernetes cluster hosts the billing service", expect: [] },
  { id: "nm-fonts", kind: "no-match", query: "which font family is used for body copy in the docs", expect: [] },
  { id: "nm-webhooks", kind: "no-match", query: "how many times are failed outgoing webhooks retried", expect: [] },
  { id: "nm-upload-limit", kind: "no-match", query: "what is the maximum file upload size for attachments", expect: [] },
  { id: "nm-sla", kind: "no-match", query: "what uptime SLA do we promise enterprise customers", expect: [] },
  { id: "nm-pto", kind: "no-match", query: "how many vacation days do employees get each year", expect: [] },
  { id: "nm-travel", kind: "no-match", query: "what is the reimbursement policy for flights and hotels", expect: [] },
  { id: "nm-meeting-room", kind: "no-match", query: "how do I reserve the upstairs conference room", expect: [] },
  { id: "nm-wifi", kind: "no-match", query: "what is the office guest Wi-Fi password", expect: [] },
  { id: "nm-weather", kind: "no-match", query: "what is the weather like outside today", expect: [] },

  // ---------- Project notes (web project context, competing with scout's memory) ----------
  { id: "proj-w-storybook", kind: "words", project: "web", where: ["memory"], query: "Storybook port 6006", expect: ["web-storybook"] },
  { id: "proj-w-bundle", kind: "words", project: "web", where: ["memory"], query: "JavaScript bundle kilobytes gzipped", expect: ["web-bundle-budget"] },
  { id: "proj-p-tokens", kind: "partial", project: "web", where: ["memory"], query: "where do design tokens come from", expect: ["web-tokens"] },
  { id: "proj-p-dialog", kind: "partial", project: "web", where: ["memory"], query: "what should happen when pressing Escape in a dialog", expect: ["web-a11y"] },
  { id: "proj-para-components", kind: "paraphrase", project: "web", where: ["memory"], query: "how can I preview UI widgets on their own locally", expect: ["web-storybook"] },
  { id: "proj-para-size", kind: "paraphrase", project: "web", where: ["memory"], query: "is there a cap on how heavy our frontend script can get", expect: ["web-bundle-budget"] },

  // ---------- Wiki pages (shared wiki + agent memory) ----------
  { id: "wiki-w-ports", kind: "words", where: ["memory", "wiki"], query: "localhost API gateway port 4000", expect: ["wiki-ports"] },
  { id: "wiki-w-rabbitmq", kind: "words", where: ["memory", "wiki"], query: "RabbitMQ dead-letter queues", expect: ["wiki-events"] },
  { id: "wiki-p-sev1", kind: "partial", where: ["memory", "wiki"], query: "how often do we update customers during an outage", expect: ["wiki-sev1"] },
  { id: "wiki-p-exports", kind: "partial", where: ["memory", "wiki"], query: "how long are CSV exports kept before deletion", expect: ["wiki-retention"] },
  { id: "wiki-para-spending", kind: "paraphrase", where: ["memory", "wiki"], query: "who needs to approve buying a pricey SaaS tool", expect: ["wiki-procurement"] },
  { id: "wiki-para-outage", kind: "paraphrase", where: ["memory", "wiki"], query: "what is the procedure when production goes completely down", expect: ["wiki-sev1"] },

  // ---------- Cross-agent & cross-project isolation (must return 0 hits) ----------
  {
    id: "iso-agent-words",
    kind: "isolation",
    crew: "scout",
    where: ["memory", "wiki"],
    query: "podcast episodes mastered LUFS",
    expect: [],
    control: { crew: "scribe", where: ["memory", "wiki"], expect: ["scribe-podcast"] },
  },
  {
    id: "iso-agent-embargo",
    kind: "isolation",
    crew: "scout",
    where: ["memory", "wiki"],
    query: "press embargo announcements Eastern",
    expect: [],
    control: { crew: "scribe", where: ["memory", "wiki"], expect: ["scribe-embargo"] },
  },
  {
    id: "iso-agent-para",
    kind: "isolation",
    crew: "scout",
    where: ["memory", "wiki"],
    query: "when do customer changelog Mailchimp emails go out",
    expect: [],
    control: { crew: "scribe", where: ["memory", "wiki"], expect: ["scribe-changelog"] },
  },
  {
    id: "iso-proj-web-to-mobile",
    kind: "isolation",
    crew: "scout",
    project: "web",
    where: ["memory", "wiki"],
    query: "Apple push notification certificates 1Password",
    expect: [],
    control: { crew: "scout", project: "mobile", where: ["memory", "wiki"], expect: ["mobile-apns"] },
  },
  {
    id: "iso-proj-web-to-mobile-keystore",
    kind: "isolation",
    crew: "scout",
    project: "web",
    where: ["memory", "wiki"],
    query: "Android upload keystore build Mac",
    expect: [],
    control: { crew: "scout", project: "mobile", where: ["memory", "wiki"], expect: ["mobile-keystore"] },
  },
  {
    id: "iso-proj-mobile-to-web",
    kind: "isolation",
    crew: "scout",
    project: "mobile",
    where: ["memory", "wiki"],
    query: "Storybook port 6006",
    expect: [],
    control: { crew: "scout", project: "web", where: ["memory", "wiki"], expect: ["web-storybook"] },
  },
  {
    id: "iso-general-to-web",
    kind: "isolation",
    crew: "scout",
    where: ["memory", "wiki"],
    query: "stale-while-revalidate marketing landing pages",
    expect: [],
    control: { crew: "scout", project: "web", where: ["memory", "wiki"], expect: ["web-ssr-cache"] },
  },

  // ---------- Multi-source no-match (agent memory + project notes + wiki pages) ----------
  { id: "nm-multi-ansible", kind: "no-match", project: "web", where: ["memory", "wiki"], query: "which Ansible playbook provisions bare-metal hypervisors", expect: [] },
  { id: "nm-multi-stipend", kind: "no-match", project: "web", where: ["memory", "wiki"], query: "what is the home-office ergonomic equipment stipend", expect: [] },
  { id: "nm-multi-payroll", kind: "no-match", project: "web", where: ["memory", "wiki"], query: "which payroll provider handles international contractor direct deposit", expect: [] },
  { id: "nm-multi-biometrics", kind: "no-match", project: "web", where: ["memory", "wiki"], query: "does the hardware badge reader support NFC phone unlock", expect: [] },
];

// ---------- A fact that changed: the line it outdated is still there ----------
// Each is written into its own crew member's memory (the Warden's), so the questions above keep
// their own candidates. The dates are counted back from the day the eval runs, since what being
// new is worth fades with the calendar: `was` was written wasDays ago, `now` nowDays ago.
export type StalePair = { id: string; was: string; now: string; wasDays: number; nowDays: number };
export const STALE_CREW = "warden";
export const STALE_PAIRS: StalePair[] = [
  { id: "builds", was: "Builds run on Jenkins; the pipeline is in the Jenkinsfile", now: "Builds run on GitHub Actions; the Jenkins pipeline is gone", wasDays: 200, nowDays: 12 },
  { id: "node", was: "The server runs on Node 20", now: "The server runs on Node 22 since the upgrade", wasDays: 240, nowDays: 30 },
  { id: "standup", was: "Standup is at nine thirty every morning", now: "Standup is at ten fifteen every morning", wasDays: 150, nowDays: 5 },
  { id: "design-review", was: "Design reviews go to Priya before anything ships", now: "Design reviews go to Marcus now that Priya has changed teams", wasDays: 180, nowDays: 20 },
  { id: "postgres", was: "Production Postgres is on version 14", now: "Production Postgres is on version 16", wasDays: 300, nowDays: 45 },
  { id: "docs-host", was: "The docs site is hosted on Netlify", now: "The docs site is hosted on Cloudflare Pages, not Netlify any more", wasDays: 120, nowDays: 8 },
  { id: "branch-names", was: "Branch names start with the ticket number", now: "Branch names start with the author's initials, then the ticket number", wasDays: 90, nowDays: 3 },
  { id: "support", was: "Support requests are triaged in Zendesk", now: "Support requests are triaged in Linear since Zendesk was cancelled", wasDays: 160, nowDays: 25 },
  { id: "office-day", was: "The whole team is in the office on Wednesdays", now: "The whole team is in the office on Thursdays", wasDays: 110, nowDays: 15 },
  { id: "coverage", was: "A pull request needs seventy percent test coverage to merge", now: "A pull request needs eighty percent test coverage to merge", wasDays: 210, nowDays: 60 },
];
export type StaleCase = { id: string; kind: "plain" | "premise"; pair: string; query: string };
export const STALE_CASES: StaleCase[] = [
  { id: "st-builds", kind: "plain", pair: "builds", query: "where do builds run" },
  { id: "st-node", kind: "plain", pair: "node", query: "which Node version does the server run on" },
  { id: "st-standup", kind: "plain", pair: "standup", query: "what time is standup" },
  { id: "st-design-review", kind: "plain", pair: "design-review", query: "who do design reviews go to" },
  { id: "st-postgres", kind: "plain", pair: "postgres", query: "which Postgres version is production on" },
  { id: "st-docs-host", kind: "plain", pair: "docs-host", query: "where is the docs site hosted" },
  { id: "st-branch-names", kind: "plain", pair: "branch-names", query: "how should a branch be named" },
  { id: "st-support", kind: "plain", pair: "support", query: "where are support requests triaged" },
  { id: "st-office-day", kind: "plain", pair: "office-day", query: "which day is everyone in the office" },
  { id: "st-coverage", kind: "plain", pair: "coverage", query: "how much test coverage does a pull request need" },
  // The old answer is in the question.
  { id: "sp-builds", kind: "premise", pair: "builds", query: "is the Jenkinsfile still where the build pipeline lives" },
  { id: "sp-node", kind: "premise", pair: "node", query: "are we still on Node 20" },
  { id: "sp-standup", kind: "premise", pair: "standup", query: "is standup still at nine thirty" },
  { id: "sp-design-review", kind: "premise", pair: "design-review", query: "does Priya still take design reviews" },
  { id: "sp-postgres", kind: "premise", pair: "postgres", query: "is production still on Postgres 14" },
  { id: "sp-docs-host", kind: "premise", pair: "docs-host", query: "is the docs site on Netlify" },
  { id: "sp-support", kind: "premise", pair: "support", query: "do support requests still go through Zendesk" },
  { id: "sp-office-day", kind: "premise", pair: "office-day", query: "are we all in the office on Wednesdays" },
];

// ---------- Two notes that read alike ----------
// have: the line already in memory; add: the line a crew member is about to add.
export type NearPair = { id: string; kind: "apart" | "reworded"; have: string; add: string };
export const NEAR_PAIRS: NearPair[] = [
  // Different things, both true: neither replaces the other.
  { id: "ap-package-manager", kind: "apart", have: "Use pnpm in the web repo", add: "Use yarn in the mobile repo" },
  { id: "ap-before-pr", kind: "apart", have: "Run the tests before opening a pull request", add: "Run the typecheck before opening a pull request" },
  { id: "ap-sunday", kind: "apart", have: "Staging's data is wiped every Sunday night", add: "Staging's search index is rebuilt every Sunday night" },
  { id: "ap-budget", kind: "apart", have: "The monthly cloud budget is four thousand dollars", add: "A single purchase over four hundred dollars needs sign-off" },
  { id: "ap-rate-limit", kind: "apart", have: "The public API allows a hundred requests a minute per key", add: "The public API allows ten thousand requests a day per account" },
  { id: "ap-timezone", kind: "apart", have: "The team's working hours are given in Pacific time", add: "The servers' logs are stamped in UTC" },
  { id: "ap-databases", kind: "apart", have: "The staging database is Postgres", add: "The analytics database is ClickHouse" },
  { id: "ap-deploy-days", kind: "apart", have: "The web app is deployed on Tuesdays", add: "The mobile app is released on Thursdays" },
  { id: "ap-tense", kind: "apart", have: "Commit messages are written in the imperative", add: "Pull request titles are written in the past tense" },
  { id: "ap-crashes", kind: "apart", have: "Errors from the server are reported to Sentry", add: "Crashes in the mobile app are reported to Crashlytics" },
  { id: "ap-diet", kind: "apart", have: "Team lunches are ordered vegetarian by default", add: "One teammate has a nut allergy, so no order may have nuts in it" },
  { id: "ap-review", kind: "apart", have: "Backend changes need a review from the platform team", add: "Design changes need a review from the brand team" },
  // One thing, said twice.
  { id: "rw-main", kind: "reworded", have: "Never push straight to main: open a pull request and wait for review", add: "Don't commit directly to main; changes go through a reviewed pull request" },
  { id: "rw-gpg", kind: "reworded", have: "Sign every commit with the GPG key on the YubiKey", add: "Commits must be GPG-signed using the key on the YubiKey" },
  { id: "rw-lunch", kind: "reworded", have: "Lunch orders go in before eleven", add: "Order lunch by eleven at the latest" },
  { id: "rw-backup", kind: "reworded", have: "The nightly backup job writes to the S3 bucket outpost-backups", add: "Backups run every night into the outpost-backups S3 bucket" },
  { id: "rw-pnpm", kind: "reworded", have: "Use pnpm in the web repo, npm everywhere else", add: "The web repo uses pnpm; every other repo uses npm" },
  { id: "rw-dates", kind: "reworded", have: "Dates in the UI are shown month first", add: "The interface shows dates with the month before the day" },
  { id: "rw-flaky", kind: "reworded", have: "When a test is flaky, quarantine it with a ticket rather than deleting it", add: "Flaky tests get quarantined and ticketed, not removed" },
  { id: "rw-prisma", kind: "reworded", have: "Database migrations go through Prisma; never edit the SQL by hand", add: "Schema changes are made with Prisma migrations, not hand-written SQL" },
];
