// What Outpost's own background jobs are called: launchd labels on a Mac, the same with .service on
// the end under systemd. The shell scripts that put them up (scripts/keep/) can't import this, so
// they spell the names themselves and jobnames.test.ts holds them to these.
//
// Imports nothing: the desktop panel is bundled with it.

export const JOB_PREFIX = "app.outpostmae";

// The star chart, kept running (scripts/keep/keep.sh).
export const CHART_JOB = `${JOB_PREFIX}.chart`;

// One outpost kept running by a job of its own, from before the chart started them: app.outpostmae.camp
// for Tosche Station, app.outpostmae.<folder>.camp for another. Nothing makes these now, and keep.sh takes away
// the ones it meets, but one can still be there.
export const CAMP_ROLE = "camp";

// The background watcher (watcher.service.ts). It runs the due jobs once and ends, so it starts no server.
export const WATCH_ROLE = "watch";

// What a job starts again when it's stopped, or null for one that keeps nothing of ours running.
export function keepsRunning(job: string): "the star chart" | "its outpost" | null {
  if (job === CHART_JOB) return "the star chart";
  return job.startsWith(`${JOB_PREFIX}.`) && job.endsWith(`.${CAMP_ROLE}`) ? "its outpost" : null;
}
