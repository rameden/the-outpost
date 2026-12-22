// What a quest changed in a project the outpost started is committed when it's back. When git gives
// no answer about what that is, the changes stay in the folder and it's said: never taken for a
// quest that changed nothing (commitHere in quartermaster.service.ts).
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../../../tests/helpers/fake-api.ts";
import { hangingGit, shortLimits } from "../../../tests/helpers/hanging-git.ts";

enterSandbox("quartermaster-hang");
const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
const hung = hangingGit();
let script: (body: any) => Reply = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-qmhang-")));

const { runExpedition } = await import("./quartermaster.service.ts");
const { addLink, markCampMade } = await import("../projects/links.service.ts");
const { folderLocksForTests } = await import("../projects/folderlock.service.ts");
const { setAsker } = await import("./ask.service.ts");
const { onEvent } = await import("./events.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); rmSync(scratch, { recursive: true, force: true }); });
setAsker(async () => ""); // every plan is approved as it stands
const notices: string[] = [];
onEvent((e: any) => { if (e.type === "notice") notices.push(e.text); });
let limits: (() => void) | undefined;
afterEach(() => { hung.off(); limits?.(); limits = undefined; notices.length = 0; });

function project(name: string) {
  const dir = join(scratch, name);
  mkdirSync(dir);
  const git = (...args: string[]) => execFileSync(realGit, args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(dir, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "first");
  const link = addLink(dir, "write");
  markCampMade(link.name);
  return { dir, git, link };
}

// hang: when git stops answering about the folder's files, as the quest takes the folder or as it's back.
for (const hang of ["taking", "back"] as const) {
  test(`a quest's changes aren't committed when git doesn't answer (${hang === "taking" ? "as it takes the folder" : "once it's back"}), and that is said`, async () => {
    const p = project(hang);
    limits = shortLimits(2500);
    script = (b) => {
      const res = lastToolResults(b);
      if (whoAsks(b) === "Artificer") {
        if (isFirstTurn(b)) {
          if (hang === "taking") hung.at("write-tree");
          return { tools: [{ name: "write_file", input: { path: `links/${p.link.name}/new.txt`, content: "x\n" } }] };
        }
        if (hang === "taking") hung.off(); else hung.at("write-tree");
        return { text: "Done." };
      }
      if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "one" } }] };
      if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "Add the new file" } }] };
      hung.off();
      return { text: "Back." };
    };
    assert.equal((await runExpedition("One change", { links: [p.link.name], review: false })).status, "done");
    assert.ok(hung.calls() > 0, "git did hang");
    assert.equal(readFileSync(join(p.dir, "new.txt"), "utf8"), "x\n", "the change is in the folder");
    assert.equal(p.git("rev-list", "--count", "HEAD"), "1", "and not committed");
    const said = notices.filter((n) => n.startsWith(`Whatever Artificer changed in links/${p.link.name} is in the folder, and not committed: `));
    assert.equal(said.length, 1, notices.join("\n"));
    assert.match(said[0], /took longer than/);
    assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
  });
}
