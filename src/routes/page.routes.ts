// The page itself, its files and the tour, which need no key, and signing in.

import { randomBytes } from "node:crypto";
import { w as word, withPack } from "../services/crew/words.service.js";
import { uiPage, uiAsset, uiCsp, uiNotBuilt, splashPage, SPLASH_CSP, ASSET_CACHE, APP_PATHS } from "../services/outposts/ui-files.service.js";
import { withOutpost } from "../config/outpost.js";
import { newSignInCode, takeSignInCode } from "../services/outposts/signin.service.js";
import { send, readJson } from "../utils/http.js";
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

  // The tour (docs/index.html): a static page with nothing of the camp in it, so no token.
  get("/splash", ({ res }) => {
    const page = splashPage(); // with this outpost's name in its title and logo, as the app page has
    if (!page) return send(res, 404, "The tour page (docs/index.html) is missing.", "text/plain; charset=utf-8");
    res.setHeader("content-security-policy", SPLASH_CSP);
    return send(res, 200, withPack(withOutpost(page)), "text/html; charset=utf-8"); // and the pack on, its names and words
  }, { public: true }),

  // { } → { link, lasts }: a one-time sign-in link for another device, from a browser that's
  // already signed in. For the address that device will use: the relay's when it was asked for
  // through one, this machine's name on the network in LAN mode, else the one this request came to.
  post("/api/login/link", ({ req, res }) => {
    // Through the relay the Host header is this machine's own (the relay rewrites it), so the
    // address is the one its proxy says the browser used. Only the tunnel, which connects from
    // this machine, is taken at its word.
    const relay = isLocal(req.socket.remoteAddress) ? relayedOrigin(req.headers) : null;
    // A proxy's name (Tailscale Serve) is reached over HTTPS, on the standard port.
    const host = String(req.headers.host ?? "").toLowerCase().replace(/:443$/, "");
    const origin = relay ?? fromElsewhere() ?? (ACCESS.proxied.includes(host) ? `https://${host}/` : `http://${req.headers.host}/`);
    return send(res, 200, { link: linkAt(origin, newSignInCode(10)), minutes: 10 });
  }, { raw: true }),
];
