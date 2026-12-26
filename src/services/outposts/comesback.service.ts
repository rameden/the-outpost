// Whether something starts this outpost again when it ends itself to restart: what the nightly
// restart (jobs/nightrestart.service.ts) goes by, so an outpost never stops with nothing to bring
// it back.
//
// Only the star chart does (scripts/launch.ts): it tells each outpost it starts so, through
// COMES_BACK_ENV, and starts one that exits with RESTART_EXIT again on this checkout's code.
// One it runs on a feature branch's code is told "branch": starting that again would put it back on
// main and end the test, so it's left alone. One started any other way is told nothing.
//
// That holds only while that chart is there. It holds the other end of the input of an outpost it
// starts, and nothing else does, so that input ending is the chart having gone, however it went
// (closed, crashed, kill -9): from then on nothing starts this outpost again (watchChart). A chart
// started later finds it running, and starts again only what it started itself.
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

// The chart that started this outpost has gone once its input ends (see the top). Nothing puts the
// answer back: only a start from a chart does. (Whoever reads the input goes on reading it: this
// only listens. In a terminal, or started by anything else, the answer was no already.)
export function watchChart(input: Pick<NodeJS.ReadableStream, "on"> = process.stdin): void {
  const gone = () => { told = "no"; };
  input.on("end", gone).on("close", gone).on("error", gone);
}
