#!/bin/sh
# The smoke run, inside bench/Dockerfile.smoke's container: one task through the bundle with
# --bench, the way the Harbor adapter runs it, then checks what it did. The model is the stand-in
# (bench/smoke/fake-model.ts) at $ANTHROPIC_BASE_URL.
set -eu
DIR="${SMOKE_DIR:-/app}"
NODE="${OUTPOST_NODE:-/opt/outpost/bin/node}"
OUTPOST="${OUTPOST_HOME:-/opt/outpost}"
LOGS="${SMOKE_LOGS:-/logs}"
mkdir -p "$LOGS"
cd "$DIR"
echo "Write hello.txt here." | "$NODE" "$OUTPOST/headless.mjs" --bench --json --agent artificer --link "$DIR" \
  --cmd-timeout 30 --trajectory "$LOGS/trajectory.json" - > "$LOGS/result.json"
cat "$LOGS/result.json"
SMOKE_DIR="$DIR" SMOKE_LOGS="$LOGS" "$NODE" --input-type=module -e '
  import { readFileSync } from "node:fs";
  const dir = process.env.SMOKE_DIR, logs = process.env.SMOKE_LOGS;
  const r = JSON.parse(readFileSync(`${logs}/result.json`, "utf8"));
  const t = JSON.parse(readFileSync(`${logs}/trajectory.json`, "utf8"));
  const fail = (why) => { console.error(`smoke: ${why}`); process.exit(1); };
  if (r.status !== "done") fail(`the run ended ${r.status}`);
  if (readFileSync(`${dir}/hello.txt`, "utf8") !== "hello from the bench\n") fail("hello.txt is not what the command wrote");
  if (!t.steps.some((s) => s.tool_calls?.[0]?.function_name === "bash")) fail("the trajectory has no shell command");
  console.log(`smoke: ok (${process.version}, ${t.steps.length} steps in the trajectory)`);
'
