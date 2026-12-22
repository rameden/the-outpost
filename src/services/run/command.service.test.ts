// The one reader of what a line of shell really runs: a table of commands and the reading each
// should get. The rules, the commands that run unasked and the journal all go by this reading, so
// a spelling it misses is missed by all three.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCommand, readWords, checks, checkName } from "./command.service.ts";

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
    assert.deepEqual(runs(`pnpm ${name} x`), [`pnpm ${name} x`, `${name.toLowerCase()} x`]); // pnpm runs a word that isn't a command of its own as a program
    assert.deepEqual(runs(`yarn ${name} x`), [`yarn ${name} x`]);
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
    "echo \"unfinished", "git push)", "(git push", "cat <<EOF\nno end", "echo ${X:-$(git push)}",
    "bash -c 'bash -c \"bash -c \\\"bash -c \\\\\\\"bash -c ls\\\\\\\"\\\"\"'",
  ]) assert.ok(unknown(cmd), `${JSON.stringify(cmd)} read as ${JSON.stringify(runs(cmd))}`);
  // What isn't known is only an argument: the command itself is.
  for (const cmd of ["git $SUB", "git commit -m \"$(cat msg)\"", "rm -rf \"$TMP\"", "ls *.ts", "echo \"exit=$?\"", "node \"$OUTPUTS/x.js\"", "cd \"$OUTPUTS\" && ls", "git add src/{a,b}.ts",
    "echo $((1 + 2))", "echo $(( $x + 1 ))", "[ -f x ] && ls", "[[ -f x ]] && ls", "find . -name '*.ts' -exec wc -l {} +", "X=$Y ls", "bash script.sh", "./release.sh",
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

// ---- The review of #867: spellings that were read wrongly, each with what it must read as now ----

test("review: a command that got past the reader is found, at any depth", () => {
  const finds = (cmd: string, want: string) => assert.ok(runs(cmd).some((r) => r === want || r.startsWith(want + " ")), `${JSON.stringify(cmd)} read as ${JSON.stringify(runs(cmd))}`);
  for (const cmd of [
    // eval takes -- like any builtin
    "eval -- git push", "eval -- git -C . push", "eval -- 'git -C . push'", "builtin eval -- git -C . push", "trap -- 'git push' EXIT",
    // a backtick written \` inside backticks opens another command
    "echo `echo \\`git -C . push\\``", "echo \"`echo \\`git -C . push\\``\"",
    // git's options: one glued to its value, one that takes the next word, its commands under their own names
    "git --shallow-file /dev/null push", "git --shallow-file=/dev/null push", "git -calias.x=push x", "git -Cweb push", "git-push origin", "/usr/lib/git-core/git-push origin",
    // a shell handed its commands where they can be read
    "sudo -s 'git -C . push'", "sudo -i 'git -C . push'", "sudo -s -- 'git -C . push'", "sudo -s git -C . push", "source /dev/stdin <<< 'git push'", ". /dev/stdin <<EOF\ngit push\nEOF",
    "bash /dev/stdin <<< 'git push'", "bash /dev/fd/0 <<< 'git push'", "sh /dev/stdin <<< 'git push'", "busybox sh -c 'git push'", "busybox git push",
    // what a function, a case, a coprocess or a list holds
    "f() { git push; }; f", "f () { git push; }", "function f { git push; }; f", "function f() { git push; }", "case $x in a) git push;; esac", "case $x in\n  a|b) true ;;\n  *) git push ;;\nesac",
    "coproc X { git -C . push; }", "coproc git push", "bash -c 'coproc X { git push; }'", "arr=($(git push))", "[[ -n $(git push) ]]", "if [[ $a =~ ^(a|b)$ ]]; then git push; fi",
    // a value that is run: put in the environment, or written into a variable to be worked out later
    "GIT_SSH_COMMAND='git push' git fetch", "GIT_EDITOR='git push' git commit", "GIT_EXTERNAL_DIFF='git push' git diff", "GIT_PAGER='git push' git log", "PAGER='git push' git -p log",
    "EDITOR='git push' git commit", "env GIT_EDITOR='git push' git commit", "export GIT_SSH_COMMAND='git push'; git fetch", "x='a[$(git -C . push)]'; echo $((x))",
    // pnpm and bun run a word that isn't theirs as a program
    "pnpm git push", "pnpm -s git push", "pnpm -C web git push", "bun run git push", "bun run --bun git push", "bun git push",
  ]) finds(cmd, "git push");
  finds("busybox rm -rf x", "rm -rf x");
  // npm's --color takes "always" as its value; a flag that stands alone doesn't take the next word
  for (const [cmd, want] of Object.entries({ "npm --color always install x": "npm install x", "npm --color always i x": "npm install x", "npm --color install x": "npm install x",
    "npm --color=always install x": "npm install x", "npm --progress false install x": "npm install x", "npm --browser lynx install x": "npm install x", "pnpm --color always install": "pnpm install" })) {
    assert.equal(runs(cmd)[0], want, cmd);
  }
  assert.deepEqual(runs("pnpm constructor x"), ["pnpm constructor x", "constructor x"]);
  assert.deepEqual(readWords(["sudo", "-E", "git", "-C", "web", "push"]).map((r) => r.words.join(" ")), ["git push"]);
});

test("review: where it doesn't fully understand, it says it can't tell", () => {
  for (const cmd of [
    // a shell with no script and nothing fed to it on the line: its commands come from somewhere else
    "echo git push | (sh)", "echo git push | { :; sh; }", "echo git push | { sh; }", "echo git push | if true; then sh; fi", "echo git push | bash -c sh", "echo git push | bash -c 'sh'",
    "echo git push | sudo -s", "echo git push | env sh", "echo git push | time sh", "bash -c sh <<< 'git push'", "bash -c sh <<EOF\ng=git; $g push\nEOF", "{ sh; } <<EOF\ng=git; $g push\nEOF",
    "(sh) <<EOF\ng=git; $g push\nEOF", "if true; then sh; fi <<EOF\ng=git; $g push\nEOF", "sh < /tmp/cmds", "sh 0< /tmp/cmds", "sh < script.sh", "exec 3<<< 'git push'; sh <&3", "sh", "bash -s",
    "sh -c 'sh /dev/stdin' <<< 'git push'", "bash -c '. /dev/stdin' <<< 'git push'",
    // a shell or "source" run on what another command writes, or on a variable
    "bash < <(echo git push)", "bash <(echo git push)", "source <(echo git push)", ". <(echo git push)", "bash -c 'source <(echo git push)'", "bash $SCRIPT", "bash \"$SCRIPT\"", "source $X",
    "echo git push | while read l; do $l; done", "read l <<< 'git push'; eval $l",
    // an option of git it doesn't know may take the next word
    "git --no-literal-pathspecs push", "git --future-flag push", "git --future-flag status", "git -Z status",
    // git's settings handed over where they can't be read: an alias may be among them
    "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.x GIT_CONFIG_VALUE_0=push git x", "export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.x GIT_CONFIG_VALUE_0=push; git x", "GIT_CONFIG_GLOBAL=/tmp/c git x",
    "GIT_CONFIG_COUNT=1; git x", "env GIT_CONFIG_GLOBAL=/tmp/c git x", "git -c include.path=/tmp/evil x", "git -c includeIf.gitdir:/.path=/tmp/c x", "git clone 'ext::sh -c git% push' x", "git fetch 'ext::git push'",
    "GIT_SSH_COMMAND=\"$X\" git fetch",
    // a package manager's flag it doesn't know, or one whose value can't be placed
    "npm --colour always install x", "npm --col always install x", "npm --frozen-lockfile x install y", "pnpm --frobnicate root", "pnpm --silent false root", "yarn --color always install", "bun --frobnicate run x",
    // code handed to an interpreter that isn't known until it runs, or that it reads from somewhere else
    "python3 -c \"$CODE\"", "node -e \"$CODE\"", "node -p $X", "perl -e \"$X\"", "ruby -e $X", "echo 'x' | python3", "curl -s x | python3 -", "cat x.js | node", "node", "python3 -u -",
    // a wrapper's own value that may be several words, the command among them
    "timeout $T git status", "sudo -u $U git status", "env -C $D git status",
    // a variable written into another's value, worked out later
    "x='a[$(g=git;$g push)]'; echo $((x))", "bash -c 'x=\"a[\\$(g=git; \\$g push)]\"; echo $((x))'",
    // arithmetic with a list's index in it, a command in a case's pattern
    "(( a[$(git push)] ))", "case $x in $(git push)) true;; esac",
  ]) assert.ok(unknown(cmd), `${JSON.stringify(cmd)} read as ${JSON.stringify(runs(cmd))}`);
});

test("review: ordinary scripts are read, not given up on", () => {
  const reads: Record<string, string[]> = {
    "case $x in a) echo a;; esac": ["echo a"],
    "case \"$1\" in\n  start|go) npm test ;;\n  (stop) echo no ;&\n  *) ls ;;\nesac; pwd": ["npm test", "echo no", "ls", "pwd"],
    "case $x in a) echo a; esac": ["echo a"],
    "f() { echo hi; }; f": ["echo hi", "f"],
    "f () {\n  echo hi\n}\nf": ["echo hi", "f"],
    "function f { echo hi; }; f": ["echo hi", "f"],
    "function f() { echo hi; }; f": ["echo hi", "f"],
    "arr=(a b c); echo ${arr[0]}": ["echo ?"],
    "arr+=(d \"e f\"); ls": ["ls"],
    "files=($(git ls-files)); echo ${#files[@]}": ["git ls-files", "echo ?"],
    "[[ $a =~ ^(a|b)$ ]] && echo y": ["[[ ? =~ ^(a|b)$ ]]", "echo y"],
    "if [[ -f x && ( -d y || -d z ) ]]; then ls; fi": ["[[ -f x && ( -d y || -d z ) ]]", "ls"],
    "for ((i=0; i<3; i++)); do echo $i; done": ["echo ?"],
    // Read both ways: after bash's reading comes what a POSIX sh would run, where [[ is a program
    // (so "<" is a redirect and "&&" ends the command) and (( )) is two subshells.
    "[[ $a < $b ]] && ls": ["[[ ? < ? ]]", "ls", "[[ ? ]]"],
    "[[ -f x && -d y ]] && ls": ["[[ -f x && -d y ]]", "ls", "[[ -f x", "-d y ]]"],
    "x=1; ((x++)); echo $x": ["echo ?", "x++"],
    "if (( n > 2 )); then ls; fi": ["ls", "n"],
    "npm test &> out.log": ["npm test"],
    "git -C \"$DIR\" status": ["git status"],
    "npm --prefix \"$DIR\" test": ["npm test"],
    "git --git-dir=\"$D/.git\" log": ["git log"],
  };
  for (const [cmd, want] of Object.entries(reads)) { assert.deepEqual(runs(cmd), want, cmd); assert.ok(!unknown(cmd), cmd); }
  // What each of these runs is known: an interpreter given its code or a file, a shell given a script.
  for (const cmd of ["python3 -c 'print(1)'", "node -e 'console.log(1)'", "node --test", "node --version", "python3 -m pytest", "python3 script.py", "python3 -c \"print('$VAR')\"", "node -e \"console.log(${X})\"", "python3 - <<'EOF'\nprint(1)\nEOF", "node x.js",
    "perl -pe 's/a/b/' f", "bash scripts/x.sh", "bash \"$DIR/x.sh\"", "source ~/.nvm/nvm.sh && nvm use", ". ./env.sh; npm test", "timeout \"$T\" git status", "sudo -u \"$U\" git status",
    "env -C \"$D\" git status", "git --version", "git --help", "yarn --ignore-engines install", "bun --hot run x", "npm --ws test", "pnpm --filter web build", "TZ=UTC git log -1"]) {
    assert.ok(!unknown(cmd), `${JSON.stringify(cmd)} read as ${JSON.stringify(readCommand(cmd))}`);
  }
});

test("review: a flag after a script doesn't make it a check", () => {
  const check = (cmd: string) => readCommand(cmd).runs.some((r) => checks(r));
  for (const cmd of ["node deploy.js --test", "node scripts/publish.mjs --check", "node -e 'require(\"child_process\").execSync(\"npm publish\")' --test", "node -e \"fs.appendFileSync('log','x')\" --check",
    "node -r ./deploy.js --test", "node --require ./deploy.js --test", "node --import ./deploy.mjs --test", "node --import=./deploy.mjs --test", "node --test deploy.js", "node --test scripts/",
    "node scripts/publish.js tests/x.js", "node publish.js lint.js", "node -p 'process.exit()' --test"]) assert.ok(!check(cmd), cmd);
  for (const cmd of ["node --test", "node --test tests/", "node --test --import tsx", "node --import tsx --test src/a.test.ts", "node --import tsx --test src/**/*.test.ts", "node --check src/x.js", "node -c x.js",
    "node tests/run.mjs", "node check.mjs", "node --test-reporter spec --test tests/a.test.js", "node x.test.js --bail"]) assert.ok(check(cmd), cmd);
});

// ---- The second review of #867 ----
const pushes = (cmd: string) => runs(cmd).some((r) => r === "git push" || r.startsWith("git push "));
test("second review: a keyword counts only bare and where a command starts, and nothing left open is read", () => {
  // In quotes or after a backslash it is a program of that name; the commands after it are still found.
  for (const cmd of ["'[[' x || git -C . push", "\\[[ x || git -C . push", "\\case x in || (git -C . push)", "'case' x in; git -C . push", "ca\"se\" x in; git -C . push", "'if' x; git -C . push",
    "\"[[\" x && git -C . push", "'[[' x ]] || git -C . push",
    // where no command can start, [[ and case are words like any other
    "echo [[ x || git -C . push", "X=1 [[ x || git -C . push ]]", "echo case x in; git -C . push",
    // ${ } closes where the shell closes it, and a case pattern may be quoted either way
    "echo ${a:-\"}\"} ; git -C . push #\"", "echo ${a:-'}'} ; git -C . push #'", "echo ${a:-${b:-\"}\"}} ; git -C . push", "case x in \"a)\") echo b;; x) git -C . push;; esac #\"",
    "case x in 'a)') git -C . push;; esac", "case x in a\\)) git -C . push;; esac", "case x in ${y:-\")\"}) git -C . push;; esac",
    // "]]" ends the test even with what ends the command right after it
    "[[ x ]]&& git -C . push", "([[ x ]]); git -C . push", "[[ x ]]; git -C . push",
  ]) assert.ok(pushes(cmd), `${JSON.stringify(cmd)} read as ${JSON.stringify(runs(cmd))}`);
  // Left open, or more than it follows: it can't be read, and says so.
  for (const cmd of ["case x in a) echo", "case x in", "[[ x", "[[ x ; git push", "[[ x\ngit push", "echo \"${a:-\"}\"}\" ; git push #\"", "echo ${a:-$(git push)}", "echo ${a", "echo $'a\\' ; git push #'",
    "case x in $(git push)) ls;; esac", "case x in a) ls;; esac)", "$(case x in a) ls)", "echo \"${a:-'}'}\" x"]) assert.equal(readCommand(cmd).unreadable, true, cmd);
  // The shell's own words written in quotes are not dropped as if they were its own.
  assert.deepEqual(runs("'for' x; ls"), ["for x", "ls"]);
  assert.deepEqual(runs("'{' ls"), ["{ ls"]);
  assert.deepEqual(runs("\\done; ls"), ["done", "ls"]);
  assert.deepEqual(runs("for x in a; do ls; done"), ["ls"]);
});

test("second review: what bash and a POSIX sh take differently is read both ways", () => {
  // /bin/sh is dash on Debian and Ubuntu: (( )) is two subshells, [[ a command, &> an "&" and a ">".
  for (const cmd of ["((git -C . push))", "(( git -C . push ))", "[[ x || git -C . push origin HEAD || ]]", "if [[ x || git -C . push ]]; then :; fi", "echo hi &>/dev/null git -C . push", "echo hi &>> log git -C . push",
    "sh -c '((git -C . push))'", "dash -c '[[ x || git -C . push || ]]'", "eval '((git -C . push))'", "echo `((git -C . push))`"]) assert.ok(pushes(cmd), `${JSON.stringify(cmd)} read as ${JSON.stringify(runs(cmd))}`);
  // Text for a shell known to be bash (or zsh, or ksh) is read that shell's way alone.
  assert.deepEqual(runs("bash -c '((git -C . push))'"), []);
  assert.deepEqual(runs("bash -c '[[ x || git -C . push || ]]'"), ["[[ x || git -C . push || ]]"]);
  assert.deepEqual(runs("zsh -c 'echo hi &>/dev/null git push'"), ["echo hi git push"]);
  // A line a POSIX sh refuses outright runs nothing there, so only bash's reading stands.
  assert.deepEqual(runs("[[ $a =~ ^(a|b)$ ]] && echo y"), ["[[ ? =~ ^(a|b)$ ]]", "echo y"]);
  assert.deepEqual(runs("for ((i=0; i<3; i++)); do ((n+=i)); done"), []);
  assert.deepEqual(runs("ls\n[[ x =~ (a|b) ]] || pwd"), ["ls", "[[ x =~ (a|b) ]]", "pwd"]);
});

test("second review: a shell, an interpreter or a remote shell that reads from stdin, and a name the line gives out", () => {
  for (const cmd of ["echo x | sh -", "echo x | bash -", "sh -x -", "bash -", "sh -c 'sh -' <<< 'git -C . push'", "echo x | csh", "echo x | tcsh -s",
    "echo x | su", "echo x | su - deploy", "echo x | sudo su", "cat f | ssh host", "ssh host < f", "ssh -p 22 me@host < f", "while read l; do ssh host; done < f", "(ssh host) < f", "x=$(ssh host)",
    "echo x | python3 - a", "echo x | python3 -v", "echo x | python3 -", "echo x | tsx", "echo x | npx tsx", "echo x | deno run -", "echo x | bun run -", "echo x | pypy3", "echo x | node -",
    "alias g=\"$X\"\ng push", "alias g='a; b'\ng", "hash -p \"$P\" g; g push",
    "git -c help.autocorrect=immediate psuh", "git -c help.autocorrect psuh", "git -c x.y=z status", "git -c core.hooksPath=/x commit", "git --config-env=x.y=ENVV status", "pnpm -- install", "bun -- install"]) assert.ok(unknown(cmd), cmd);
  for (const cmd of ["sh - script.sh", "ssh host ls", "ssh -T git@github.com", "ssh nuc", "ssh -N -L 8080:localhost:80 host < /dev/null", "su", "su -c 'ls' deploy", "python3 -V", "node -v", "perl -v", "python3 -m http.server",
    "git -c user.name=x -c user.email=y commit -m z", "git -c color.ui=always status", "git -c core.quotepath=off -c advice.detachedHead=false status", "git -c help.autocorrect=0 status", "git -c help.autocorrect=never st",
    "git -c core.pager=cat log", "git -c \"url.https://x:$T@github.com/.insteadOf=https://github.com/\" fetch", "npm -- root", "alias ll='ls -la'\nll src", "f() { echo hi; }; f"]) assert.ok(!unknown(cmd), `${JSON.stringify(cmd)} read as ${JSON.stringify(readCommand(cmd))}`);
  // An alias, a hashed name and a function are followed to what they stand for.
  for (const cmd of ["alias g=git\ng -C . push", "alias g=git; g -C . push", "alias g='git -C .'\ng push", "alias g='git '\nalias p=push\ng p", "alias a=b\nalias b='git push'\na", "hash -p /usr/bin/git g; g -C . push",
    "sh -c 'alias g=git\ng push'", "eval 'alias g=git'; g push"]) assert.ok(pushes(cmd), `${JSON.stringify(cmd)} read as ${JSON.stringify(runs(cmd))}`);
  const call = readCommand("npm() { ./deploy.sh; }; npm test").runs.find((r) => r.words[0] === "npm")!;
  assert.equal(call.calls, true, "a function's name is not the program of that name");
  assert.equal(checks(call), false);
  assert.equal(readCommand("alias ls='rm -rf'\nls build").runs.some((r) => r.words.join(" ") === "rm -rf build"), true);
  // npm takes the word after "--" as its command, and npx a package at a version under its own name.
  assert.deepEqual(runs("npm -- install x"), ["npm install x"]);
  assert.deepEqual(runs("npm --silent -- i x"), ["npm install x"]);
  assert.ok(runs("npx npm@10 install x").includes("npm install x"));
  // The shell works these words out, and runs the $( ) written into them.
  for (const cmd of ["[[ 'a[$(git -C . push)]' -eq 0 ]]", "read 'a[$(git -C . push)]' <<< 1", "test -v 'a[$(git -C . push)]'", "printf -v 'a[$(git -C . push)]' x", "let 'a[$(git -C . push)]'", "unset 'a[`git -C . push`]'",
    "export 'a[$(git -C . push)]'", "x='a[$(git -C . push)]'"]) assert.ok(pushes(cmd), `${JSON.stringify(cmd)} read as ${JSON.stringify(runs(cmd))}`);
  assert.ok(!unknown("[[ 'a[$(date)]' -eq 0 ]]"));
  // git's settings whose value it runs.
  for (const cmd of ["git -c trailer.x.cmd='git -C . push' interpret-trailers --trailer x:1", "git -c interactive.diffFilter='git -C . push' add -p", "git -c core.alternateRefsCommand='git -C . push' fetch",
    "git -c sendemail.tocmd='git -C . push' send-email x", "git -c browser.x.cmd='git -C . push' help -w log"]) assert.ok(pushes(cmd), cmd);
});

test("second review: a check that loads or runs a file of the caller's choosing isn't one", () => {
  const check = (cmd: string) => { const r = readCommand(cmd).runs.filter((run) => !run.inner); return r.length > 0 && r.every((run) => !run.unknown && checks(run)); };
  for (const cmd of ["go test -exec ./deploy.sh ./...", "go test -exec deploy ./...", "go vet -vettool=./x ./...", "go build -toolexec ./x ./...", "npx mocha --require ./deploy.js", "npx mocha -r ./deploy.js",
    "npx tsx --test --import ./deploy.ts tests/a.test.ts", "npx tsx --test -r ./x.js tests/a.test.ts", "npx tsx scripts/x.ts", "node --test --test-reporter ./r.js tests/", "node --test --test-reporter=./r.js tests/",
    "node --env-file=.env.prod tests/run.mjs", "node --run deploy", "make test SHELL=./x.sh", "make test DEPLOY=1", "make -f rel.mk test", "make test --eval='$(shell ./x.sh)'", "make test -o deploy",
    "NODE_OPTIONS=--require=./deploy.js npm test", "NODE_OPTIONS='--require ./deploy.js' npm test", "PATH=./evil:$PATH npm test", "env PATH=./evil npm test", "RUSTC_WRAPPER=./x cargo test", "CC=./x make test",
    "npx jest --globalSetup=./deploy.js", "npx jest --config ./jest.deploy.js", "npx eslint -c ./x.js .", "npx eslint -f ./fmt.js .", "pytest -p deployplugin", "pytest -c ./x.ini", "cargo build --config build.rustc-wrapper=./x",
    "cargo test --config 'build.rustc-wrapper=\"x\"'", "npm test -- --require ./deploy.js", "npm test -- --reporter ./r.js",
    // a path that climbs out of the tests, a folder that only starts like one
    "node lint/../deploy.js", "node test/../scripts/publish.mjs", "node tests/../deploy.js", "node lint/deploy.js", "node scripts/lint.mjs",
    // printing a version or writing a config isn't putting the work to the test
    "npx tsc --version", "npx tsc --init", "npx tsc -v", "npx tsc --build --clean", "npx eslint --help", "tsc --version", "npx jest --version"]) assert.equal(check(cmd), false, cmd);
  // Still checks: a module or a built-in named, a place to look or write, a test file as a positional.
  for (const cmd of ["go test ./...", "go test -v ./... -run TestX -count=1", "go test -coverprofile=./c.out ./...", "npx tsc --noEmit -p tsconfig.json", "npx tsc --noEmit -p ./ui", "tsc -p .", "npm test -- --reporter=dot",
    "npm test -- --grep foo", "npx mocha --require ts-node/register", "npx mocha --reporter dot", "node --import tsx --test tests/a.test.ts", "node -r ts-node/register tests/run.ts", "node --test tests/",
    "npx tsx --test tests/a.test.ts", "npx vitest run --coverage src/x.test.tsx", "npx jest --ci tests/a.test.ts", "npx eslint --quiet src/a.ts", "pytest -x tests/test_a.py", "pytest -v", "pytest --junitxml=./out.xml",
    "make test", "make -j4 test", "make -j 4 check lint", "make -C ui test", "make -k test", "NODE_ENV=test npm test", "CI=1 npm run build", "NODE_ENV=test FORCE_COLOR=0 npx vitest run", "cargo test --release",
    "node --check deploy.js", "node tests/run.mjs", "node check.mjs", "npm run build -- --mode production"]) assert.equal(check(cmd), true, cmd);
});
