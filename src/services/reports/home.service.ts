// The entry page (GET /api/home): what it shows, put together from the record.
import { briefDays, readBrief } from "./brief.service.js";
import { offers, readRetro, scoreboard, type Retro } from "./reports.service.js";
import { history, GENERAL } from "../projects/conversations.service.js";
import { pulls as knownPulls } from "../projects/pulls.service.js";
import { tryGit } from "../projects/repos.service.js";
import { heldPlans } from "../run/quartermaster.service.js";
import { nightPage } from "../jobs/nightshift.service.js";
import { restartPage } from "../jobs/nightrestart.service.js";
import { catchUpPage } from "../jobs/nightcatchup.service.js";
import { drive } from "../outposts/settings.service.js";
import { dayOf } from "../../utils/helpers.js";

// What to call you on the entry page: the first name git commits under here, if it has one.
let yourName = "";
export function learnYourName() {
  void tryGit(process.cwd(), ["config", "user.name"]).then((n) => { yourName = n.trim().split(/\s+/)[0] ?? ""; });
}

// The entry page: today's brief (or the latest there is), the scoreboard, what the camp could
// take over, and each project's latest retro. project: one project's numbers only.
export function homePage(project?: string) {
  const days = briefDays();
  const board = scoreboard({ project });
  const retros: (Retro & { project: string; name: string })[] = [];
  for (const p of history().projects) {
    if (p.id === GENERAL) continue;
    const latest = [board.weeks.at(-1)?.week, board.weeks.at(-2)?.week].flatMap((w) => (w ? [readRetro(p.id, w)] : [])).find(Boolean);
    if (latest) retros.push({ ...latest, project: p.id, name: p.name });
  }
  const known = knownPulls();
  // held: plans approved to start later, waiting for you (read live, not from the morning's brief).
  const held = heldPlans().filter((h) => !project || h.project === project);
  return { name: yourName, today: dayOf(new Date()), brief: days.length ? readBrief(days[0]) : null, days, board, offers: offers(board), retros, drive: drive(), held,
    pulls: { fetched: known.fetched, count: known.pulls.filter((p) => p.state === "OPEN").length, ...(known.error ? { error: known.error } : {}) },
    ...restartPage(), ...catchUpPage(), ...nightPage() }; // night: what the night shift left that you haven't seen; lastNight: a line on the latest one
}
export type HomePage = ReturnType<typeof homePage>;
