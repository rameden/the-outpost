// Keep a secret for a remote MCP server's header: npm run mcp:secret -- <name> [--dir <outpost folder>]
// The value is read from standard input (typed, or piped in), never from the command line, where
// `ps` and the shell's history would show it. It goes in the secret store of the outpost in that
// folder (this checkout's, unless --dir names another), and camp/mcp.json then names it:
//   "headers": { "Authorization": { "secret": "<name>" } }
// The value is kept as given, so include the word in front when the header needs one ("Bearer …").
// --remove takes it out again.
import { resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1] ?? ""; };
const dir = flag("--dir");
const remove = args.includes("--remove");
const name = args.find((a) => !a.startsWith("--"));
if (!name || dir === "") {
  console.error("Usage: npm run mcp:secret -- <name> [--dir <outpost folder>] [--remove]   (the value is read from standard input)");
  process.exit(2);
}
if (dir) process.chdir(resolve(dir)); // (before the store is loaded: a secret belongs to the folder it's kept from)
const { setSecret, deleteSecret, secretPlace } = await import("../src/services/outposts/secrets.service.ts");

if (remove) {
  const gone = deleteSecret(name);
  console.log(gone.ok ? `Removed "${name}".` : `Not removed: ${gone.why}.`);
  process.exit(gone.ok ? 0 : 1);
}
if (process.stdin.isTTY) console.error(`Paste the value for "${name}", then press Return and Ctrl-D:`);
let value = "";
for await (const chunk of process.stdin) value += chunk;
const kept = setSecret(name, value.replace(/\r?\n$/, ""));
console.log(kept.ok ? `Kept "${name}" in ${secretPlace()}.` : `Not kept: ${kept.why}.`);
process.exit(kept.ok ? 0 : 1);
