// What counts as a small change.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { hangingGit, shortLimits } from "../../../tests/helpers/hanging-git.ts";

enterSandbox("changereview");
const hung = hangingGit();
const { codeChanged, smallChange, workChanged } = await import("./changereview.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

test("a change is small when it is a few lines in a few files, and never when nothing could be counted", () => {
  const diff = "--- links/app/a.ts\n+++ links/app/a.ts\n@@ -1 +1 @@\n-old\n+new\n context";
  assert.deepEqual(smallChange(1, diff), { small: true, lines: 2 });
  assert.equal(smallChange(4, diff).small, false);
  assert.equal(smallChange(1, "+x\n".repeat(41)).small, false);
  assert.equal(smallChange(1, "").small, false);
});

test("a folder git gave no answer about counts as changed, and as no small change", async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-changed-")));
  for (const a of [["init", "-q"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "start"]]) execFileSync("git", a, { cwd: dir });
  const { addLink } = await import("../projects/links.service.ts");
  const { withExpedition } = await import("./context.service.ts");
  const { snapshotBeforeShell } = await import("./checkpoints.service.ts");
  const shown = `links/${addLink(dir, "write").name}`, restore = shortLimits(1500);
  try {
    await withExpedition({ id: "exp-cr" }, async () => {
      assert.deepEqual(codeChanged(), []);
      hung.at("write-tree");
      await snapshotBeforeShell(dir, () => shown);
      hung.off();
      assert.deepEqual(codeChanged().map((c) => c.path), [`${shown}/`]);
      const { files, diff } = workChanged();
      assert.equal(smallChange(Math.max(files, 1), diff).small, false);
    });
  } finally { hung.off(); restore(); rmSync(dir, { recursive: true, force: true }); }
});
