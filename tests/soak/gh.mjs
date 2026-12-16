// The soak's GitHub CLI: what the outpost runs as `gh` (CAMP_GH points at a small script that runs
// this). It does nothing itself: it hands its arguments, folder and input to the stand-in GitHub
// (github.ts, at SOAK_GITHUB) and prints what that answers, with its exit code. So every call the
// outpost makes to GitHub is seen and recorded in one place, and a fault there (a 500, a rate
// limit, no answer at all) is what the outpost meets, as it would meet it from the real gh.

const url = process.env.SOAK_GITHUB;
if (!url) { process.stderr.write("soak gh: SOAK_GITHUB isn't set\n"); process.exit(1); }

let input = "";
if (!process.stdin.isTTY) {
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) input += chunk;
}

try {
  const res = await fetch(`${url}/gh`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), input, pid: process.pid }),
  });
  const a = await res.json();
  if (a.stdout) process.stdout.write(a.stdout);
  if (a.stderr) process.stderr.write(a.stderr);
  process.exitCode = Number.isInteger(a.code) ? a.code : 1;
} catch (e) {
  // The stand-in itself is gone (the soak ended under a run): say so the way gh says it can't connect.
  process.stderr.write(`error connecting to api.github.com\n(soak: ${e?.message ?? e})\n`);
  process.exitCode = 1;
}
