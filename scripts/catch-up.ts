// Brings this checkout's main up to its upstream (origin/main), whatever branch the checkout is on.
// For a machine where no star chart does it: the desktop app in remote mode shows another machine's
// chart, so nothing here ever looks at main (src/services/outposts/catchup.service.ts has the rules).
//
//   npm run catch-up               move main forward: an update when it's checked out, else only its ref
//   npm run catch-up -- --switch   and put this checkout on main, when nothing in it is uncommitted
//   npm run catch-up -- --dry-run  only say what would be done
//   npm run catch-up -- --anyway   go ahead though work is going in an outpost
//   npm run catch-up -- --json     answer as one JSON object (CaughtUp, in the service)
//
// Only ever a fast-forward. It ends with 0 when main is up to date or was moved, and 1 when it was
// refused or failed.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { catchUp } from "../src/services/outposts/catchup.service.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FLAGS = ["--switch", "--dry-run", "--anyway", "--json"];
const args = process.argv.slice(2);
const unknown = args.filter((a) => !FLAGS.includes(a));
if (unknown.length) {
  console.error(`Not a flag of catch-up: ${unknown.join(" ")}. It takes ${FLAGS.join(", ")}.`);
  process.exit(2);
}
const has = (flag: string) => args.includes(flag);

const r = await catchUp({ root: ROOT, switch: has("--switch"), dryRun: has("--dry-run"), anyway: has("--anyway") });
if (has("--json")) console.log(JSON.stringify(r));
else {
  for (const line of r.did) console.log(line);
  if (r.refused) console.error(r.refused.why);
}
process.exitCode = r.ok ? 0 : 1;
