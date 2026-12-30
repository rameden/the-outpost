// Takes the screenshots the Tour, the Promo page, the Films page, the README and docs/how-it-works.md show
// (docs/shots/<name>-light.webp and -dark.webp), from a demo outpost with made-up content.
//
//   npm run site:shots                  all of them (SHOTS below names each)
//   npm run site:shots -- plan today    only those (the story is played whole either way)
//   npm run site:shots -- --out <dir>   written there, not into docs/shots (to look before keeping)
//   npm run site:shots -- --keep        leaves the demo outpost's folder, and says where it is
//   npm run site:shots -- --verbose     what the outpost and the stand-in model say, as it comes
//   npm run site:shots -- --show        Chrome in a window you can watch
//
// It needs the page built from the code here (npm run ui:build) and the system's Chrome
// (CHROME_PATH names another). It is not part of npm test or CI: pictures are retaken by hand,
// when a page that shows them changes, and looked at before they're committed.
//
// How it stays away from anything real:
//   the outpost   a star chart and one outpost in a temp folder, removed afterwards (tests/smoke/throwaway.ts:
//                 its own OUTPOSTS_DIR, its secrets in its own folder, never the keychain). Nothing in
//                 ~/Outposts is read or written.
//   the model     a stand-in for the Messages API on this machine (scripts/site-shots/story.ts). No
//                 key, no account, no real model call.
//   the person    the Today page greets whoever git commits as. The outpost's server is started with
//                 git's own config switched for a made-up name, so yours is never asked for.
//   the browser   Chrome on a fresh profile in a temp folder (tests/perf/chrome.ts).
//   the terminal  the Terminal pane opens your login shell, which would draw your own prompt. The
//                 server is given a shell of its own instead: a plain sh with no profile, a "$" for
//                 its prompt and none of your environment. The pane's head names the outpost's
//                 folder, so the outpost is made under /tmp/outpost-demo, not your own temp folder.
//   the film      a film's still is the film's own page (docs/films, as the outpost serves it at
//                 /films/), stood at one moment.
//   the code      the folder the crew is linked to is a made-up repository of five small files
//                 ("harbor"), made under /tmp/outpost-demo and removed afterwards.
//   the bug       the bug report is of a made-up page, written here and opened from a data: address.
//   the chart     the star chart is the demo's own: the outpost the story is told in and two more
//                 made for the picture, beside the planet every chart draws for the checkout it
//                 runs from (its name is the code's, and nothing of it is opened).
// What can't be pictured: Activity → Scheduled jobs prints a command with the folder the code is
// in, so the form a trigger is made in is never taken (the check below would refuse it); a phone,
// a Slack workspace, a pull request on GitHub, the desktop app's window and a second machine
// aren't in a demo outpost. The Tour's stops for those show the settings each is set up with.
// And before a picture is written, the page's words are searched for this machine's user name, home
// folder, host name and git name: any of them on screen and nothing is written.
//
// Every picture of the app is the same size (SIZE below, at two device pixels a point), Guild pack,
// the default palette, decorations off, and saved as WebP under the build's limit for one picture
// (scripts/site-build.ts: pictureBytes), at the best quality that fits. A film's still is the
// film's own shape, 16 by 9 (FILM_SIZE).
//
// To add a picture: put its name in SHOTS with what gets the page there and what says it's ready
// (and, where the page has to be worked first, what to do in `after`), and where the story has to
// be for it, play it there in main().
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { isLive } from "../src/services/outposts/builds.service.ts";
import { gitSafe } from "../src/utils/gitsafe.ts";
import { findChrome, launchChrome, type Page } from "../tests/perf/chrome.ts";
import { makeThrowaway, type Throwaway } from "../tests/smoke/throwaway.ts";
import { BUDGET } from "./site-build.ts";
import { ROOT, webpSize } from "./site-build/facts.ts";
import { packReport } from "../src/shared/reportpack.ts";
import { BUG_REPORT_VERSION, type BugReport } from "../src/shared/bugreport.ts";
import { ASK, JOB, MEMORY, NEIGHBOURS, NEWCOMER, NEXT, NOTES, OUTPOST, PANEL, PERSON, REPO, RULES, RULE_WAITING, SECOND, TICKETS, WIKI, startStandIn } from "./site-shots/story.ts";

// One fixed size for every picture of the app: 1360 by 850 points, two pixels a point, so 2720 by
// 1700. A film's stage is 1280 by 720, so its still is 2560 by 1440.
export const SIZE = { width: 1360, height: 850, scale: 2 };
export const FILM_SIZE = { width: 1280, height: 720, scale: 2 };
const LIMIT = BUDGET.tour.pictureBytes;
const DEMO_TMP = "/tmp/outpost-demo";

// A picture: the address to open, what in the page says it's ready (an expression), and anything
// to do to the page before it's taken (an expression too: scrolling to the part that matters).
//   storage  what the page's own storage holds while this picture is taken, and no longer: a draft
//            in the message box, a pane left open.
//   after    for a page that has to be worked first (a dialog opened, a key pressed): run once the
//            page is ready and arranged, and it waits for whatever it brings up.
//   film     not the app's page but a film's own, at FILM_SIZE: it has no key and no storage of
//            the app's, and takes its side by message.
//   chart    not the outpost's page but the demo star chart's, signed in to with the chart's key.
type Stage = { page: Page; demo: Throwaway; side: "light" | "dark"; story: Story; until: (what: string, check: string, ms?: number) => Promise<void> };
type Shot = { at: (s: Story) => string; ready: string; arrange?: string; storage?: (s: Story) => Record<string, string>; after?: (x: Stage) => Promise<void>; film?: boolean; chart?: boolean };
type Story = { first: string; second: string; panel: string; picked: string };
const conversation = (id: string) => `/c/${id}`;
const PLAN_DONE = (n: number) => `[...document.querySelectorAll('.pc-plan__meta, .pc-plan-card__head')].some((e) => /${n} of 3 done/.test(e.textContent ?? ""))`;
const TO_PLAN = `document.querySelector('.pc-plan__meta')?.closest('.pc-plan')?.scrollIntoView({ block: "start" })`;
const button = (label: string) => `[...document.querySelectorAll('button')].find((b) => (b.textContent ?? "").trim() === ${JSON.stringify(label)})`;
// A field React keeps: its value set the way typing would, so the page hears of it.
const typed = (sel: string, text: string) => `(() => { const i = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event("input", { bubbles: true })); })()`;
const heading = (text: string) => `[...document.querySelectorAll('.pc-settings h4.pc-setsub')].find((h) => h.textContent === ${JSON.stringify(text)})`;
// A row of a settings page, by the label it begins with.
const SETROW = (label: string) => `[...document.querySelectorAll('.unasked-page .pc-setrow')].find((r) => (r.textContent ?? "").trim().startsWith(${JSON.stringify(label)}))`;
// Those rows with the rest of their words shown (More, and How it works), and the first at the top.
async function opened(page: Page, rows: string[]) {
  for (const label of rows) await page.eval(`([...${SETROW(label)}.querySelectorAll('button, summary')].filter((b) => /^More|How it works/.test((b.textContent ?? "").trim()) && b.getAttribute("aria-expanded") !== "true" && !b.closest("details[open]")).forEach((b) => b.click()), 1)`);
  await wait(400);
  await page.eval(`(${SETROW(rows[0])}.scrollIntoView({ block: "start" }), document.activeElement instanceof HTMLElement && document.activeElement.blur(), 1)`);
}
// Where the film stands for its still, in its own seconds: between two captions, so nothing is
// written under the page's Play button, with the trail through all six planets and the phone coming up.
const FILM_AT = 63;
// A film's still: the film's own page, framed as the Tour frames it, stood at one moment (in the
// film's own seconds) with its transport bar put away, on the side the picture is for.
const still = (file: string, at: number): Shot => ({
  at: () => `/films/${file}.html?embed=reel`, film: true, ready: `document.querySelector('#stage') && document.querySelector('.controls') && document.querySelector('#scrub')`,
  after: async ({ page, side, until }) => {
    await page.eval(`(document.querySelector('#play').textContent === "Pause" && document.querySelector('#play').click(), document.querySelector('.controls').style.display = "none", postMessage({ film: "theme", theme: ${JSON.stringify(side)} }, "*"), postMessage({ film: "seek", t: ${at} }, "*"), 1)`);
    await until("the film's still", `document.documentElement.dataset.theme === ${JSON.stringify(side)} && Math.abs(Number(document.querySelector('#scrub').value) - ${at}) < 0.1`);
  },
});
export const SHOTS = {
  // The ask, typed and not yet sent: the first step of the Tour's run.
  ask: { at: () => "/new", ready: `document.querySelector('.empty-feed') && document.querySelector('.pc-composer .mi:not([data-empty])')`, storage: () => ({ "camp-draft:new:": `@quartermaster ${ASK}` }) },
  // A plan waiting for an OK: the Promo page's first look at the product, the README's, and the run's second step.
  plan: { at: (s) => conversation(s.first), ready: `document.querySelector('.pc-ask[data-kind="plan"]:not(.pc-ask--resolved)')` },
  // Part-way through: the first step done, the second out, the third waiting.
  quests: { at: (s) => conversation(s.first), ready: `${PLAN_DONE(1)} && !${PLAN_DONE(2)}`, arrange: TO_PLAN },
  // The same conversation after the run: the plan with each step done, and the first report under it.
  run: { at: (s) => conversation(s.first), ready: PLAN_DONE(3), arrange: TO_PLAN },
  // Its end: the summary, and under it the button that offers the next step.
  next: { at: (s) => conversation(s.first), ready: `${PLAN_DONE(3)} && ${button(NEXT.label)}` },
  // The plan as a trail of waypoints, in the conversation, with the sidebar beside it.
  conversation: { at: (s) => conversation(s.first), ready: `${PLAN_DONE(3)} && document.querySelector('.pc-plan-card .trail-ground')`, arrange: `document.querySelector('.pc-plan-card')?.scrollIntoView({ block: "start" })`, storage: () => ({ "camp-plan-view": "trail" }) },
  // The doc the Scribe wrote, open in the file viewer, with a terminal along the bottom.
  workbench: {
    at: (s) => conversation(s.first), ready: `${PLAN_DONE(3)} && document.querySelector('section.pc-term')`, storage: () => ({ "camp-term-open": "1" }),
    after: async ({ page, demo, until }) => {
      await until("the terminal's shell", `document.querySelector('.term-view:not(.off)')`);
      const open = ((await demo.outpost.get("/api/term")).body as { terminals?: { id: string }[] }).terminals ?? [];
      if (!open.length) throw new Failure("the demo outpost has no terminal open for the workbench picture");
      // Whatever the shell said as it started is cleared, then one command that finds the doc.
      await demo.outpost.post("/api/term/input", { id: open[0].id, data: "clear\r" });
      await wait(400);
      await demo.outpost.post("/api/term/input", { id: open[0].id, data: "find . -name 'agent-memory.md'\r" });
      await page.eval(`(document.querySelector('.pc-plan__meta')?.closest('.pc-plan')?.scrollIntoView({ block: "start" }), 1)`);
      // The doc is under the run's Result row, which opens to the file's row; its button opens the viewer.
      await page.eval(`(document.querySelector('.lg-result .pc-disc__head[aria-expanded="false"]')?.click(), 1)`);
      await until("the doc's row under Result", `document.querySelector('.lg-result .lg-file button[title$="agent-memory.md"]')`);
      await page.eval(`(document.querySelector('.lg-result .lg-file button[title$="agent-memory.md"]').click(), 1)`);
      await until("the doc in the file viewer", `document.querySelector('.file-layer .file-shown article.file-page')`);
    },
  },
  // The ⌘K palette, open.
  palette: {
    at: (s) => conversation(s.first), ready: PLAN_DONE(3),
    after: async ({ page, until }) => {
      await page.eval(`(document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK", key: "k", metaKey: /Mac|iPhone|iPad/.test(navigator.platform), ctrlKey: !/Mac|iPhone|iPad/.test(navigator.platform), bubbles: true, cancelable: true })), 1)`);
      await until("the palette", `document.querySelector('.palette-layer .pc-palette[role=dialog] .pc-palette__opt')`);
    },
  },
  // The crew dialog with a member drafted from one line, before anyone is added.
  "crew-draft": {
    at: (s) => conversation(s.first), ready: `${PLAN_DONE(3)} && document.querySelector('.pc-crewbar__add, .pc-crewbar__addcard')`,
    after: async ({ page, until }) => {
      await page.eval(`(document.querySelector('.pc-crewbar__add, .pc-crewbar__addcard').click(), 1)`);
      await until("the crew dialog", `document.querySelector('.crew-draft input')`);
      await page.eval(typed(".crew-draft input", NEWCOMER));
      await until("the dialog's draft button", `document.querySelector('.crew-draft button:not(:disabled)')`);
      await page.eval(`(document.querySelector('.crew-draft button').click(), 1)`);
      await until("the draft", `[...document.querySelectorAll('.crew-draft button')].some((b) => (b.textContent ?? "").includes("Draft again")) && document.querySelector('[role=dialog] input[placeholder^="Cartographer"]')?.value`);
      await page.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), 1)`);
    },
  },
  // A crew member's page, on About, with the badge the run earned them on the shelf.
  badges: {
    at: (s) => conversation(s.first), ready: `${PLAN_DONE(3)} && document.querySelector('.pc-crewbar__open[aria-label^="Open Scribe"]')`,
    after: async ({ page, until }) => {
      await page.eval(`(document.querySelector('.pc-crewbar__open[aria-label^="Open Scribe"]').click(), 1)`);
      await until("the Scribe's page", `document.querySelector('.agent-drawer [data-tab="about"]')`);
      await page.eval(`(document.querySelector('.agent-drawer [data-tab="about"]').click(), 1)`);
      await until("the shelf of badges", `document.querySelector('.agent-drawer .pc-crewbadges__item:not(.pc-crewbadges__item--unearned)')`);
      await page.eval(`(document.querySelector('.agent-drawer .pc-crewbadges')?.scrollIntoView({ block: "center" }), 1)`);
    },
  },
  // Settings → Voice: read aloud at the top of the page, and dictation further down it.
  "read-aloud": { at: () => "/settings/voice", ready: `${heading("Dictation")} && !/Asking the outpost/.test(document.querySelector('.pc-settings')?.textContent ?? "")` },
  dictation: { at: () => "/settings/voice", ready: `${heading("Dictation")} && !/Asking the outpost/.test(document.querySelector('.pc-settings')?.textContent ?? "")`, arrange: `${heading("Dictation")}.scrollIntoView({ block: "start" })` },
  // Velocity's bar, open from its button in the top bar and at rest.
  velocity: {
    at: (s) => conversation(s.first), ready: `${PLAN_DONE(3)} && document.querySelector('button.velocity-button')`,
    after: async ({ page, until }) => {
      await page.eval(`(document.querySelector('button.velocity-button').click(), 1)`);
      await until("Velocity's bar", `document.querySelector('#velocity-bar .pc-vbar[data-state="idle"] .pc-vbar__box')`);
    },
  },
  // Today: the greeting, what's waiting on you, where you left off, the brief and your notes.
  today: { at: () => "/home", ready: `document.querySelector('.home-hero') && !document.querySelector('.home-skeleton')` },
  // The whole sky's still: the film's own page, framed bare, stood at one moment with its
  // transport bar put away, on the side the picture is for.
  "whole-sky": {
    at: () => "/films/whole-sky.html?embed", film: true, ready: `document.querySelector('#stage')?.childElementCount && document.querySelector('.controls')`,
    after: async ({ page, side, until }) => {
      await page.eval(`(document.querySelector('#play').textContent === "Pause" && document.querySelector('#play').click(), document.querySelector('.controls').style.display = "none", postMessage({ film: "theme", theme: ${JSON.stringify(side)} }, "*"), postMessage({ film: "seek", t: ${FILM_AT} }, "*"), 1)`);
      await until("the film's still", `document.documentElement.dataset.theme === ${JSON.stringify(side)} && Math.abs(Number(document.querySelector('#scrub').value) - ${FILM_AT}) < 0.02`);
    },
  },
  // The other films' stills, for chapter 5 and the Films page.
  constellation: still("constellation", 6),
  "ground-to-sky": still("ground-to-sky", 40),
  "one-ticket": still("one-ticket", 30),
  "three-audit-findings": still("three-audit-findings", 13),
  "night-shift": still("night-shift", 11),
  "trail-map": still("trail-map", 25),
  "stars-to-mark": still("stars-to-mark", 8),
  // ---------- Chapters 5 to 9 ----------
  // Memory → By member, the Scout's page: the notes they've kept.
  // (Taken before the outpost has any rule, so the page is the notes.)
  memory: { at: () => `/memory/member/${MEMORY.id}`, ready: `document.querySelectorAll('.mem-crew-view ul.mem-lines[aria-label="Notes"] li').length >= 4` },
  // The same page further down, once there are rules: the one in force, one that waits for a yes, and the notes under them.
  rules: { at: () => `/memory/member/${MEMORY.id}`, ready: `document.querySelector('.mem-crew-view ul.mem-lines[aria-label="Rules"] li') && document.querySelector('.mem-crew-view ul.mem-waiting li')`, arrange: `document.querySelector('.mem-crew-view ul.mem-lines[aria-label="Rules"]').closest('section, div').parentElement.scrollIntoView({ block: "start" })` },
  // Settings → Skills, at the list of the how-tos an outpost comes with.
  skills: { at: () => "/settings/skills", ready: `document.querySelectorAll('.skills-installed .pc-provtile').length >= 6`, arrange: `document.querySelector('.skills-installed').scrollIntoView({ block: "start" })` },
  // Settings → Folders, with the linked repository's panel open: what it is and the checks it runs.
  folders: {
    at: () => "/settings/folders", ready: `document.querySelector('.pc-provgroup[aria-label="Linked folders"] .pc-provtile')`,
    after: async ({ page, until }) => {
      await page.eval(`(document.querySelector('.pc-provgroup[aria-label="Linked folders"] .pc-provtile').click(), 1)`);
      await until("the folder's panel", `document.querySelector('.pc-provpanel .pc-provcard')`);
    },
  },
  // The outpost's own tickets.
  tickets: { at: () => "/tickets", ready: `document.querySelectorAll('.tickets-page .ticket-plate').length >= ${TICKETS.length}` },
  // A bug report open in the outpost's browser: its steps, each with the picture taken after it.
  "bug-report": {
    at: () => "/browser", ready: `document.querySelector('button[aria-label^="Bug reports and developer tools"]')`,
    after: async ({ page, until }) => {
      await page.eval(`(document.querySelector('button[aria-label^="Bug reports and developer tools"]').click(), 1)`);
      await until("the browser's tools menu", `document.querySelector('button[aria-label="Bug reports"]')`);
      await page.eval(`(document.querySelector('button[aria-label="Bug reports"]').click(), 1)`);
      await until("the list of reports", `document.querySelector('.browser-reports-menu .browser-report-item')`);
      await page.eval(`((document.querySelector('.browser-reports-menu .browser-report-item button') ?? document.querySelector('.browser-reports-menu .browser-report-item')).click(), 1)`);
      await until("the report", `document.querySelectorAll('section.browser-report .browser-report-steps li').length >= 3`);
    },
  },
  // One brief sent to three of the crew at once, and the Quartermaster's comparison of what came back.
  parallel: { at: (s) => conversation(s.panel), ready: `/Where they disagree/.test(document.querySelector('.feed, main')?.textContent ?? "")` },
  // Activity → Inbox: the report a scheduled job filed.
  jobs: { at: () => "/activity/inbox", ready: `document.querySelector('.inbox-page section[aria-label="Reports"] .pc-plate.rec')`, arrange: `document.querySelector('.inbox-page section[aria-label="Reports"]').scrollIntoView({ block: "start" })` },
  // Settings → Automatic work, with the night shift switched on.
  night: { at: () => "/settings/automatic", ready: SETROW("Night shift"), after: ({ page }) => opened(page, ["Night shift"]) },
  // The same page further down: the pull requests the outpost follows, and the trigger that lets
  // feedback on one start work. (The form a trigger is made in is on Activity → Scheduled jobs,
  // beside a command that names the folder the code is in, so that page is never pictured.)
  pulls: { at: () => "/settings/automatic", ready: SETROW("Your pull requests"), after: ({ page }) => opened(page, ["Your pull requests", "Feedback on a pull request starts work"]) },
  // Settings → Phone, as it is before a phone is set up.
  phone: { at: () => "/settings/phone", ready: `document.querySelector('input[aria-label="ntfy topic"]')` },
  // Settings → Devices & uploads: where another device is let in.
  devices: { at: () => "/settings/devices", ready: `document.querySelector('select[aria-label="Delete unused uploads automatically"]')` },
  // The demo's star chart: the sun, and a planet for each outpost. (Not "chart": docs/outposts.md
  // keeps a chart-dark.webp of its own.)
  "star-chart": { at: () => "/", chart: true, ready: `document.querySelectorAll('.hub-sky .hub-body[data-outpost]').length >= 3` },
  // The same chart with one outpost picked, and its panel open.
  "chart-outpost": {
    at: () => "/", chart: true, ready: `document.querySelectorAll('.hub-sky .hub-body[data-outpost]').length >= 3`,
    after: async ({ page, story, until }) => {
      await page.eval(`(document.querySelector('.hub-sky .hub-body[data-outpost="${story.picked}"]').dispatchEvent(new MouseEvent("click", { bubbles: true })), 1)`);
      await until("the outpost's panel", `document.querySelector('main.hub.has-panel aside.hub-panel')`);
    },
  },
} satisfies Record<string, Shot>;
export type ShotName = keyof typeof SHOTS;

const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
class Failure extends Error {}

// What mustn't be on screen: this machine's user, home folder and host, and the name git commits
// under here. Read before the demo outpost is made, since making it switches git's config.
function personal(): string[] {
  let gitName = "";
  try { gitName = execFileSync("git", ["config", "user.name"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: gitSafe(process.env), timeout: 10_000 }).trim(); } catch { /* none set */ }
  const words = [userInfo().username, homedir(), hostname(), hostname().split(".")[0], tmpdir(), ...gitName.split(/\s+/), ...userInfo().username.split(/[._-]/)];
  return [...new Set(words.map((w) => w.trim()).filter((w) => w.length >= 3 && w.toLowerCase() !== PERSON.toLowerCase()))];
}

// The page in Chrome, signed in to the demo outpost, at the fixed size.
async function openPage(browser: Awaited<ReturnType<typeof launchChrome>>, t: Throwaway) {
  const page = await browser.newPage();
  for (const d of ["Page", "Runtime"]) await page.send(`${d}.enable`);
  // Before any of the page's scripts: its key, and the look. Guild is the pack a new outpost has.
  const storage = { "camp-key": t.outpost.token, "camp-season": "", "camp-palette": "", "camp-palette-dark": "", "camp-theme": "light" };
  // The demo star chart's page is signed in the same way, under its own address: its key before its
  // scripts run (a page that opens without one asks, is refused and forgets whatever is put there next).
  const chart = { "chart-key": t.chart.key, "camp-season": "", "camp-palette": "", "camp-palette-dark": "", "camp-theme": "light" };
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => { try { const mine = location.origin === ${JSON.stringify(t.outpost.base)} ? ${JSON.stringify(storage)} : location.origin === ${JSON.stringify(new URL(t.chart.url).origin)} ? ${JSON.stringify(chart)} : {}; for (const [k, v] of Object.entries(mine)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); } catch {} })();`,
  });
  await page.send("Emulation.setDeviceMetricsOverride", { width: SIZE.width, height: SIZE.height, deviceScaleFactor: SIZE.scale, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  return page;
}

async function go(page: Page, url: string) {
  const loaded = new Promise<void>((ok) => { const off = page.on("Page.loadEventFired", () => { off(); ok(); }); setTimeout(() => { off(); ok(); }, 30_000); });
  await page.send("Page.navigate", { url });
  await loaded;
}

async function until(page: Page, what: string, check: string, ms = 30_000) {
  for (const end = Date.now() + ms; ;) {
    if (await page.eval<boolean>(`(() => { try { return !!(${check}); } catch { return false; } })()`)) return;
    if (Date.now() > end) {
      // What the page did show, so the check can be put right: where it was, and how it began.
      const shown = await page.eval<string>(`location.pathname + ": " + document.body.innerText.replace(/\\s+/g, " ").slice(0, 400)`).catch(() => "");
      throw new Failure(`waited ${ms / 1000}s for ${what}, and the page never showed it${shown ? `\nThe page was at ${shown}` : ""}`);
    }
    await wait(100);
  }
}

// One picture, one side: the page opened on that side, ready, arranged, worked where it has to be,
// checked for anything personal, then saved at the best quality that fits the limit.
async function take(page: Page, t: Throwaway, name: ShotName, side: "light" | "dark", story: Story, never: string[], out: string): Promise<{ file: string; bytes: number; quality: number }> {
  const shot: Shot = SHOTS[name], size = shot.film ? FILM_SIZE : SIZE;
  // (The chart's page keeps its own key and its own look, under its own address: openPage.)
  const base = shot.chart ? t.chart.url.replace(/\/$/, "") : t.outpost.base;
  const kept = shot.storage?.(story) ?? {};
  await page.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: size.scale, mobile: false });
  await go(page, `${base}/`);
  await page.eval(`(localStorage.setItem("camp-theme", ${JSON.stringify(side)}), Object.entries(${JSON.stringify(kept)}).forEach(([k, v]) => localStorage.setItem(k, v)), 1)`);
  try {
    await go(page, base + shot.at(story));
    await until(page, `the ${name} picture's page`, shot.film ? shot.ready : `(${shot.ready}) && document.documentElement.dataset.theme === ${JSON.stringify(side)} && !document.querySelector(".lazy-wait")`);
    await page.eval(`document.fonts.ready.then(() => 1)`);
    await page.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), 1)`);
    await wait(900); // what fades or slides in has, and a conversation has gone to its end
    if (shot.arrange) { await page.eval(`(${shot.arrange}, 1)`); await wait(300); }
    if (shot.after) { await shot.after({ page, demo: t, side, story, until: (what, check, ms) => until(page, what, check, ms) }); await wait(700); }
    const words = await page.eval<string>(`document.body.innerText + " " + document.title`);
    const found = never.filter((w) => words.toLowerCase().includes(w.toLowerCase()));
    if (found.length) throw new Failure(`the ${name} picture's page shows something of this machine's or yours (${found.map((w) => { const at = words.toLowerCase().indexOf(w.toLowerCase()); return `${JSON.stringify(w)} in "…${words.slice(Math.max(0, at - 60), at + w.length + 40).replace(/\s+/g, " ")}…"`; }).join(", ")}): nothing was written`);
    const file = `${name}-${side}.webp`;
    for (let quality = 92; quality >= 40; quality -= 4) {
      const { data } = await page.send<{ data: string }>("Page.captureScreenshot", { format: "webp", quality, captureBeyondViewport: false });
      const body = Buffer.from(data, "base64"), is = webpSize(body);
      if (!is || is.width !== size.width * size.scale || is.height !== size.height * size.scale) throw new Failure(`${file} came out ${is ? `${is.width} by ${is.height}` : "as something that isn't a WebP"}, not ${size.width * size.scale} by ${size.height * size.scale}`);
      if (body.length > LIMIT) continue;
      writeFileSync(join(out, file), body);
      return { file, bytes: body.length, quality };
    }
    throw new Failure(`${file} is over ${LIMIT.toLocaleString("en-US")} bytes even at the lowest quality: show less in it`);
  } finally {
    // What this picture kept in the page's storage goes with it, so the next one opens as a new page would.
    if (Object.keys(kept).length) {
      await go(page, `${base}/`).catch(() => {});
      await page.eval(`(${JSON.stringify(Object.keys(kept))}.forEach((k) => localStorage.removeItem(k)), 1)`).catch(() => {});
    }
  }
}

// A bug report to bring in: a made-up page of a made-up shop, pictured in this Chrome at each of
// three steps and packed as the recorder packs one (src/shared/reportpack.ts). Nothing in it is a
// real site's: the address is one no server answers at.
const BUG_PAGE = `<!doctype html><meta charset="utf-8"><title>Orders · Harbor</title><style>
body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#1d2433;background:#f6f4ef}header{padding:14px 28px;background:#fff;border-bottom:1px solid #ddd8cc;font-weight:600}
main{max-width:760px;margin:36px auto;padding:0 28px}h1{font-size:22px;margin:0 0 18px}label{display:block;margin:0 0 6px;color:#566}
input{font:inherit;padding:8px 10px;border:1px solid #b9b3a4;border-radius:4px;width:220px}button{font:inherit;margin-left:10px;padding:8px 16px;border:0;border-radius:4px;background:#27548a;color:#fff}
#said{margin-top:22px;padding:12px 14px;border:1px solid #c9412f;background:#fbe9e5;color:#8d2616;border-radius:4px}table{width:100%;margin-top:26px;border-collapse:collapse;background:#fff}
td,th{text-align:left;padding:9px 12px;border-bottom:1px solid #e6e1d6}</style>
<header>Harbor</header><main><h1>Orders</h1><label for="week">Week to export</label><input id="week" placeholder="2026-W49"><button id="go">Export as CSV</button><div id="said" hidden></div>
<table><tr><th>Order</th><th>Placed</th><th>Items</th></tr><tr><td>H-1042</td><td>2026-12-01</td><td>3</td></tr><tr><td>H-1043</td><td>2026-12-01</td><td>1</td></tr><tr><td>H-1044</td><td>2026-12-02</td><td>6</td></tr></table></main>`;
async function bugReport(page: Page): Promise<Uint8Array> {
  const size = { width: 1280, height: 800, scale: 1 }, url = "http://localhost:5173/orders";
  await page.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: size.scale, mobile: false });
  await go(page, `data:text/html;charset=utf-8,${encodeURIComponent(BUG_PAGE)}`);
  const jpeg = async () => Buffer.from((await page.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 70 })).data, "base64");
  const shots: [string, Uint8Array][] = [];
  shots.push(["1.jpg", await jpeg()]);
  await page.eval(`(document.querySelector('#week').value = "2026-W49", 1)`);
  shots.push(["2.jpg", await jpeg()]);
  await page.eval(`(document.querySelector('#said').hidden = false, document.querySelector('#said').textContent = "The export failed: the server answered 500.", 1)`);
  shots.push(["3.jpg", await jpeg()], ["end.jpg", await jpeg()]);
  const week = { tag: "input", label: "Week to export", placeholder: "2026-W49", css: "#week" }, go_ = { tag: "button", role: "button", name: "Export as CSV", text: "Export as CSV", css: "#go" };
  const report: BugReport = {
    version: BUG_REPORT_VERSION, id: "", title: "Export as CSV fails for week 49", created: "2026-12-29T15:12:00.000Z", duration: 9_400,
    start: { url, title: "Orders · Harbor" }, end: { url, title: "Orders · Harbor" }, viewport: size, scheme: "light", userAgent: "Mozilla/5.0 Chrome",
    expected: "A CSV file of week 49's orders downloads.", actual: "A red box says the export failed, and nothing downloads.",
    steps: [
      { n: 1, at: 0, url, kind: "navigate", to: url, how: "start", shot: "1.jpg" },
      { n: 2, at: 3_100, url, kind: "type", target: week, text: "2026-W49", shot: "2.jpg" },
      { n: 3, at: 5_600, url, kind: "click", target: go_, x: 388, y: 167, shot: "3.jpg" },
    ],
    console: [{ at: 6_050, level: "error", text: "Export failed: 500 (Internal Server Error)", source: `${url}:42` }],
    network: [{ at: 5_640, method: "GET", url: "http://localhost:5173/api/export?week=2026-W49", type: "fetch", status: 500, statusText: "Internal Server Error", ms: 412, mimeType: "application/json", responseBody: `{"error":"a comma in a customer's name"}` }],
    endShot: "end.jpg",
  };
  return packReport(report, shots);
}

// The shell the demo outpost's Terminal pane opens (the server is told of it as SHELL): a plain
// sh that reads no profile of yours and has none of your environment, so its prompt is a "$".
function plainShell(): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), "site-shots-shell-")), file = join(dir, "demo-shell");
  writeFileSync(file, `#!/bin/sh\nexec env -i PATH=/usr/bin:/bin TERM=xterm-256color BASH_SILENCE_DEPRECATION_WARNING=1 PS1='$ ' /bin/sh -i\n`);
  chmodSync(file, 0o755);
  return { dir, file };
}

async function main() {
  const args = process.argv.slice(2), flag = (name: string) => args.includes(name);
  const outAt = args.indexOf("--out"), out = outAt >= 0 ? resolve(args[outAt + 1] ?? "") : join(ROOT, "docs/shots");
  const asked = args.filter((a, i) => !a.startsWith("--") && !(outAt >= 0 && i === outAt + 1));
  const unknown = asked.filter((a) => !(a in SHOTS));
  if (unknown.length || (outAt >= 0 && !args[outAt + 1])) throw new Failure(`Usage: npm run site:shots -- [${Object.keys(SHOTS).join("] [")}] [--out <dir>] [--keep] [--verbose] [--show]${unknown.length ? `\nNo picture is called ${unknown.join(" or ")}.` : ""}`);
  const names = (asked.length ? asked : Object.keys(SHOTS)) as ShotName[];
  const log = flag("--verbose") ? (line: string) => console.log(`  ${line}`) : undefined;

  const chrome = findChrome();
  if (!chrome) throw new Failure("No Chrome or Chromium was found. Install one, or name it with CHROME_PATH.");
  if (!isLive(ROOT, "page")) throw new Failure("The app's page isn't built from the code here, so the pictures would show another version of it. Run `npm run ui:build` first.");

  const never = personal();
  // The outpost's folder shows in the Terminal pane's head. Your own temp folder's path is this
  // machine's (and is one of the words above), so the outpost, and everything else made for the
  // run, goes into a folder of the script's own under /tmp, which says nothing of anyone.
  mkdirSync(DEMO_TMP, { recursive: true });
  process.env.TMPDIR = realpathSync(DEMO_TMP);
  const shell = plainShell();
  const model = await startStandIn({ log });
  let t: Throwaway | undefined, browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
  try {
    t = await makeThrowaway({
      name: OUTPOST, log,
      env: { ...model.env, SHELL: shell.file, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: `${PERSON} Demo` },
    });
    const demo = t;
    if ((await demo.chart.signIn()).status !== 200) throw new Failure("the demo star chart didn't sign in");
    const launched = await demo.outpost.launch();
    if (launched.status !== 200) throw new Failure(`the demo outpost didn't start (${launched.status}): ${JSON.stringify(launched.body).slice(0, 300)}`);
    const said = async (what: string, path: string, body: object) => {
      const a = await demo.outpost.post(path, body);
      if (a.status !== 200) throw new Failure(`${what} was refused (${a.status}): ${JSON.stringify(a.body).slice(0, 300)}`);
      return a.body as any;
    };
    const planOf = async (run: string, from: number) => (await demo.event("its plan, waiting for an OK", (e) => e.type === "ask" && e.kind === "plan" && e.expeditionId === run, from)).id as string;

    browser = await launchChrome({ path: chrome, headless: !flag("--show"), width: SIZE.width, height: SIZE.height + 120 });
    const page = await openPage(browser, demo);
    mkdirSync(out, { recursive: true });
    const taken: { file: string; bytes: number; quality: number }[] = [];
    const story: Story = { first: "", second: "", panel: "", picked: "" };
    const shoot = async (name: ShotName) => {
      if (!names.includes(name)) return;
      for (const side of ["light", "dark"] as const) {
        const got = await take(page, demo, name, side, story, never, out);
        taken.push(got);
        console.log(`${got.file.padEnd(20)} ${got.bytes.toLocaleString("en-US").padStart(8)} bytes   quality ${got.quality}`);
      }
    };

    // The ask, typed and not yet sent; then sent, and its plan waiting.
    await shoot("ask");
    let from = demo.outpost.events.length;
    const first = (await said("the ask", "/api/send", { text: `@quartermaster ${ASK}` })).id as string;
    const start = await demo.event("the run's start", (e) => e.type === "expedition_start" && e.id === first, from);
    story.first = String(start.thread ?? first);
    const plan = await planOf(first, from);
    await shoot("plan");

    // Approved: the three steps go out one after another. With the second out (its report is kept
    // back while the picture is taken) and the third waiting, the run part-way; then it ends.
    const free = names.includes("quests") ? model.hold() : () => {};
    await said("the plan's approval", "/api/answer", { id: plan, answer: "y" });
    try { await shoot("quests"); } finally { free(); }
    const end = await demo.event("the run's end", (e) => e.type === "expedition_end" && e.id === first, from, 120_000);
    if (end.status !== "done") throw new Failure(`the demo run ended as "${end.status}", not done: ${String(end.text ?? "").slice(0, 300)}`);
    await shoot("run");
    await shoot("next");

    // Round the page with the run finished: the plan as a trail, the doc and a terminal, the
    // palette, a crew member drafted (and not added), the Scribe's badges, Settings → Voice, and
    // Velocity, switched on for its picture and off again.
    await shoot("conversation");
    await shoot("workbench");
    await shoot("palette");
    await shoot("crew-draft");
    await shoot("badges");
    await shoot("read-aloud");
    await shoot("dictation");
    if (names.includes("velocity")) {
      await said("Velocity, switched on", "/api/velocity/set", { on: true });
      try { await shoot("velocity"); } finally { await said("Velocity, switched off", "/api/velocity/set", { on: false }); }
    }

    // The rest of the day: notes kept, a job that runs by itself, a second ask whose plan waits,
    // and the brief written from all of it (the outpost's own, from its record: no model is asked).
    for (const note of NOTES) await said("a note", "/api/notes", { action: "save", ...note });
    await said("the scheduled job", "/api/jobs", { action: "save", job: JOB });
    from = demo.outpost.events.length;
    const second = (await said("the second ask", "/api/send", { text: `@quartermaster ${SECOND}` })).id as string;
    const waiting = await planOf(second, from);
    await said("the brief", "/api/brief", {});
    await shoot("today");

    // And a film's still, from the film's own page as the outpost serves it.
    await shoot("whole-sky");
    for (const film of ["constellation", "ground-to-sky", "one-ticket", "three-audit-findings", "night-shift", "trail-map", "stars-to-mark"] as const) await shoot(film);

    // ---------- Chapters 5 to 9. Played after the pictures above, so none of this is in them. ----------
    const wants = (...some: ShotName[]) => some.some((n) => names.includes(n));
    if (wants("memory", "rules", "skills", "folders", "tickets", "bug-report", "parallel", "jobs", "night", "pulls", "phone", "devices", "star-chart", "chart-outpost")) {
      // The second ask's plan is set aside, so nothing waits in the way of what comes next.
      await said("the second plan, set aside", "/api/answer", { id: waiting, answer: "n" });
      await demo.event("the second run's end", (e) => e.type === "expedition_end" && e.id === second, from, 60_000);

      // What the outpost has kept: the Scout's notes, the wiki, rules in force and one that waits.
      await said("the Scout's notes", "/api/agent/memory", MEMORY);
      for (const w of WIKI) await said("a wiki page", "/api/wiki/save", { create: true, ...w });
      await shoot("memory");
      for (const r of RULES) {
        const made = await said("a rule", "/api/rules/propose", { change: "add", ...r });
        await said("the rule's approval", "/api/rules/settle", { ids: [made.proposal.id], action: "approve" });
      }
      await said("a rule that waits", "/api/rules/propose", { change: "add", ...RULE_WAITING });
      await shoot("rules");
      await shoot("skills");

      // The code: a made-up repository in the demo's own folder, linked with its checks; and tickets.
      const repo = join(process.env.TMPDIR!, REPO.name);
      rmSync(repo, { recursive: true, force: true }); // (what a run that was cut short left)
      for (const [file, text] of Object.entries(REPO.files)) { mkdirSync(join(repo, file, ".."), { recursive: true }); writeFileSync(join(repo, file), text); }
      const git = (...a: string[]) => execFileSync("git", ["-c", `user.name=${PERSON} Demo`, "-c", "user.email=robin@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: repo, stdio: "ignore", env: { ...gitSafe(process.env), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, timeout: 20_000 });
      git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "The weekly export");
      const linked = await said("the linked folder", "/api/links", { path: repo, access: "write" });
      const linkName = String((linked.links ?? linked.link ?? []).name ?? (Array.isArray(linked.links) ? linked.links.at(-1)?.name : "") ?? REPO.name) || REPO.name;
      await said("the folder's checks", "/api/links/verify", { name: linkName, commands: REPO.checks });
      await shoot("folders");
      await said("the tickets", "/api/tickets", { action: "createMany", tickets: TICKETS });
      await shoot("tickets");

      // A bug report, brought in as a teammate's would be: a made-up page pictured at each step.
      if (wants("bug-report")) {
        const packed = await bugReport(page);
        await said("the bug report", "/api/browser/report/import", { name: "export-fails.zip", data: Buffer.from(packed).toString("base64") });
        await shoot("bug-report");
      }

      // One brief to three of the crew at once, compared by the Quartermaster.
      if (wants("parallel")) {
        from = demo.outpost.events.length;
        const panel = (await said("the panel", "/api/send", { text: PANEL.brief, panel: PANEL.seats.map((name) => ({ name })) })).id as string;
        const began = await demo.event("the panel's start", (e) => e.type === "expedition_start" && e.id === panel, from);
        story.panel = String(began.thread ?? panel);
        const ended = await demo.event("the panel's end", (e) => e.type === "expedition_end" && e.id === panel, from, 120_000);
        if (ended.status !== "done") throw new Failure(`the demo panel ended as "${ended.status}", not done: ${String(ended.text ?? "").slice(0, 300)}`);
        await shoot("parallel");
      }

      // While you're away: the job run once and its report in the inbox, a trigger's form, the
      // night shift switched on, and the settings a phone and another device are set up in.
      if (wants("jobs")) await said("the job, run now", "/api/jobs", { name: JOB.name, action: "run" });
      await shoot("jobs");
      await said("the night shift, switched on", "/api/drive", { night: true });
      await shoot("night");
      await shoot("pulls");
      await shoot("phone");
      await shoot("devices");

      // The star chart, with two more outposts on it (made, never started).
      if (wants("star-chart", "chart-outpost")) {
        for (const n of NEIGHBOURS) {
          const a = await demo.chart.post("/api/new", n);
          if (a.status !== 200) throw new Failure(`the demo chart didn't make ${n.name} (${a.status}): ${JSON.stringify(a.body).slice(0, 300)}`);
        }
        const all = ((await demo.chart.get("/api/outposts")).body?.outposts ?? []) as { id: string; name: string }[];
        story.picked = all.find((x) => x.name === NEIGHBOURS[0].name)?.id ?? "";
        if (!story.picked) throw new Failure(`the demo chart doesn't list ${NEIGHBOURS[0].name}: ${JSON.stringify(all).slice(0, 300)}`);
        await shoot("star-chart");
        await shoot("chart-outpost");
      }
    }

    console.log(`\n${taken.length} pictures in ${out}, each ${SIZE.width * SIZE.scale} by ${SIZE.height * SIZE.scale} (a film's still ${FILM_SIZE.width * FILM_SIZE.scale} by ${FILM_SIZE.height * FILM_SIZE.scale}) and under ${LIMIT.toLocaleString("en-US")} bytes. Look at each before you commit it.`);
  } finally {
    await browser?.close().catch(() => {});
    const left = await t?.close(flag("--keep")).catch((e) => ({ left: [String(e)] }));
    await model.close().catch(() => {});
    rmSync(shell.dir, { recursive: true, force: true });
    rmSync(join(process.env.TMPDIR!, REPO.name), { recursive: true, force: true });
    try { rmdirSync(DEMO_TMP); } catch { /* something of another run's is still in it */ }
    if (flag("--keep") && t) console.log(`The demo outpost's folder is kept: ${t.tmp}`);
    for (const l of left?.left ?? []) console.error(`Left behind: ${l}`);
  }
}

main().then(() => process.exit(0), (e) => {
  console.error(e instanceof Failure ? `\n${e.message}` : e);
  process.exit(1);
});
