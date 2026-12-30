<h1><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/outpost-lockup-on-dark.svg"><img src="docs/brand/outpost-lockup-on-light.svg" alt="Outpost" height="64"></picture></h1>

**Outpost** is a small, hackable multi-agent harness built on Claude: a place on your own machine where a crew gets your work done. You ask for something, a **Quartermaster** plans it, gets your OK on anything past a single step, then sends specialists out to do the parts, several at once when the work allows, and reviews what they bring back before you see it. Each crew member has a fixed role, its own memory and workspace, and clear limits on what it does.

It runs on your Claude subscription (through Claude Code) or an Anthropic API key, and you watch and steer it from a desktop app or a page in your browser. Other providers' models can join too: add an OpenAI, DeepSeek, Gemini, Groq or OpenRouter key and they show up beside Claude's in every picker.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/shots/plan-dark.webp">
  <img src="docs/shots/plan-light.webp" alt="An outpost's page in the browser. You asked for research and a write-up; the Quartermaster answers with a three-step plan for the Scout, the Scribe and the Warden, with buttons to approve and start, approve and start later, or request changes." width="880">
</picture>

*A demo outpost with made-up content: the plan waits for your OK before anything starts.*

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/films/stars-to-mark-dark.gif">
    <img src="docs/films/stars-to-mark-light.gif" alt="A looping animation: a sky of stars winds in round a gold dot and gathers into the Outpost mark, then the mark bursts and the stars scatter back to where they began." width="560">
  </picture>
</p>

**For the full tour**, see [outpostmae.app/about](https://outpostmae.app/about), or choose **About** from the ··· (More) menu in the page's header. It's [`docs/index.html`](docs/index.html). The landing page at [outpostmae.app](https://outpostmae.app) is [`docs/landing.html`](docs/landing.html), **Promo** in the same menu, and the eight short films are at [outpostmae.app/films](https://outpostmae.app/films) ([`docs/films.html`](docs/films.html)). All three are built from `docs/site/` by `npm run site:build`.

## Words you'll meet

**Outpost** (capital O) is the app. An **outpost** is one place it runs: a folder with its own crew, memory, settings, key and port, so one for work and one for home know nothing of each other. This checkout is the first outpost: the star chart lists it as Tosche Station until you give it a name of your own under Settings → General → Outpost name. The **crew** is the set of agents in an outpost: the Quartermaster, who plans and reviews, and the specialists it sends out (Scout, Scribe, Artificer, Warden, Wizard and Surveyor, to begin with). A **theme pack** renames the crew and the outpost's own words without changing what anything does: the default pack, Guild, calls a run an *expedition*, a step a *quest* and the page *mission control*, and Starship, Newsroom, Studio, Lab and Pirate each have their own, as do the holiday packs Winter, Halloween and New Year, and Spring, Autumn and Retro Arcade.

## Install and first run

You need Node 22.22.2 or later on 22, or 24.15 or later, with **npm**, and either a Claude subscription (Pro or Max) or an Anthropic API key. On a subscription the crew runs through [Claude Code](https://claude.com/claude-code), so that has to be installed too.

```bash
git clone https://github.com/rameden/the-outpost.git && cd the-outpost
npm install -g @anthropic-ai/claude-code   # once, if `claude` isn't already on your PATH (skip it if you'll use an API key)
npm install
claude auth login   # once: the crew runs through Claude Code on your subscription
npm start           # the star chart: pick an outpost (there's one to begin with) and launch it; you land in its page, signed in
```

On your subscription, usage counts against your plan's limits, and the costs an outpost shows are estimates at API prices. Outpost runs on macOS and Linux. To use an API key instead, or to run on Linux, see [Configuration](docs/configuration.md).

### As an app on your Mac

```bash
npm run app:install   # once: makes Outpost.app and puts it in /Applications
```

From then on you open Outpost from Applications, Spotlight or the Dock, with no terminal: the star chart comes up in a window, and each outpost you launch gets a window of its own. The app is a launcher for this checkout, not a separate download, so it needs the checkout left where it is (run the command again if you move it) and Node on your login shell's PATH. If the checkout is under Documents, Desktop or Downloads, macOS asks whether Outpost may read that folder the first time it opens: allow it. `npm start` still opens the same star chart in your browser, and [Outposts](docs/outposts.md#the-desktop-app) has the rest.

To stay up to date, press **Updates** on the star chart: it shows what's been merged since your copy, moves your checkout's `main` forward to it, and restarts the app on the new code.

Other ways in:

```bash
npm run app                   # the desktop app without installing it: the same windows, started from a terminal (macOS or Linux)
npm run cli                   # an outpost in your terminal
npm run headless -- "…"       # one request, nobody at the keyboard
npm run outpost -- new Work   # a second outpost, apart from the first
```

## Your first ten minutes

1. **Launch your first outpost.** `npm start` opens the star chart in your browser, and the desktop app opens on it. Pick the one outpost there and press **Launch**: its page opens on **Today**.
2. **Ask for something that splits into parts.** In the message box, try: *"@quartermaster Scout how other agent harnesses handle memory, then have the Scribe write it up as a short doc."*
3. **Read the plan.** The Quartermaster answers with numbered steps and who does each. Nothing starts until you choose **Approve and start**, **Approve, start later** or **Request changes**.
4. **Watch it run.** Each crew member's work shows in the conversation as it happens. A shell command, or anything that would leave your machine, stops and asks you first.
5. **Read the report.** The Quartermaster sums up what was done and where the files are. [`examples/agent-harness-memory.md`](examples/agent-harness-memory.md) is what that request produced on one run.
6. **Point it at your own work.** Open **Projects** in the sidebar, make a project and add a folder to it. The crew can now read that folder, and conversations filed under the project work there. Ask for something new built from nothing and the Quartermaster can start a project of its own for it, a git repository in a folder beside the outposts.
7. **Set a limit.** Settings → Limits & budget has a budget per expedition, which covers the Quartermaster and everyone it sends out.
8. **Look around.** ⌘K (Ctrl+K) opens the command palette (so does ⌘P; start with / for every command, and `?` shows the keyboard shortcuts), and the header's Views menu has Orbit, a full-screen view of the crew at work. Every page and conversation has its own address, so Back, Forward and a reload stay put.

## If something goes wrong

- **"Claude Code isn't installed."** Run `npm install -g @anthropic-ai/claude-code`, or set `CLAUDE_CODE_EXECUTABLE` to where your `claude` is.
- **It asks you to sign in to Claude.** Run `claude auth login` in a terminal, sign in with your Pro or Max account, and try again.
- **The port is taken.** The star chart uses 4700: start it with `HUB_PORT=4701 npm start` to move it. The first outpost uses 4747 unless its `camp/outpost.json` names another port (`CAMP_PORT` moves it when you start it by itself with `npm run ui`).
- **"This browser isn't signed in."** Sign-in links work once. Open the link the outpost printed in its terminal when it started, or press Enter in that terminal for a new one. Launching from the star chart signs you in for you. An outpost started under launchd prints only its plain address, never a link: run `npm run outpost -- link <name>` for one.
- **Nothing starts, and the header says paused.** Someone ran `/pause` (or flipped the switch in Settings → Automatic work). `/resume`, or the same switch, lets jobs, triggers and queued work start again.
- **`npm install` or `npm start` fails on an old Node.** Check `node --version`: it needs 22.22.2 or later on 22, or 24.15 or later (23 and 25 won't do).
- **The app says its checkout isn't where it was, or hasn't been built.** It runs Outpost from the folder it was made in. Run `npm run app:install` in the checkout (in its new place, if you moved it) and open the app again.
- **The app says it isn't allowed to read its checkout.** macOS asks before an app reads Documents, Desktop or Downloads. Turn Outpost on under System Settings → Privacy & Security → Files and Folders, or keep the checkout somewhere else.
- **The app opens and nothing comes up.** View → Show Log opens `outpost.log`, where the star chart's output is kept when the app wasn't started from a terminal.
- **Updates says it can't update.** It only moves `main` forward: a checkout on another branch, or one whose `main` has commits of its own, is left alone, and the panel says which. A copy from the .zip has no repository to fetch from, so clone it with git instead.
- **You can't open it from your phone or another machine.** That's the default: an outpost listens only on the machine it runs on. [Remote access](docs/remote-access.md) has the ways to open it.
- **Something behaves differently on Linux.** [Configuration](docs/configuration.md#linux) lists what's different there.

## Read more

| | |
|---|---|
| [How Outpost works](docs/how-it-works.md) | The crew and what each one does, what the page shows, the browser and its bug reports, Slack threads, the Walkthrough, and the parts underneath: runtimes, model selection, long runs, side questions, background processes, plans and worktrees, memory and rules, the code map, language servers and hooks, projects, scheduled jobs, connectors and MCP servers, what it does unasked |
| [Commands](docs/commands.md) | The one list of /commands for the terminal, the page and Slack, the ⌘K palette, and headless runs for scripts and CI |
| [Safety](docs/safety.md) | What the crew can and can't touch, what asks first, and approvals from your phone |
| [Configuration](docs/configuration.md) | Subscription or API key, other providers, Linux, the files in `camp/`, and every environment variable ([`.env.example`](.env.example)) |
| [Outposts](docs/outposts.md) | The star chart, its updates and release notes, the desktop app, and making, starting, renaming and describing outposts |
| [Remote access](docs/remote-access.md) | Reaching an outpost from your other machines at home, or from anywhere through the desktop app's SSH tunnel (over Tailscale when you're away) |
| [Development](docs/development.md) | Working on Outpost itself: where the code lives, the tests, the evals, the extension |
| [GitHub Action](docs/github-action.md) | An example workflow for headless runs |

[The landing page runbook](docs/landing-page.md) is the author's own operations note for the public site. Outpost is under the [ISC licence](LICENSE).
