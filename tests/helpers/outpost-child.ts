// A stand-in for another outpost's server, for src/services/outposts/handover.service.test.ts. Run with its working folder
// set to that outpost's folder (a temp one), it takes in hand-overs the way the server does:
//   once  as at start: one look, then it says what it has and exits
//   poll  as while running: says "ready", then looks every 100ms until one arrives (10s at most)
// What it prints last is one line of JSON: what arrived, and its history.
const mode = process.argv[2] ?? "once";
const { settleHandOvers } = await import("../../src/services/outposts/handover.service.ts");
const { history } = await import("../../src/services/projects/conversations.service.ts");

const report = (arrived: string[]) => {
  const h = history();
  console.log(JSON.stringify({ arrived, conversations: h.conversations.map((c) => ({ id: c.id, title: c.title, project: c.project, expeditions: c.expeditions })) }));
};

if (mode === "once") {
  report(settleHandOvers().arrived);
  process.exit(0);
}
console.log("ready");
const until = Date.now() + 10_000;
const look = setInterval(() => {
  const got = settleHandOvers().arrived;
  if (got.length || Date.now() > until) { clearInterval(look); report(got); process.exit(0); }
}, 100);
