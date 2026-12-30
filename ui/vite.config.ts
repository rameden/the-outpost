// Mission control's page: a React app that Vite builds into ui/dist, which the camp server
// (src/server.ts) serves. With `npm run ui` Vite serves the page itself and
// passes /api and /events through to the camp server, token and all.

import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import { join, relative } from "node:path";
import react from "@vitejs/plugin-react";

const CAMP = `http://127.0.0.1:${process.env.CAMP_PORT ?? 4747}`;

// The build swaps mission control's script for its own and drops blocking="render" from it: put back,
// so the page's first frame still waits for the script (index.html says why).
const renderBlocking: Plugin = {
  name: "outpost-render-blocking",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (html, ctx) => (ctx.path === "/index.html" ? html.replace(/<script type="module" crossorigin src="\/assets\/index-/, '<script type="module" blocking="render" crossorigin src="/assets/index-') : html),
  },
};

// What the build put where, for npm run ui:budget (scripts/first-load.ts): each script's own source files, and the
// ones something asks for later (`import("./x.tsx")`). It's written beside the pages, and never served
// (the camp server gives out the pages and what's in assets/).
const chunkList: Plugin = {
  name: "outpost-chunk-list",
  apply: "build",
  generateBundle(_, bundle) {
    const mine = (ids: Iterable<string>) => [...ids].filter((id) => !id.startsWith("\0") && !id.includes("node_modules"))
      .map((id) => relative(import.meta.dirname, id.replace(/\?.*$/, ""))).sort();
    const chunks = Object.values(bundle).flatMap((c) => (c.type === "chunk" ? [[c.fileName, mine(c.moduleIds)] as const] : []));
    const later = mine([...this.getModuleIds()].filter((id) => this.getModuleInfo(id)?.dynamicImporters.length));
    this.emitFile({ type: "asset", fileName: "chunks.json", source: JSON.stringify({ chunks: Object.fromEntries(chunks), later }, null, 1) });
  },
};

// A view's stylesheet that couldn't be fetched, asked for again with the view. What Vite puts in the page to
// fetch a view's files (its preload helper) notes each one as asked for, and a stylesheet that failed keeps
// its note: the view opened again would come up with no styles of its own. Here a failed one is forgotten.
// (Its dead <link> goes too: services/build.service.ts.) If Vite's helper stops reading as it does now, the
// build stops here and says so, rather than bring that back.
const HELPER = "\0vite/preload-helper.js", KEPT = /\((\w+)\) => \{\s*seen\[href\] = void 0;\s*throw \1;/;
export const failedSheets = (): Plugin => {
  let mended = false;
  return {
    name: "outpost-failed-sheets",
    apply: "build",
    buildStart() { mended = false; },
    transform: {
      filter: { id: /vite\/preload-helper\.js$/ },
      handler(code, id) {
        if (id !== HELPER || !KEPT.test(code)) return;
        mended = true;
        return { code: code.replace(KEPT, (all) => all.replace("seen[href] = void 0", "delete seen[href]")), map: null };
      },
    },
    generateBundle() {
      if (!mended) this.error("Vite's preload helper has changed: see whether it now asks again for a stylesheet that failed. If it does, drop failedSheets from ui/vite.config.ts; if not, match its new text there.");
    },
  };
};

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), renderBlocking, chunkList, failedSheets()],
  // The page's own addresses (/c/<conversation>, /activity/jobs…: src/utils/address.ts) are all this one
  // page: the dev server answers them with index.html, as the camp server does (isAppPath).
  appType: "spa",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // No inline code or styles: the page's Content-Security-Policy allows only files the camp
    // server itself serves. The script is the page's main one plus those loaded when first opened
    // or a moment after the page is drawn (the terminal, Orbit, Settings, the pages other than Today
    // and a conversation, an agent's page, the files view and viewer, the note editor, the dialogs,
    // the game, a decoration: lazyView, services/build.service.ts); those are fetched by the
    // script itself, as built files that need no key, so the policy allows them as it is. So are
    // the stylesheets that come with some of them (a decoration's scene, the terminal's xterm.css,
    // Orbit's and the other views' own: styles/index.css says which):
    // the script adds each as a <link> to its file, and waits for it before drawing what it styles.
    // Module preload without its polyfill (the polyfill is an inline script, which the policy
    // refuses): the page names the files its main script needs, so the browser fetches them
    // together instead of finding each one only after reading the last.
    // Two pages: mission control, and the star chart of outposts (`npm start`, src/services/outposts/hub.service.ts).
    rollupOptions: {
      input: { index: join(import.meta.dirname, "index.html"), hub: join(import.meta.dirname, "hub.html") },
      // The packages get scripts of their own, apart from the page's code. A built file is named
      // by what's in it and a browser keeps it for good, so a change to the page leaves these
      // names as they were and only the page's own scripts are fetched again. (Left to itself
      // the build puts React in with code both pages share, and has the terminal's script name
      // the main one, so any change renamed them all.)
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "highlight", test: /node_modules[\\/]highlight\.js[\\/]/ },
            { name: "xterm", test: /node_modules[\\/]@xterm[\\/]/ },
          ],
        },
      },
    },
    cssCodeSplit: true,
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    // The main script is about 510 KB (the page's first screen: React, highlight.js and xterm are
    // scripts of their own, and so is each view that isn't on that screen), 145 KB as it's sent. Vite
    // only warns when a script passes this; what fails is the budget for everything the first load
    // fetches (npm run ui:budget, scripts/first-load.ts), checked in CI.
    chunkSizeWarningLimit: 650,
  },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.CAMP_UI_PORT ?? 5173),
    strictPort: true,
    // changeOrigin: the camp server checks the Host header. The token isn't added here: the page
    // sends it, as it does in production, so the dev server can't be used to drive the camp without it.
    proxy: {
      "/api": { target: CAMP, changeOrigin: true },
      "/events": { target: CAMP, changeOrigin: true },
      "/splash": { target: CAMP, changeOrigin: true },
      "/parts": { target: CAMP, changeOrigin: true },
      "/fonts": { target: CAMP, changeOrigin: true }, // the Tour's fonts, pictures and films, which it loads from beside it
      "/shots": { target: CAMP, changeOrigin: true },
      "/films": { target: CAMP, changeOrigin: true },
    },
  },
  test: {
    environment: "jsdom",
    // One jsdom per worker, each test file in a context of its own on it: building jsdom anew for
    // every file was 40% of the run. (So jsdom's location can't be replaced in a test: spy on
    // services/build.service.ts's page instead.)
    pool: "vmThreads",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/test.setup.ts"],
  },
});
