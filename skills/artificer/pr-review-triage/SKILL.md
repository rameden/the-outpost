---
name: pr-review-triage
description: "Use whenever review comments or threads on an open GitHub pull request are involved: pulling them, triaging them, fixing what they ask, replying, resolving threads, or posting new approved inline review comments."
triggers: review comment, review thread, review feedback, resolve thread, address review, post inline comment
created_by: artificer (learning review)
---

# PR review triage

## 1. Sync, don't guess
- `git status -sb` first. If the branch has no upstream, plain `git pull` fails: use `git pull --ff-only origin <branch>`.
- Confirm local HEAD equals the PR's `headRefOid` (`gh pr view --json number,url,title,reviewDecision,headRefOid`). If they differ, say so before reading comments.

## 2. Fetch all four sources (always `--paginate`), save raw JSON to your outputs folder (`<outputs>/pr-<n>/`)
1. Inline review comments: `gh api --paginate repos/<o>/<r>/pulls/<n>/comments`
2. Review bodies: `.../pulls/<n>/reviews`
3. Conversation comments: `repos/<o>/<r>/issues/<n>/comments`
4. Thread state via GraphQL: `pullRequest { reviewThreads(first:100) { nodes { isResolved isOutdated comments(first:20) { nodes { databaseId body path line author { login } } } } } }`

Skip resolved threads and pure noise (deploy tables, "comment @claude review" prompts, review-summary bodies that only repeat inline comments). Keep real review content from bots (Copilot etc.). List every skip in one line.

## 3. Triage each comment
For each: link, author (human/bot), file:line, a one-line paraphrase, category (bug/security/style/test/nit/question), **valid or not and why** (read the code it points at, and the real cause if it's elsewhere), proposed fix (files + what changes), and whether it conflicts with a decision recorded in the wiki or the brief. Never silently "fix" a recorded product decision. Flag it instead.

## 4. Fixing
- Smallest change in the file's style. Fix in priority order (security, then bugs, then contract, then nits). Note PR size limits if the repo has one.
- One spec per fix. Prove it: break the fix on purpose, see only that spec fail, restore the file and `cmp` it.
- If a suggested approach turns out wrong for the code (different ownership rules, unsupported option), stop on that comment and report why.
- Compare lint per rule against HEAD (`git show HEAD:<path> | npx eslint -f json --stdin --stdin-filename <path>`), never with a repo-wide `--fix` script.

## 5. Posting new inline review comments (text already approved)
1. Get the current head: `gh pr view <n> -R <o>/<r> --json headRefOid,state`. Anchor to this SHA, never the SHA the review was drafted at. The head moves between drafting and posting.
2. Read each file at that SHA: `gh api "repos/<o>/<r>/contents/<path>?ref=<sha>" -H "Accept: application/vnd.github.raw" | cat -n`. Percent-encode `(` and `)` in the path.
   - Line numbers only map straight onto the file when its `status` in `pulls/<n>/files` is `added`. Otherwise confirm that the line falls inside a diff hunk, or the API rejects it.
   - Check that the anchor line still holds the code the comment is about. If the line moved, use the new line.
3. Re-check each claim in the comment against the new head: grep the diff for the callers and functions it names. If the code now does what the comment asks for, don't post that comment, and report why. A claim about code outside the PR (a backend in another linked repo) gets checked there, and the report says it was checked locally, not against what's deployed.
4. Look for duplicates: fetch `pulls/<n>/comments` and grep for the same path and topic. Keep the comment count from this fetch.
5. Write each body to a file, then build the request with jq so quoting and backticks survive. Post it with `--input`:
   `jq -n --rawfile b body.md --arg c <sha> '{body:($b|rtrimstr("\n")), commit_id:$c, path:"<full repo path>", line:<n>, side:"RIGHT"}' > req.json && gh api -X POST repos/<o>/<r>/pulls/<n>/comments --input req.json > res.json`
6. If a post command fails partway, fetch the comment count again before retrying. Retry only the comments that didn't land, so nothing is posted twice.
7. Verify: compare `jq -r .body res.json` with the approved file using `cmp`. Report the path, line, the exact anchored line quoted, and `html_url`.
- The camp shell is `/bin/sh`: no `<(...)` process substitution. Pipe into `cmp -` instead.

## 6. Never
- Commit, push, reply on or resolve PR threads unless the request says to.
- Post review text the user hasn't approved word for word.
- Approve or request changes when you were only asked to comment.

## Pitfalls
- Under @swc/jest, `jest.spyOn(crypto, ...)` doesn't reach the module under test. Use a pass-through `jest.mock("crypto", ...)` factory.
- Mongoose indexes added in a schema only exist if autoIndex is on. Check, and warn that a failed unique-index build (because duplicates already exist) is silent.
