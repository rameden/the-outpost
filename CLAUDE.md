# Outpost (guild-camp)

A multi-agent harness on Claude: a Quartermaster plans and dispatches a crew (Scout, Scribe, Artificer, Warden, Test Pilot), with memory, skills, scheduled jobs and a local mission-control web UI.

## Where things live

- `src/` — Node/TS backend, in role folders. The entry points stay at the top: `server.ts` is the mission-control HTTP/SSE server (big: grep it, don't read it whole), `camp.ts` the terminal, `headless.ts` and `watch.ts`. `config/` is what's fixed (`outpost.ts` names the outpost the server runs in: its working folder. Mae is this checkout, others live in `~/Outposts`, made and started by `scripts/outpost.ts`). `services/<area>/<name>.service.ts` is the logic, by area: `run/` (`quartermaster` plans and dispatches; `agent` runs a crew member; `oplog` journals side-effecting tool calls so a resumed task never repeats them), `crew/`, `memory/` (`memory`, `memfit`, `recall`), `skills/`, `routing/` (Auto model selection: `routing` is the pure decisions, `autoroute` the registry, health and log), `jobs/` (`scheduler`, `jobs`), `reports/`, `projects/`, `integrations/` and `outposts/` (`hub` is the star chart with `scripts/launch.ts`, one page that lists the outposts and starts the one you pick; its page is `ui/hub.html` and `ui/src/hub/`). `stores/<name>.store.ts` are the files kept on disk; `providers/<name>.provider.ts` are the models (`claude-code` is the Claude Code subscription path, `providers` the other model providers); `tools/<name>.tool.ts` are the agent tools (`tools` holds most of them); `shared/` is the backend code the UI may import (`commands.ts` is the one registry of /commands: the terminal's, the page's / menu and ⌘K palette); `utils/` is helpers that know nothing about Outpost. No index files: import a module by its own path.
- `ui/src/` — React app, built into `ui/dist`, in role folders. `app/App.tsx` is the shell; `components/` holds UI pieces (Header, Composer, Crew, Terminal, Files…); `hooks/` holds the hooks more than one feature uses (`useX.ts`); `services/<name>.service.ts` is what talks to the server or the browser (`api`, `camp`, `notifications`…); `stores/<name>.store.ts` is what the page keeps (`prefs`, `tickets`, `notes`, `themes`); `context/` holds React contexts; `types/camp.ts` is the page's data types, taken from the server's own code; `utils/` is helpers; `config/` is what's fixed (`shortcuts`, `outpost`). A feature's folder keeps its own modules, hooks and contexts: `feed/` is the conversation; `panels/` holds the records' panels (Jobs, Triggers, Skills, Connectors, JobReports) and Usage; `settings/` holds the Settings pages; `orbit/` holds the full-screen crew view; `trail/`, `constellation/`, `egg/` and `hub/` are the others. No index files: import a module by its own path. `styles/` is the stylesheet, one file per section (`tokens.css`, `feed.css`, `orbit.css`…), pulled in by `styles/index.css` in cascade order: grep the folder for the selector you need.
- `tests/` — node `--test` backend tests. A test of one module sits beside it in `src/` as `<module>.test.ts` (`src/services/memory/recall.service.test.ts`); `tests/integration/` holds tests that cross modules, `tests/server/` the ones that start the server, `tests/helpers/` and `tests/fixtures/` what they share. UI tests sit beside components as `*.test.tsx` (vitest); what several of them share sits beside them as `<name>.fixtures.ts`.
- `camp/` — runtime state (crew, memory, feeds). It's data, not code, so don't explore it unless the task is about it.
- `docs/index.html` — the in-app Tour. `evals/` — eval runner. `extension/` — browser extension.

## Commands

- `npm start` — the star chart of outposts: the way into the app. `npm run ui` — one outpost's dev server (Mae, page reloading as you edit). `npm run cli` — the camp in the terminal. `npm test` — all tests. `npm run typecheck` — all three tsconfigs.

## Keeping context small

- Read only the part of a file you need: grep for the symbol, then read that range. Don't re-read a file that's already in this conversation unless it has changed.
- If command output is saved to a file because it was too long, grep it; don't read it whole.
- Keep test and build output short: run the failing file, or pipe through `tail -40`.
- Browser checks: use `read_page`/`get_page_text` to check text and structure; take a screenshot only to judge how something looks, and one per check.
- Hand broad searches, test-fixing loops and visual QA to a subagent so only its summary comes back.
- When a task is finished (committed or PR opened), suggest starting a new chat for the next one.
