// The packages the code imports that no package.json declares. One of these works for as long as
// some other package happens to bring it along, at whatever version that one wants, and stops the
// day it doesn't. Run by tests/integration/undeclared-imports.test.ts, so `npm test` holds the
// repository to it.
//
//   npx tsx scripts/undeclared-imports.ts          the undeclared ones, and who imports them
//   npx tsx scripts/undeclared-imports.ts --all    every package imported, with where it's declared
//
// It reads import and export … from, import(), require() and require.resolve(), under whatever name
// createRequire's answer was given, and import.meta.resolve(). A name worked out as the code runs
// can't be read here, and code written inside a string is another program's.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scanImports, tokenise } from "./import-cycles.ts";

/** The folders of code this repository runs or builds, and what counts as code in them. */
export const FOLDERS = ["src", "ui", "scripts", "desktop", "evals", "extension", "tests"];
const CODE = /\.[cm]?[jt]sx?$/;
const SKIP = new Set(["node_modules", "dist"]);

/** The package a specifier names ("react-dom/client" → "react-dom"), or null when it names a file,
 *  a Node built-in or an address. */
export function packageOf(specifier: string): string | null {
  if (!specifier || /^[./#]/.test(specifier) || /^[a-z][a-z+.-]*:/i.test(specifier) || isBuiltin(specifier)) return null;
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/** Every specifier a file loads by name, however it asks for it. */
export function specifiersOf(text: string): string[] {
  const tokens = tokenise(text);
  const found = scanImports(text).map((r) => r.specifier);
  const at = (i: number, ...words: string[]) => words.every((w, k) => tokens[i + k] && tokens[i + k].kind !== "string" && tokens[i + k].text === w);
  const take = (i: number) => { if (tokens[i]?.kind === "string") found.push(tokens[i].text); };
  /** The call that starts at `i`, just past what is called: `("x")` or `.resolve("x")`. */
  const call = (i: number) => { if (at(i, "(")) take(i + 1); else if (at(i, ".", "resolve", "(")) take(i + 3); };

  const requires = new Set(["require"]);
  for (let i = 0; i < tokens.length; i++) if (tokens[i].kind === "word" && at(i + 1, "=", "createRequire", "(")) requires.add(tokens[i].text);

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind !== "word" || at(i - 1, ".")) continue;
    if (at(i, "import", ".", "meta", ".", "resolve", "(")) take(i + 6);
    else if (requires.has(tokens[i].text)) call(i + 1);
    else if (at(i, "createRequire", "(")) {
      let depth = 0, j = i + 1;
      for (; j < tokens.length; j++) {
        if (at(j, "(")) depth++;
        else if (at(j, ")") && --depth === 0) break;
      }
      call(j + 1);
    }
  }
  return found;
}

function* filesIn(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (SKIP.has(e.name) || e.name.startsWith(".")) continue;
    if (e.isDirectory()) yield* filesIn(join(dir, e.name));
    else if (e.isFile() && CODE.test(e.name)) yield join(dir, e.name);
  }
}

const DECLARES = ["dependencies", "devDependencies", "optionalDependencies"] as const;

/** Where a package is declared for a file: the nearest package.json at or above it that lists it. */
function declaredFor(file: string, name: string, root: string, read: Map<string, Set<string>>): string | null {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const path = join(dir, "package.json");
    if (!read.has(path)) {
      const pkg = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
      read.set(path, new Set(DECLARES.flatMap((k) => Object.keys(pkg[k] ?? {}))));
    }
    if (read.get(path)!.has(name)) return relative(root, path);
    if (dir === root || dir === dirname(dir)) return null;
  }
}

export type Imported = { name: string; declared: string | null; files: string[] };

/** Every package imported under `root`'s folders of code, with the package.json that declares it. */
export function importedPackages(root: string, folders = FOLDERS): { files: number; packages: Imported[] } {
  const read = new Map<string, Set<string>>();
  const packages = new Map<string, Imported>();
  let files = 0;
  for (const folder of folders) {
    if (!existsSync(join(root, folder))) continue;
    for (const file of filesIn(join(root, folder))) {
      files++;
      for (const name of new Set(specifiersOf(readFileSync(file, "utf8")).map(packageOf))) {
        if (!name) continue;
        const declared = declaredFor(file, name, root, read);
        const key = `${name}\n${declared}`;
        if (!packages.has(key)) packages.set(key, { name, declared, files: [] });
        packages.get(key)!.files.push(relative(root, file));
      }
    }
  }
  return { files, packages: [...packages.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { files, packages } = importedPackages(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
  const undeclared = packages.filter((p) => !p.declared);
  console.log(`${files} files import ${packages.length} packages, ${undeclared.length} of them undeclared`);
  for (const p of process.argv.includes("--all") ? packages : undeclared) {
    console.log(`  ${p.name} (${p.declared ?? "not declared"}): ${p.files.slice(0, 5).join(", ")}${p.files.length > 5 ? ` and ${p.files.length - 5} more` : ""}`);
  }
  process.exitCode = undeclared.length ? 1 : 0;
}
