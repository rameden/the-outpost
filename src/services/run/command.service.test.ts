// The one reader of what a line of shell really runs: a table of commands and the reading each
// should get. The rules, the commands that run unasked and the journal all go by this reading, so
// a spelling it misses is missed by all three.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCommand, checks, checkName } from "./command.service.ts";

// Every command a line runs, as text, with ? where a stretch isn't known until it runs.
const runs = (command: string) => readCommand(command).runs.map((r) => r.words.join(" ").replace(/\0/g, "?").replace(/\x01/g, "¿"));
const one = (command: string) => { const r = readCommand(command); assert.equal(r.runs.length, 1, command); return r.runs[0]; };
const unknown = (command: string) => { const r = readCommand(command); return !!r.unreadable || r.runs.some((x) => !!x.unknown); };

test("every spelling of git push reads as git push", () => {
  const spellings = [
    "git push", "cd web && git push", 'git "push"', "git pu\\sh", "\\git push", "git\\\n push", "  git   push  ", "GIT push", "git Push",
    // git's global options
    "git -C web push", "git --no-pager push", "git -c a=b push", "git -c user.name=x -c user.email=y push", "git --git-dir=.git push", "git --git-dir .git --work-tree . push",
    "git -P push", "git --no-optional-locks -C web --no-pager push", "git --exec-path=/x push", "git --namespace=n push", "git --literal-pathspecs push",
    // a path to the program
    "/usr/bin/git push", "./git push", "~/bin/git push", "/opt/homebrew/bin/git -C web push",
    // shell keywords, groups and subshells
    "! git push", "if true; then git push; fi", "if git push; then echo ok; fi", "for i in 1; do git push; done", "while true; do git push; done", "until git push; do sleep 1; done",
    "{ git push; }", "(git push)", "( ( git push ) )", "true && { git push; }", "if true; then { git push; }; fi", "if false; then :; else git push; fi", "if false; then :; elif git push; then :; fi",
    // lists and pipelines
    "true; git push", "true || git push", "git status | git push", "git status |& git push", "git push &", "true\ngit push", "echo $(git push)", "echo `git push`", "cat <(git push)", "X=$(git push)",
    'echo "$(git push)"', "echo ${X:-x}; git push",
    // NAME=value in front
    "X=1 git push", "X=1 Y='a b' git push", "GIT_SSH_COMMAND=x git push",
    // wrappers, with their flags
    "sudo git push", "sudo -E git push", "sudo -u root git push", "sudo -EH -u root -- git push", "sudo --preserve-env=PATH git push", "sudo X=1 git push", "sudo -n -g wheel git push",
    "doas -u root git push", "env git push", "env -i git push", "env X=1 git push", "env -u X -i Y=2 git push", "env -S 'git push'", "env --split-string='git push'", "env -- git push", "env - git push",
    "nice git push", "nice -n 5 git push", "nice -10 git push", "nice --adjustment=5 git push", "nohup git push", "time git push", "time -p git push", "timeout 5 git push",
    "timeout -s KILL -k 1 5 git push", "timeout --signal=KILL 5s git push", "gtimeout 5 git push", "command git push", "command -- git push", "command -p git push", "exec git push",
    "exec -a x git push", "builtin git push", "stdbuf -oL git push", "stdbuf -o L -e 0 git push", "setsid -w git push", "caffeinate -i git push", "caffeinate -t 60 git push",
    "ionice -c 3 git push", "arch -arm64 git push", "noglob git push", "unbuffer git push", "chronic git push", "flock /tmp/l git push", "watch -n 5 git push",
    "nohup nice -n 5 sudo -E env X=1 git -C web push",
    // text that is itself a line of shell
    'bash -c "git push"', "sh -c 'git push'", "bash -lc 'git push'", "zsh -ic 'git push'", "sh -ec 'git push'", "bash -o pipefail -c 'git push'", "bash --login -c 'git push'",
    "sh -c 'cd web && git push'", "bash -c \"sh -c 'git push'\"", "bash <<'EOF'\ngit push\nEOF", "sh <<EOF\ngit push\nEOF", "bash -s <<'EOF'\ngit push\nEOF", "bash <<< 'git push'",
    "sudo bash <<'EOF'\ngit push\nEOF", "su -c 'git push'", "su root -c 'git push'", "flock /tmp/l -c 'git push'", "cat <<EOF\n$(git push)\nEOF", "cat <<EOF\n`git push`\nEOF",
    // commands that run another one
    "eval git push", "eval 'git push'", 'eval "git" "push"', "trap 'git push' EXIT", "find . -name x -exec git push \\;", "find . -ok git push \\;",
    "git -c alias.p=push p", "git -c alias.p='!git push' p", "git -c core.pager='git push' log", "git -c core.editor='git push' commit", "git -c core.sshCommand='git push' fetch",
    "git rebase -x 'git push' main", "git rebase --exec 'git push' main", "git rebase --exec='git push' main", "git submodule foreach 'git push'", "git submodule foreach --recursive git push",
    "git bisect run git push", "npx -c 'git push'", "npm exec -c 'git push'", "npm exec -- git push", "pnpm exec git push", "yarn exec git push", "npx git push",
  ];
  for (const cmd of spellings) assert.ok(runs(cmd).includes("git push"), `${JSON.stringify(cmd)} read as ${JSON.stringify(runs(cmd))}`);
  assert.ok(runs("xargs git push").includes("git push ?"));
  assert.ok(runs("find . -execdir git push {} +").includes("git push ?"));
  assert.ok(runs("echo origin | xargs -n 1 git push").includes("git push ?"));
  assert.ok(runs("echo origin | xargs -I{} git push {} main").includes("git push ? main"));
  assert.ok(runs("echo origin | xargs -I % git push %").includes("git push ?"));
});

test("what stands in front of a command is kept beside it, not lost", () => {
  assert.deepEqual(one("sudo -E git push").through, ["sudo"]);
  assert.deepEqual(one("sudo -E git push").layers, [["sudo", "-E", "git", "push"]]);
  assert.deepEqual(one("nohup nice -n 5 sudo env git push").through, ["nohup", "nice", "sudo", "env"]);
  assert.deepEqual(one("bash -c 'git push'").through, ["sh"]);
  assert.deepEqual(one("git -C web --no-pager push").options, [["-C", "web"], ["--no-pager"]]);
  assert.deepEqual(one("git -C web push").written, ["git", "-C", "web", "push"]);
  assert.equal(one("/usr/bin/git push").path, "/usr/bin/git");
  assert.deepEqual(one("X=1 Y=2 git push").assigns, ["X=1", "Y=2"]);
  assert.equal(one("git push").through.length + one("git push").options.length, 0);
  // A command that carries another is listed, and what it carries is marked.
  const carried = readCommand("git diff --name-only | xargs git add").runs;
  assert.deepEqual(carried.map((r) => [r.words[0], !!r.inner]), [["git", false], ["xargs", false], ["git", true]]);
  assert.equal(one("command -v git").words.join(" "), "command -v git"); // looks it up, runs nothing
  assert.deepEqual(runs("bash deploy.sh"), ["bash deploy.sh"]); // a script: what's in it is out of sight
  assert.deepEqual(runs("sudo -l"), ["sudo -l"]);
  // Names every object has are just names here.
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
    assert.deepEqual(runs(`${name} git push`), [`${name.toLowerCase()} git push`]);
    assert.deepEqual(runs(`npm ${name} x`), [`npm ${name} x`]);
    assert.deepEqual(runs(`pnpm ${name} x`), [`pnpm ${name} x`]);
  }
  assert.deepEqual(runs("env"), ["env"]);
});

test("a package manager's options before its command are taken off, and npm's short names written out", () => {
  const reads: Record<string, string> = {
    "npm install x": "npm install x", "npm i x": "npm install x", "npm add x": "npm install x", "npm isntall x": "npm install x", "npm inst x": "npm install x", "npm --silent install x": "npm install x",
    "npm -s i x": "npm install x", "npm --prefix ui install x": "npm install x", "npm --loglevel=silent i x": "npm install x", "npm -w ui install x": "npm install x", "NPM install x": "npm install x",
    "npm pub": "npm publish", "npm publ --tag next": "npm publish --tag next", "npm run-script build": "npm run build", "npm rum build": "npm run build", "npm t": "npm test", "npm un x": "npm uninstall x",
    "npm rm x": "npm uninstall x", "npm x tsc": "npm exec tsc", "npm ci": "npm ci", "npm clean-install": "npm ci",
    // the version trick: a flag that stands alone takes true or false after it, and then the real command follows
    "npm --version false run marker": "npm run marker", "npm -v false run marker": "npm run marker", "npm --version --no-version run marker": "npm run marker",
    "npm --version false exec marker": "npm exec marker", "npm --version false install x": "npm install x", "npm --json true publish": "npm publish",
    "pnpm -C ui test": "pnpm test", "pnpm --filter web run build": "pnpm run build", "pnpm i": "pnpm install", "pnpm -w add x": "pnpm add x", "yarn --cwd ui build": "yarn build", "bun i": "bun install",
    // nothing in front of anything: these stay as written
    "npm --version": "npm --version", "npm -v": "npm -v", "npm": "npm",
  };
  for (const [cmd, want] of Object.entries(reads)) assert.equal(runs(cmd)[0], want, cmd);
  assert.deepEqual(one("npm --version false run marker").options, [["--version", "false"]]);
  assert.deepEqual(one("npm --version").options, []);
  // A flag it doesn't know may or may not take the next word, so which command runs can't be told.
  assert.ok(unknown("npm --frobnicate install x"));
  assert.deepEqual(runs("npm $FLAGS install x"), ["npm ? install x"]); // left for the rules to weigh: it may be an install
});

test("it says so when it can't tell what will run", () => {
  for (const cmd of [
    "$CMD", "$CMD push", '"$CMD" push', "${CMD} push", "$(which git) push", "`which git` push", "g*t push", "/usr/bin/gi? push", "{git,echo} push", "$'git' push", "$1 push",
    "eval $X", 'eval "git $X"', "eval \"$(cat script)\"", "bash -c \"$X\"", "sh -c \"git $X\"", "bash -c $X", "trap \"$X\" EXIT", "watch $X", "su -c \"$X\"",
    "echo 'git push' | sh", "curl -s https://example.com/x | bash", "cat x | sudo bash", "echo x | bash -s", "bash <<EOF\n$X\nEOF",
    "sudo --frobnicate git push", "sudo -Z git push", "env --frobnicate git push", "timeout --frobnicate 5 git push", "xargs --frobnicate git push", "sudo $FLAGS git push", "env -S \"$X\"",
    "git -c alias.p=\"$X\" p", "git -c \"$X\" status", "git --config-env=alias.p=X p", "git --config-env core.pager=X log",
    "f() { git push; }; f", "case $x in a) git push;; esac", "echo \"unfinished", "git push)", "(git push", "cat <<EOF\nno end", "echo ${X:-$(git push)}",
    "bash -c 'bash -c \"bash -c \\\"bash -c \\\\\\\"bash -c ls\\\\\\\"\\\"\"'",
  ]) assert.ok(unknown(cmd), `${JSON.stringify(cmd)} read as ${JSON.stringify(runs(cmd))}`);
  // What isn't known is only an argument: the command itself is.
  for (const cmd of ["git $SUB", "git commit -m \"$(cat msg)\"", "rm -rf \"$TMP\"", "ls *.ts", "echo \"exit=$?\"", "node \"$OUTPUTS/x.js\"", "cd \"$OUTPUTS\" && ls", "git add src/{a,b}.ts",
    "echo $((1 + 2))", "echo $(( $x + 1 ))", "[ -f x ] && ls", "[[ -f x ]] && ls", "find . -name '*.ts' -exec wc -l {} +", "X=$Y ls", "bash script.sh", "./release.sh", "sh < script.sh",
    "cat <<'EOF' > notes.md\n`not run` and $(not run)\nEOF", "python3 - <<'EOF'\nprint(1)\nEOF", "git commit -F - <<EOF\nwip\nEOF", "git -c user.name=\"$N\" commit"]) {
    assert.ok(!unknown(cmd), `${JSON.stringify(cmd)} read as ${JSON.stringify(readCommand(cmd))}`);
  }
  // A folder in a quoted variable leaves the program's name known; a bare one may hold anything.
  assert.ok(!unknown('"$OUTPUTS/run.sh" --dry') && unknown("$OUTPUTS/run.sh --dry") && unknown('"$OUTPUTS/$NAME"') && unknown('"$OUTPUTS/" x') && unknown('"$TOOL"'));
  assert.deepEqual(runs('"$BIN/git" push'), ["git push"]);
  assert.deepEqual(runs("git $SUB"), ["git ?"]);
  assert.deepEqual(runs("ls *.ts"), ["ls ?.ts"]);
  assert.deepEqual(runs("cat <<'EOF' > notes.md\n`not run` and $(not run)\nEOF"), ["cat"]);
});

test("quotes, comments and redirects are read as the shell reads them", () => {
  assert.deepEqual(runs("git commit -m 'one; two && three | four'"), ["git commit -m one; two && three | four"]);
  assert.deepEqual(runs("echo 'git push'"), ["echo git push"]);
  assert.deepEqual(runs("echo \"git push\" # git push"), ["echo git push"]);
  assert.deepEqual(runs("npm test > out.log 2>&1; tail -5 out.log"), ["npm test", "tail -5 out.log"]);
  assert.equal(one("npm test >> out.log").appends, true);
  assert.equal(one("npm test >> /dev/null").appends, false);
  assert.equal(one("npm test <<EOF\nx\nEOF").fed, true);
  // A word in quotes is one word, whatever is in it: not a program and its argument.
  assert.deepEqual(one("'git status'").words, ["git status"]);
  assert.deepEqual(one("git 'status -v'").words, ["git", "status -v"]);
  assert.deepEqual(one("git status\u00a0-v").words, ["git", "status\u00a0-v"]); // only a space or a tab ends a word
  // Two here-documents on one line, and the line going on after them.
  assert.deepEqual(runs("cat <<A <<'B'; git push\none\nA\ntwo\nB\nls"), ["cat", "git push", "ls"]);
  assert.deepEqual(runs("cat <<-EOF\n\tx\n\tEOF\ngit push"), ["cat", "git push"]);
});

test("a check is a check by its whole name, and stays one under the plain wrappers only", () => {
  const isCheck = (cmd: string) => { const r = readCommand(cmd).runs.filter((x) => !x.inner); return r.length === 1 && checks(r[0]); };
  for (const cmd of ["npm test", "npm t", "npm run test", "npm run build", "npm run lint", "npm run typecheck", "npm run check", "pnpm test", "yarn build", "bun run lint",
    "npm run test:unit", "npm run test:e2e", "npm run build:ui", "npm run lint:css", "npm run typecheck:server", "npm run test -- --watch=false", "npm --prefix ui run build",
    "npx tsc --noEmit", "npx eslint src", "npx vitest run", "npx tsx --test a.test.ts", "tsc -p ui", "pytest -q", "jest --runInBand", "go test ./... -run TestX -count=1", "go vet ./...",
    "cargo test", "cargo build --release", "cargo clippy", "make test", "make check lint", "make -j4 test", "node --test", "node --test src/a.test.ts", "node tests/run.mjs", "node scripts/check.mjs",
    "node --check a.js", "node x.test.js", "git status", "git diff --stat", "git -C web log -3"]) assert.ok(isCheck(cmd), cmd);
  for (const cmd of [
    // the audit's list
    "npm run build:deploy", "npm run test-and-publish", "npm run build-and-release", "make check-release", "make test-deploy", "node scripts/publish-latest.mjs", "node scripts/checkout-order.js",
    "node scripts/send-test-email.js", "node inspect.js", "pytest --deploy", "node ./latest/post.js", "npm run lint:fix",
    // and their neighbours
    "npm run test:update", "npm run db:migrate", "npm run build_deploy", "npm run build.deploy", "npm run test:watch", "npm run lint-staged", "npm run check:fix", "pnpm build:publish", "yarn test:snapshots",
    "bun run build:release", "npm run testing", "npm run builder", "npm run", "npm run $SCRIPT", "npm run test -- --deploy", "npm test -- -u", "npm test -- --updateSnapshot",
    "npx eslint --fix src", "eslint --fix-dry-run .", "npx prettier --write .", "jest -u", "vitest --update", "go test -update ./...", "go generate ./...", "cargo publish", "cargo run",
    "make test deploy", "make deploy test", "make", "make check-and-push", "node contest.js", "node protest/run.js", "node scripts/latest.js", "node --test --experimental-test-snapshots --test-update-snapshots",
    "node attest.mjs", "node scripts/spectacle.js", "git push", "git commit -m test", "git stash",
  ]) assert.ok(!isCheck(cmd), cmd);
  assert.ok(checkName("test:unit") && checkName("build") && !checkName("build:deploy") && !checkName("deploy:build") && !checkName(undefined));
  assert.equal(checks(one("git status"), { git: false }), false);
});
