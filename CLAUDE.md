# Outpost (guild-camp)

A multi-agent harness on Claude: a Quartermaster plans and dispatches a crew (Scout, Scribe, Artificer, Warden, Test Pilot), with memory, skills, scheduled jobs and a local mission-control web UI.

## Where things live

- `src/` — Node/TS backend, in role folders. The entry points stay at the top: `server.ts` is the mission-control HTTP/SSE server (start-up and shut-down; what it answers is in `routes/`), `camp.ts` the terminal, `headless.ts` and `watch.ts`. `config/` is what's fixed (`outpost.ts` names the outpost the server runs in: its working folder. Mae is this checkout, others live in `~/Outposts`, made and started by `scripts/outpost.ts`). `services/<area>/<name>.service.ts` is the logic, by area: `run/` (`quartermaster` plans and dispatches; `agent` runs a crew member; `oplog` journals side-effecting tool calls so a resumed task never repeats them), `crew/`, `memory/` (`memory`, `memfit`, `recall`), `skills/`, `routing/` (Auto model selection: `routing` is the pure decisions, `autoroute` the registry, health and log), `jobs/` (`scheduler`, `jobs`), `reports/`, `projects/`, `integrations/` and `outposts/` (`hub` is the star chart with `scripts/launch.ts`, one page that lists the outposts and starts the one you pick; its page is `ui/hub.html` and `ui/src/hub/`). `stores/<name>.store.ts` are the files kept on disk; `providers/<name>.provider.ts` are the models (`claude-code` is the Claude Code subscription path, `providers` the other model providers); `routes/<group>.routes.ts` are the server's routes, one file per group (`settings`, `run`, `projects`…), each a list of lines that name the method, the path, what lets a request in (`public`, `keyInAddress`, `localOnly`) and the handler; `routes/table.ts` puts the files into the one list the server mounts, and `routes/router.ts` is the router and the order every request goes through (a route file never imports `server.ts`); `tools/<name>.tool.ts` are the agent tools (`tools` holds most of them); `shared/` is the backend code the UI may import (`commands.ts` is the one registry of /commands: the terminal's, the page's / menu and ⌘K palette); `utils/` is helpers that know nothing about Outpost. No index files: import a module by its own path.
- `ui/src/` — React app, built into `ui/dist`, in role folders. `app/App.tsx` is the shell; `components/` holds UI pieces (Header, Composer, Crew, Terminal, Files…); `hooks/` holds the hooks more than one feature uses (`useX.ts`); `services/<name>.service.ts` is what talks to the server or the browser (`api`, `camp`, `notifications`…); `stores/<name>.store.ts` is what the page keeps (`prefs`, `tickets`, `notes`, `themes`); `context/` holds React contexts; `types/camp.ts` is the page's data types, taken from the server's own code; `utils/` is helpers; `config/` is what's fixed (`shortcuts`, `outpost`). A feature's folder keeps its own modules, hooks and contexts: `feed/` is the conversation; `panels/` holds the records' panels (Jobs, Triggers, Skills, Connectors, JobReports) and Usage; `settings/` holds the Settings pages; `orbit/` holds the full-screen crew view; `trail/`, `constellation/`, `egg/` and `hub/` are the others. No index files: import a module by its own path. `styles/` is the stylesheet, one file per section (`tokens.css`, `feed.css`, `orbit.css`…), pulled in by `styles/index.css` in cascade order: grep the folder for the selector you need.
- `tests/` — node `--test` backend tests. A test of one module sits beside it in `src/` as `<module>.test.ts` (`src/services/memory/memory.service.test.ts`); `tests/integration/` holds tests that cross modules, `tests/server/` the ones that start the server, `tests/helpers/` and `tests/fixtures/` what they share. UI tests sit beside components as `*.test.tsx` (vitest); what several of them share sits beside them as `<name>.fixtures.ts`.
- `camp/` — runtime state (crew, memory, feeds). It's data, not code, so don't explore it unless the task is about it.
- `docs/index.html` — the in-app Tour. `evals/` — eval runner. `extension/` — browser extension.
- `desktop/` — the desktop app, a thin Electron shell: `main.ts` starts (or finds) the star chart and opens its page and each outpost's in windows of their own; `windows.ts` is the rules for which window a link opens in, `places.ts` where a window reopens (kept in the app's own `windows.json`), `menu.ts` the menus and their keys, and `quitting.ts` the warning before a quit that would cut a run off; all four are kept free of Electron so `node --test` runs them; `icon.png` is the app's icon, drawn from `docs/brand/` by `scripts/desktop-icon.mjs`. It hosts windows only and runs no server code; built into `desktop/dist` by `scripts/desktop-build.ts`.

## Commands

- `npm start` — the star chart of outposts: the way into the app. `npm run ui` — one outpost's dev server (Mae, page reloading as you edit). `npm run app` — the star chart and its outposts in desktop windows (`-- --dev`/`--prod` as for `npm start`). `npm run cli` — the camp in the terminal. `npm test` — all tests. `npm run typecheck` — all four tsconfigs.

## Pull request descriptions

Write them the way a developer would describe their own change, not as a reply to whoever asked for it.

- Open with one or two plain sentences on what changes and why, stated about the code ("The ticket view now shows screenshots", "Adds folders to a project's history"). Never "Done!", "Here's what I did", "I added…", or anything aimed at the reader ("you asked", "let me know", "want me to…").
- Then only what a reviewer needs: how it behaves, anything surprising, what was left out. Short bullets or a short paragraph. Skip the `## What changed` / `## For the reviewer` scaffolding unless the change is big enough to need sections.
- Don't list every file or commit; GitHub already does. Name a file only when the reviewer should look at it.
- Testing: one or two lines on what was run and what wasn't tried (e.g. "Not tried against a live Jira"). No pass counts unless they mean something.
- Plain words and a normal tone: no bold-label bullets for every point, no marketing, no emoji besides the attribution line.

## Keeping context small

- Read only the part of a file you need: grep for the symbol, then read that range. Don't re-read a file that's already in this conversation unless it has changed.
- If command output is saved to a file because it was too long, grep it; don't read it whole.
- Keep test and build output short: run the failing file, or pipe through `tail -40`.
- Browser checks: use `read_page`/`get_page_text` to check text and structure; take a screenshot only to judge how something looks, and one per check.
- Hand broad searches, test-fixing loops and visual QA to a subagent so only its summary comes back.
- When a task is finished (committed or PR opened), suggest starting a new chat for the next one.
