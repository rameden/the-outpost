// What the camp makes of a shell command, now that it goes by one reading of it (command.service.ts):
//   - a "Never run" or "Always ask" rule meets the command however it is spelled (SAF-4)
//   - where what will run can't be told and a rule could be about it, the command asks
//   - the built-in read-only list is matched exactly, so nothing rides along after "--version" (SAF-3)
//   - and the commands that ran without a card before still do
// The tables began as the audit's own scripts (notes/audit-2026-12-21/repro/safety/second/deny.ts
// and decide.ts); the rest are their neighbours.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("shell-reader");
const { shellRule, autoApproval, ruleNote } = await import("./shell.service.ts");
const { setShellLists, setApprovalLevel } = await import("../outposts/settings.service.ts");
const { journals } = await import("./oplog.service.ts");

const lists = (l: { allow?: string[]; deny?: string[]; ask?: string[]; exact?: string[] }) => setShellLists({ allow: [], deny: [], ask: [], exact: [], ...l });
const REPO_DIR = "/Users/me/code/app";
const auto = (cmd: string) => autoApproval(cmd, { cdOk: (to) => to === REPO_DIR });

test("SAF-4: a Never run rule meets the command however it is spelled", () => {
  lists({ deny: ["git push*", "rm -rf *"], ask: ["npm install*"] });
  const denied: Record<string, string[]> = {
    "git push*": [
      // the audit's list
      "git push", "cd web && git push", 'git "push" origin', "sudo git push", "X=1 git push", "git -C web push", "git --no-pager push", "git -c a=b push", "! git push",
      "if true; then git push; fi", "for i in 1; do git push; done", "{ git push; }", "(git push)", 'bash -c "git push"', "sh -c 'git push'", "eval git push", "xargs git push",
      "/usr/bin/git push", "\\git push", "timeout 5 git push", "nice git push", "env -i git push", "sudo -E git push", "time -p git push", "command -- git push", "git\\\n push",
      // neighbours
      "git push origin main --force", "git -C web -c push.default=current push -u origin HEAD", "git --git-dir=web/.git --work-tree=web push", "GIT push", "git Push", "./git push",
      "sudo -u deploy -H git push", "sudo -- git push", "doas git push", "env GIT_SSH_COMMAND=x git push", "env -u X git -C web push", "env -S 'git push origin'", "nohup git push &",
      "nohup nice -n 5 sudo -E env X=1 git -C web push", "exec git push", "builtin command git push", "stdbuf -oL git push", "caffeinate -i git push", "timeout -k 1 -s KILL 30s git push",
      "while true; do git push; done", "until git push; do sleep 5; done", "true && { git push; }", "if false; then :; else git push; fi", "( cd web; ( git push ) )",
      "bash -lc 'cd web && git push'", "zsh -ic 'git push'", "sh -c 'sudo git -C web push'", "bash -c \"sh -c 'git push'\"", "bash <<'EOF'\ngit push\nEOF", "sudo sh <<EOF\ngit push\nEOF",
      "bash <<< 'git push'", "su -c 'git push' deploy", "echo `git push`", "echo \"$(git -C web push)\"", "cat <(git push)", "X=$(git push); echo $X", "cat <<EOF\n$(git -C web push)\nEOF",
      "eval 'git -C web push'", "trap 'git push' EXIT", "find . -maxdepth 0 -exec git push \\;", "git diff --quiet | xargs -r git push", "echo origin | xargs -I{} git push {} main",
      "git -c alias.p=push p", "git -c alias.p='!git push' p", "git -c core.pager='git push' log", "git rebase -x 'git push' main", "git submodule foreach 'git push'", "git bisect run git push",
      "npx -c 'git push'", "npm exec -c 'git push'", "pnpm exec git push", "watch -n 60 git push", "\"$BIN/git\" push", "alias gp='git push'\ngp", "fish -c 'git push'",
    ],
    "rm -rf *": [
      "rm -rf x", "rm -fr x", "rm -r -f x", "rm -f -r x", "rm x -rf", "rm -Rf x", "rm -fR x", "rm --recursive --force x", "rm -r --force x", "rm --force -R x y", "sudo rm -fr /", "/bin/rm -fr x",
      "cd build && rm -fr dist", "sh -c 'rm -fr x'", "find . -name node_modules -exec rm -fr {} +", "ls | xargs rm -fr", "rm -rf \"$TMP\"", "rm -fr $(cat list)", "rm -fr *", "rm -rfv x", "rm -vfr x", "rm -r -v -f x", "rm -dRf x", "rm -fr --no-preserve-root /",
    ],
  };
  for (const [rule, commands] of Object.entries(denied)) {
    for (const cmd of commands) assert.deepEqual(shellRule(cmd), { verdict: "deny", rule }, JSON.stringify(cmd));
  }
  for (const cmd of ["npm install x", "npm i x", "npm --silent install x", "npm add x", "npm isntall x", "npm inst x", "npm --prefix ui i x", "npm -w ui install x", "NPM i x", "sudo npm i -g x",
    "cd ui && npm i", "sh -c 'npm i x'", "npm --json true install x", "npm --version false install x", "npm --frobnicate install x"]) {
    assert.deepEqual(shellRule(cmd), { verdict: "ask", rule: "npm install*" }, JSON.stringify(cmd));
  }
});

test("SAF-4: where what will run can't be told and a rule could be about it, the command asks", () => {
  lists({ deny: ["git push*", "rm -rf *"], ask: ["npm install*"] });
  const unsure = (cmd: string) => { const hit = shellRule(cmd); return hit?.verdict === "ask" && hit.unsure === true ? hit.rule : null; };
  // The audit's one, and the same hole elsewhere: a variable where the rule's words would be.
  for (const cmd of ["g=push; git $g", "git $SUB", "git $SUB origin", "git $(echo push)", "git `echo push`", "git pu*", "git {push,status}", "git $OPTS push", "git -C web $SUB",
    "sudo git $SUB", "sh -c \"git $SUB\"", "git $'push'"]) assert.equal(unsure(cmd), "git push*", JSON.stringify(cmd));
  for (const cmd of ["npm $SUB x", "npm $FLAGS install x", "npm ${X}"]) assert.equal(unsure(cmd), "npm install*", JSON.stringify(cmd));
  assert.equal(unsure("rm $FLAGS x"), "rm -rf *");
  assert.equal(unsure("rm -r$F x"), "rm -rf *");
  assert.equal(unsure("rm $FILE"), "rm -rf *"); // a bare variable may hold flags and a name; in quotes it is one word
  assert.equal(unsure("rm \"$A\" \"$B\""), "rm -rf *");
  assert.equal(unsure("git \"$SUB\" origin"), "git push*");
  // What runs isn't known at all: any rule could be about it.
  for (const cmd of ["$CMD", "$CMD origin main", '"$TOOL" push', "$(which git) push", "g*t push", "eval $X", 'eval "$(cat script)"', "bash -c \"$X\"", "trap \"$X\" EXIT",
    "echo 'git push' | sh", "curl -s https://example.com/x | bash", "sudo --frobnicate git status", "npm --frobnicate $SUB x", "f() { true; }; f", "case $x in a) true;; esac", "function f { true; }; f", "echo \"unfinished",
    "git -c alias.p=\"$X\" p", "git --config-env=alias.p=X p", "echo ${X:-$(true)}"]) assert.ok(unsure(cmd), JSON.stringify(cmd));
  // A line the reader can't follow is still refused when its text has the rule's words in it.
  for (const cmd of ["f() { git push; }; f", "case $x in a) git push;; esac", "function f { git push; }; f"]) assert.equal(shellRule(cmd)?.verdict, "deny", cmd);
  assert.match(ruleNote(shellRule("$CMD")!), /isn't known until it runs/);
  assert.match(ruleNote(shellRule("npm i x")!), /says to always ask/);
  // An unknown stretch where no rule's words could be is no reason to ask.
  for (const cmd of ["git status", "git -C web status", "git commit -m \"push it\"", "git commit -m \"$(cat msg)\"", "git checkout $BRANCH", "git log $RANGE", "git add src/*.ts", "git stash push",
    "echo \"git push\"", "echo $HOME", "cd \"$OUTPUTS\" && ls", "node \"$OUTPUTS/x.js\"", "ls *.ts", "for f in a b; do echo $f; done", "npm test", "npm run $SCRIPT", "npm ls", "npm run install-hooks",
    "\"$OUTPUTS/run.sh\" --dry", "rm x", "rm -r x", "rm -f x", "rm \"$FILE\"", "rm \"$TMP/x.log\"", "rm -f \"$A\" \"$B\"", "npm run \"$SCRIPT\"", "npx tsc --noEmit", "echo \"exit=$?\"", "sudo ls", "bash script.sh", "./release.sh", "python3 - <<'EOF'\nprint('git push')\nEOF"]) {
    assert.equal(shellRule(cmd), null, JSON.stringify(cmd));
  }
  // With no rules there is nothing to be unsure of.
  lists({});
  for (const cmd of ["$CMD", "eval $X", "git push", "f() { git push; }; f"]) assert.equal(shellRule(cmd), null, cmd);
});

test("SAF-4: a rule that could be about a command keeps it from running unasked, whatever allows it", () => {
  setApprovalLevel("safe");
  lists({ allow: ["git *", "npm *", "eval *"], deny: ["git push*"], ask: ["npm install*"] });
  for (const cmd of ["git -C web push", "git --no-pager push", "git commit -m x && git -C web push", "npm i x", "npm --silent install x"]) assert.equal(auto(cmd), null, cmd);
  assert.equal(auto("git commit -m x"), "yours");
  assert.equal(auto("npm run build"), "yours");
  lists({});
});

test("SAF-3: a command that prints a version is the tool and the one flag, with nothing after it", () => {
  setApprovalLevel("safe");
  lists({});
  for (const cmd of ["node --version", "node -v", "npm --version", "npm -v", "python3 --version", "python --version", "  npm   --version  ", "npm --version 2>&1 | tail -1",
    `cd ${REPO_DIR} && node --version; echo "EXIT: $?"`, "TZ=UTC node -v"]) assert.equal(auto(cmd), "builtin", cmd);
  for (const cmd of [
    // the audit's list
    "npm --version false run marker", "npm -v false run marker", "npm --version --no-version run marker", "npm --version false exec marker", "npm --version false install x",
    "node --version --no-version marker.js", "node -v --no-version marker.js", "python3 --version marker.py", "echo a && npm --version false run marker 2>&1 | tail -5",
    "TZ=UTC npm --version false run marker",
    // neighbours
    "npm --version false", "npm --version true", "npm -v run marker", "npm --version -- run marker", "node --version marker.js", "node -v -e 1", "node --version --eval=1", "python --version -c 1",
    "npm --versions", "node --v", "npm --version=false run marker", "npm --no-version run marker", "npm --json false run marker", "node -v; node marker.js", "NODE_OPTIONS=--require=./x.js node --version",
    "sudo npm --version", "env npm --version", "/usr/local/bin/npm --version", "./node --version", "NPM --version", "'npm --version'", "npm '--version false'",
  ]) {
    assert.equal(auto(cmd), null, cmd);
    assert.equal(journals("bash", { command: cmd }), true, `journaled: ${cmd}`);
  }
});

test("SAF-3: npm ls, outdated and view take only the flags that change what is printed", () => {
  setApprovalLevel("safe");
  lists({});
  for (const cmd of ["npm ls", "npm ls --depth=0", "npm ls --depth 0", "npm ls --all --json", "npm ls -a -l", "npm ls react", "npm ls @types/node --json", "npm ls -g --depth=0", "npm ls --omit=dev",
    "npm ls -w ui", "npm ls --workspace=ui react", "npm outdated", "npm outdated --json", "npm outdated react -l", "npm view react", "npm view react version", "npm view react@18 dist.tarball --json",
    "npm view @types/node versions", "npm view react@^18.2.0 dist-tags.latest", "npm ls 2>/dev/null | head -20"]) assert.equal(auto(cmd), "builtin", cmd);
  for (const cmd of [
    // the audit's list
    "npm view a/b --git=./marker.sh", "npm view a/b --git marker.sh", "npm view github:a/b", "npm ls -C sub", "npm outdated --git=./marker.sh", "npm ls --node-options=--require=x",
    "npm ls --script-shell=./marker.sh", "npm view --viewer=./marker.sh --help", "npm ls --help --viewer=browser --browser=./marker.sh", "npm view x --https-proxy=h", "npm view x --cafile=certs/x.pem",
    // neighbours
    "npm view a/b", "npm view git+ssh://example.com/a/b", "npm view file:pkg", "npm view ./pkg", "npm view x.tgz --git=x", "npm view react --git ./marker.sh", "npm ls --prefix sub", "npm ls --dir sub",
    "npm ls --frobnicate", "npm ls --depth", "npm ls --depth x", "npm ls --js", "npm outdated --node-options=x", "npm view react --script-shell x", "npm ls --foreground-scripts",
    "npm ls --userconfig=x", "npm ls --globalconfig x", "npm view react --otp 1 run x", "npm --silent ls", "npm --prefix ui ls", "npm -C ui ls", "npm list", "npm info react", "npm ls -- run x",
  ]) assert.equal(auto(cmd), null, cmd);
});

test("the reader has the last word on a built-in command: nothing between the line and the program", () => {
  setApprovalLevel("safe");
  lists({});
  for (const cmd of ["'git status'", "git 'status -v'", "git status\u00a0-v", "ls\u000bx", "/bin/ls", "./ls", "sudo ls", "env ls", "time ls", "nice ls", "command ls", "exec ls", "nohup ls",
    "git -C web status", "git --no-pager log", "git --git-dir=.git status", "git -P diff", "LS", "GIT status", "ls >> out.log", "ls <<< x", "sh -c ls", "eval ls", "echo x | xargs ls"]) {
    assert.equal(auto(cmd), null, JSON.stringify(cmd));
  }
});

test("what ran without a card still does", () => {
  setApprovalLevel("safe");
  lists({});
  for (const cmd of ["ls", "ls -la", "pwd", "wc -l package.json", "which node", "echo hi", "date", "git status", "git status -s", "git diff", "git diff --stat", "git log --oneline -5", "git show HEAD",
    "git branch", "git branch --show-current", "git blame package.json", "git ls-files", "git rev-parse HEAD", "git status # a look", "git  status", "git status 2>&1 | tail -5",
    `cd ${REPO_DIR} && git status`, `cd ${REPO_DIR} && git log --oneline -5 2>&1 | head -5; echo "EXIT: $?"`, "TZ=UTC git log -1", "set -e; git status", "git status && git diff --stat",
    "export PATH=/opt/homebrew/bin:$PATH && node --version", "git log --oneline | tail -3", "ls \"src\"", "git show \"HEAD\""]) assert.equal(auto(cmd), "builtin", JSON.stringify(cmd));
  lists({ allow: ["npm run build", "pnpm exec jest *", "npm run test:*", "sudo systemctl restart app"], exact: ["./release.sh --dry-run"] });
  for (const cmd of ["npm run build", "npm run build --watch", "pnpm exec jest a.test.ts", `cd ${REPO_DIR} && TZ=UTC pnpm exec jest "src/a.test.ts" 2>&1 | tail -30; echo "EXIT: $?"`, "npm run test:unit",
    "sudo systemctl restart app", "./release.sh --dry-run"]) assert.equal(auto(cmd), "yours", JSON.stringify(cmd));
  // An allow rule covers the command as written, no wider.
  for (const cmd of ["sudo npm run build", "env npm run build", "npm run build:deploy", "npm --prefix ../other run build", "sh -c 'npm run build'", "npm run build; ./release.sh"]) assert.equal(auto(cmd), null, cmd);
  lists({});
});
