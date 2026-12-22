// The language servers' errors after an edit (src/services/code/lsp.service.ts, C3) in a case's
// linked folder, for `npm run eval -- --lsp on`. Off by default, as in the camp, so a run without
// the flag means what the baselines mean.
//
// The camp never fetches a server: it looks in the folder's node_modules/.bin, then on PATH. An
// eval folder has no node_modules, so the run puts the repository's own typescript-language-server
// (a pinned devDependency) on PATH, in a folder of its own beside the linked one that holds only
// that, so the crew's shell gains nothing else. The server needs a TypeScript with tsserver, and
// the repository's is 7, which is native and has none; it looks for one in node_modules above the
// folder it serves, so a TypeScript 5 (evals/tsserver, kept nested so it never takes over
// node_modules/.bin/tsc) is linked in as node_modules/typescript beside the linked folder, outside
// it: the crew's folder and its git status stay as the case wrote them.
//
// The server is started and given one of the folder's files before the case begins (warmLsp), as it
// would be by the crew's first look round the folder in a session already under way: a cold start takes
// longer than the second and a half an edit waits for its errors, and that would measure how fast
// the machine starts tsserver, not what the errors do for the work.

import { existsSync, mkdirSync, readdirSync, realpathSync, symlinkSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

const REPO = join(import.meta.dirname, "..");

/** Whether this run asks for the language servers (`--lsp on` sets EVAL_LSP=on for each case). */
export const evalLspOn = () => process.env.EVAL_LSP === "on";

/** The repository's typescript-language-server, and the TypeScript 5 with tsserver it should use. */
export function lspTools(): { server: string; typescript: string } {
  const server = join(REPO, "node_modules", "typescript-language-server", "lib", "cli.mjs");
  // Only the nested copy: resolving "typescript" from evals/tsserver would fall through to the
  // root's TypeScript 7 when the nested folder is missing, as it is in a worktree whose
  // node_modules was copied in from another checkout (npm ci makes it; a copy of node_modules doesn't).
  const typescript = join(REPO, "evals", "tsserver", "node_modules", "typescript");
  if (!existsSync(server)) throw new Error("typescript-language-server isn't installed: run npm ci");
  if (!existsSync(join(typescript, "lib", "tsserver.js"))) {
    throw new Error("evals/tsserver/node_modules has no TypeScript 5 (a worktree's copied node_modules leaves it out): run npm ci, or npm install --prefix evals/tsserver --no-package-lock");
  }
  return { server: realpathSync.native(server), typescript: realpathSync.native(typescript) };
}

/**
 * Sets up the server for a linked folder at `linkPath`, in the folder that holds it (a throwaway
 * one the case made): `bin/typescript-language-server` and `node_modules/typescript`. Puts that
 * bin folder first on this process's PATH, which is where the camp looks after the folder's own.
 */
export function provideLsp(linkPath: string): { bin: string } {
  const { server, typescript } = lspTools();
  const beside = dirname(linkPath);
  const bin = join(beside, "bin");
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(beside, "node_modules"), { recursive: true });
  const exe = join(bin, "typescript-language-server");
  if (!existsSync(exe)) symlinkSync(server, exe);
  const ts = join(beside, "node_modules", "typescript");
  if (!existsSync(ts)) symlinkSync(typescript, ts, "junction");
  process.env.PATH = [bin, process.env.PATH ?? ""].filter(Boolean).join(delimiter);
  return { bin };
}


/**
 * Starts the folder's language server and waits until it has checked the folder once (at most
 * `ms`): the camp's own warm-up (lspWarm), then an edit that changes nothing, which comes back
 * once the server has reported on it. Throws if no server came up, so a run never measures
 * without one.
 *
 * `first` (a path in the folder) is the file to open and check: the one the request names. That
 * no-op edit leaves the server knowing the errors in it and in the files that import it, as an
 * earlier edit in a session already under way would. Without it, the case's first real edit there
 * waits for those as well as for its own check: in the 300-file ledger about 0.7 s each, together
 * near the 1.5 s an edit waits, so on a slower machine the word on that edit came too late.
 */
export async function warmLsp(name: string, first?: string, ms = 30_000): Promise<void> {
  const { loadLinks } = await import("../src/services/projects/links.service.ts");
  const lsp = await import("../src/services/code/lsp.service.ts");
  const link = loadLinks().find((l) => l.name === name);
  if (!link) throw new Error(`No linked folder named ${name}`);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p); else if (lsp.langOf(p) === "typescript") files.push(p);
    }
  };
  walk(link.path);
  if (!files.length) return;
  // One file, as a first read would open: the server loads the whole project for it. Opening them
  // all would leave the server re-checking up to MAX_OPEN files after every change, and in a large
  // folder its word on an edit would miss its time; the crew's own reads open the files it looks at.
  files.sort();
  if (first) files.unshift(join(link.path, first));
  const said: string[] = [];
  lsp.lspWarm(link, files.slice(0, 1), (text) => said.push(text));
  const by = Date.now() + ms;
  while (!lsp.lspServers().some((s) => s.up && s.root === realpathSync.native(link.path)) && Date.now() < by) await new Promise((r) => setTimeout(r, 25));
  if (!lsp.lspServers().some((s) => s.up)) throw new Error(`--lsp on: the language server for links/${name} didn't start${said.length ? `: ${said.join(" ")}` : ""}`);
  await (await lsp.lspBeforeEdit(link, [files[0]]))?.after([files[0]], Math.max(0, by - Date.now()));
}
