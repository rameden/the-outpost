// The reader against the shells themselves. Each line below is run by the shells this machine has
// (/bin/sh, bash, dash) in an empty folder, with a PATH that holds nothing but stand-ins: programs
// called aa, bb, cc and dd that write their own name to a log and do nothing else (and "sh", which is
// the shell being tried). Every stand-in a shell ran must be a command the reader listed for that
// line, unless the reader said it couldn't tell. So a slip in how the reader takes quotes, keywords
// or brackets fails here, against the real thing, instead of in a review.
//
// The lines are made of the stand-ins and the shell's own words only: nothing real is run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCommand } from "../../src/services/run/command.service.ts";

const run = promisify(execFile);
const STANDINS = ["aa", "bb", "cc", "dd"];

// Lines the reader must read in full: what it lists is held against what the shells ran.
const READ = [
  // one after another, either, both, piped, grouped
  "aa", "aa; bb", "aa && bb", "aa || bb", "aa | bb", "aa & wait", "! aa", "! aa || bb", "{ aa; bb; }", "(aa; bb)", "aa\nbb", "{ aa; } && bb", "{ aa\nbb\n}", "aa & bb; wait",
  // quotes, backslashes, comments
  "'aa'", "\"aa\"", "a\\a", "'a'a", "echo 'x; aa'", "echo \"x; aa\"", "echo x \\; aa", "echo x # aa", "echo x#y; aa", "echo 'x' # y\naa", "echo \"a'b\"; aa", "echo 'a\"b'; aa", "echo \"a\\\"b\"; aa; echo \"c\"",
  "aa #'; bb", "aa '#'; bb", "echo \"#\"; aa", "aa \\\nbb", "aa \\\n; bb", "echo \"\\$(aa)\"; bb", "echo '$(aa)'; bb", "echo \\$\\(aa\\); bb", "echo $'\\n'; aa",
  // commands inside commands
  "echo \"$(aa)\"", "echo `aa`", "echo \"`aa`\"", "echo `echo \\`aa\\``", "echo $(echo $(aa))", "x=$(aa); bb", "x=`aa`; bb", "echo $((1+2)); aa", "echo \"$(echo \"aa\")\"; bb", "echo \"$(aa \"x\")\"",
  // the shell's own words
  "if aa; then bb; else cc; fi", "if aa; then bb; elif cc; then dd; fi", "while aa; do bb; break; done", "until aa; do bb; break; done", "for x in 1 2; do aa; done", "for x in a; do aa; done; bb",
  "if (aa) then bb; fi", "if aa\nthen bb\nfi",
  "case x in x) aa;; y) bb;; esac", "case x in (x) aa;; esac", "case x in y) aa;; *) bb;; esac", "case x in x|y) aa; bb;; esac", "case x in x) aa ;; esac; bb", "case \"x\" in\n x) aa\n ;;\nesac",
  "case x in x) case y in y) aa;; esac;; esac", "case x in x) (aa);; esac", "case x in \"a)\") aa;; x) bb;; esac #\"", "case x in 'a)') aa;; x) bb;; esac", "case x in a\\)) aa;; x) bb;; esac",
  "case x in ${y:-x}) aa;; esac", "case $x in \"\") aa;; *) bb;; esac",
  // …written in quotes or with a backslash, where they are only a program's name
  "'[[' x || aa", "\\[[ x || aa", "\\case x in || (aa)", "'case' x in; aa", "'if' aa", "\\if aa; bb", "'{' aa; bb", "'!' aa", "'for' x; aa", "'esac'; aa", "\"fi\"; aa", "'then' aa",
  // …and where no command can start
  "echo [[ x || aa", "echo case x in x; aa", "X=1 [[ x || aa ]]", "echo if; aa", "echo done; aa", "echo in; aa", "echo esac; aa",
  // ${ }
  "echo ${a:-\"}\"} ; aa #\"", "echo ${a:-'}'} ; aa #'", "echo \"${a:-b}\"; aa", "echo ${a:-b}; aa", "echo ${a:-\\}}; aa", "echo ${a:-${b:-c}}; aa", "echo ${#a}; aa", "echo ${a:-\"x y\"}; aa", "echo \"${a}\"}; aa",
  // what bash and a POSIX sh take differently
  "((aa))", "(( aa ))", "((aa)); bb", "((aa && bb))", "[[ x || aa || ]]", "[[ -n x && aa ]]", "[[ x ]] || aa", "[[ x == y ]] || aa", "[[ x =~ (y|z) ]] || aa", "[[ a < b ]]; aa", "[[ x ]]&& aa", "([[ x ]]); aa",
  "echo hi &>/dev/null aa", "echo hi &> out aa", "aa &>/dev/null", "aa &>> out; bb", "aa >& out; bb", "aa 2>&1 | bb", "aa |& bb", "for ((i=0;i<1;i++)); do aa; done", "x=(1 2); aa", "aa <<< x; bb",
  "function f { aa; }; f", "f() { aa; }; f", "f() { aa; }; f; bb", "f() (aa); f", "time aa", "coproc aa",
  // names the line gives out
  "alias g=aa\ng", "alias g=aa; g", "alias g='aa '\nalias p=bb\ng p", "alias echo=aa\necho x", "alias g='aa x'\ng y; bb",
  // text that is run
  "eval aa", "eval 'aa; bb'", "eval \"aa\"", "eval -- aa", "sh -c 'aa'", "sh -c 'aa; bb'", "sh -c \"aa && bb\"", "sh <<EOF\naa\nEOF", "sh <<'EOF'\naa; bb\nEOF", "sh -s <<EOF\naa\nEOF", "sh -c '[[ x || aa || ]]'",
  "trap aa EXIT", "trap 'aa; bb' EXIT", "command aa", "exec aa", "command -v aa; bb",
  // here-documents
  "aa <<EOF\nbb\nEOF\ncc", "aa <<EOF\n$(bb)\nEOF", "aa <<'EOF'\n$(bb)\nEOF\ncc", "aa <<-EOF\n\tbb\n\tEOF\ncc", "aa <<EOF; bb\ncc\nEOF", "aa <<A <<B\nx\nA\ny\nB\nbb",
  // redirects, and what the shell fills in
  "aa > out bb", "> out aa", "2>/dev/null aa", "aa 2>&1", "aa >out 2>&1; bb", "aa <in; bb", "aa >|out", "aa *", "aa ?", "aa [x]", "aa {x,y}", "aa ~", "X=1 aa", "X=1; aa",
];
// Lines the reader must say it can't tell about (so nothing is held against the shells, which may run anything).
const CANT = [
  "echo \"${a:-\"}\"}\" ; aa #\"", "echo ${a:-$(aa)}", "echo $'a\\'b'; aa", "echo $'a\\' ; aa #'", "ca''se x in x) aa;; esac", "case x in x) aa", "[[ x", "[[ x ; aa", "case x in $(aa)) bb;; esac",
  "x=aa; $x", "x='aa bb'; $x", "echo aa | sh", "echo aa | sh -", "sh -c 'sh -' <<EOF\naa\nEOF", "alias g='aa; bb'\ng", "alias g=\"$X\"\ng", "{aa; bb; }", "echo 'aa",
];

const shells = ["/bin/sh", "/bin/bash", "/bin/dash"].filter((s) => existsSync(s));
const cantTell = (line: string) => { const r = readCommand(line); return !!r.unreadable || r.runs.some((x) => !!x.unknown); };
const listed = (line: string) => new Set(readCommand(line).runs.flatMap((r) => [r.words[0], r.written[0], ...r.layers.map((l) => l[0])]).filter(Boolean));

test("the reader says which lines it reads and which it can't", () => {
  for (const line of READ) assert.ok(!cantTell(line), `should be read: ${JSON.stringify(line)} → ${JSON.stringify(readCommand(line))}`);
  for (const line of CANT) assert.ok(cantTell(line), `should be "can't tell": ${JSON.stringify(line)} → ${JSON.stringify(readCommand(line).runs.map((r) => r.words))}`);
});

test("whatever a real shell runs, the reader listed", { timeout: 120_000 }, async () => {
  assert.ok(shells.length > 0, "no shell to try");
  const root = mkdtempSync(join(tmpdir(), "outpost-reader-"));
  let ran = 0, n = 0;
  try {
    for (const shell of shells) {
      const bin = join(root, shell.replace(/\W/g, "_"));
      mkdirSync(bin);
      for (const name of STANDINS) { writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "\${0##*/}" >> "$STANDIN_LOG"\nexit "$STANDIN_EXIT"\n`); chmodSync(join(bin, name), 0o755); }
      symlinkSync(shell, join(bin, "sh"));
      // Each line twice: with the stand-ins succeeding, and failing, so both sides of an "||" or an "if" get their turn.
      const runs = async (line: string): Promise<Set<string>> => {
        const cwd = mkdtempSync(join(root, "w-")), log = join(root, `log-${n++}`);
        for (const exit of ["0", "1"]) {
          await run(shell, ["-c", line], { cwd, env: { PATH: bin, HOME: cwd, STANDIN_LOG: log, STANDIN_EXIT: exit }, timeout: 10_000 }).catch(() => { /* a line may fail: what it ran first still counts */ });
        }
        return new Set(existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
      };
      assert.deepEqual([...await runs("aa; bb")].sort(), ["aa", "bb"], `${shell} runs the stand-ins`);
      const todo = [...READ];
      await Promise.all(Array.from({ length: 8 }, async () => {
        for (let line = todo.pop(); line !== undefined; line = todo.pop()) {
          const did = await runs(line), said = listed(line);
          ran += did.size;
          for (const name of did) assert.ok(said.has(name), `${shell} ran ${name} for ${JSON.stringify(line)}, and the reader listed only ${JSON.stringify([...said])}`);
        }
      }));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
  assert.ok(ran > READ.length, "the shells ran what they were given");
});
