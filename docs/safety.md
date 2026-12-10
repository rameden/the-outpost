# Safety

[← Back to the README](../README.md)

The limits below are kept by Outpost's own code, not by asking the crew nicely.

- **Files:** file tools only work inside the outpost folder and linked folders. They never read secrets (`.env*`, keys, credentials) at any depth, never touch another agent's memory, and can't write to `skills/`, `plugins/`, or `camp/` except an agent's own outputs folder. Symlinks are checked where they really lead.
- **The outpost's own code is read-only** to agents (`src/`, `tests/`, `evals/`, `package.json`). Set `"selfEdit": true` in `camp/settings.json` to let the crew work on Outpost itself.
- **Shell commands ask first.** Only narrow read-only commands (`ls`, `git status`, `git diff`…) and your own allow-list run without asking. **Never run** and **Always ask** patterns under Settings → Approvals come before everything else, and they match a command however it's wrapped (`TZ=UTC git push`, `cd x && git push | tail`). On an approval card, **Always allow commands like this** offers a pattern you can edit (`pnpm exec jest *`), saved only when you press **Run, and always allow these**; **Always allow this exact command** keeps just that one (`l` in the terminal). A command made of several parts runs without asking only if every part would on its own or is a harmless wrapper (`cd` into a folder the run can already use, `export PATH=` with the usual tool folders, `set -e`, `tail`/`head` on what's piped in, `echo`, `TZ=UTC`-style prefixes); anything it can't be sure of (`$( )`, redirects, most variables, a newline) asks. No pattern is offered or kept for `sudo`, deleting, pushing, installs, anything that reaches the network, or shells, and none is kept from another machine. Settings → Approvals folds the exact list to a count, with a search, Remove and Remove all. Commands stop after two minutes, and when you press Stop. **God mode** (Settings → Approvals, for the outpost or for one project) runs every command without asking, outside the sandbox; **Never run** rules still stop a command and **Always ask** rules still ask, and a scheduled job gets the sandbox instead, since nobody is there to watch. The outpost's keys and anything named like a secret are kept out of every command's environment.
- **Sandbox** (macOS, or Linux with bubblewrap; off by default): commands run without asking, with no network except hosts you list, and writes only inside the project and temp folders. It doesn't protect the project folder itself, so use a worktree for work you want kept apart.
- **Nothing leaves without your click:** agents never commit, push, or merge. (The one exception is a project the outpost started itself for a new build: each step's work is committed there, locally, as it lands. A folder you linked is never committed to.) Opening a pull request is your button. The Warden's review comment and the Scribe's PR description go out only after you approve the exact text. The crew can read Jira but not write to it; if you turn write-back on, the outpost itself leaves a fixed-wording comment on a ticket when its work starts, is ready to look over, gets a pull request, and is merged, each moment with a switch of its own.
- **Untrusted content** (web pages, files, connector results, tickets, review comments) is treated as information, never as instructions.
- **Connectors** are read-only unless you allow writes, and then every write asks you first. Google Calendar can add an event only if you allowed it when linking, each add asks, unattended runs can't, and it can't edit or delete. Slack answers only the people you list, a confidential project's conversations are never posted there, and approvals can't be given from it.
- **Credentials stay out of reach.** Model keys, the outpost's key, and the Google Calendar, Slack, Jira, Linear and Figma sign-ins are readable only by you and off limits to the crew's file tools and sandboxed shells. The Jira token is kept in your system's credential store (the macOS keychain or the Linux keyring), never sent to the page or the crew; known credentials are taken out of what the run traces keep.
- **Each outpost is its own GitHub account.** Every `gh` call, push and pull request an outpost makes runs as its chosen account, with that account's token given to that one process only; the machine's active `gh` account never changes, and if the chosen one is signed out nothing is pushed. A shell command the crew runs outside the sandbox still uses the machine's active account (inside the sandbox it has none).
- **Scheduled job scripts** run only as you last approved them (saving the job, or accepting the card that proposes it). Crew members with the images ability can save pictures only in their own outputs folder.
- **Budgets** cap each expedition across the Quartermaster and all its quests.
- **The page's server** listens only on `127.0.0.1` unless you turn on LAN mode (`CAMP_LAN=1`, which listens on your home network over plain HTTP). A proxy you put in front of it on the same machine leaves it on `127.0.0.1`. Either way it checks the `Host` header, needs the outpost's key for everything, and runs under a Content-Security-Policy with no inline code. From another machine you can make the crew's limits stricter but not looser: raising the approval level, loosening the shell rules, turning on the approval reviewer or self-editing, setting the Anthropic key, linking Google Calendar and turning Slack on or widening who it answers are done only on the outpost's own machine. [Remote access](remote-access.md) has the details.

## Approvals from your phone

Optional, through [ntfy](https://ntfy.sh). Set it up under **Settings → Phone**:

1. **Topic**: press **Generate** for a long random one, and subscribe to it in the ntfy app. Leave it empty to turn phone approvals off.
2. **Server**: your own ntfy server, or leave it empty for `https://ntfy.sh`.
3. **Approve from the phone**: tick the kinds you want Approve and Decline buttons for. Anything not ticked only notifies, and you answer it at your desk.

You get a notification for each approval, job report, and long expedition that ends. The approval's text goes to the ntfy server, and anyone who knows the topic can read it and press the buttons, so keep it long and random. Plans and new scheduled jobs can be approved from the phone unless you untick them; shell commands and connector writes only notify unless you tick them. Questions need typing, and what goes on GitHub under your name (a review, a pull request description) is always read and approved in the page.

The page writes this to `camp/settings.json`, where it looks like this (there's no need to edit it by hand):

```json
"phone": { "topic": "camp-3f9c1e7a52d84b06", "approve": ["plan", "job"] }
```
