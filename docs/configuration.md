# Configuration

[← Back to the README](../README.md)

Most of this is set from the page, under **Settings**. This is what sits underneath.

## Subscription or API key

On your subscription the crew runs through Claude Code: usage counts against your plan's limits, and costs shown in the outpost are estimates at API prices. Your own Claude Code settings, hooks, skills, `CLAUDE.md` and MCP servers aren't loaded for the crew, and a run isn't saved among your Claude Code sessions. If one conversation with Claude Code is doing the job, you don't need Outpost: it earns its place when the work splits into parts.

**On the API instead:** connect Anthropic in Settings → Models, then select the API runtime in Settings → General (or `/runtime api` in the terminal). Keys are verified before saving, kept in the owner-only `camp/providers.json`, and never returned to the page. A saved key takes precedence over `ANTHROPIC_API_KEY` in `.env`; disconnecting it falls back to the environment key. An existing environment key can be imported directly in Settings → Models without displaying it. API billing and limits are separate from your Claude subscription.

**Other providers.** OpenAI, DeepSeek, Gemini, Groq and OpenRouter connect the same way in Settings → Models (or by their environment keys, below), and their models show up beside Claude's in every picker as `openai:<model>` and so on, all in one searchable list grouped by provider. A project marked confidential (web access careful or off) is never sent to another provider unless you approve that provider for confidential projects in its key's panel. While any project is confidential, the notes kept across projects (a crew member's memory, the note about you, the wiki) aren't sent to a provider you haven't approved either, or to a runner's CLI: a crew member on one works from the project's own notes and your rules, and its run says so. The same goes for what a run that had those notes has written down: a crew member's own session records, the long tool output set aside in `camp/spill` (a run on such a provider reads only what it set aside itself), and the transcript of its work, which isn't summarised by, shown to `/btw` on, or carried on by a provider you haven't approved (a crew member pinned to one says so, and Auto keeps the work where the notes may go). Deleting a confidential project doesn't end this: those notes keep what was learned in it, so they stay held from a provider you haven't approved. OpenAI's is an API key from platform.openai.com, billed by OpenAI by the token, apart from any ChatGPT plan; its costs are counted at OpenAI's listed prices. The same OpenAI key draws pictures for crew members you give the **images** ability, billed per picture. With another provider connected, **Review with a different provider** (Settings → Limits & budget, off by default) can move the Warden's review of a change to that provider's model, which tends to catch what the author's model missed; only providers you approve there, one by one, are used, since each is sent the change and the files the Warden reads and bills for the review.

## Linux

Outpost runs on macOS and Linux. Windows isn't supported.

**On Linux** it has run on Ubuntu 26.04 as an always-on host. Two things to know: the sandbox uses bubblewrap (install your distribution's `bubblewrap` package; Ubuntu's own AppArmor profile for it lets it run as it is), and the terminal pane needs `node-pty`, which ships ready-built for macOS only, so on Linux it has to be compiled: `npm run pty:build`, with a C++ toolchain and Python installed (`build-essential python3`), and again after `npm ci` or a new Node. `npm rebuild node-pty` does nothing here: `package.json`'s `allowScripts` turns node-pty's build script off, and npm skips a script turned off that way without a word. Everything but the terminal pane works without it.

**The desktop app** in your Applications folder (`npm run app:install`) is macOS only. On Linux, `npm run app` opens the same windows from a terminal; see [Outposts](outposts.md#the-desktop-app).

**Keeping Outpost running** on a machine of its own (`scripts/keep/keep.sh`) runs the star chart as a systemd user service on Linux, where macOS uses launchd, and the chart keeps the outposts running; see [Remote access](remote-access.md#on-a-machine-of-its-own) for the steps that differ.

## Files

Everything in `camp/` is local to you and gitignored. The main files:

| File | Holds |
|---|---|
| `camp/outpost.json` | The outpost's name, port and what it's for (`description`, set in Settings → General) |
| `camp/settings.json` | Models, budget, runtime, how much runs at once, shell rules, `selfEdit`, `phone`, terminal quick actions, `autoExclude` (models Auto never picks), `compactAt` (the share of a model's context at which a long run is compacted: 0.7 unless set, `0` for never), `githubLogin` (the GitHub account this outpost works as, the crew's own shell commands outside the sandbox included; `gh`'s active account unless set) |
| `camp/mcp.json` | MCP connectors, local or remote (copy `mcp.example.json`), and which agents may use each. A header's secret is put in the secret store with `npm run mcp:secret -- <name>` |
| `camp/mcp-auth.json` · `camp/mcp-pins.json` | What a signed-in MCP server granted and when it runs out (the tokens themselves are in the secret store); a hash of each MCP tool as you accepted it. Both off limits to the crew |
| `camp/page-writes.jsonl` | Each reply the page posted to Slack as you, or saved there as a draft ([Slack threads](how-it-works.md#slack-threads)): when, and what Slack answered, not the words sent. Off limits to the crew |
| `camp/links.json` | Linked folders, their access, their check commands and hooks, whether their language servers are on, and which hook files you trusted |
| `camp/rules.json` · `camp/rule-evidence.jsonl` · `camp/rule-health.jsonl` · `camp/reports/rules/` | The rules in force; what the rule engine learns from (corrections, ratings with a note, notes kept); how each rule fared in the runs it was given to; the weekly Rules report |
| `camp/listen.json` | Who hears you when you dictate (`{ provider, engine, model }`: the provider, `gemini` unless set, `elevenlabs` or `openai`; `engine: "machine"` for the model on this machine, and which one, `moonshine-base` unless set). No audio is ever kept |
| `camp/sides.jsonl` · `camp/queue.json` | Side questions (`/btw`) and their answers; requests waiting their turn and the runs that were going, so a restart loses neither |
| `camp/cache/code/` | What each file in a linked folder defines and uses, for the code map and the `symbols` tools. A cache: delete it at any time |
| `camp/conversations.json` · `camp/projects/<id>/` | Projects and conversation filing; each project's survey, notes and chronicle |
| `camp/agents/<id>/` | Each agent's memory, sessions, and outputs |
| `camp/wiki/` · `camp/inbox.md` · `camp/quest-log.jsonl` | Shared knowledge; job reports (the newest 500 or so, older ones in `camp/archive/inbox/`); run history, kept whole |
| `camp/feed.jsonl` | The saved feed, reloaded on restart |
| `camp/runs/` · `camp/spill/` · `camp/ops/` | A run's messages as it goes, so one that broke off can be picked up (removed when it finishes, or after 7 days); tool output too long for a prompt (7 days); the journal of side effects, so a resumed run never repeats one |
| `camp/walkthroughs/` | Each walkthrough that was built, one file for a branch's commit, with the change's edits in it ([The Walkthrough](how-it-works.md#the-walkthrough)). Off limits to the crew; deleted once its branch, folder or link is gone |
| `camp/index.db` | The search index for recall and the conversation search. Built from the other files, so it can be deleted at any time |
| `camp/jobs.json` · `camp/job-scripts.json` · `camp/PAUSE` | Scheduled jobs; each job's script as you last approved it; present while everything is paused (`/pause`) |
| `camp/skill-usage.json` · `camp/review-log.jsonl` · `camp/skill-backups/` | How often each skill is used (for the curator); what each learning review cost and proposed (the newest 2,000 or so, with one line for what the older ones cost and the lines themselves in `camp/archive/review-log/`); a copy of the skills before each curator pass (the last 5) |
| `camp/briefs/` · `camp/pulls.json` · `camp/releases.json` | Each day's brief; your pull requests in linked repositories, as last read; the release notes the star chart shows |
| `camp/notes.json` | Your own notes (the Notes panel): off limits to the crew unless you put one in a message |
| `camp/tickets.json` · `camp/packs.json` · `camp/night/` | The outpost's own tickets; theme packs you made; what each night shift left, when the nightly restart last came round, and what the last catch-up of the linked folders came to |
| `camp/providers.json` · `camp/.token` | Credentials and the outpost's key: readable only by you, off limits to the crew |
| `camp/gcal.json` · `camp/slack.json` · `camp/gateway.json` · `camp/gateway-runs.json` | Your Google Calendar sign-in; your Slack app's tokens; which Slack thread is which conversation; the threads still owed an answer, kept so a restart doesn't lose them. All four readable only by you and off limits to the crew |
| `camp/linear.json` · `camp/figma.json` | Whose Linear and Figma are linked; their keys are kept like Jira's token |
| `camp/bugreports/` · `camp/vectors.bin` | Bug reports recorded in the browser or sent in; the vectors memory is found by meaning with, rebuilt from the memory files when missing |
| `camp/jira.json` | Whose Jira is linked. The API token itself is in your system's credential store (the macOS keychain or the Linux keyring), or in `camp/.env.secrets.json` where there is none. `OUTPOST_SECRETS=file` forces the file |
| `camp/traces/` · `camp/blobs/` | What each run was sent and what came back, turn by turn; system prompts and tool definitions stored once by hash. `OUTPOST_TRACE=off` turns it off |
| `camp/archive/` | What the records let go of (older feed, transcripts, long tool output, checkpoints), gzipped. It only grows: delete what you don't want by hand |
| `camp/errors.jsonl` · `camp/signals.jsonl` | Errors from the server, runs and the page; what you stopped, steered, corrected or undid |
| `camp/reviews/` · `camp/evals/` | The weekly review (`/week`); eval cases made from real runs |

## Environment

Put these in `.env` in the folder an outpost runs in (this checkout for the first outpost), or in the shell that starts it. The star chart and `npm run outpost` don't read `.env` (the chart reads only its LAN settings from it), so `HUB_PORT` and `OUTPOSTS_DIR` go in the shell. [`.env.example`](../.env.example) has the ones most people touch. None is required on a Claude subscription.

Every `CAMP_` variable also answers to an `OUTPOST_` name: `OUTPOST_PORT` is `CAMP_PORT`, `OUTPOST_LAN` is `CAMP_LAN`, and so on. Use either; if both are set, the `CAMP_` one wins.

| Variable | What it does |
|---|---|
| `ANTHROPIC_API_KEY` | An Anthropic API key for the API runtime. A key saved in Settings → Models is used first. |
| `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY` | Another provider's key, so its models show up in the pickers without saving a key in Settings → Models. Here the environment key is used first. OpenAI's is an API key from platform.openai.com, billed by OpenAI by the token, apart from any ChatGPT plan. |
| `CAMP_RUNTIME` | Pins the runtime: `claude-code` (your subscription) or `api`. |
| `CAMP_PORT` | The port for an outpost you start by itself (`npm run ui`, `npm run ui:serve`). Started from the star chart or `npm run outpost`, it uses the port in its `camp/outpost.json` (4747 for the first outpost when there's no file). |
| `CAMP_UI_PORT` | The live-reload page's port under `npm run ui`. |
| `HUB_PORT` | The star chart's port (`npm start`), 4700 unless you set another between 1024 and 65535. |
| `HUB_LAN` | `=1` or `=0` turns the star chart's LAN mode on or off whatever `CAMP_LAN` says. Without it the chart follows `CAMP_LAN`, `CAMP_HOST` and `CAMP_NAMES` from the shell or this checkout's `.env`. |
| `OUTPOST_SUPERVISED` | `1` when a job (launchd, systemd) keeps the star chart running and starts it again when it stops. The chart then restarts itself when asked (its Updates panel, `npm start -- --restart`), and keeps a note of the outposts it has going (`camp/.chart-again.json`), so it starts them again whenever it starts. One that fails to start stays on the note, and is tried again the next time, until it's up or you stop it. `scripts/keep/keep.sh` writes it into the job it installs. |
| `OUTPOSTS_DIR` | Where outposts other than the first are kept. `~/Outposts` unless set. |
| `CAMP_NEW_TOKEN` | `=1` makes a new key for the outpost on its next start, signing every browser out. |
| `CAMP_APPROVE_PLANS` | `=0` skips plan approval. |
| `CAMP_SHELL_ENV_ALLOW` | Names of secrets to pass to the crew's commands on purpose, comma-separated (`GH_TOKEN,DATABASE_URL`). Every other variable named like a secret, or whose value has a password in it (an address, `password=…`, `token=…`; your proxy's apart), is left out, so a test that needs one says it isn't set until it's named here. With `GH_TOKEN` named in an outpost that chose its GitHub account, sandboxed commands, and ones only the approval reviewer cleared, get that account's token as well. |
| `CAMP_LAN` | `=1` lets your other machines at home reach the outpost, and the star chart ([Remote access](remote-access.md)). |
| `CAMP_HOST` · `CAMP_NAMES` | With `CAMP_LAN`: listen on one address instead of all of them; extra names the outpost answers to. |
| `CAMP_PROXY_NAMES` | The names a proxy in front of the outpost, on the same machine, serves it under. |
| `CLAUDE_CODE_EXECUTABLE` | The `claude` to run when it isn't on your PATH. `claude` unless set. |
| `COPILOT_CLI_EXECUTABLE` | The same for GitHub Copilot's CLI, `copilot`, when it's switched on as a runner. |
| `CAMP_GH` | The `gh` to run when it isn't on your PATH. |
| `ELEVENLABS_API_KEY` | A key for read-aloud voices, and for dictation through ElevenLabs, without saving one in Settings → Voice. |
| `ELEVENLABS_BASE_URL` | Where the ElevenLabs API is. `https://api.elevenlabs.io` unless set; the tests point it at a stand-in. |
| `GEMINI_SPEECH_BASE_URL` · `GEMINI_LIVE_URL` | Where dictation reaches Gemini, for a take and for words as you speak. Google's own unless set; the tests point them at a stand-in. |
| `CAMP_CMD_TIMEOUT` | How long, in seconds, a crew command may run before it's stopped. 120 unless set. |
| `CAMP_CMD_MEMORY` | The memory, in GB, one crew command may hold with everything it started before it's stopped (`off` for no limit). 60% of the machine's, and at least 2 GB, unless set. |
| `CAMP_GIT_LIMIT` | The shortest time, in seconds, any git command the outpost runs is given before it's ended. Unless set, 30 seconds for a quick question, a minute for a status or diff, 3 minutes for one that writes, 5 for a fetch, push or commit. Set it for a very large repository or slow hooks. |
| `JIRA_BASE_URL` · `JIRA_EMAIL` · `JIRA_API_TOKEN` | Jira's address and credentials from the environment. All three together are used ahead of what Settings saved. |
| `LINEAR_API_KEY` · `FIGMA_TOKEN` | Linear's API key and Figma's personal access token from the environment, ahead of what Settings saved. |
| `JIRA_ALLOW_ANY_HOST` | `=1` lets Jira be a stand-in on this machine. For tests only. |
| `OUTPOST_PROJECTS_DIR` | Where projects the outpost starts for a new build go. `<outposts folder>/<outpost>-projects/` unless set (for Tosche Station, `~/Outposts/tosche-station-projects/`). |
| `OUTPOST_IMAGE_MODEL` | The OpenAI image model for crew members with the images ability. `gpt-image-2.6-sunburst` unless set; `gpt-image-2.6-flare` is faster and cheaper. |
| `OUTPOST_SECRETS` | `=file` keeps tokens such as Jira's in `camp/.env.secrets.json` (readable only by you) instead of the system's credential store. |
| `OUTPOST_TRACE` | `=off` stops saving what each run was sent to `camp/traces/`. |
| `OUTPOST_CHROME` | The path to Chrome, Chromium or Edge for [the in-app browser](how-it-works.md#the-browser), where the outpost can't find one by itself. |
| `CAMP_SEMANTIC` | `=off` finds memory by its words alone, without the embedding model. |
| `OUTPOST_MODELS_DIR` | Where the models that run on this machine are kept: the embedding model and dictation's. `~/Outposts/.models` unless set. |
| `CAMP_SEARCH_INDEX` | `=off` searches the files directly, without `camp/index.db`. |
| `CAMP_CODEMAP` | `=off` leaves the code map out of the crew's prompts everywhere. |
| `CAMP_CODE_MEANING` | `=on` also searches code by meaning for the code map. Experimental, and off unless set here or in a project's settings. |
| `CAMP_TREESITTER` | `=off` parses no source files: the outline goes back to reading patterns, and `symbols` and `find_references` say they have nothing to go on. |
| `CAMP_SIGN_IN_LINK` | `=1` prints the one-time sign-in link even when the output isn't a terminal. The star chart and `npm run ui` set it, since they read the line as it comes; anywhere the output goes to a file, leave it unset, so no code sits in a log. |
| `CAMP_CHART` | Set by the star chart on each outpost it starts, so the header can link back to it. Not one to set yourself. |
| `CAMP_COMES_BACK` | Set by the star chart on each outpost it starts, to say it starts that one again when it restarts itself (the nightly restart). Not one to set yourself: an outpost nothing starts again would stay down. |
| `EVAL_SET` · `EVAL_CASE_BUDGET` · `EVAL_JUDGE_MODEL` · `EVAL_NO_JUDGE` · `EVAL_RESULTS_DIR` | Read by `npm run eval` ([`evals/README.md`](../evals/README.md)). |

The keep and site scripts read a few of their own (`OUTPOST`, `OUTPOST_JOBS_DIR`, `SITE_DOMAIN`): see [the landing page runbook](landing-page.md) and each script's header.
