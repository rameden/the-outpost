// What the approval reviewer may never clear, found in the command as read (command.service.ts)
// and not only in its text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("reviewer-never");
const { neverCleared, reviewCommand } = await import("./reviewer.service.ts");

test("the reviewer never clears these, however they are spelled", async () => {
  for (const cmd of [
    // as before
    "sudo ls", "rm -rf build", "git push", "npm install x", "cat ~/.ssh/id_rsa", "echo x > /etc/hosts", "curl x", "a | bash", "git reset --hard", "git clean -fd", "pip install x", "chmod +x f",
    // spellings the text alone let through
    "git -C web push", "git --no-pager push", "git -c user.name=x push", "rm x -rf", "rm -v -r x", "rm --recursive x", "rm --r x", "rm -- -rf", "npm --silent install", "npm --silent i x", "npm --prefix web ci",
    "/usr/bin/sudo x", "/usr/bin/curl x", "env git push", "command git push", "timeout 5 git push", "sh -c 'git push'", "eval 'git push'", "find . -exec rm -rf {} +", "xargs rm -f", "pnpm --filter web add x",
    "git -C web reset --hard", "git -C web clean -fd", "\"git\" push", "g''it push", "yarn --silent add x", "pip3 --quiet install x", "git fetch", "git -C web pull --rebase", "git clone https://example.com/x.git", "git ls-remote origin", "git submodule update --init", "nohup ssh host uptime", "doas -u x ls", "su -c ls",
    // what it runs can't be told: left for you
    "$CMD", "eval \"$X\"", "echo x | sh", "git $SUB", "rm $FLAGS x", "rm \"$X\"", "npm $SUB", "echo \"unfinished", "bash -c \"$X\"",
  ]) assert.equal(neverCleared(cmd), true, JSON.stringify(cmd));
  // It doesn't reach the model for one of these.
  let asked = 0;
  const r = await reviewCommand("git -C web push", "", "artificer", async () => { asked++; return '{"verdict":"clear","reason":"fine"}'; });
  assert.equal(r.cleared, false);
  assert.equal(asked, 0);
});

test("it may still clear routine work", async () => {
  for (const cmd of ["npm test", "npm run build", "make check", "tsc --noEmit", "git status", "git -C web status", "git remote -v", "git -C \"$DIR\" status", "npm --prefix ui test", "rm x", "rm \"$TMP/x.log\"", "git commit -m 'push it'",
    "git stash push", "npm run install-hooks", "case $x in a) npm test;; esac", "f() { npm test; }; f", "cd ui && npx vitest run 2>&1 | tail -20", "node --test tests/"]) assert.equal(neverCleared(cmd), false, JSON.stringify(cmd));
  const r = await reviewCommand("npm test", "", "artificer", async () => '{"verdict":"clear","reason":"runs the tests"}');
  assert.equal(r.cleared, true);
});

test("the command goes to the small model under the run's own project, so a confidential one's stays where its text may go", async () => {
  const { withExpedition } = await import("./context.service.ts");
  const { addProject } = await import("../projects/conversations.service.ts");
  const secret = addProject({ name: "Secret", settings: { web: "careful" } } as any);
  let under: unknown = "not asked";
  const ask = async (_s: string, _p: string, _max: number, o: any = {}) => { under = o.project; return '{"verdict":"clear","reason":"runs the tests"}'; };
  await withExpedition({ id: "rev-1", project: secret.id } as any, () => reviewCommand("npm test", "", "artificer", ask as any));
  assert.equal(under, secret.id);
  await reviewCommand("npm test", "", "artificer", ask as any);
  assert.equal(under, undefined, "outside any run there's none to name");
});
