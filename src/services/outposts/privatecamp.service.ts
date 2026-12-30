// What in an outpost's own camp/ is private to it and to you: no crew member's file tools, git tool or
// sandboxed command reads it (campRules and sandboxUnreadable in tools.tool.ts, tools/git.tool.ts).
// Names only, and nothing imported, so whoever keeps something out can go by the one list. Another
// outpost's camp/ is off limits whole (camps.service.ts), and its private files by these names too.

// Camp files that can hold tokens (connector env, the phone topic). Nobody's file tools read them.
export const PRIVATE_CAMP_FILES = new Set([
  "mcp.json", "settings.json", "jira.json", "gcal.json", "providers.json", "triggers.json", // jira.json says whose Jira is linked (and, in a link made before secrets.service.ts, its token); gcal.json your Google Calendar link (and, in one written before secrets.service.ts, its secrets); providers.json your other models' keys; triggers.json what starts work on its own
  "mcp-auth.json", // which authorization server each remote MCP server signs you in with, and the scopes granted (the tokens are in the credential store)
  "mcp-pins.json", // each MCP server's tools as you accepted them: a crew member that could write it could accept a changed tool for you
  "page-writes.jsonl", // what the page itself changed through a connector, as you, and what the connector answered (pagewrites.store.ts): one written by hand could have a post taken for made, or made twice
  "linear.json", "figma.json", // who's linked to Linear and to Figma: their name, email and organisation (the key and token are in the credential store)
  "slack.json", "gateway.json", "gateway-runs.json", // slack.json says who may talk to your Slack app (and, in one written before its tokens went to secrets.service.ts, the tokens); gateway.json which Slack thread is which conversation, and gateway-runs.json where each answer still owed goes
  ".env.secrets.json", // where secrets.service.ts keeps a token on a machine with no credential store of its own (its .env name already hides it; this says so twice)
  ".token", // mission control's access token: with it, a command could drive the camp as you
  ".chart-key", // the star chart's key, for when it's reached from another machine: with it, a page could start outposts and sign in to them
  ".server.json", // which process is this outpost's server (claim.service.ts): one written by hand could keep the outpost from starting, or let two servers have it
  ".update-unfinished.json", // what an update has left to do (update.service.ts): taken away by hand, new code would start without its packages
  // The camp's own records of every conversation: what you asked, what each agent answered (other
  // agents' private work included), what was kept in memory, and how you rated it.
  "feed.jsonl", "threads.jsonl", "quest-log.jsonl", "conversations.json", "memory-log.jsonl", "feedback.jsonl", "limits.json",
  "notes.json", // your own notes (notes.store.ts): the crew sees one only when you put it in a message
  "tickets.json", // Outpost tickets (tickets.service.ts): the crew reads and files them through its `tickets` tool, which checks what it writes
  "job-scripts.json", // which job scripts you approved (jobs.service.ts): only your say-so writes it, so nothing else can make a script run
  "procs.json", // the background processes and what each runs (procs.service.ts): it says which process groups a sweep stops, so one written by hand could have it stop something else
  "PAUSE", // the switch that stops new work (pause.store.ts): yours to lift, not a running agent's
  "errors.jsonl", "signals.jsonl", // what went wrong and what you corrected, across every project (errlog.store.ts, signals.store.ts)
  // Pull requests as last read (pulls.service.ts, teampulls.service.ts), with what anyone at all wrote on
  // them, and the briefs waiting their turn (queuefile.store.ts): read from here, a run nobody is
  // watching would be handed the outsiders' words that were kept out of its brief.
  "pulls.json", "team-pulls.json", "queue.json",
  "checkwatch.json", // the pull requests whose checks are being watched (checkwatch.service.ts), from every conversation
  "pr-study.json", // reviewers' words on each project's merged pull requests, kept between studies (prstudy.service.ts)
  // The search index (searchindex.service.ts) holds the text of the records above, every agent's
  // sessions and memory: reading it would get round the rest of this list. With its WAL beside it.
  "index.db", "index.db-wal", "index.db-shm",
  "sides.jsonl", // the /btw side conversations (threads.store.ts), as private as threads.jsonl
  "notes-restored.json", // your notes as they came back out of the archive (notearchive.store.ts)
]);
// And whole folders: checkpoints/ keeps copies of files as they were before each change, from every
// conversation and project, whatever this one may see.
// briefs/ holds each morning's brief, which quotes your own notes (brief.service.ts).
// runs/ holds the transcript of every task that's under way (runstore.store.ts), private work included.
// traces/ and blobs/ hold what every run was sent and answered (trace.store.ts); archive/ what the
// records above let go of (archive.store.ts); evals/ cases made from real runs (promote.service.ts); reviews/ the
// weekly count of them all (weekly.service.ts). Each spans every project, a confidential one included.
// bugreports/ holds what pages said and sent while you recorded (bugreports.store.ts): the crew reads one through bug_report.
// browser/ is the in-app browser's own Chrome profile (chrome.service.ts), with the cookies of whatever
// you signed in to there, and your bookmarks: the crew use the browser through its tools, and their
// pictures of it go to their own outputs.
// incoming/ holds conversations handed over from another outpost (handover.service.ts); ops/ the
// journal of every side-effecting tool call (oplog.service.ts); foreground/ the commands being
// waited on (foreground.service.ts); procs/ what every background command printed (procs.service.ts),
// across runs: a crew member reads its own run's logs there (ownProcLog in tools.tool.ts), and no one else's.
// walkthroughs/ holds each kept walkthrough with the edits of the change it explains (walkthroughs.store.ts):
// a linked folder's code, which a crew member at work in another project has no business reading.
export const PRIVATE_CAMP_DIRS = new Set(["checkpoints", "briefs", "runs", "traces", "blobs", "archive", "evals", "reviews", "bugreports", "browser", "incoming", "ops", "procs", "foreground", "sandbox-looks", "walkthroughs"]);
// A private file's other forms are as private as it is: the copy set aside when it couldn't be
// read (settings.json.damaged-<time>), the temp file a write goes through (….tmp-<pid>-<x>), and
// the search index's journal and the copy it's rebuilt in (index.db.rebuild.<pid>.<time>-wal).
export const privateName = (name: string) => PRIVATE_CAMP_FILES.has(name.replace(/-(wal|shm|journal)$/, "").replace(/\.(damaged-[\w-]+|tmp-\d+-[a-z0-9]+|rebuild\.\d+\.\d+)$/, ""));
