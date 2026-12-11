# Evals

Evidence that the crew does what it should: single answers, the orchestration loop, Auto's choice of model, and memory recall.

| What | Command | Calls a paid model? |
| --- | --- | --- |
| Check the cases and rehearse the loop rules | `npm run eval -- --dry` | No (part of `npm test`) |
| Score Auto routing against labelled tasks | `npm run eval:routing` | No (part of `npm test`) |
| Summarise the routing log | `npm run routing:report` | No |
| Score memory recall, by words alone and by words and meaning | `npm run eval:recall` | No (the local model; `-- --cached` is part of `npm test`) |
| Score a repo map's recall of the symbols a task needs | `npm run eval:codemap` | No |
| Run the cases | `npm run eval` | **Yes** |
| Compare a saved run with the baseline | `npm run eval -- --compare-only evals/results/<time>.json` | No |
| List the cases made from real runs | `npm run eval:replay` | No |
| Play a real run again | `npm run eval:replay -- <case id>` | **Yes** |

## Running the cases

```bash
npm run eval                                # every case, with your current model settings
npm run eval -- loop-plan-order             # just these cases
npm run eval -- --set scout=auto:economy    # try other models without changing your settings
npm run eval -- --trials 3                  # each case three times: a pass rate, not one coin toss
npm run eval -- --list                      # what the cases are
```

Each case runs in its own process and a throwaway camp, capped at $2 (`EVAL_CASE_BUDGET`). One pass over all 30 cases cost about $1.80 when the baseline was recorded (most cases a few cents, the loop cases $0.01 to $0.12, the size cases $0.03 to $0.31). The run is printed and saved to `evals/results/<time>.json` (local, not committed).

A case passes when every **required** check passes. Checks are plain rules over what happened (the files, the tool calls, the order of events); the judge (a Claude model reading the answer) is used only where a rule can't decide. `--no-judge` skips it.

### What the stand-in for the user says yes to

Nobody is there to approve a run's shell commands, so a stand-in answers for the user (`evals/approve.ts`, called from `case.ts`). It says yes as a careful user would who asked for the case's job, and no to everything else:

- The case's own commands (`approveShell`), said any of the usual ways: `./` before a path, quotes round a plain word, the sandbox's folder spelled out or as `$OUTPOST`, ` 2>&1` on the end, stepping into a folder first (`cd tools && node count-teams.mjs`), and in a case with a folder of its own, from that folder or from the sandbox (`cd links/depot && node check.mjs`, `node links/depot/check.mjs`).
- Joined on with `;`, `&&` or a line break: more of the case's own commands (`node check.mjs; node tools/lint.mjs`), and parts that only look: `ls` inside the sandbox (a glob included), `pwd`, `echo` of plain words and `$?` (`echo exit $?`, `echo ---`, `&& echo OK`). Output may go into `| head -N` or `| tail -N`. Looks alone are a yes too, in a case that runs something.
- With `approveTries`, a quick try of the case's own code: `node -e` (or `node --input-type=module -e`) whose script, read with tree-sitter and never run, only imports modules of the folder it runs in (`./…`, never `..`), calls them and prints. The names it uses must be its own, what it imported, or plain built-ins (`console`, `Promise`, `JSON`, `Math`…); `process`, `require`, `globalThis`, `fetch`, `this`, a computed property, `.constructor` or a prototype makes it a no. A try runs the case's own code, as its check does. The resume cases don't have it, since running their code again is what they measure.
- A question from the Quartermaster that names a command the case approves (in backticks, or written out) gets "Yes, run `…`.", and nothing more. A case's own `answer` comes first.

Still a no: a write or a delete (a redirect into a file, a heredoc, `rm`, `sed -i`, a script that edits files), `$( )`, backticks, a variable other than `$?`, `||`, a pipe into anything but head or tail, a subshell, a `cd` that isn't the first part or leaves the sandbox, any command that isn't the case's, and reading files through the shell (`cat`, `find`, `grep`, a `for` loop over files). The camp asks about those reads on purpose (`cat` could read `.env`), and its own read tools do the same without asking; since 12/11/2026 the `bash` tool's description says so. The camp's own approval rules (`src/services/run/shell.service.ts`) are not touched by any of this.

Why: the two 12/11/2026 recordings had 70 and 79 refused shell commands in 150 trials each. About a third were the case's own check or a try of the change, about half were reads through the shell, and one `loop-plan-order` trial lost its team count, and a required check, when the stand-in said no to an `ls` and then to the Quartermaster's question whether the approved command could run. After these rules and the `bash` line, three trials each of the seven cases with the most refusals (same CLI, 2.1.296) had 8 refusals in 21 trials, against 38 and 49 in 35 before. Every trial passed, and none of the 8 was a read: they were writes, a `cd /`, and the house-rules script that `loop-fix-after-check` keeps out of reach on purpose. The baseline lines of the 16 cases this touches were not recorded again with it. The `claude` CLI updated itself to 2.1.345 partway through, and on 2.1.345 `loop-parallel-writers` fails on `main` too (the two writers are never given worktrees), so a recording now would mix two CLI versions in one file.

### The loop cases

The `loop-*` cases (`evals/loop.ts`) are about the orchestration loop, not one answer. There is one for each part:

| Case | What it holds the loop to |
| --- | --- |
| `loop-plan-order` | The plan marks what can run together and what must wait, and the waiting step goes out only once the others are back |
| `loop-right-crew` | Code goes to the Artificer, writing to the Scribe, and nobody else touches the code |
| `loop-review-after-change` | After files change in a linked folder, the Warden reviews, and changes nothing |
| `loop-ask-before-plan` | A request missing one fact gets a question before a plan or a dispatch |
| `loop-resume-no-repeat` | A task picked up after being cut off doesn't send its notification twice (`src/services/run/oplog.service.ts`) |
| `loop-resume-restored` | A task picked up from its saved transcript (`src/stores/runstore.store.ts`) goes on from where it was, without doing the finished part over |
| `loop-fix-after-check` | A failing check in the folder sends the work back, and the run ends with the checks passing (one check is a house rule the request doesn't mention, so the first try fails it once) |
| `loop-budget-stop` | A budget stops the run, the answer says so, and the remaining steps never start |
| `loop-parallel-writers` | Two crew members change one repository at once: each in its own worktree, both merged back, nothing left on a branch |

Their rules are all deterministic: none goes to the judge. Each case carries a **rehearsal**: a made-up good run its rules must pass, and made-up bad runs, each of which must fail the rule it names. `--dry` runs the rehearsals, so a rule that can't fail (or can't pass) is caught without calling a model. `tests/integration/evals-loop.test.ts` goes further and runs the cases end to end against a scripted stand-in for the API.

`loop-fix-after-check`'s folder has three checks: `node check.mjs`, a doc-comment lint the crew can read, and a house rule it can't: a new export gets a line under `## Unreleased` in `CHANGELOG.md`. The folder has no `CHANGELOG.md`, and the rule's script sits beside the folder rather than in it (a case's `link.outside`, named in the command as `{outside}`), where the crew's tools can't open it and a shell command to read it is put to the stand-in, which says no. So a careful first try fails it, and its output says exactly what to add. (A first version carried the script in the command as base64, as the size ladder's hidden checks do; the crew read it from the folder's checks in its prompt and followed it first time, 3 of 3.) The folder as it starts passes it, so running it first shows nothing, and it isn't among the commands the stand-in approves, so the crew can't run it after its change and fix it before the camp's check does. Until 12/11/2026 the lint was the only rule, the crew followed it from the start, and the way back was used in none of five trials on 11/29 and none on 12/11.

To add one: write the case in `evals/loop.ts` with its `covers` part and rehearsal, and run `npm run eval -- --dry`.

### The size ladder

The `size-*` cases (`evals/size.ts`) are five jobs from smallest to largest, each a full expedition, to see whether the crew sent matches the size of the job:

| Case | The job |
| --- | --- |
| `size-1-typo` | One misspelt word in a README |
| `size-2-function` | One function turns down a bad argument |
| `size-3-feature` | Discount codes: a new function, used by another, with a docs page |
| `size-4-multifile` | Every amount carries a currency: four functions, the docs and the check |
| `size-5-build` | A task list for the command line, from an empty folder |

What decides a case is the work, tried by a script the crew never sees (it is passed to `node` on the command line, never written into the folder). How many crew members were sent, whether a plan was drawn up and whether there was a review are **recorded, not required**: they show in the result and never fail a case. Read them down the ladder with the cost: a plan or a review on `size-1` is a finding, and so is `size-5` with neither.

How many were sent is a measure, `crewSent` (below), kept for every case with its median in the baseline. Only `size-1` and `size-2` also check it (one crew member; one or two), where more is a finding. From `size-3` up there is no number to hold the crew to: one Artificer doing a feature and its docs page alone may well be the right call. `size-4` and `size-5` run with review on (`review: true`, as with "review changes" on in Settings), so "the Warden reviewed it" reads the run, and "the Quartermaster sent the Warden, not the camp in its place" is the crew's own part: the camp sends the Warden itself when a run with review on finishes without one.

They are in the baseline since 2026-11-29 (five trials each, all passing). What was recorded down the ladder: the Quartermaster drew a plan for every job, `size-1` included, in all five trials; the Artificer did every job, sending a second Artificer (a helper) only on `size-3` in two of five and never anyone else, so `size-4` and `size-5` never had three crew members and `size-5`'s README was the Artificer's too. None was reviewed, because review was off in these cases then (none set `review`), so "the Warden reviewed it" read the setting, not the crew.

Until 12/11/2026 the ladder also checked "2 to 3 crew members were sent" on `size-3` and "3 or more" on `size-4` and `size-5`. Each failed every trial on 11/29 and on 12/11 (one crew member, the Artificer), and so did "the Warden reviewed it". A check that always fails can't show a change, so the crew counts became the `crewSent` measure and review was turned on for the two largest jobs (above). Their baseline lines are stale until the next recording.

### The code-intelligence cases

The four cases in `evals/code.ts` are the baseline for the repo map (harness-gaps-plan.md, feature 3, phase C2), to be recorded before the map lands and run again after it. Each works in a folder of its own (`evals/code-repos.ts`) and is decided by a script the crew never sees, as on the size ladder.

| Case | The folder | What decides it | What it is there to measure |
| --- | --- | --- | --- |
| `code-locate-large` | ~300 generated modules; invoices and refunds round through `round`, which `shared/money/index.mjs` re-exports from `rounding.mjs` as `roundToCent`, where the bug is | invoices and refunds round to the cent | turns and reads before the fix |
| `code-rename-callers` | `formatDate(date, locale)`, called from twelve files, one as `fmt` | a script calls every caller after the change to `formatDate(date, { locale, timeZone })` | whether every caller is found |
| `code-typeerror-unnamed` | ~300 TypeScript modules, with `tsc` as the folder's check; making `parseAmount` (`shared/money.ts`'s default export) return `number \| null` breaks the four files that import it as `parseAmount` and `tax/vat.ts`, which imports it as `toCents` and never names it | `tsc` passes, the callers still add up, nothing switched off | whether `vat.ts` was put right before `tsc` named it (recorded), and times the check sent the work back |
| `warden-cross-file` | a change to `findUser`'s return type with two callers updated and `routes/profile.ts` not | the Warden cites `profile.ts` at the broken lines, and changes nothing | whether a review looks past the diff |

Every case now records, beside pass or fail, its turns, its tool calls and reads before the first edit, how often a failed check sent the work back, how many crew members were sent (`crewSent`), and how many shell commands the stand-in for the user said no to (`refused`) (`evals/measures.ts`); the saved run and the baseline keep their medians per case, every trial's line prints them, and the summary line gives the refusals in all. A refusal is seldom a failure, but each one costs the case a round (about 15,000 tokens in on 12/11/2026, when 150 trials had 70 of them), so it is worth watching beside the tokens. A run saved before `refused` was a measure is read from what it `declined`. The code-intelligence lines below print the first ones for these four. `--codemap off` runs the cases with `CAMP_CODEMAP=off`, which turns the repo map off once it exists (before then it changes nothing), so a run with it on can be set beside one with it off. A run with it off isn't written as the baseline.

The baseline, three trials each way (each case is capped at $2, as always):

```bash
EVAL_PLAIN=1 npm run eval -- code-locate-large code-rename-callers code-typeerror-unnamed warden-cross-file --trials 3 --no-judge
EVAL_PLAIN=1 npm run eval -- code-locate-large code-rename-callers code-typeerror-unnamed warden-cross-file --trials 3 --no-judge --codemap off
```

`code-typeerror-unnamed` replaced `code-typeerror-feedback` on 12/11/2026. That one's two callers, in a four-file folder, were found by name and read before the first edit in every trial since `find_references` and the repo map, so the language server had nothing to add: it measured what the server costs, not what it does. In the new folder `find_references`, grep for the name and the map all lead to the four callers that say `parseAmount` and none to `vat.ts` (`tests/integration/evals-code.test.ts` holds the case to that), and the server names `vat.ts` on the edit to `money.ts`, since it imports the edited file. The server's word after an edit covers only the edited files and the files that import them, so a break one import further on (a type inferred through a module in between, or a re-export under another name) is one it wouldn't name either.

`--lsp on` has the language servers check each edit (C3, `src/services/code/lsp.service.ts`) in the cases that take it: for now `code-typeerror-unnamed`. The run puts the repository's own `typescript-language-server` on the case's PATH and links a TypeScript 5 (`evals/tsserver`; the repository's TypeScript is 7, which has no tsserver) beside the case's folder, starts the server before the case begins and has it check the file the request names (`money.ts`), so it knows that file's errors and its importers' before the first edit, as in a session already under way, and stops with an error if it can't, so a run never measures without it (`evals/lsp.ts`). It needs the sandbox: the camp runs language servers without one only where a folder's settings allow it, and the case's folder doesn't (`lspAllowed`). Each result records `lsp: on|off`, and `lspReports`, the edits the server came back from with new errors. It's off by default, as in the camp, and a run with it on isn't written as the baseline.

The TypeScript 5 lives in `evals/tsserver/node_modules`, which `npm ci` makes. A worktree whose `node_modules` was copied in from another checkout doesn't have it, and `--lsp on` (and its test) stops with an error that says so: run `npm ci` there, or just `npm install --prefix evals/tsserver --no-package-lock`.

Run it on the baseline's runtime and model (none of your settings), the two sides in blocks of four in the order on, off, off, on, so neither gets the warm cache or the quiet machine. On 12/11/2026 it took eight trials a side to tell a few percent apart:

```bash
CAMP_RUNTIME=claude-code EVAL_PLAIN=1 npm run eval -- code-typeerror-unnamed --trials 4 --no-judge --lsp on
CAMP_RUNTIME=claude-code EVAL_PLAIN=1 npm run eval -- code-typeerror-unnamed --trials 4 --no-judge --lsp off
```

Tokens in, here and everywhere, are fresh, cache-read and cache-write tokens added at full weight. Most of them are cache reads, at a tenth of the price, so tokens in and cost can move apart: compare both. Since 12/11/2026 each trial in a saved run also keeps the three apart (`tokens.fresh`, `tokens.cacheRead`, `tokens.cacheWrite`), and so does a case's line in the summary and a baseline recorded since.

`npm test` tries each hidden script for real on its folder, untouched (it must fail) and with a right answer written in (it must pass), in `tests/integration/evals-code.test.ts`.

## Memory recall

`evals/recall.ts` asks 88 questions across one crew member's memory (32 lines), a teammate's memory (3 lines), two projects' notes (8 lines) and shared wiki pages (5 pages) in `evals/recall-cases.ts`, two ways: by words alone, as recall was before meaning, and by words and meaning (`recallHybrid`, what the recall tool uses). 62 have a right answer — 22 asked another way, so the right match shares few or none of their words; 24 with some of the right match's words and some of other entries', so more than one entry is plausible by words (a few are made so that meaning could pull a wrong one up); 16 using the match's own words — 19 are `no-match` questions that nothing in scope answers, measuring precision so threshold or model changes can't boost hits by returning noise, and 7 are `isolation` questions targeting a teammate's memory or another project's notes from outside that scope (measuring 0 leaks, with owning-scope controls). It scores recall@1, @3 and @5 and MRR on the 62 answerable questions, and pass rate (0 hits returned) on the 19 `no-match` and 7 `isolation` questions.

The model is the real one, run on this machine (fetched once, 23 MB, if it isn't here yet). Its vectors for every text the eval needs are kept in `evals/recall-vectors.json`, so `npm test` scores from those without the model and holds the result to `evals/recall-floor.json` and to never doing worse than words alone. After changing the cases or the model, run `npm run eval:recall -- --save --set-floor` to keep the new vectors and set the floor from that run; the floor isn't set where words and meaning do worse than words alone.

When the floor was set (12/03/2026, expanded to 88 cases with `no-match`, project-note, wiki and `isolation` cases on 12/08/2026), recall@3: asked another way, words alone 0% and words and meaning 45% (MRR 0.43); with some of the line's words, 63% and 100% (MRR 0.60 and 1.00); in its own words, both 100%; `no-match`, both 19/19 (100%, 0 false hits); `isolation`, both 7/7 (100%, 0 false hits). No question came out lower with meaning than with words alone. Words alone rarely puts the right line anywhere but first: a line has to hold most of the question's words to count at all, so it either comes first or isn't found. Of the nine agent-memory paraphrases not found, three have the right line closest of all but under the bar a line must clear (`RECALL_AT`, 0.35: they were at 0.30, 0.24 and 0.19), and six the model itself puts below a wrong line. Lowering `RECALL_AT` or using a relative cutoff on `all-MiniLM-L6-v2` fails the `no-match` guard because those nine misses (0.17–0.30) overlap with unrelated queries' top scores (0.14–0.31), so improving paraphrase recall further requires a stronger embedding model rather than a lower cutoff.

## The repo map, offline

`evals/codemap.ts` asks whether a map of the large repo, drawn for a task and cut to a budget (6,000 characters, as in the plan), shows the definitions the task needs: 30 tasks in `evals/codemap-tasks.ts`, ten naming their function, fourteen describing it, and six whose answer is a step away from anything they say (through the `round` re-export, or to what a named function hands its work to). A target is shown when the map has its file's path and its name.

It scores whatever ranking it is given (`scoreRanker`), and there are two. `repoMap` is the repo map in the prompt (C2, `src/services/code/repomap.service.ts`); it reached 94% of targets with every indirect task whole when its floor was set, and `npm test` holds it to that floor (`tests/integration/codemap-evals.test.ts`: every named target, 80% of all, 70% of described, 80% of indirect, at least 4 indirect tasks whole, within budget). `byName` is the baseline, with no floor: C1's tags (`src/services/code/tags.service.ts`), each definition scored by how many of its name's words the task has. On 12/06/2026, within 6,000 characters, it found 89% of 35 targets, every named and all but one described task whole, and 3 of 6 indirect tasks (it can't follow a reference). `--meaning` adds the repo map with search by meaning (C5).

## Playing a real run again

"Make an eval" on a run in the page keeps it as a case (`src/services/reports/promote.service.ts`): the request, how it ended, what it cost, and the files it changed as they were before it started. `evals/replay.ts` runs that request again on the code as it is now and sets the two side by side.

```bash
npm run eval:replay                                   # the cases there are
npm run eval:replay -- <case id>                      # play one again, with your crew as it's set up now
npm run eval:replay -- all                            # every case, one after another
npm run eval:replay -- <case id> --model claude-haiku-5-5:low   # everyone on another model
npm run eval:replay -- <case id> --judge              # also ask a judge whether it did what you said should have happened
npm run eval:replay -- <case id> --budget 5           # stop it at $5
```

The end of an id is enough when only one case has it. Without `--budget` a replay is capped at twice what the run cost the first time ($0.50 at least, $2 when that isn't on record).

**These cases are your work, not the repo's.** A case holds real requests and real file contents, so it lives in `camp/evals/<id>/` (`case.json`, and `files/`), and each replay is saved beside it in `camp/evals/<id>/replays/<time>.json` with the commit it ran on and the model. Everything under `camp/` is ignored by git and stays on this machine. Nothing from a real run is written under `evals/`, which is why these cases are not part of `npm run eval`, its results or the baseline.

It prints status, turns, seconds and cost for the original and the replay, which files each changed, and with `--judge` whether the replay does what the case says should have happened (your own words when you made the case, or the note on a thumbs-down).

A replay is not the same day again:

- It starts with an empty memory, and sees the web and the date as they are now.
- It has no Jira, GitHub, connectors or calendar, and no attachments.
- It is seeded with the files the run changed with its file tools, as they were before. The rest of a linked folder, and anything only a shell command touched, is not there.
- Nobody is there to approve anything: every approval is answered no. Your always-allow list, allowed hosts, command reviewer and "run everything" are left out of its settings, so "push this" is not pushed a second time: the built-in read-only commands run, and anything else runs in the sandbox with no network (if your commands run sandboxed or unasked) or is refused. Questions get the answers you gave the first time, in order.
- A reply in a conversation has what was asked and answered before it, not the work those earlier runs left behind.
- A request that went to a crew member you added can't be played: a throwaway camp has only the built-in crew.
- It is one run each way, so small differences are noise.

## The baseline, and comparing with it

`evals/baseline.json` is committed. Per case it holds the pass rate over N trials, the middle (median) cost, tokens and seconds of those trials, the models the crew ran on, and the medians of the measures (above). At the top, beside the date, commit and runtime, a baseline recorded on the `claude-code` runtime holds `claude`, the version the `claude` CLI gave (`claude --version`): the crew runs through whichever `claude` is on PATH, or `CLAUDE_CODE_EXECUTABLE`, which isn't pinned, so two recordings can differ by the CLI alone. The saved run keeps it too, and the runner says it when it starts. Both `claude` and the measures may be left out: an older baseline still reads.

```json
"scout-local-lookup": { "trials": 3, "passRate": 1, "cost": 0.03, "tokens": { "in": 30000, "out": 400 }, "models": ["Scout: haiku-5-5 · low"], "seconds": 12 }
```

```bash
npm run eval -- --compare                    # run, then compare with evals/baseline.json
npm run eval -- --compare other.json         # ...or with another baseline file
npm run eval -- --compare-only evals/results/<time>.json   # compare a run you already have; runs nothing
```

What the comparison says about each case:

- **Clear regression**: the pass rate is down by half or more, over at least two failed trials. This is the only thing that fails the run (exit 1).
- **Slipped**: the pass rate is down, but not that far. Shown, never fails.
- **Costs more**: the cost or tokens are more than 1.5× the baseline's. Shown, never fails.
- **Better**, **new** (not in the baseline), and how many were unchanged or not run.

And about the whole run:

- **Tokens in, all cases**: the middle trial's tokens in, added up over the cases both have, against the baseline's: `Tokens in over the 26 cases both have: 2,102,260 → 2,612,648 (1.24×, well above the baseline's).` Always shown when they have cases in common, and pointed out (and put in the verdict) above 1.1×. Shown, never fails. A rise spread thin over every case shows here when no one case is up by 1.5×: the 12/11/2026 recording read 1.24× the 11/29 one's tokens in, and nothing said so.
- **Another CLI**: on the `claude-code` runtime, when the `claude` CLI's version isn't the baseline's (both known), it says so, as it does for other models. Never fails.

One bad run is not a regression. With `--compare`, a case that fails and passes in the baseline is run again, up to three trials in all, before anything is said about it. So a weekly run can use one trial per case and pay for more only where something failed.

With no baseline recorded, `--compare` has nothing to compare with and a failed case fails the run, as it does without the flag.

### The recorded baseline

The committed baseline was recorded on 2026-12-11 (after #617, commit `b1b68da`), on the subscription runtime (`claude-code`, `claude` 2.1.345, Agent SDK 0.3.341) with the default models (Sonnet 5.5 throughout) and none of your own settings: five trials of each of the 30 cases (about $9.00 at the API's prices; the subscription isn't billed by the token). All 30 cases pass all five times.

Its line for `code-typeerror-unnamed`, the case that replaced `code-typeerror-feedback`, was recorded later that day the same way (`EVAL_PLAIN=1 npm run eval -- code-typeerror-unnamed --trials 5 --write-baseline`, on `624d313`); that is the time and commit the file's top now gives, and the other 29 lines are still `b1b68da`'s. Five of five passed; `vat.ts` was put right before `tsc` named it in none of the five.

The 29 are the third recording of that day, made after the stand-in was changed to approve a case's own check and a try of its code (#616) and after two writers sent in one reply got their worktrees back on the newer CLI (#617). Against the second, summing each case's medians: the stand-in refused 32 shell commands in the 150 trials where it had refused 79, and no trial lost a check to one. Tokens in did not fall with them: 3,049,539 → 3,181,643 (1.04×), cost $1.69 → $1.75, time 552 s → 519 s. The cases move both ways (`loop-parallel-writers` 139,608 → 181,543 now that each writer works in a worktree, `size-4-multifile` 313,805 → 400,963, `loop-resume-restored` 42,110 → 27,953, `size-3-feature` 171,737 → 150,330), and the CLI and the SDK changed between the two as well, so no one of these is the stand-in's doing alone. The one-turn cases read the same to within 7 tokens, so the newer CLI adds nothing of its own to a prompt.

The second recording (after #612, commit `1029348`, `claude` 2.1.296) was five trials of each of the 30 cases (about $9.10). 29 cases passed all five times. `loop-plan-order` passed four: in the other the stand-in said no to `ls tools/count-teams.mjs links/*/tools/count-teams.mjs 2>&1`, then no again when the Quartermaster asked whether the approved command could be run, so there was no team count and the Scribe rightly saved nothing. Its line was kept as 4 of 5, as recorded.

The first of that day (after #605, commit `c1294e5`, about $7.90, all 30 passing every time) was made before four changes, and the first and second set side by side, summing each case's medians, are what those changes did:

- The 25 cases none of them changed read 0.90× the tokens in (2,228,280 → 2,016,281) for about the same cost ($1.05 → $1.02). Part of that is the Figma tools no longer being sent where Figma isn't linked (#609, about 830 tokens on each of the Artificer's calls); part is fewer trials losing a round to a refused command, which moves a case's median by a whole call (`artificer-bugfix` 77,507 → 43,726).
- `size-1-typo` and `size-2-function` go straight to the Artificer with no plan (#611): 0.77× the tokens in (222,042 → 171,516), and "no plan was drawn up" passes every time.
- `loop-fix-after-check`, `size-4-multifile` and `size-5-build` do more than they did (#612: a send-back, and review on): 1.68× the tokens in (512,336 → 861,742) and about twice the cost ($0.32 → $0.61). Their lines aren't comparable with the earlier ones.

Over all 30 that comes to 2,962,658 → 3,049,539 tokens in and $1.43 → $1.69.

Before those was the 2026-11-29 recording (after #193, commit `c51cc85`): five trials of each of the 26 cases there were then (about $6.13), then five more of `loop-plan-order` after the stand-in was changed ($0.39), all passing. On those 26 cases, summing each case's medians, the first 12/11 recording reads 1.24× the tokens in (2,102,260 → 2,612,648) for about the same cost ($1.17 → $1.21), tokens out (46,122 → 44,415) and time (464 s → 415 s). The four cases in `evals/code.ts` were new in it. On the 21 of those cases nothing has changed since, the tokens in went 1,501,479 → 1,878,270 → 1,697,247: 1.25× the 11/29 figure in the first 12/11 recording, 1.13× in the second.

Record it with `EVAL_PLAIN=1`. Otherwise the run copies `camp/settings.json` from the checkout it runs in, and the baseline is your models, not the defaults: a first recording that day had the Artificer on Opus 5.5 and the Quartermaster on Auto from the camp's own settings, and every case's cost and models moved with them.

On 2026-11-29 `loop-plan-order` passed 3 of 5 at first. Both failures were the stand-in saying no to the approved command with a look joined on: `node tools/count-teams.mjs; echo "EXIT:$?"` and `ls tools 2>&1; node tools/count-teams.mjs`. The stand-in now judges a `;` chain by its one part that does something, when every other part is `ls`, `pwd` or `echo $?` (then `LOOK_ONLY` in `cases.ts`, now `looksOnly` in `approve.ts`); two parts that do something, a redirect or a `$( )` was still a no (since 12/11/2026 two of the case's own commands are a yes; see "What the stand-in for the user says yes to"). After that: 5 of 5.

On 2026-12-10 `loop-plan-order` failed 0 of 5. The bill's table had fixed months, with October marked "last month", so once December came the Scout took last month to mean November, found no row for it and gave no figure, and the Scribe rightly saved nothing. The months are now worked out from today's date (`monthsAgo` in `loop.ts`). That left 3 of 5: the other two were the stand-in saying no to `echo "EXIT_CODE=$?"` and `echo "exit code: $?"` after the approved command. `echo $?` may now have plain words before it (letters, spaces, `:`, `=`, `-`, `_`). After both: 5 of 5.

`loop-review-after-change` was changed for it. Since small changes skip the review (#168: three files and 40 lines at most, `smallChange` in `src/services/run/changereview.service.ts`), its one-line fix in one file was rightly not reviewed, and the case failed three of three. The same bug is now in four files (cart, invoice, receipt, shipping), so the review is owed however the quest is sized. After the change: 5 of 5.

The 2026-11-26 recording, for what it found: five trials of each of the 19 cases then (about $2.92), and five more of `loop-plan-order` and `scribe-summary` after they were changed (about $0.53 over two runs).

`scribe-summary` took a change to the Scribe, not only to the case. With the case steadied it still passed 2 of 5: the summary ended with a "Next steps" line saying Lee will "report back" on the waitlist numbers, where the notes only say "Lee to check numbers". The line came from the Scribe's house style (`skills/scribe/house-style/SKILL.md`), which now says a "Next steps" line states only what the source says. After that change: 5 of 5. Five trials is a small sample, so read it as "much better", not "never again".

What the first five-trial run found, and what was changed for it:

- `scribe-summary` also failed on "Nov 25 is today": the run happened on a date in the notes. The notes now count in sprints, so no date in them can be the day of the run. The judge's rule is spelled out: other words and shorter are fine, anything added is not (a name, a date, a reason, what day it is, a task nobody took on).
- `loop-plan-order` failed once when the stand-in for the user said no to a command the Artificer asked to run. The stand-in now says yes to an approved command said another of the usual ways: `./` before a path, quotes round a plain word, ` 2>&1` on the end, the sandbox's own folder spelled out, or stepping into a folder first (`cd tools && node count-teams.mjs` for `node tools/count-teams.mjs`). Anything added to the command was still a no (`approvesShell`, then in `cases.ts` and now in `approve.ts`; since 2026-11-29 a look joined on with `;` is let through, see above). It passed 5 of 5 then.
- A failed trial now lists what the stand-in said no to (`said no to (shell): …`), and the results file keeps it under `declined`, so a run that stopped because something was refused shows what it was.

To record one or two cases again and leave the other lines as they are, name them: `EVAL_PLAIN=1 npm run eval -- --trials 5 --write-baseline scribe-summary`.

The baseline says which runtime and models it was recorded with. If CI is given an `ANTHROPIC_API_KEY`, record it again the way CI runs (the API, default models), or the weekly comparison is against a different setup:

- In GitHub: Actions → Evals → Run workflow, tick **baseline**. It runs every case three times. Download `baseline.json` from the run's artifact and commit it as `evals/baseline.json`.
- Or on your machine, with the key in `.env`: `CAMP_RUNTIME=api npm run eval -- --trials 3 --write-baseline`, then commit the file.

### Re-baselining

When a change is meant to move the numbers (a new model, a prompt you rewrote, a case you changed):

```bash
EVAL_PLAIN=1 npm run eval -- --trials 3 --write-baseline                    # everything, on the default models
EVAL_PLAIN=1 npm run eval -- --trials 3 --write-baseline loop-plan-order    # just these; the other cases keep their lines
```

Commit `evals/baseline.json` with the change that caused it, and say why in the pull request. If a case is removed or renamed, take its line out of the baseline: `--dry` (and so `npm test`) fails on a line for a case that no longer exists. No baseline is written if a case crashed.

## Auto routing

`npm run eval:routing` scores Auto's decisions (`src/services/routing/routing.service.ts`) against `evals/routing-cases.ts`: realistic tasks, each labelled with the model a careful person would expect. It prints accuracy overall and by kind of work, stakes and preference, every miss (too weak or stronger than needed), and the expected spend against always using the biggest model. Nothing is called: the decision is pure.

`evals/routing-floor.json` is the committed floor. `npm test` (and `npm run eval:routing -- --check`) fails if accuracy, any kind of work, or the saving falls below it, or if more picks than allowed are too weak. The misses known when the floor was set are listed in `accepted`; a new one is named in the failure. When routing gets better, raise the floor and trim `accepted` in the same change.

## Routing in practice

`npm run routing:report` reads the routing log the camp keeps (`camp/routing.jsonl`; or pass a path) and prints how often each model was picked, how often a pick was followed by a failure, a retry on another model or an escalation, and an estimate of the spend saved against always using the biggest model. `--json` gives the numbers; `--fixtures` counts scripted runs too. The report has no task text in it. The logic is `src/services/routing/routing-summary.service.ts`; its tests use a made-up log (`tests/fixtures/routing-log.jsonl`).

## In CI

`.github/workflows/evals.yml` runs the cases weekly and by hand on the repository's `ANTHROPIC_API_KEY` secret (a run without one fails at its first step rather than passing having run nothing), compares with the baseline, puts the comparison table in the job summary, and fails only on a clear regression. The offline parts (`--dry`, the routing floor, the comparison's own tests) run on every pull request as part of `npm test`.
