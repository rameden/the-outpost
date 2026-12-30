# Commands

[← Back to the README](../README.md)

One list of /commands (`src/shared/commands.ts`) drives the terminal, the page's / menu and ⌘K palette, and Slack, so `/help` in each shows what works there, in the theme pack's words.

## In the terminal

In `npm run cli`, type a request for the Quartermaster, or:

| Command | What it does |
|---|---|
| `@scout <task>` | Talk to one crew member directly (aliases work: `@writer`, `@dev`, `@research`) |
| `@path/to/file` | Attach a project file or folder anywhere in a message |
| `/link <path> [--edit]` · `/links` · `/unlink <name>` | Link a folder on your disk as `links/<name>/`, list links, remove one |
| `/reply <message>` | Follow up on the last expedition or chat |
| `/project [name \| off]` | List your projects, or work in one |
| `/worktree [<link> new [branch] \| <link> <path or branch> \| <link> off]` | Work in a new or existing worktree of a linked repo |
| `/good [note]` · `/bad [note]` | Rate the last answer |
| `/diff` · `/undo` | What the last expedition changed; put those files back |
| `/review` | Approve or reject skills the Quartermaster proposed |
| `/walkthrough [folder]` | Explain the branch the last conversation's work is on, before it's pushed, as stops: what the change is for, what to watch for and a line to say. Built once for a commit by a model that is sent the branch's changes, then kept ([The Walkthrough](how-it-works.md#the-walkthrough)) |
| `/goal [rounds] <goal>` | Work towards a goal: after each run a small model judges whether it's met, and the crew carries on until it is (10 rounds unless you say) |
| `/pause [why]` · `/resume` | Pause everything: no job, trigger, queued or new request starts (what's running finishes) until `/resume` |
| `/log` · `/jobs` · `/wiki` · `/memory <name>` | Recent quests; scheduled jobs; the wiki index; what a crew member remembers |
| `/badges` | The crew's badges: what each has earned from finished work, and how many quests they've finished in a row |
| `/week [last]` | The weekly review: the last seven days of runs counted up with no model used (cost, ratings, what you stopped or corrected, errors, runs worth making into evals); `last` for last week, Monday to Sunday |
| `/prstudy [weekly \| off]` | Have the Scout read the review comments on the project's merged pull requests and propose the feedback that keeps coming back as notes, for you to approve; `weekly` runs it again every Monday, `off` stops that |
| `/adhd [on \| off]` | Switch ADHD-style replies on or off: next step first, numbered steps, where things stand, no filler |
| `/model [name model [effort] \| name auto[:economy\|balanced\|quality] \| name reset]` · `/turns <name> <n \| reset>` | A crew member's model (or Auto), or how many turns one run may take |
| `/runtime [claude-code \| api]` · `/budget [dollars \| off]` | What runs the crew; a spending cap per expedition |
| `/help` · `/exit` | Every command; close the terminal |
| Ctrl+C | Stop the running expedition; press again to quit |

## In the page

⌘K (Ctrl+K) opens the command palette: pages, conversations, settings and commands in one search. With text selected in the message box, ⌘K makes it a link instead; ⌘P (Ctrl+P) is always the palette, and `?` shows the keyboard shortcuts. A message starting with `/` is a command for the page, and the / menu lists them as you type:

- Getting about: `/today`, `/find [name]`, `/settings [section]` (`/settings models` opens that section), `/tickets`, `/ticket`, `/orbit [demo]`, `/trail`, `/constellation`, `/standup` ([the daily standup](how-it-works.md#standup)), `/slack` (read Slack as you: [Slack threads](how-it-works.md#slack-threads)).
- The panes: `/files`, `/terminal`, `/history` (the workspace), `/notes`, `/note [text]`, `/browser` (opens or closes [the in-app browser](how-it-works.md#the-browser), or brings its window forward; View → Browser in the desktop app does the same), `/focus` (close them all but the browser; again brings them back), `/layout`.
- The work: `/new`, `/next` (the next decision waiting on you), `/goal [rounds] <goal> | clear | resume`, `/pause [why]` · `/resume`, `/good [note]` · `/bad [note]`, `/memory [name]`, `/week [last]`, `/btw <question>` (ask about this conversation on the side, without touching the work), `/parallel @name[:model] @name… <what to review>` ([second opinions](how-it-works.md#second-opinions)), `/walkthrough [folder]` (explain the branch this conversation's work is on before it's pushed: [The Walkthrough](how-it-works.md#the-walkthrough)), `/prstudy [weekly | off]`.
- How it's set: `/adhd [on | off]`, `/velocity [on | off]` ([voice mode](how-it-works.md#velocity)).
- A connector's prompts, as `/<server>:<prompt>`.
- Skills: every skill is a command by its folder's name (`/pr-review the retry PR`), or `/<owner>:<name>` when that clashes, in the page, the palette and the terminal.
- `/shortcuts` and `/help` (the palette, on every command).

[How Outpost works](how-it-works.md#the-page) says what each view shows.

## In Slack

With Slack connected (Settings → Connectors), a direct message or a mention from someone you listed starts a conversation, and the answer comes back in its thread. `/help`, `/reply`, `/good`, `/bad`, `/diff`, `/log`, `/jobs` and `/badges` work there too, typed with `!` in place of `/` (`!help`) where Slack keeps `/` for its own. Approvals aren't given from Slack: a run that stops for one says so in the thread.

That is the Slack connector, a bot that answers the people you list. `/slack` in the page is something else: it reads Slack as you, through Slack's own MCP server and your sign-in ([Slack threads](how-it-works.md#slack-threads)).

## Headless runs

For scripts, CI, and GitHub Actions ([an example workflow](github-action.md)):

```bash
npm run headless -- --json --approve-plan --worktree web "Fix the flaky date test in links/web"
echo "Tidy the README" | npm run headless -- --agent scribe -
```

- `--approve-plan` approves the plan; nothing else is approved for you. Shell commands run only if your allow-list or the sandbox lets them, and each decline is listed. The folder's checks and hooks run in the sandbox, or not at all where there is none.
- `--json` prints one object at the end (`id`, `status`, `text`, `costUsd`, `changed`, `worktrees`, `declined`; a model whose price isn't known counts as $0 in `costUsd`); progress goes to stderr.
- `--project <id>`, `--worktree <link>` and `--agent <name>` work as they do in the page.
- Exit codes: 0 finished, 1 failed or refused, 2 stopped short (budget, turn limit, cut off, Ctrl+C), 130 ended at once by a second Ctrl+C.
