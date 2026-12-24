// Build mission control's page: the React app in ui/ → ui/dist, which src/server.ts serves.
//   npm run ui:build                      always build
//   tsx scripts/ui-build.ts --if-stale    build only when ui/dist isn't of the code as it is now
//                                         (this is what `npm run ui:serve` runs first)
//   … --next                              leave the build beside ui/dist, for the next start to put
//                                         in place: what an update does (update.service.ts, which
//                                         runs the newer code's script: keep both flags working)
//
// It's never built in ui/dist itself, which open pages are being served from:
// src/services/outposts/builds.service.ts says how it gets there, and what "of the code as it is
// now" goes by.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { InlineConfig, Plugin, ResolvedConfig } from "vite";
import { build } from "../src/services/outposts/builds.service.ts";
import { headNow } from "../src/services/outposts/update.service.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const UI = join(ROOT, "ui");

// Every file a build reads, added to `read` as it goes: its modules (the ones nothing of ends up in
// the page too), the stylesheets those @import (which Vite puts in without making modules of them),
// the pictures and fonts a stylesheet names, and the build's own config with what that imports.
export const filesRead = (read: Set<string>): Plugin => {
  let config: ResolvedConfig;
  return {
    name: "outpost-files-read",
    configResolved(c) { config = c; for (const f of c.configFileDependencies) read.add(f); },
    async buildEnd() {
      const { preprocessCSS } = await import("vite");
      for (const id of this.getModuleIds()) {
        read.add(id);
        const file = id.replace(/\?.*$/, "");
        if (id.startsWith("\0") || !file.endsWith(".css")) continue;
        for (const f of (await preprocessCSS(readFileSync(file, "utf8"), file, config)).deps ?? []) read.add(f);
      }
    },
    generateBundle(_, bundle) {
      for (const f of Object.values(bundle)) if (f.type === "asset") for (const from of f.originalFileNames) read.add(resolve(config.root, from));
    },
  };
};

// The page, built into `out`. Answers with every file it was built from.
export async function buildInto(out: string, more: InlineConfig = {}): Promise<Set<string>> {
  const { build: vite } = await import("vite");
  const read = new Set([fileURLToPath(import.meta.url), join(UI, "tsconfig.json"), join(ROOT, "tsconfig.json")]);
  await vite({ configFile: join(UI, "vite.config.ts"), logLevel: "warn", ...more, plugins: [filesRead(read)], build: { outDir: out, emptyOutDir: true, ...more.build } });
  return read;
}

// A compressed copy of each script and stylesheet beside it (.br, .gz), made once here at the
// best settings so the camp server never compresses anything as it serves (src/services/outposts/ui-files.service.ts picks
// the copy the browser takes). On this machine it changes little; over LAN mode it's ~4x less.
function compress(assets: string) {
  for (const name of readdirSync(assets)) {
    if (!/\.(js|css|svg)$/.test(name)) continue;
    const raw = readFileSync(join(assets, name));
    const br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
    const gz = gzipSync(raw, { level: 9 });
    if (br.length < raw.length) writeFileSync(join(assets, name + ".br"), br);
    if (gz.length < raw.length) writeFileSync(join(assets, name + ".gz"), gz);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await build(ROOT, "page", {
    next: process.argv.includes("--next"), ifStale: process.argv.includes("--if-stale"), commit: headNow(ROOT),
    make: async (out) => {
      console.log("🔨 Building mission control's page (ui/ → ui/dist)…");
      const read = await buildInto(out);
      compress(join(out, "assets"));
      return read;
    },
  });
}
