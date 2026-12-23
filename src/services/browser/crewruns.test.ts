// Two runs of one crew member in the browser at once, through the real tools and a real headless
// Chrome: each has a tab and refs of its own.
// Skipped where no Chrome is installed.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { NO_CHROME, b } from "../../../tests/helpers/browser-site.ts";
const { browserFor } = await import("../../tools/browser.tool.ts");
const { withExpedition, withQuest } = await import("../run/context.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { replayReport } = await import("./replay.service.ts");

let hits: string[] = []; // the buttons that were clicked, as the pages said
const page = (name: string, button: string) => `<!doctype html><title>${name}</title><button onclick="fetch('/did/${name}-${button}')">${button}</button>`;
// It's also what the crew's tabs go out through (crewWithin's proxy), so shop.invalid and
// other.invalid, which aren't local and so are asked about, are these pages too, with nothing sent anywhere.
const srv = http.createServer((q, r) => {
  const { pathname: path, host } = new URL(q.url!, "http://local");
  if (path.startsWith("/did/")) { hits.push(host === "local" || host.startsWith("127.") ? path : `${host}${path}`); r.writeHead(204); return r.end(); }
  r.writeHead(200, { "content-type": "text/html" });
  if (path === "/one") return r.end(page("one", "Refresh"));
  if (path === "/two") return r.end(page("two", "Delete"));
  // An app that goes from page to page in the one document, and keeps its button as it does.
  if (path === "/app") return r.end(page("app", "Save"));
  if (path === "/opens") return r.end(`<!doctype html><title>opens</title><button onclick="window.open('/two')">Open</button>`);
  if (path === "/asks") return r.end(`<!doctype html><title>asks</title><button onclick="confirm('Sure of ' + location.search + '?')">Ask</button>`);
  // Goes to another site by itself before its button is there.
  if (path === "/leaves") return r.end(`<!doctype html><title>leaves</title><script>setTimeout(() => { location.href = "http://other.invalid/one"; }, 600)</script>`);
  const did = (name: string) => `onclick="fetch('/did/${name}')"`, whole = `style="position:fixed;inset:0;width:100%;height:100%"`;
  if (path === "/framed") return r.end(`<!doctype html><title>framed</title><body style="margin:0"><iframe id=f src="${new URL(q.url!, "http://x").searchParams.get("of") ?? "http://other.invalid/safe"}" style="border:0;width:300px;height:200px"></iframe>`);
  if (path === "/safe") return r.end(`<!doctype html><title>safe</title><button ${did("Safe")} ${whole}>Safe</button>`);
  if (path === "/pay") return r.end(`<!doctype html><title>pay</title><button ${did("Pay")} ${whole}>Pay</button>`);
  if (path === "/field") return r.end(`<!doctype html><title>field</title><input type=password aria-label=Code autofocus oninput="fetch('/did/Typed')" ${whole}>`);
  // Puts another button under the mouse as it arrives.
  if (path === "/hover") return r.end(`<!doctype html><title>hover</title><button ${did("Refresh")} onmouseover="document.body.insertAdjacentHTML('beforeend', document.getElementById('t').innerHTML)">Refresh</button><template id=t><button ${did("Pay")} ${whole}>Pay</button></template>`);
  if (path === "/fields") return r.end(`<!doctype html><title>fields</title><input id=a aria-label=Name onfocus="document.getElementById('c').focus()"><input id=c aria-label=Amount>`);
  // Clicks that are the thing's own, though something else has the point: its label, what's in it, a bar it scrolls under.
  if (path === "/own") return r.end(`<!doctype html><title>own</title><div style="position:fixed;top:0;left:0;right:0;height:60px;background:#ccc">Bar</div>
    <div style="height:100px"></div><label style="position:relative;display:block;width:200px;height:30px"><input type=checkbox aria-label=Agree style="position:absolute;left:0;top:0;width:20px;height:20px" onchange="fetch('/did/Agree')"><span style="position:absolute;left:0;top:0;width:200px;height:30px;background:#eee">I agree</span></label>
    <button ${did("Inner")}><span><b>Inner</b></span></button><div style="height:3000px"></div><button ${did("Far")}>Far</button><div style="height:3000px"></div>`);
  if (path === "/pop") return r.end(`<!doctype html><title>pop</title><button onclick="window.open('about:blank').document.body.innerHTML = document.getElementById('t').innerHTML">Open</button><template id=t><button ${did("Buy")} ${whole}>Buy</button></template>`);
  r.end(`<!doctype html><title>blank</title>`);
});
await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
const at = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
b.crewWithin({ proxy: async () => ({ server: at, sweep: () => {}, stop: () => {} }) as never });
after(() => { b.stopBrowser(); b.crewWithin(); srv.close(); srv.closeAllConnections(); });

const text = (out: unknown) => (typeof out === "string" ? out : JSON.stringify(out));
let made = 0;
const refIn = (tree: string) => tree.match(/^(ref_\d+) button/m)![1];
// A run of a crew member: what it does goes in its own context, as the Quartermaster's runs do.
function run(name: string, o: { self?: string; thread?: string; signal?: AbortSignal; unattended?: boolean; work?: string } = {}) {
  const id = `${name}-${++made}`; // (a yes is kept for its run)
  const self = o.self ?? "wizard";
  const inside = <T>(fn: () => T | Promise<T>) => withExpedition({ id, thread: o.thread ?? id, signal: o.signal, unattended: o.unattended }, async () =>
    (o.work ? withQuest(`q-${id}`, async () => fn(), undefined, undefined, { key: o.work }) : fn()));
  const tools = Object.fromEntries(browserFor(self).map((t) => [(t.def as { name: string }).name, t.run!]));
  return {
    inside,
    use: (name: string, input: Record<string, unknown> = {}) => inside(async () => text(await tools[name](input))),
    // Something the page does by itself.
    page: (js: string) => inside(async () => (await b.crewDriver({ id: self, name: self })).send("Runtime.evaluate", { expression: js, awaitPromise: true })),
    ref: () => inside(async () => refIn(text(await tools.browser_read({ mode: "tree" })))),
    tab: () => inside(() => b.crewPage(self)),
    begin: () => inside(() => b.crewBegan(self)),
    end: () => inside(() => b.crewDone(self)),
  };
}
const soon = async (ok: () => boolean) => { for (let i = 0; i < 40 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); };

test("two runs of one crew member: a click lands on the page its own run read", { skip: NO_CHROME, timeout: 60_000 }, async () => {
  const A = run("a"), B = run("b");
  hits = [];
  await A.begin(); await B.begin();
  await A.use("browser_open", { url: `${at}/one` });
  const refA = refIn(await A.use("browser_read", { mode: "tree" }));
  await B.use("browser_open", { url: `${at}/two` });
  const refB = refIn(await B.use("browser_read", { mode: "tree" }));
  await A.use("browser_click", { ref: refA });
  await soon(() => hits.length > 0);
  assert.deepEqual(hits, ["/did/one-Refresh"]);
  assert.notEqual((await A.tab())!.id, (await B.tab())!.id);
  assert.match((await A.tab())!.url, /\/one$/);
  // The other run's ref names nothing here, whatever number it has.
  assert.match(await A.use("browser_click", { ref: refB }), new RegExp(`There's no ${refB} on this page now`));
  assert.deepEqual(hits, ["/did/one-Refresh"]);
  await A.end(); await B.end();
});

const fresh = () => { b.stopBrowser(); hits = []; b.crewWithin({ proxy: async () => ({ server: at, sweep: () => {}, stop: () => {} }) as never }); setAsker(async () => { throw new Error("nobody should be asked"); }); };
const opt = { skip: NO_CHROME, timeout: 90_000 };
// (With no Chrome all of these are skipped, which reads as a pass: not on CI, where there is one.)
test("CI has a Chrome for these to run in", { skip: process.env.CI ? false : "only on CI" }, () => assert.equal(NO_CHROME, false));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a ref from before the page changed names nothing after it: another page, the same one again, an app's next page", opt, async () => {
  fresh();
  const A = run("a");
  await A.use("browser_open", { url: `${at}/one` });
  const first = await A.ref();
  await A.use("browser_open", { url: `${at}/two` });
  const second = await A.ref();
  assert.notEqual(first, second, "a number isn't given twice");
  assert.match(await A.use("browser_click", { ref: first }), /There's no ref_\d+ on this page now/);
  await A.use("browser_open", { url: `${at}/two` });
  assert.match(await A.use("browser_click", { ref: second }), /There's no ref_\d+ on this page now/);

  await A.use("browser_open", { url: `${at}/app` });
  const list = await A.ref();
  await A.page("history.pushState({}, '', '/app/invoice-2')");
  await soon(() => !!b.browserState().tabs.some((t) => t.url.endsWith("/invoice-2")));
  assert.match(await A.use("browser_click", { ref: list }), /There's no ref_\d+ on this page now/, "the same button, on what's another page");
  const there = await A.ref();
  await A.page("location.hash = 'notes'"); // (a heading on the same page)
  await pause(200);
  assert.match(await A.use("browser_click", { ref: there }), /^Clicked/);
  await soon(() => hits.length > 0);
  assert.deepEqual(hits, ["/did/app-Save"]);
});

test("the card names what would be clicked, and a page that goes elsewhere while it's up isn't clicked", opt, async () => {
  fresh();
  const A = run("a"), cards: { title: string; body?: string }[] = [];
  let meanwhile: () => Promise<unknown> = async () => {};
  setAsker(async (q) => { cards.push(q as never); await meanwhile(); return "y"; });

  // To another site, by itself.
  await A.use("browser_open", { url: "http://shop.invalid/one" });
  const ref = await A.ref();
  meanwhile = async () => { await A.page("location.href = 'http://other.invalid/two'"); await soon(() => b.browserState().tabs.some((t) => t.url.includes("other.invalid"))); };
  const said = await A.use("browser_click", { ref });
  assert.match(cards[0].body ?? "", /Click ref_\d+ \(button "Refresh"\)\n\nOn http:\/\/shop\.invalid\/one/);
  assert.match(said, /the page changed while they were being asked, so nothing was done: the tab is now at .*other\.invalid\/two/s);
  // At a point there's another button at now: the same.
  await A.use("browser_open", { url: "http://other.invalid/one" });
  meanwhile = async () => { await A.page("location.href = '/two'"); await soon(() => b.browserState().tabs.some((t) => t.url.endsWith("/two"))); };
  assert.match(await A.use("browser_click", { x: 20, y: 20 }), /so nothing was done/);
  await pause(300);
  assert.deepEqual(hits, []);
  // The yes was for the site: a click on the page as it is goes ahead without another card.
  meanwhile = async () => {};
  assert.match(await A.use("browser_click", { ref: await A.ref() }), /^Clicked/);
  await soon(() => hits.length > 0);
  assert.deepEqual([hits, cards.length], [["other.invalid/did/two-Delete"], 2]);
});

test("a button that became another while the card was up isn't clicked, nor is one that took its place", opt, async () => {
  for (const [how, js, aim] of [
    ["relabelled", "document.querySelector('button').textContent = 'Delete all'", "ref"],
    ["replaced", "document.querySelector('button').outerHTML = '<button onclick=\"fetch(\\'/did/one-Other\\')\">Refresh</button>'", "ref"],
    ["covered", "document.body.insertAdjacentHTML('beforeend', '<button style=\"position:fixed;inset:0\" onclick=\"fetch(\\'/did/one-Cover\\')\">Pay</button>')", "point"],
  ] as const) {
    fresh();
    const A = run("a");
    setAsker(async () => { await A.page(js); return "y"; });
    await A.use("browser_open", { url: "http://shop.invalid/one" });
    const said = await A.use("browser_click", aim === "ref" ? { ref: await A.ref() } : { x: 20, y: 20 });
    assert.match(said, /changed before it could be done|has gone from the page|was button "Refresh" when you read the page/, `${how}: ${said}`);
    await pause(300);
    assert.deepEqual(hits, [], how);
  }
});

test("typing and a key wait on the card too: neither goes into a field that wasn't the one asked about", opt, async () => {
  fresh();
  const A = run("a");
  await A.use("browser_open", { url: "http://shop.invalid/blank" });
  const fields = () => A.page("document.body.innerHTML = '<input id=a aria-label=Name><input id=b aria-label=Amount>'; document.getElementById('a').focus()");
  const values = async () => (await A.page("[...document.querySelectorAll('input')].map((x) => x.value).join('|')")).result.value;
  setAsker(async () => { await A.page("document.getElementById('b').focus()"); return "y"; });
  await fields();
  assert.match(await A.use("browser_type", { text: "hello" }), /changed before it could be done/);
  assert.equal(await values(), "|");
  const B = run("b");
  await B.use("browser_open", { url: "http://shop.invalid/blank" });
  setAsker(async () => { await B.page("location.href = '/two'"); await pause(400); return "y"; });
  assert.match(await B.use("browser_key", { key: "Tab" }), /so nothing was done/);
});

test("stopped, or taken over, while the card is up: nothing is clicked", opt, async () => {
  fresh();
  const stop = new AbortController(), A = run("a", { signal: stop.signal });
  await A.use("browser_open", { url: "http://shop.invalid/one" });
  const ref = await A.ref();
  setAsker(async () => { stop.abort(); return "y"; });
  await A.use("browser_click", { ref }).catch(() => {});
  const B = run("b");
  await B.use("browser_open", { url: "http://shop.invalid/one" });
  const refB = await B.ref(), tab = (await B.tab())!.id;
  setAsker(async () => { b.takeOver(tab); return "y"; });
  assert.match(await B.use("browser_click", { ref: refB }), /taken over the browser/);
  await pause(300);
  assert.deepEqual(hits, []);
});

test("a run's tab once it has ended: the next in the conversation goes on in it, another conversation's doesn't, and one that's going keeps its own", opt, async () => {
  fresh();
  const A = run("a", { thread: "t1" }), B = run("b", { thread: "t1" }), C = run("c", { thread: "t2" }), D = run("d", { self: "scout", thread: "t1" });
  await A.begin();
  await A.use("browser_open", { url: `${at}/one` });
  const ref = await A.ref(), tab = (await A.tab())!.id;
  assert.equal(await B.tab(), undefined, "it's still A's");
  await A.end();
  assert.equal((await A.tab())!.id, tab, "it stays, to look at");
  assert.equal(await C.tab(), undefined);
  assert.equal(await D.tab(), undefined, "nor another crew member's");
  await B.begin();
  assert.equal((await B.tab())!.id, tab);
  assert.match(await B.use("browser_click", { ref }), /There's no ref_\d+ on this page now/, "what A read isn't what B read");
  assert.equal(await A.tab(), undefined, "and now it's B's");
  // A, picked up again, gets one of its own.
  await A.begin();
  await A.use("browser_open", { url: `${at}/two` });
  assert.notEqual((await A.tab())!.id, tab);
  assert.match((await B.tab())!.url, /\/one$/);
  await A.end(); await B.end();
});

test("one run ending leaves the other its tab: who's driving, and what you've taken over", opt, async () => {
  fresh();
  const A = run("a"), B = run("b");
  await A.begin(); await B.begin();
  await A.use("browser_open", { url: `${at}/one` });
  await B.use("browser_open", { url: `${at}/two` });
  const [ta, tb] = [(await A.tab())!.id, (await B.tab())!.id];
  // Yours to use is only the one you took.
  b.takeOver(ta);
  assert.match(await A.use("browser_read"), /taken over the browser/);
  assert.match(await B.use("browser_read"), /Delete/);
  await assert.rejects(() => b.navigateTab(tb, `${at}/one`), /is using this page/);
  await B.end();
  assert.match(await A.use("browser_read"), /taken over the browser/, "B's end gave nothing back");
  b.takeOver(tb);
  b.giveBack(ta);
  assert.match(await A.use("browser_read"), /Refresh/);
  const tabs = await A.use("browser_tabs");
  assert.match(tabs, /yours/); assert.match(tabs, /another task's of yours/);
  await A.end();
});

test("a page's dialog is told to the run whose page asked, and a tab it opens is that run's", opt, async () => {
  fresh();
  const A = run("a"), B = run("b");
  await A.use("browser_open", { url: `${at}/asks?a` });
  await B.use("browser_open", { url: `${at}/opens` });
  assert.match(await A.use("browser_click", { ref: await A.ref() }), /Sure of \?a\?/);
  assert.doesNotMatch(await B.use("browser_read"), /Sure of/);
  const was = (await B.tab())!.id;
  await B.use("browser_click", { ref: await B.ref() });
  assert.notEqual((await B.tab())!.id, was);
  assert.match((await B.tab())!.url, /\/two$/);
  assert.match((await A.tab())!.url, /\/asks\?a$/);
});

test("the crew's tabs are full: the ones runs left are closed for a new one, the one you're on and the ones in use never", opt, async () => {
  fresh();
  b.crewWithin({ tabs: 3, proxy: async () => ({ server: at, sweep: () => {}, stop: () => {} }) as never });
  const [A, B, C, D, E] = ["a", "b", "c", "d", "e"].map((id) => run(id));
  for (const r of [A, B, C]) { await r.begin(); await r.use("browser_open", { url: `${at}/one` }); }
  await D.begin();
  assert.match(await D.use("browser_open", { url: `${at}/one` }), /There are already 3 tabs open for tasks/);
  await A.end(); await B.end();
  await b.frontTab((await A.tab())!.id);
  await D.use("browser_open", { url: `${at}/two` });
  assert.ok(await D.tab());
  assert.ok(await C.tab(), "going");
  assert.equal(await B.tab(), undefined, "closed for D");
  assert.ok(await A.tab(), "you were on it");
  // Picked up again in the meantime: A's tab is its own once more, so there's nothing to close.
  await A.begin();
  await E.begin();
  assert.match(await E.use("browser_open", { url: `${at}/one` }), /There are already 3 tabs/);
  for (const r of [A, C, D, E]) await r.end();
});

test("a replay asks again when the page has gone to another site before its step can be done", opt, async () => {
  fresh();
  const A = run("a"), asked: string[] = [];
  const report = { id: "br-1", title: "Made by hand", createdAt: 0, startUrl: "http://shop.invalid/leaves", emulation: { size: "fit", scheme: "auto" }, viewport: { width: 1024, height: 700, scale: 1 },
    duration: 1000, app: {}, console: [], network: [], states: [], shots: [],
    steps: [{ n: 1, at: 0, url: "http://shop.invalid/leaves", kind: "navigate", to: "http://shop.invalid/leaves", how: "address" },
      { n: 2, at: 100, url: "http://shop.invalid/leaves", kind: "click", target: { tag: "button", role: "button", name: "Refresh", css: "button" }, x: 20, y: 20 }] };
  const out = await A.inside(() => replayReport({ id: "wizard", name: "Wizard" }, report as never, { gate: async () => {
    const h = new URL(b.crewPage("wizard")!.url).host;
    asked.push(h);
    return h === "other.invalid" ? "not there" : undefined;
  } }));
  assert.equal(asked.at(-1), "other.invalid", JSON.stringify(out));
  assert.deepEqual([out.stopped?.kind, hits], ["refused", []], JSON.stringify(out));
});

test("a ref's click lands on that element or isn't done: covered under the card, or as the mouse arrives", opt, async () => {
  fresh();
  setAsker(async () => "y");
  const A = run("a");
  await A.use("browser_open", { url: `${at}/hover` });
  assert.match(await A.use("browser_click", { ref: await A.ref() }), /Not done: ref_\d+ is covered: a click there would land on button "Pay"/);
  const B = run("b");
  await B.use("browser_open", { url: "http://shop.invalid/one" });
  const ref = await B.ref();
  setAsker(async () => { await B.page("document.body.insertAdjacentHTML('beforeend', '<button style=\"position:fixed;inset:0\" onclick=\"fetch(\\'/did/Cover\\')\">Pay</button>')"); return "y"; });
  assert.match(await B.use("browser_click", { ref }), /is covered: a click there would land on button "Pay"/);
  // A frame put over it is said to be one, by its site.
  const C = run("c");
  await C.use("browser_open", { url: `${at}/one` });
  const its = await C.ref();
  await C.page("document.body.insertAdjacentHTML('beforeend', '<iframe src=\"http://other.invalid/pay\" style=\"position:fixed;inset:0;width:100%;height:100%\"></iframe>')");
  await pause(500);
  assert.match(await C.use("browser_click", { ref: its }), /would land on a frame from http:\/\/other\.invalid/);
  await pause(300);
  assert.deepEqual(hits, []);
});

test("a click on the element's own label, on what's in it, or under a fixed bar is still its click", opt, async () => {
  fresh();
  const A = run("a");
  await A.use("browser_open", { url: `${at}/own` });
  const tree = await A.use("browser_read", { mode: "tree" });
  for (const [what, hit] of [["checkbox \"Agree\"", "/did/Agree"], ["button \"Inner\"", "/did/Inner"], ["button \"Far\"", "/did/Far"]]) {
    const ref = tree.match(new RegExp(`(ref_\\d+) ${what}`))![1];
    assert.match(await A.use("browser_click", { ref }), /^Clicked/, what);
    await soon(() => hits.includes(hit));
    assert.ok(hits.includes(hit), what);
  }
  // Scrolled up under the bar, and back out from under it.
  hits = [];
  await A.page("const b = [...document.querySelectorAll('button')].at(-1); scrollTo(0, b.getBoundingClientRect().top + scrollY - 10)");
  assert.match(await A.use("browser_click", { ref: tree.match(/(ref_\d+) button "Far"/)![1] }), /^Clicked/);
  await soon(() => hits.length > 0);
  assert.deepEqual(hits, ["/did/Far"]);
});

test("a frame is asked about as its own site, named on the card, and what's in it may not change under it", opt, async () => {
  fresh();
  const A = run("a");
  let card = "", asks = 0;
  setAsker(async (q: any) => { card = `${q.title}\n${q.body}`; asks++; await A.page("document.getElementById('f').src = 'http://other.invalid/pay'"); await pause(600); return "y"; });
  await A.use("browser_open", { url: "http://shop.invalid/framed" });
  await pause(500);
  assert.match(await A.use("browser_click", { x: 50, y: 50 }), /What's in the frame there changed before it could be done/);
  assert.match(card, /click and type on shop\.invalid and other\.invalid:/);
  assert.match(card, /button "Safe"[^]*in a frame from other\.invalid/);
  assert.deepEqual(hits, []);
  // Both were allowed for the task: the next click is done, and isn't asked about.
  assert.match(await A.use("browser_click", { x: 50, y: 50 }), /Clicked/);
  await soon(() => hits.length > 0);
  assert.deepEqual([hits, asks], [["other.invalid/did/Pay"], 1]);
  // Nor does a local page make a frame in it local, for a click or a key.
  const B = run("b");
  card = "";
  setAsker(async (q: any) => { card = q.title; return "n"; });
  hits = [];
  await B.use("browser_open", { url: `${at}/framed` });
  await pause(500);
  assert.match(await B.use("browser_click", { x: 50, y: 50 }), /didn't allow clicking and typing on other\.invalid/);
  assert.match(card, /on other\.invalid:/);
  await B.page("document.getElementById('f').focus()");
  assert.match(await B.use("browser_key", { key: "Enter" }), /didn't allow clicking and typing on other\.invalid/);
  await pause(200);
  assert.deepEqual(hits, []);
});

test("nobody there to ask: a frame from another site, and a blank page another site opened, are left alone", opt, async () => {
  fresh();
  let asks = 0;
  setAsker(async () => { asks++; return "y"; });
  const A = run("a", { unattended: true });
  await A.use("browser_open", { url: `${at}/framed` });
  await pause(500);
  assert.match(await A.use("browser_click", { x: 50, y: 50 }), /Not done: other\.invalid isn't a local page/);
  await A.page("document.getElementById('f').focus()");
  assert.match(await A.use("browser_key", { key: "Enter" }), /Not done: other\.invalid isn't a local page/);
  // One frame further down, and with no address of its own on the way.
  await A.page("document.body.innerHTML = ''; const f = document.createElement('iframe'); f.style = 'position:fixed;inset:0;border:0;width:100%;height:100%'; f.srcdoc = '<body style=\"margin:0\"><iframe src=\"http://other.invalid/safe\" style=\"border:0;width:300px;height:200px\"></iframe>'; document.body.append(f)");
  await pause(600);
  assert.match(await A.use("browser_click", { x: 50, y: 50 }), /Not done: other\.invalid isn't a local page/);
  assert.deepEqual([hits, asks], [[], 0]);
  // A local page's own frame is local.
  await A.use("browser_open", { url: `${at}/framed?of=/safe` });
  await pause(300);
  assert.match(await A.use("browser_click", { x: 50, y: 50 }), /^Clicked/);
  await soon(() => hits.length > 0);
  assert.deepEqual(hits, ["/did/Safe"]);
});

test("a blank page counts as the site that opened it", opt, async () => {
  fresh();
  const cards: string[] = [];
  setAsker(async (q: any) => { cards.push(q.body); return cards.length > 1 ? "n" : "y"; });
  const A = run("a", { thread: "pop" });
  await A.begin();
  await A.use("browser_open", { url: "http://shop.invalid/pop" });
  await A.use("browser_click", { ref: await A.ref() });
  assert.equal((await A.tab())!.url, "about:blank");
  await A.end();
  // (Another run of theirs goes on in it, so it's asked about again.)
  const B = run("b", { thread: "pop" });
  await B.begin();
  assert.match(await B.use("browser_click", { x: 50, y: 50 }), /didn't allow clicking and typing on shop\.invalid/);
  assert.match(cards[1], /On about:blank \(opened by shop\.invalid\)/);
  await B.end();
  await pause(200);
  assert.deepEqual(hits, []);
  // One of a local page's is local.
  const C = run("c", { unattended: true });
  await C.use("browser_open", { url: `${at}/pop` });
  await C.use("browser_click", { ref: await C.ref() });
  assert.match(await C.use("browser_click", { x: 50, y: 50 }), /^Clicked/);
  await soon(() => hits.length > 0);
  assert.deepEqual(hits, ["/did/Buy"]);
});

test("what's typed into a ref goes into that field, or nowhere", opt, async () => {
  fresh();
  setAsker(async () => "y");
  const A = run("a");
  await A.use("browser_open", { url: `${at}/fields` });
  const tree = await A.use("browser_read", { mode: "tree" });
  const values = async () => (await A.page("[...document.querySelectorAll('input')].map((x) => x.value).join('|')")).result.value;
  assert.match(await A.use("browser_type", { text: "500", ref: tree.match(/(ref_\d+) textbox "Name"/)![1] }), /Not done: ref_\d+ didn't keep the keyboard: the page moved it to textbox "Amount"/);
  assert.equal(await values(), "|");
  const amount = tree.match(/(ref_\d+) textbox "Amount"/)![1];
  assert.match(await A.use("browser_type", { text: "5", ref: amount }), /^Typed it/);
  assert.equal(await values(), "|5");
  // The page moves on as the text goes in: Enter isn't sent after it.
  await A.page("const c = document.getElementById('c'); c.oninput = () => document.getElementById('a').focus(); document.getElementById('a').onfocus = null");
  assert.match(await A.use("browser_type", { text: "6", ref: amount, submit: true }), /Only part of it was done\. The text went in, but Enter wasn't pressed\. The page moved the keyboard/);
  // A password field in a frame is one all the same, for a key.
  await A.use("browser_open", { url: `${at}/framed?of=/field` });
  await pause(300);
  await A.use("browser_click", { x: 50, y: 50 });
  assert.match(await A.use("browser_key", { key: "7" }), /password field/);
  await pause(200);
  assert.deepEqual(hits, []);
});

test("taken over between the text and Enter: it says the text went in", opt, async () => {
  fresh();
  const A = run("a");
  await A.begin();
  await A.use("browser_open", { url: `${at}/fields` });
  await A.page("const c = document.getElementById('c'); c.addEventListener('input', () => { const until = Date.now() + 700; while (Date.now() < until); })");
  const ref = (await A.use("browser_read", { mode: "tree" })).match(/(ref_\d+) textbox "Amount"/)![1];
  const id = (await A.tab())!.id;
  const typing = A.use("browser_type", { text: "500", ref, submit: true });
  await pause(400);
  b.takeOver(id);
  const said = await typing;
  assert.match(said, /took over the browser from you partway\. The text went in, but Enter wasn't pressed/);
  assert.doesNotMatch(said, /did nothing/);
  assert.match(await A.use("browser_key", { key: "Enter" }), /so it did nothing/);
  await A.end();
});

test("an element that became another since it was read isn't clicked by its old ref, on a local page too", opt, async () => {
  fresh();
  const A = run("a");
  await A.use("browser_open", { url: `${at}/one` });
  const ref = await A.ref();
  await A.page("document.querySelector('button').textContent = 'Delete all'");
  assert.match(await A.use("browser_click", { ref }), /was button "Refresh" when you read the page, and it's button "Delete all" now/);
  await pause(200);
  assert.deepEqual(hits, []);
  assert.match(await A.use("browser_click", { ref: await A.ref() }), /^Clicked/);
});

test("picked up again, a run goes on in its own tab, and where there's no telling whose it was, in none", opt, async () => {
  fresh();
  const left = async (thread: string, works: [string?, string?]) => {
    const A = run("a", { thread, work: works[0] }), B = run("b", { thread, work: works[1] });
    await A.begin(); await B.begin();
    await A.use("browser_open", { url: `${at}/one` }); await B.use("browser_open", { url: `${at}/two` });
    const ids = [(await A.tab())!.id, (await B.tab())!.id];
    await A.end(); await B.end();
    return ids;
  };
  const [one, two] = await left("t1", ["step:1", "step:2"]);
  const A2 = run("a", { thread: "t1", work: "step:1" }), B2 = run("b", { thread: "t1", work: "step:2" });
  await A2.begin(); await B2.begin();
  assert.deepEqual([(await A2.tab())?.id, (await B2.tab())?.id], [one, two]);
  await A2.end(); await B2.end();
  await left("t2", []);
  const C = run("c", { thread: "t2" });
  await C.begin();
  assert.equal(await C.tab(), undefined);
  // It has one of its own from here, and the next goes on in that.
  await C.use("browser_open", { url: `${at}/one` });
  const its = (await C.tab())!.id;
  await C.end();
  const D = run("d", { thread: "t2" });
  await D.begin();
  assert.equal((await D.tab())?.id, its);
  await D.end();
});

test("a replay's click: not on what comes under the mouse, and in another site's frame only once that's allowed", opt, async () => {
  const replay = async (path: string, target: object, no?: string) => {
    fresh();
    const url = `${at}${path}`, asked: (string | undefined)[] = [];
    const report = { id: "br-1", title: "Made by hand", createdAt: 0, startUrl: url, emulation: { size: "fit", scheme: "auto" }, viewport: { width: 1024, height: 700, scale: 1 },
      duration: 1000, app: {}, console: [], network: [], states: [], shots: [],
      steps: [{ n: 1, at: 0, url, kind: "navigate", to: url, how: "address" }, { n: 2, at: 100, url, kind: "click", target, x: 20, y: 20 }], end: { url } };
    const A = run("a");
    const out = await A.inside(() => replayReport({ id: "wizard", name: "Wizard" }, report as never, { gate: async (_what, on) => {
      if (!on) return;
      asked.push((await b.crewAim({ id: "wizard", name: "Wizard" }, b.crewSpot("wizard")!, on)).on?.frames.at(-1)?.site);
      return no;
    } }));
    await pause(300);
    return { out, asked, hits };
  };
  const over = await replay("/hover", { tag: "button", role: "button", name: "Refresh", css: "button" });
  assert.deepEqual([over.out.stopped?.kind, over.hits], ["diverged", []], JSON.stringify(over.out));
  const frame = { tag: "iframe", role: "", name: "", css: "#f" };
  const refused = await replay("/framed", frame, "not there");
  assert.deepEqual([refused.out.stopped?.kind, refused.asked, refused.hits], ["refused", ["http://other.invalid/safe"], []], JSON.stringify(refused.out));
  const allowed = await replay("/framed", frame);
  assert.deepEqual([allowed.out.stopped, allowed.asked, allowed.hits], [undefined, ["http://other.invalid/safe"], ["other.invalid/did/Safe"]], JSON.stringify(allowed.out));
});
