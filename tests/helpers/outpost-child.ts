// A stand-in for another outpost's server, for src/services/outposts/handover.service.test.ts. Run with its working folder
// set to that outpost's folder (a temp one), it takes in hand-overs the way the server does:
//   once  as at start: one look, then it says what it has and exits
//   poll  as while running: says "ready", then looks every 100ms until one arrives (10s at most)
// What it prints last is one line of JSON: what arrived, and its history.
const mode = process.argv[2] ?? "once";
const { settleHandOvers } = await import("../../src/services/outposts/handover.service.ts");
const { history } = await import("../../src/services/projects/conversations.service.ts");

// Says what arrived, then exits once that has been written out. On Windows a write to a pipe is
// asynchronous, so process.exit straight after console.log can end the process with the line unsent.
const report = (arrived: string[]) => {
  const h = history();
  const line = JSON.stringify({ arrived, conversations: h.conversations.map((c) => ({ id: c.id, title: c.title, project: c.project, expeditions: c.expeditions })) });
  process.stdout.write(line + "\n", () => process.exit(0));
};

if (mode === "once") report(settleHandOvers().arrived);
else {
  console.log("ready");
  const until = Date.now() + 10_000;
  const look = setInterval(() => {
    const got = settleHandOvers().arrived;
    if (got.length || Date.now() > until) { clearInterval(look); report(got); }
  }, 100);
}
