// Whether something starts this outpost again when it ends itself to restart: what the nightly
// restart (jobs/nightrestart.service.ts) goes by, so an outpost never stops with nothing to bring
// it back.
//
// Only the star chart does (scripts/launch.ts): it tells each outpost it starts so, through
// COMES_BACK_ENV, and starts one that exits with RESTART_EXIT again on this checkout's code.
// One it runs on a feature branch's code is told "branch": starting that again would put it back on
// main and end the test, so it's left alone. One started any other way is told nothing.
//
// It imports nothing: the star chart reads it too.

// The exit that asks whoever started this outpost to start it again.
export const RESTART_EXIT = 75;
export const COMES_BACK_ENV = "CAMP_COMES_BACK";

export type ComesBack = "yes" | "branch" | "no";
let told: ComesBack = "no";
// Read once as the server starts, and taken out of the environment: it's this process's alone, and
// an outpost the crew starts from here isn't one the chart would bring back.
export function takeComesBack(env: NodeJS.ProcessEnv = process.env): ComesBack {
  const said = env[COMES_BACK_ENV];
  delete env[COMES_BACK_ENV];
  return (told = said === "yes" || said === "branch" ? said : "no");
}
export const comesBack = (): ComesBack => told;
