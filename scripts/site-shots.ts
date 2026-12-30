// Takes the screenshots the Tour, the Promo page, the README and docs/how-it-works.md show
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
import { ASK, JOB, NEWCOMER, NEXT, NOTES, OUTPOST, PERSON, SECOND, startStandIn } from "./site-shots/story.ts";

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
type Stage = { page: Page; demo: Throwaway; side: "light" | "dark"; until: (what: string, check: string, ms?: number) => Promise<void> };
type Shot = { at: (s: Story) => string; ready: string; arrange?: string; storage?: (s: Story) => Record<string, string>; after?: (x: Stage) => Promise<void>; film?: boolean };
type Story = { first: string; second: string };
const conversation = (id: string) => `/c/${id}`;
const PLAN_DONE = (n: number) => `[...document.querySelectorAll('.pc-plan__meta, .pc-plan-card__head')].some((e) => /${n} of 3 done/.test(e.textContent ?? ""))`;
const TO_PLAN = `document.querySelector('.pc-plan__meta')?.closest('.pc-plan')?.scrollIntoView({ block: "start" })`;
const button = (label: string) => `[...document.querySelectorAll('button')].find((b) => (b.textContent ?? "").trim() === ${JSON.stringify(label)})`;
// A field React keeps: its value set the way typing would, so the page hears of it.
const typed = (sel: string, text: string) => `(() => { const i = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event("input", { bubbles: true })); })()`;
const heading = (text: string) => `[...document.querySelectorAll('.pc-settings h4.pc-setsub')].find((h) => h.textContent === ${JSON.stringify(text)})`;
// Where the film stands for its still, in its own seconds: between two captions, with the sun
// and the crew on their orbits and nothing written under them.
const FILM_AT = 22.9;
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
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => { try { if (location.origin === ${JSON.stringify(t.outpost.base)}) for (const [k, v] of Object.entries(${JSON.stringify(storage)})) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); } catch {} })();`,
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
  const kept = shot.storage?.(story) ?? {};
  await page.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: size.scale, mobile: false });
  await go(page, `${t.outpost.base}/`);
  await page.eval(`(localStorage.setItem("camp-theme", ${JSON.stringify(side)}), Object.entries(${JSON.stringify(kept)}).forEach(([k, v]) => localStorage.setItem(k, v)), 1)`);
  try {
    await go(page, t.outpost.base + shot.at(story));
    await until(page, `the ${name} picture's page`, shot.film ? shot.ready : `(${shot.ready}) && document.documentElement.dataset.theme === ${JSON.stringify(side)} && !document.querySelector(".lazy-wait")`);
    await page.eval(`document.fonts.ready.then(() => 1)`);
    await page.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), 1)`);
    await wait(900); // what fades or slides in has, and a conversation has gone to its end
    if (shot.arrange) { await page.eval(`(${shot.arrange}, 1)`); await wait(300); }
    if (shot.after) { await shot.after({ page, demo: t, side, until: (what, check, ms) => until(page, what, check, ms) }); await wait(700); }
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
      await go(page, `${t.outpost.base}/`).catch(() => {});
      await page.eval(`(${JSON.stringify(Object.keys(kept))}.forEach((k) => localStorage.removeItem(k)), 1)`).catch(() => {});
    }
  }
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
    const story: Story = { first: "", second: "" };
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
    await planOf(second, from);
    await said("the brief", "/api/brief", {});
    await shoot("today");

    // And a film's still, from the film's own page as the outpost serves it.
    await shoot("whole-sky");

    console.log(`\n${taken.length} pictures in ${out}, each ${SIZE.width * SIZE.scale} by ${SIZE.height * SIZE.scale} (a film's still ${FILM_SIZE.width * FILM_SIZE.scale} by ${FILM_SIZE.height * FILM_SIZE.scale}) and under ${LIMIT.toLocaleString("en-US")} bytes. Look at each before you commit it.`);
  } finally {
    await browser?.close().catch(() => {});
    const left = await t?.close(flag("--keep")).catch((e) => ({ left: [String(e)] }));
    await model.close().catch(() => {});
    rmSync(shell.dir, { recursive: true, force: true });
    try { rmdirSync(DEMO_TMP); } catch { /* something of another run's is still in it */ }
    if (flag("--keep") && t) console.log(`The demo outpost's folder is kept: ${t.tmp}`);
    for (const l of left?.left ?? []) console.error(`Left behind: ${l}`);
  }
}

main().then(() => process.exit(0), (e) => {
  console.error(e instanceof Failure ? `\n${e.message}` : e);
  process.exit(1);
});
