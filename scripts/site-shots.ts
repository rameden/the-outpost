// Takes the screenshots the Tour, the Promo page, the README and docs/how-it-works.md show
// (docs/shots/<name>-light.webp and -dark.webp), from a demo outpost with made-up content.
//
//   npm run site:shots                  all of them: plan, run, today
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
// And before a picture is written, the page's words are searched for this machine's user name, home
// folder, host name and git name: any of them on screen and nothing is written.
//
// Every picture is the same size (SIZE below, at two device pixels a point), Guild pack, the default
// palette, decorations off, and saved as WebP under the build's limit for one picture
// (scripts/site-build.ts: pictureBytes), at the best quality that fits.
//
// To add a picture (the Tour's stops will want them): put its name in SHOTS with what gets the
// page there and what says it's ready, and where the story has to be for it, play it there in main().
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { isLive } from "../src/services/outposts/builds.service.ts";
import { gitSafe } from "../src/utils/gitsafe.ts";
import { findChrome, launchChrome, type Page } from "../tests/perf/chrome.ts";
import { makeThrowaway, type Throwaway } from "../tests/smoke/throwaway.ts";
import { BUDGET } from "./site-build.ts";
import { ROOT, webpSize } from "./site-build/facts.ts";
import { ASK, JOB, NOTES, OUTPOST, PERSON, SECOND, startStandIn } from "./site-shots/story.ts";

// One fixed size for every picture: 1360 by 850 points, two pixels a point, so 2720 by 1700.
export const SIZE = { width: 1360, height: 850, scale: 2 };
const LIMIT = BUDGET.tour.pictureBytes;

// A picture: the address to open, what in the page says it's ready (an expression), and anything
// to do to the page before it's taken (an expression too: scrolling to the part that matters).
type Shot = { at: (s: Story) => string; ready: string; arrange?: string };
type Story = { first: string; second: string };
const conversation = (id: string) => `/c/${id}`;
export const SHOTS = {
  // A plan waiting for an OK: the Promo page's first look at the product, and the README's.
  plan: { at: (s) => conversation(s.first), ready: `document.querySelector('.pc-ask[data-kind="plan"]:not(.pc-ask--resolved)')` },
  // The same conversation after the run: the plan with each step done, and the first report under it.
  run: {
    at: (s) => conversation(s.first), ready: `[...document.querySelectorAll('.pc-plan__meta')].some((e) => /3 of 3 done/.test(e.textContent ?? ""))`,
    arrange: `document.querySelector('.pc-plan__meta')?.closest('.pc-plan')?.scrollIntoView({ block: "start" })`,
  },
  // Today: the greeting, what's waiting on you, where you left off, the brief and your notes.
  today: { at: () => "/home", ready: `document.querySelector('.home-hero') && !document.querySelector('.home-skeleton')` },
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

// One picture, one side: the page opened on that side, ready, arranged, checked for anything
// personal, then saved at the best quality that fits the limit.
async function take(page: Page, t: Throwaway, name: ShotName, side: "light" | "dark", story: Story, never: string[], out: string): Promise<{ file: string; bytes: number; quality: number }> {
  const shot: Shot = SHOTS[name];
  await go(page, `${t.outpost.base}/`);
  await page.eval(`localStorage.setItem("camp-theme", ${JSON.stringify(side)})`);
  await go(page, t.outpost.base + shot.at(story));
  await until(page, `the ${name} picture's page`, `(${shot.ready}) && document.documentElement.dataset.theme === ${JSON.stringify(side)} && !document.querySelector(".lazy-wait")`);
  await page.eval(`document.fonts.ready.then(() => 1)`);
  await page.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), 1)`);
  await wait(900); // what fades or slides in has, and a conversation has gone to its end
  if (shot.arrange) { await page.eval(`(${shot.arrange}, 1)`); await wait(300); }
  const words = await page.eval<string>(`document.body.innerText + " " + document.title`);
  const found = never.filter((w) => words.toLowerCase().includes(w.toLowerCase()));
  if (found.length) throw new Failure(`the ${name} picture's page shows something of this machine's or yours (${found.map((w) => JSON.stringify(w)).join(", ")}): nothing was written`);
  const file = `${name}-${side}.webp`;
  for (let quality = 92; quality >= 40; quality -= 4) {
    const { data } = await page.send<{ data: string }>("Page.captureScreenshot", { format: "webp", quality, captureBeyondViewport: false });
    const body = Buffer.from(data, "base64"), size = webpSize(body);
    if (!size || size.width !== SIZE.width * SIZE.scale || size.height !== SIZE.height * SIZE.scale) throw new Failure(`${file} came out ${size ? `${size.width} by ${size.height}` : "as something that isn't a WebP"}, not ${SIZE.width * SIZE.scale} by ${SIZE.height * SIZE.scale}`);
    if (body.length > LIMIT) continue;
    writeFileSync(join(out, file), body);
    return { file, bytes: body.length, quality };
  }
  throw new Failure(`${file} is over ${LIMIT.toLocaleString("en-US")} bytes even at the lowest quality: show less in it`);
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
  const model = await startStandIn({ log });
  let t: Throwaway | undefined, browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
  try {
    t = await makeThrowaway({
      name: OUTPOST, log,
      env: { ...model.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: `${PERSON} Demo` },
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

    // The ask, and its plan waiting.
    let from = demo.outpost.events.length;
    const first = (await said("the ask", "/api/send", { text: `@quartermaster ${ASK}` })).id as string;
    const start = await demo.event("the run's start", (e) => e.type === "expedition_start" && e.id === first, from);
    story.first = String(start.thread ?? first);
    const plan = await planOf(first, from);
    await shoot("plan");

    // Approved: the three steps go out one after another, and the run ends.
    await said("the plan's approval", "/api/answer", { id: plan, answer: "y" });
    const end = await demo.event("the run's end", (e) => e.type === "expedition_end" && e.id === first, from, 120_000);
    if (end.status !== "done") throw new Failure(`the demo run ended as "${end.status}", not done: ${String(end.text ?? "").slice(0, 300)}`);
    await shoot("run");

    // The rest of the day: notes kept, a job that runs by itself, a second ask whose plan waits,
    // and the brief written from all of it (the outpost's own, from its record: no model is asked).
    for (const note of NOTES) await said("a note", "/api/notes", { action: "save", ...note });
    await said("the scheduled job", "/api/jobs", { action: "save", job: JOB });
    from = demo.outpost.events.length;
    const second = (await said("the second ask", "/api/send", { text: `@quartermaster ${SECOND}` })).id as string;
    await planOf(second, from);
    await said("the brief", "/api/brief", {});
    await shoot("today");

    console.log(`\n${taken.length} pictures in ${out}, each ${SIZE.width * SIZE.scale} by ${SIZE.height * SIZE.scale} and under ${LIMIT.toLocaleString("en-US")} bytes. Look at each before you commit it.`);
  } finally {
    await browser?.close().catch(() => {});
    const left = await t?.close(flag("--keep")).catch((e) => ({ left: [String(e)] }));
    await model.close().catch(() => {});
    if (flag("--keep") && t) console.log(`The demo outpost's folder is kept: ${t.tmp}`);
    for (const l of left?.left ?? []) console.error(`Left behind: ${l}`);
  }
}

main().then(() => process.exit(0), (e) => {
  console.error(e instanceof Failure ? `\n${e.message}` : e);
  process.exit(1);
});
