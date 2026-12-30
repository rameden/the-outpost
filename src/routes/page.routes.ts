// The page itself, its files, the Tour and the Films page, which need no key, and signing in.

import { randomBytes } from "node:crypto";
import { w as word, withPack } from "../services/crew/words.service.js";
import { uiPage, uiAsset, uiCsp, uiNotBuilt, splashPage, filmsPage, SPLASH_CSP, partsPage, PARTS_CSP, ASSET_CACHE, APP_PATHS } from "../services/outposts/ui-files.service.js";
import { siteFile, SITE_FILE_CACHE } from "../services/outposts/site-files.service.js";
import { withOutpost } from "../config/outpost.js";
import { newSignInCode, takeSignInCode } from "../services/outposts/signin.service.js";
import { send, readJson } from "../utils/http.js";
import { seal } from "../utils/keyedask.js";
import { ACCESS, fromElsewhere, linkAt } from "../services/outposts/here.service.js";
import { TOKEN } from "../services/outposts/key.service.js";
import { isLocal, relayedOrigin } from "../services/outposts/access.service.js";
import { get, post, type Handler, type Route } from "./router.js";

const STYLE_NONCE = randomBytes(18).toString("base64url"); // for the terminal pane's style rules (see ui-files.service.ts)

// The page and its scripts and styles: the same built files for everyone, with nothing of the
// camp in them, so they need no key. What the page then asks for does.
// The same page at each of its own addresses (/c/<conversation>, /activity/jobs…: isAppPath).
const page: Handler = ({ res }) => {
  const page = uiPage(undefined, STYLE_NONCE);
  if (!page) return send(res, 503, uiNotBuilt(word("Hq")), "text/plain; charset=utf-8");
  res.setHeader("content-security-policy", uiCsp(STYLE_NONCE));
  return send(res, 200, page, "text/html; charset=utf-8");
};

// What the Tour loads from beside it: its fonts, its screenshots and the films it frames, and
// nothing else (site-files.service.ts). A film is a page, so it goes out under a policy of its own;
// a font says any origin may read it, which is what lets a film in the Tour's sandboxed frame use it.
const siteFiles: Handler = ({ res, url }) => {
  const file = siteFile(url.pathname);
  if (!file) return send(res, 404, { error: "Not found" });
  res.writeHead(200, {
    "content-type": file.type, "cache-control": SITE_FILE_CACHE, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    ...(file.policy ? { "content-security-policy": file.policy } : {}),
    ...(file.origin ? { "access-control-allow-origin": file.origin } : {}),
  });
  return res.end(file.body);
};

export const pageRoutes: Route[] = [
  get("/", page, { public: true }),
  ...APP_PATHS.map((p) => get(`/${p}`, page, { match: "segment", public: true })),

  get("/assets/", ({ req, res, url }) => {
    const asset = uiAsset(url.pathname, undefined, String(req.headers["accept-encoding"] ?? ""));
    if (!asset) return send(res, 404, { error: "Not found" });
    res.writeHead(200, {
      "content-type": asset.type, "cache-control": ASSET_CACHE, vary: "accept-encoding",
      ...(asset.encoding ? { "content-encoding": asset.encoding } : {}),
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    });
    return res.end(asset.body);
  }, { match: "prefix", public: true }),

  // A sign-in code for the key: once. { code } → { token }.
  post("/api/login", async ({ req, res }) => {
    const code = String((await readJson(req)).code ?? "");
    if (!takeSignInCode(code)) return send(res, 401, { error: `That sign-in link has been used, has lapsed, or is from an earlier start. Press Enter in the ${word("camp")}'s terminal for a new one, or make one under Settings → General in a browser that's signed in.` });
    return send(res, 200, { token: TOKEN });
  }, { public: true }),

  // The Tour (docs/index.html): a static page with nothing of the camp in it, so no token.
  get("/splash", ({ res }) => {
    const page = splashPage(); // with this outpost's name in its title and logo, as the app page has
    if (!page) return send(res, 404, "The tour page (docs/index.html) is missing.", "text/plain; charset=utf-8");
    res.setHeader("content-security-policy", SPLASH_CSP);
    return send(res, 200, withPack(withOutpost(page)), "text/html; charset=utf-8"); // and the pack on, its names and words
  }, { public: true }),

  // The Films page (docs/films.html): every film, each played in a frame from /films/<name>.html
  // below. As static as the Tour and under the same policy; it wears no outpost's name or pack.
  get("/films", ({ res }) => {
    const page = filmsPage();
    if (!page) return send(res, 404, "The Films page (docs/films.html) is missing.", "text/plain; charset=utf-8");
    res.setHeader("content-security-policy", SPLASH_CSP);
    return send(res, 200, page, "text/html; charset=utf-8");
  }, { public: true }),

  // The Tour's and the Films page's own files, by name: the fonts it's set in, the screenshots in docs/shots and the
  // films in docs/films. The repo's, so no token.
  ...["/fonts/", "/shots/", "/films/"].map((at) => get(at, siteFiles, { match: "prefix", public: true })),

  // The Parts Catalog's site (docs/parts.html): the design system as a static page, as the tour is. No token.
  get("/parts", ({ res }) => {
    const page = partsPage();
    if (!page) return send(res, 404, "The Parts Catalog's page (docs/parts.html) is missing.", "text/plain; charset=utf-8");
    res.setHeader("content-security-policy", PARTS_CSP);
    return send(res, 200, page, "text/html; charset=utf-8");
  }, { public: true }),

  // { } → { link, lasts }: a one-time sign-in link for another device, from a browser that's
  // already signed in. For the address that device will use: a proxy's when it was asked for
  // through one, this machine's name on the network in LAN mode, else the one this request came to.
  // A tool on this machine asks with a proof of the key instead (byProof), and has the answer
  // sealed: whatever has the port gets neither the key nor the link.
  post("/api/login/link", ({ req, res, sealKey }) => {
    // Through a proxy that rewrites the Host header to this machine's own, the address is the one
    // the proxy says the browser used. Only a proxy on this machine is taken at its word, and never
    // for a tool's proof, which covers the Host and nothing a proxy adds.
    const relay = isLocal(req.socket.remoteAddress) && !sealKey ? relayedOrigin(req.headers) : null;
    // A proxy's name (CAMP_PROXY_NAMES) is reached over HTTPS, on the standard port.
    const host = String(req.headers.host ?? "").toLowerCase().replace(/:443$/, "");
    const origin = relay ?? fromElsewhere() ?? (ACCESS.proxied.includes(host) ? `https://${host}/` : `http://${req.headers.host}/`);
    const answer = { link: linkAt(origin, newSignInCode(10)), minutes: 10 };
    return send(res, 200, sealKey ? seal(sealKey, 200, answer) : answer);
  }, { raw: true, byProof: true }),
];
