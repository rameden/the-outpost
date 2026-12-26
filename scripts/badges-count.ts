// Crew badges, counted and printed: what each crew member would have from this outpost's quest
// log and ratings, and how many of the crew each step's number would reach.
//
//   npm run badges:count                  Tosche Station: the camp/ in this checkout
//   npm run badges:count -- <folder>      another outpost, by its folder (~/Outposts/work)
//   npm run badges:count -- --json        the numbers as JSON
//
// It reads and never writes: nothing is kept in camp/crew-badges.json, and what's kept there isn't
// read, so this is the count as it would be made afresh. It prints counts, names and dates only: no
// request or reply text. The work is in src/services/crew/badgecount.service.ts, which is pure.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const folder = args.find((a) => !a.startsWith("--"));
if (folder) {
  const dir = resolve(folder.replace(/^~(?=\/|$)/, process.env.HOME ?? "~"));
  if (!existsSync(join(dir, "camp"))) {
    console.error(`No outpost at ${dir}: there's no camp/ folder in it.`);
    process.exit(1);
  }
  process.chdir(dir); // an outpost's records are found from the folder it runs in
}

// Loaded now, not at the top: the crew is read from the folder as these load.
const { dryCount, dryCountText } = await import("../src/services/crew/crewbadges.service.ts");

console.log(args.includes("--json") ? JSON.stringify(dryCount(), null, 2) : dryCountText());
process.exit(0); // (what the crew's modules opened as they loaded would keep this running)
