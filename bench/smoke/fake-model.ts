// The model for the bench bundle's smoke run (bench/Dockerfile.smoke): the tests' stand-in for the
// Messages API (tests/helpers/fake-api.ts), scripted for one task. The Artificer writes hello.txt in /app (or $SMOKE_DIR)
// with one shell command, then reports. Nothing real is called and no key is needed.
//
//   npx tsx bench/smoke/fake-model.ts <file>   writes the stand-in's address to <file>, then waits
//
// It listens on 127.0.0.1 only: the container reaches it with --network host.
import { writeFileSync } from "node:fs";
import { isFirstTurn, startFakeApi, whoAsks } from "../../tests/helpers/fake-api.ts";

const out = process.argv[2];
const dir = process.env.SMOKE_DIR || "/app"; // the task's folder (another one to try it outside a container)
if (!out) { console.error("Say where to write the address: fake-model.ts <file>"); process.exit(1); }

const api = await startFakeApi((body) => {
  if (whoAsks(body) !== "Artificer") return { text: "ok", whole: !body.stream };
  if (isFirstTurn(body)) return { tools: [{ name: "bash", input: { command: `cd ${dir} && echo hello from the bench > hello.txt` } }] };
  return { text: `REPORT: wrote ${dir}/hello.txt.` };
});
writeFileSync(out, api.url);
console.log(`The smoke run's model: ${api.url}`);
const stop = async () => { await api.close(); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
