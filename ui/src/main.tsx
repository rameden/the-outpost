import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { linkWaiting, signIn } from "./services/api.service.ts";
import { arriving, DRAWN } from "./starloop/arriving.ts";
import { holdMark } from "./starloop/arrive.ts";
import { startThemes } from "./stores/themes.store.ts";
import { readyChimeOnFirstGesture } from "./services/chime.service.ts";
import { SignIn } from "./components/SignIn.tsx";
import { App } from "./app/App.tsx";
import { PageBoundary } from "./components/ErrorBoundary.tsx";
import { createFeedStore } from "./feed/store.ts";
import { placeAt } from "./utils/address.ts";
import { lazyView } from "./services/build.service.ts";
import { installErrorReporting } from "./services/report-error.service.ts";
import { loadHighlighter } from "./utils/code.ts";
import { announceOpenWorkWindow, isOpenWorkWindow } from "./standup/popout.ts";
import "./styles/index.css";

// Loaded only by the window that shows it.
const BrowserWindow = lazyView(() => import("./browser/BrowserWindow.tsx").then((m) => ({ default: m.BrowserWindow })));

// Your saved light/dark choice and palette, before anything is drawn; and from then on, whatever
// another tab changes (Settings in another window, or the tour's own switches).
startThemes();
// Errors nothing catches reach the camp too, not only this browser's console.
installErrorReporting();
// The notification chime can only sound after a click, so it's set up on the first one.
readyChimeOnFirstGesture();

// Opened by a launch from the star chart: the chart's star loop went to it held on the mark, which
// covers this page until it's drawn and then bursts, letting it in (starloop/arrive.ts). It's put up
// here, in the script's first run, after the theme and the stylesheet: this script holds the page's
// first frame until it has run (blocking="render", index.html), so that frame is already the mark.
const arrival = arriving();
const burst = arrival ? holdMark(arrival.mark) : null;

// The feed lives outside React, so it carries on across reconnects and hot reloads.
const store = createFeedStore();

// The page signs in before it asks the camp for anything: with the one-time code in the link it
// was opened with, or the key this browser already keeps. Without either it says how to get in.
// If the page throws while drawing itself, say so (with a way out) instead of going blank.
const HIGHLIGHTER_AFTER_MS = 3000;
const DRAWN_LATEST_MS = 2500; // an arriving page whose state is slow to come is let in anyway, and fills in as it comes
const root = createRoot(document.getElementById("root")!);
// /browser is the browser alone, in a window of its own (browser/BrowserWindow.tsx): not the outpost's page.
const alone = !!placeAt(location.pathname)?.browser;
// /standup/open-work is the standup's Open work in a window of its own (standup/popout.ts): the
// standup that opened it draws into it, so this page shows nothing itself unless nothing opened it.
const openWork = isOpenWorkWindow(location.pathname);
const OpenWorkWindow = lazyView(async () => {
  // The standup's styles come with its view, which this page never loads: fetch them, then say it's ready.
  await import("./styles/standup-view.css");
  const drawnInto = announceOpenWorkWindow();
  return { default: () => (drawnInto ? null : <p className="su-popout-alone">Open work shows here while a standup has it popped out. This window can be closed.</p>) };
});
const openWorkAlone = <Suspense fallback={null}><OpenWorkWindow /></Suspense>;
const show = (signedIn: boolean) => root.render(<StrictMode><PageBoundary>{openWork ? openWorkAlone : !signedIn ? <SignIn /> : alone ? <Suspense fallback={null}><BrowserWindow /></Suspense> : <App store={store} />}</PageBoundary></StrictMode>);
void signIn().then((signedIn) => {
  show(signedIn);
  // The mark bursts once the page has the camp's state and has drawn it (two frames on), so what it
  // lets in is the page as it stays, not one still filling in. A page that can't sign in is ready now.
  if (burst) {
    const go = () => requestAnimationFrame(() => requestAnimationFrame(burst));
    if (!signedIn) go();
    else { window.addEventListener(DRAWN, go, { once: true }); setTimeout(go, DRAWN_LATEST_MS); }
  }
  // The code highlighter isn't part of what the page opens with. Once the page has had time to
  // draw, fetch it anyway, so the first code block rarely has to wait for its colours.
  if (signedIn) setTimeout(() => { void loadHighlighter().catch(() => { /* asked for again when there's code */ }); }, HIGHLIGHTER_AFTER_MS);
});
// The camp turned this browser's key down part-way (it was given a new one): back to signing in,
// unless the link the page was opened with brought a key that hasn't been answered yet.
window.addEventListener("camp:signed-out", () => { if (linkWaiting()) void signIn().then(show); else show(false); });
// A sign-in link pasted into this tab's address bar only changes what follows the #: take it.
window.addEventListener("hashchange", () => { if (location.hash.includes("k=")) void signIn().then(show); });
