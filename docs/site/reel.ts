// A film the Tour plays where it stands, bundled into it by scripts/site-build.ts. The built page
// has the film's still under a link to the film's own page (docs/films/<name>.html), and that is
// all it is without this script. With it the link is a Play button: pressing it puts the film in a
// frame over the still, from the same address with ?embed=reel, where the film is its stage over
// its own transport bar (every film in docs/films stands so). Nothing is loaded before the press.
//
// The frame is the page's only one, and its address is the link's own, written by the build. The
// film is another page of the same site (an outpost serves it at /films/ under a policy that lets
// it draw and nothing else, and lets only that outpost frame it: site-files.service.ts), and it is
// sandboxed here to its script alone: it can't reach this page, its storage or the address bar.
// The two talk by message, and only three things are said: the film says { film: "ready" }, and
// the page tells it which side it's on, light or dark ({ film: "theme" }), and, the first time it
// says it's ready, to play ({ film: "play" }). Nothing a film sends is written into the page.
//
// With less motion asked for, the same: nothing moves until Play is pressed. A film by itself then
// stands until its own Play is pressed as well (the film's rule); here the press on the page was
// the reader's asking, so that { film: "play" } starts it and one press is enough.

const root = document.documentElement;
// How long the film has to say it's ready before the button goes back to being a link to it.
const WAIT_MS = 6000;

for (const reel of document.querySelectorAll<HTMLElement>("[data-reel]")) {
  const screen = reel.querySelector<HTMLElement>(".screen"), play = reel.querySelector<HTMLAnchorElement>("a[data-play]");
  if (!screen || !play) continue;
  let frame: HTMLIFrameElement | null = null, gaveUp = false;
  play.setAttribute("role", "button");

  const side = () => frame?.contentWindow?.postMessage({ film: "theme", theme: root.dataset.theme ?? null }, "*");
  addEventListener("message", (e) => {
    const m = e.data as { film?: unknown } | null;
    if (!frame || e.source !== frame.contentWindow || !m || typeof m !== "object" || m.film !== "ready") return;
    side();
    if (reel.classList.contains("playing")) return;
    frame.contentWindow?.postMessage({ film: "play" }, "*"); // once: a film the reader has since paused stays paused
    reel.classList.remove("loading");
    reel.classList.add("playing");
    frame.focus(); // the keyboard goes to the film's own Play and scrub
  });
  new MutationObserver(side).observe(root, { attributes: true, attributeFilter: ["data-theme"] });

  const start = (e: Event) => {
    if (gaveUp) return; // a plain link again: the film's own page
    e.preventDefault();
    if (frame) return;
    frame = document.createElement("iframe");
    frame.title = play.dataset.title ?? "A film";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.src = `${play.getAttribute("href")}?embed=reel`;
    reel.classList.add("loading");
    screen.append(frame);
    setTimeout(() => {
      if (reel.classList.contains("playing")) return;
      frame?.remove(); frame = null; gaveUp = true;
      reel.classList.remove("loading");
      play.removeAttribute("role");
    }, WAIT_MS);
  };
  play.addEventListener("click", start);
  play.addEventListener("keydown", (e) => { if (e.key === " " && !gaveUp) start(e); }); // a button takes Space as well as Enter
}
