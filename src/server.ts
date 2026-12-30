// Mission control: a local web dashboard for the camp.
// Run: npm run ui   → open the printed http://localhost:4747/#k=… link
// The page itself is a React app in ui/, built into ui/dist (see src/services/outposts/ui-files.service.ts).
//
// It streams every camp event to the browser, routes approvals (plans, shell commands, new jobs)
// to buttons on the page, and runs scheduled jobs while it's open. (A watcher started with `npm run watch` shares the
// lock in camp/scheduler.lock, so only one of them runs jobs at a time.)
//
// Safety: it listens on 127.0.0.1 only, checks the Host header (blocks DNS rebinding), and
// requires a random token on everything that reads or changes the camp, so other websites can't
// drive it. The token is kept between starts (camp/.token, see campToken) and never appears in a
// link: the page (which holds nothing of the camp, and is served to anyone on this machine)
// trades a one-time sign-in code for it, and keeps it in this browser (see signin.service.ts). The page runs under a Content-Security-Policy that
// allows no inline code: only the scripts and styles this server serves.

import http from "node:http";
import { attachConsole } from "./services/run/events.service.js";
import { answerAsk, askOnThePage } from "./services/run/ask.service.js";
import { campRuntime, pickUpMode } from "./services/outposts/settings.service.js";
import { claudeLogin } from "./providers/claude-code.provider.js";
import { closeConnectors, warmConnectors } from "./services/integrations/mcp.service.js";
import { rl } from "./tools/tools.tool.js";
import { CREW, activePack } from "./services/crew/crew.service.js";
import { say, w as word } from "./services/crew/words.service.js"; // "word": w is what a piece of queued work is called here
import { startPrWatch } from "./services/projects/pulls.service.js";
import { startCheckWatch } from "./services/projects/checkwatch.service.js";
import { addressOf } from "./services/outposts/access.service.js";
import { startPhoneBridge } from "./services/integrations/phone.service.js";
import { startHandOvers } from "./services/outposts/handover.service.js";
import { logError } from "./stores/errlog.store.js";
import { startSlackGateway, stopSlackGateway } from "./services/integrations/slack.service.js";
import { gatewayHost } from "./services/integrations/gateway-host.service.js";
import { OUTPOST } from "./config/outpost.js";
import { claimOutpost, releaseClaim } from "./services/outposts/claim.service.js";
import { openDoor } from "./services/outposts/doors.service.js";
import { SIGN_IN_LINK_ENV, printsSignInLink } from "./services/outposts/signin-print.service.js";
import { RESTART_EXIT, takeComesBack, watchChart } from "./services/outposts/comesback.service.js";
import { isMae, sh } from "./services/jobs/watcher.service.js";
import { keepsReleaseNotes, startReleaseNotes } from "./services/outposts/releases.service.js";
import { newSignInCode } from "./services/outposts/signin.service.js";
import { endStreams, startLiveFeed } from "./services/run/livefeed.service.js";
import { closeQueue, leftForYou, restoreQueue, runningWork, threadBusy } from "./services/run/queue.service.js";
import { sweepOrphans } from "./services/run/procs.service.js";
import { sweepForeground } from "./services/run/foreground.service.js";
import { movedAsideAtStart, sweepGitLooks } from "./services/run/sandbox.service.js";
import { startCodeCacheSweeps } from "./services/code/codecache.service.js";
import { startWalkthroughSweeps } from "./services/walkthrough/walkthrough.service.js";
import { warmAtStart } from "./services/code/repomap.service.js";
import { startDoneWatch, startFeedTrim, startIndexTidy, startJobTick, startLeftoverSweeps, startNightlyCatchUp, startNightlyRestart, startPullRefresh, startReportTidy, startUnasked, startUploadTidy } from "./services/jobs/ticks.service.js";
import { startTriggerPolls } from "./services/jobs/trigger-work.service.js";
import { learnYourName } from "./services/reports/home.service.js";
import { startCrewBadges } from "./services/crew/crewbadges.service.js";
import { ROUTES } from "./routes/table.js";
import { endBrowser, stopBrowser } from "./services/browser/browser.service.js";
import { onPress } from "./utils/signals.js";
import { letPrintsGo } from "./utils/prints.js";
import { tightenStateFolder, UnreadableFile } from "./utils/atomic.js";
import { holdLater } from "./utils/later.js";
import { CAMP, campFile, outpostPath } from "./config/paths.js";
import { closePlan } from "./routes/plan-owner.routes.js";
import { listener } from "./routes/router.js";
import { ACCESS, HERE, PORT, fromElsewhere, linkAt } from "./services/outposts/here.service.js";
import { TOKEN } from "./services/outposts/key.service.js";
import { freshenUsage } from "./services/outposts/usage-refresh.service.js";
import { finishReplaced } from "./services/memory/keeping.service.js";
import { closeIndex, flushIndex } from "./services/memory/searchindex.service.js";
import { coolVelocity, warmVelocity } from "./services/run/velocity.service.js";

// The code goes in what this prints only for a terminal or the star chart (signin-print.service.ts): in a
// log file it would sit in plain text. The mark is this process's alone, not its children's.
const PRINT_CODES = printsSignInLink();
delete process.env[SIGN_IN_LINK_ENV];
takeComesBack(); // whether the star chart starts this outpost again when it restarts itself
watchChart();    // for as long as that chart is there
const linkCommand = () => `npm run outpost -- link${isMae(process.cwd()) ? "" : ` ${sh(OUTPOST.name)}`}`;
// One code, good once, as a link for this machine and (in LAN mode) for another.
function newSignInLink(): string {
  const code = newSignInCode();
  return linkAt(HERE, code) + (fromElsewhere() ? `\n   From another machine: ${linkAt(fromElsewhere()!, code)}` : "");
}

attachConsole(() => ({ lead: CREW.quartermaster.name, back: word("back"), say })); // the terminal still shows everything

// What the outpost starts once it's up, and not a moment before: reloading the feed closes off
// what was open in camp/feed.jsonl, and taking in hand-overs writes there too, so none of it may
// run until this process holds the port. A second start in a folder whose outpost is already
// running finds the port taken and goes, having written nothing to the running one's record.
// It all runs in one go as the port opens, before the first request can be answered.
function startCamp() {
  // An outpost from before state was private: its camp/ made 0700, and what's at its top 0600/0700, once (atomic.ts).
  tightenStateFolder(outpostPath(CAMP));

  // ---------- Event buffer + live streams (livefeed.service.ts) ----------
  startLiveFeed();

  // Approvals answered from the browser (ask.service.ts).
  askOnThePage();

  // Notes a rule approved before the camp went down replaces, still in their places: taken out now (keeping.service.ts).
  finishReplaced();

  // What the outpost does by the clock (ticks.service.ts): scheduled jobs every tick, uploads and the
  // feed kept tidy, and (after the hand-overs) the brief, retros, debriefs, curator and night shift.
  startJobTick();
  startUploadTidy();
  startReportTidy();
  startFeedTrim();
  startIndexTidy();

  // Conversations moved here from another outpost on this machine are taken in now and on a slow poll (handover.service.ts).
  startHandOvers();
  startUnasked();
  startNightlyRestart(() => shutDown("nightly restart", RESTART_EXIT));
  startNightlyCatchUp();
  startPullRefresh();
  startDoneWatch();

  // What to call you on the entry page (home.service.ts).
  learnYourName();
  // The crew's badges, counted from the quest log now and after each line added to it (crewbadges.service.ts).
  startCrewBadges();
  // Triggers: work that starts when an issue or ticket arrives (trigger-work.service.ts).
  startTriggerPolls();

  // Approvals from your phone (off unless camp/settings.json has a "phone" topic; see phone.service.ts).
  startPhoneBridge(answerAsk);

  startPrWatch();
  // The checks a conversation asked to be told about, watched after its run has ended.
  startCheckWatch();
  if (keepsReleaseNotes()) startReleaseNotes(); // release notes from the merged pull requests, every 48 hours (releases.service.ts), kept by Tosche Station alone: the star chart shows them
}

// The mark on the terminal's own lines: the Guild's tent, or whoever leads under another pack.
const sign = () => (activePack().id === "guild" ? "🏕️" : CREW.quartermaster.emoji);

// Every request is answered from the route table (src/routes/table.ts), in the order the router
// keeps (src/routes/router.ts): the host, what needs no key, the key, this machine only, the route.
const server = http.createServer(listener(ROUTES));

// ---------- Staying up, and going down cleanly ----------
// The camp runs for days with work in flight, so one stray error (a socket that reset, a bug in
// a timer) is logged and the camp carries on, instead of every running expedition dying with it.
// Each is also put on file (errlog.store.ts): the terminal it was printed in is long gone by the time anyone asks.
process.on("uncaughtException", (err) => { console.error(`💥 Unexpected error (the ${word("camp")} keeps running):`, err); logError("server", err, { what: "uncaught exception" }); });
process.on("unhandledRejection", (err) => { console.error(`💥 Unhandled rejection (the ${word("camp")} keeps running):`, err); logError("server", err, { what: "unhandled rejection" }); });
// Started by the star chart, what's printed here goes into pipes the chart holds. Should the chart be killed outright, every
// line fails from then on: it's let go, not left as an error for the two above to print, which fails the same way (utils/prints.ts).
letPrintsGo();

// However the camp ends (Ctrl+C, a closed terminal window, `kill`), the work it started ends with
// it: stopping each run also ends the commands it spawned, which run in their own process groups
// and would otherwise be left behind. This part has to be immediate: nothing is waited for on exit.
// (The crew's background processes see to their own: procs.service.ts hooks "exit" when one starts.)
process.on("exit", () => {
  for (const w of runningWork().values()) { try { w.controller?.abort(); } catch { /* already stopped */ } }
  void closeConnectors();
  stopBrowser();
  closeIndex();
  coolVelocity();
});
let up = false; // whether this outpost is this process's: its claim and its port are held
// code: what it ends with. RESTART_EXIT asks the star chart to start it again (comesback.service.ts).
function shutDown(signal: string, code = 0) {
  // Stopped before it was up: nothing here is this process's to put away, and the queue on file may be a running outpost's.
  if (!up) process.exit(0);
  stopSlackGateway(); // ahead of the queue: the runs it stops are picked up at the next start, and answered then
  const { stopped, waiting } = closeQueue();
  if (stopped.length || waiting) console.log(`\n${sign()}  ${word("closing")} (${signal}): stopped ${stopped.length} running, ${waiting} waiting. ${waiting ? "What's waiting goes back in the queue when you start again. " : ""}${stopped.length ? (pickUpMode() === "on" ? "What was running is picked up when you start again." : 'Reply "resume" in a conversation to pick its work back up.') : ""}`);
  coolVelocity();
  endStreams();
  endBrowser();
  flushIndex();
  server.close();
  // A moment for stopped commands to end and the connectors to close, then out (the exit hooks do the rest).
  void Promise.all([closePlan(), closeConnectors()]).catch(() => {}).finally(() => setTimeout(() => process.exit(code), 300));
  setTimeout(() => process.exit(code), 3000).unref();
}
// (Taken out loud, so nothing else that ends the process on a signal does so ahead of this. Asked twice: go now.)
const asked = onPress(["SIGINT", "SIGTERM", "SIGHUP"], shutDown, () => process.exit(1));
// In a terminal of its own readline reads Ctrl+C as a key, and would end the process there and then (terminal.service.ts).
rl.removeAllListeners("SIGINT").on("SIGINT", () => asked("SIGINT"));

server.on("error", (err: NodeJS.ErrnoException) => {
  console.error(err.code === "EADDRINUSE"
    // (Not a second server of this outpost: the claim below is taken first and refuses that, whatever the port.)
    ? `💥 Port ${PORT} is taken by something else: another outpost or another program, not Outpost ${OUTPOST.name}, which runs nowhere else. Stop what's on the port, or give this ${word("camp")} a port of its own (the port in camp/outpost.json, or CAMP_PORT when you start it by itself).`
    : `💥 ${word("Hq")} couldn't start: ${err.message}`);
  process.exit(1);
});
// The outpost's folder first, then its port (claim.service.ts): the port alone doesn't keep two servers from one outpost.
const CLAIM = outpostPath(campFile(".server.json"));
const other = await claimOutpost(CLAIM, { port: PORT, host: ACCESS.listen === "0.0.0.0" ? "127.0.0.1" : ACCESS.listen }, {
  warn: (why) => console.error(`⚠️  Starting without a note of which process runs this outpost: ${why}`),
  waiting: (by) => console.log(`   Another start of Outpost ${OUTPOST.name} is coming up or closing (pid ${by.pid}): waiting to see.`),
});
if (other) {
  console.error(other.up && other.by.port === PORT
    ? `💥 Port ${PORT} is taken: Outpost ${OUTPOST.name} is already running (pid ${other.by.pid}). Stop it first.`
    : other.up
      ? `💥 Outpost ${OUTPOST.name} is already running, on port ${other.by.port} (pid ${other.by.pid}). Stop it first.`
      : `💥 Outpost ${OUTPOST.name} is held by pid ${other.by.pid}, which is still there but answers nothing on port ${other.by.port}. Stop that process, then start again.`);
  process.exit(1);
}
process.on("exit", () => releaseClaim(CLAIM));
server.listen(PORT, ACCESS.listen, () => {
  up = true;
  // This port is this outpost's own page from now until the process ends: other outposts' crews
  // are told so, wherever it is (a port given by CAMP_PORT isn't one its folder says).
  openDoor({ port: PORT, what: "outpost", name: OUTPOST.name });
  startCamp();
  freshenUsage();
  // What the last camp left running, if it was killed outright: each is asked to stop right away
  // (and made to a few seconds later), before any work comes back. The background processes
  // (procs.service.ts), and the commands it was waiting on (foreground.service.ts): a run picked up
  // below that asks after one of those is answered once it's gone (the bash tool's reconcile).
  const orphans = sweepOrphans().then((n) => { if (n) console.log(`${sign()}  Stopped ${n} background process${n === 1 ? "" : "es"} the last run of this ${word("camp")} left running.`); }).catch(() => {});
  const leftovers = sweepForeground().then((n) => { if (n) console.log(`${sign()}  Stopped ${n} command${n === 1 ? "" : "s"} the last run of this ${word("camp")} left running when it went down.`); }).catch(() => {});
  // What wouldn't stop or couldn't be told is said in the feed, and looked at again every minute.
  void Promise.all([orphans, leftovers]).then(startLeftoverSweeps);
  // Then (Linux) what those sandboxed commands made where git looks, which they never got to look after (sandbox.service.ts).
  void Promise.all([orphans, leftovers]).then(() => { const moved = sweepGitLooks(); if (moved.length) console.log(`${sign()}  ${movedAsideAtStart(moved)}`); }).catch(() => {});
  // What the code cache still keeps of worktrees that are gone, and of folders no longer linked:
  // a few minutes from now and once a day, off the request path (code/codecache.service.ts).
  startCodeCacheSweeps((s) => console.log(`${sign()}  Code cache: let go of ${s.rows} row${s.rows === 1 ? "" : "s"} of removed folders and ${s.files} unused file${s.files === 1 ? "" : "s"}${s.bytes ? ` (${(s.bytes / 1e6).toFixed(1)} MB)` : ""}${s.vacuumed ? `; ${s.vacuumed} vacuumed` : ""}.`));
  // The walkthroughs kept for branches and worktrees that have gone since, on the same clock (walkthrough/walkthrough.service.ts).
  startWalkthroughSweeps((n) => console.log(`${sign()}  Let go of ${n} walkthrough${n === 1 ? "" : "s"} whose branch or folder is gone.`));
  // The linked folders' code maps, built in the background now so the first run doesn't wait for one (repomap.service.ts).
  warmAtStart();
  // The modules loaded only when they're needed, held from here on: an update may move the checkout
  // under this process (utils/later.ts).
  holdLater();
  // The crew's connectors, so the first run finds them connected (mcp.service.ts).
  warmConnectors();
  // Velocity left on, its turns on the Claude plan: a Claude Code ready for the first ask (velocity.service.ts).
  warmVelocity();
  // What was waiting before a restart (queuefile.store.ts): only once this is the camp that's up, so a
  // second start that finds the port taken never runs it beside the first.
  // (Its file there but unreadable: the outpost is up all the same, so the page can say what's
  // wrong, and each send is refused until the file can be read: queue.service.ts, queueTakesNothing.)
  try { restoreQueue(); } catch (e: any) {
    console.error(e instanceof UnreadableFile
      ? `💥 The queue wasn't brought back: ${e.message} Until then nothing new is taken: a message sent is refused, since it couldn't be kept across a restart.`
      : `💥 bringing back the queue: ${e?.message ?? e}`);
  }
  if (PRINT_CODES) {
    console.log(`${sign()}  Outpost ${OUTPOST.name} is up: ${newSignInLink()}`);
    console.log(`   That link signs one browser in, once. After that, the plain address opens by itself there.`);
  } else {
    console.log(`${sign()}  Outpost ${OUTPOST.name} is up: ${HERE}${fromElsewhere() ? `\n   From another machine: ${fromElsewhere()}` : ""}`);
    console.log(`   A browser that has signed in here before opens it by itself. For another, make a sign-in link with: ${linkCommand()}`);
  }
  if (ACCESS.lan) {
    console.log(`   ⚠️  LAN mode: other machines on this network can reach it${fromElsewhere() ? ` (${ACCESS.names.map((n) => addressOf(n, PORT)).join(", ")})` : ", but this machine has no network address just now"}.`);
    console.log(`      It's plain HTTP: for a home network you trust, never a port forwarded to the internet. The terminal pane only opens on this machine.`);
  }
  console.log(`   ${PRINT_CODES ? "Press Enter here for another sign-in link. " : ""}Scheduled jobs run while this is open. Ctrl+C to ${word("close")}.`);
  void announceRuntime();
  // Slack, if it's on (Settings → Connectors): its requests come in here like the page's.
  startSlackGateway(gatewayHost({ base: `http://${ACCESS.listen === "0.0.0.0" ? "127.0.0.1" : ACCESS.listen}:${PORT}`, token: TOKEN, busy: (t) => threadBusy(t), left: leftForYou }));
});

// Enter in the camp's terminal: a sign-in link for another browser (or after clearing this one's storage).
rl.on("line", () => console.log(PRINT_CODES ? `   Sign in with: ${newSignInLink()}` : `   Make a sign-in link with: ${linkCommand()}`));

// Say up front what the crew runs on, and warn if the subscription login isn't usable.
async function announceRuntime() {
  if (campRuntime() === "api") return console.log(`   ${word("Crew")} runs on: the API (ANTHROPIC_API_KEY).`);
  const login = await claudeLogin();
  console.log(login.ok
    ? `   ${word("Crew")} runs on: your Claude ${login.plan ? login.plan[0].toUpperCase() + login.plan.slice(1) + " " : ""}subscription, through Claude Code${login.version ? ` ${login.version}` : ""}.`
    : `   ⚠️  ${login.problem}`);
}
