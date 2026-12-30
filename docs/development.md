# Development

[← Back to the README](../README.md)

The page is a React app in `ui/` (React 19, TypeScript, plain CSS, Vite).

```bash
npm start -- --dev  # the star chart, with each outpost's page reloading as you edit
npm run app -- --dev  # the same in the desktop app's windows (app:build and app:install make and install Outpost.app on macOS)
npm run ui          # the first outpost alone, plus Vite: page edits reload live (restart it for edits under src/)
npm run ui:serve    # the outpost alone, serving the built page
npm run prod        # production: typecheck, build the page and the server (dist/server.js), then the star chart, every outpost on the build under plain node
npm run prod:start  # the same without the typecheck: builds the page and the server only when the code has changed since they were built
npm run outpost -- start <name> --prod  # one outpost on the production build (built first in the same way), without the chart
npm test            # the outpost's tests, then the page's; no API key or Claude login needed
npm run typecheck   # source, tests, evals, scripts, the page, and the extension
npm run eval        # standard tasks against the real API (spends tokens; see Evals below)
npm run release-notes     # write the release notes the star chart shows, from merged pull requests
npm run badges:count      # crew badges, counted from this outpost's quest log and printed; keeps nothing (-- <folder> for another outpost)
npm run site:build  # write the Tour, the Promo page and the Films page (docs/index.html, landing.html, films.html) from docs/site/; -- --check only says whether they're in step
npm run site:shots  # retake the screenshots those pages show, from a throwaway outpost (after npm run ui:build)
npm run parts:site -- <folder>   # write the Parts Catalog's site (docs/parts.html) from the design system's saved project folder
npm run extension:build   # Barnstorm, the plane game, as a Chrome extension (extension:pack zips it)
npm run recorder:pack     # Outpost Recorder, the bug-report extension for a teammate's Chrome, zipped to send (recorder:build to load it unpacked)
```

The page (`ui/dist`) and the server's build (`dist/`) each keep a record of what they were built from, `built-from.json`: every file the build read, with its hash, taken from the build itself, so a change in `src/shared/` counts for the page as one in `ui/` does. A start builds what isn't from the code here now, and an update from the star chart builds it for the next start. A build is made beside the one in use (`ui/dist.next`, `dist.next`) and put in place file by file, with the page's previous files kept until the build after, so a page that's open loses nothing. New builds go in place when the star chart starts, or when one outpost is started (`npm run outpost -- start`) with nothing else up from this checkout; beside others, that start runs on what they're running on and says so. The chart's own start puts them in whatever else is up, and says when an outpost started earlier now has the new page with its old server. A page that doesn't build stops a start from source; with `--prod` the build from before runs instead, and the log and the Updates panel say so, and say when the page and the server in place aren't from the same code. A build script that fails ends with the file, line and error, which the Updates panel repeats. The rules are in `src/services/outposts/builds.service.ts`.

- The code is in role folders, with no index files: import a module by its own path. In `src/`, `services/<area>/<name>.service.ts` is the logic (`run/`, `crew/`, `memory/`, `skills/`, `routing/`, `jobs/`, `reports/`, `projects/`, `integrations/`, `outposts/`), `stores/` the files kept on disk, `providers/` the models, `tools/` the agent tools, `shared/` what the page may import too (`shared/commands.ts` is the one list of /commands), `utils/` helpers that know nothing of Outpost, and `config/` what's fixed. The server's routes are a table: `src/routes/<group>.routes.ts` each list method, path, who may call it and the handler, `src/routes/table.ts` gathers them and `src/routes/router.ts` runs every request through the same order. In `ui/src/`, `app/` is the shell, `components/` the pieces, `services/` what talks to the server, `stores/` what the page keeps, and a feature keeps its own folder (`feed/`, `panels/`, `settings/`, `orbit/`…). The stylesheet is one file per section in `ui/src/styles/`, pulled in by `index.css` in cascade order.
- The feed is a pure function of the outpost's events (`ui/src/feed/reducer.ts`), so that's where to look first when the feed shows something wrong.
- The page's types come from the server's code (`ui/src/types/camp.ts`), so `npm run typecheck` fails if the two disagree.
- Tests run each file in a throwaway outpost against a fake streaming API. A test of one module sits beside it as `<module>.test.ts` (`src/services/memory/memory.service.test.ts`); `tests/integration/` holds the ones that cross modules, `tests/server/` the ones that start the server, and `tests/helpers/` and `tests/fixtures/` what they share. The page's tests sit beside their components as `*.test.tsx` (vitest), with anything several share in a `<name>.fixtures.ts` beside them. CI (`.github/workflows/ci.yml`) runs the types and the whole suite on every pull request.
- The built-in crew is defined in `src/services/crew/crew.service.ts` and `src/config/roster.ts`, with skills in `skills/<id>/`. Crew members you add from the page live in `camp/crew.json`.
- The desktop app (`desktop/`) is a thin Electron shell that hosts windows and runs no server code: `main.ts` starts or finds the star chart and opens its page and each outpost's in windows of their own. The modules beside it (`windows`, `places`, `menu`, `quitting`, `shellpath`, `log`, `checkout`, `install`) are kept free of Electron so `node --test` runs them. `scripts/desktop-build.ts` builds it into `desktop/dist`, `scripts/desktop-app.ts` makes `Outpost.app` (a launcher tied to the checkout, signed ad hoc) and `scripts/desktop-install.ts` puts it in `/Applications`. Nothing in the page may need Electron: the browser path has to keep working. [Outposts](outposts.md#the-desktop-app) covers how it behaves.
- The Barnstorm extension (`extension/`) puts the plane game over any web page; [`extension/README.md`](../extension/README.md) covers loading it in Chrome and handing it to someone.

## Evals

`npm test` checks the code; evals check that the crew does what it should, against the real API. [`evals/README.md`](../evals/README.md) has every case and option.

```bash
npm run eval -- --dry             # check the cases and rehearse the loop rules, no API calls (part of npm test)
npm run eval                      # every case once (about $1.80 for all 30)
npm run eval -- --trials 3        # each case three times: a pass rate, not one coin toss
npm run eval -- --compare-only evals/results/<time>.json   # a saved run against the baseline
npm run eval:routing              # Auto's model choices against the floor in evals/routing-floor.json, no API calls
npm run routing:report            # what Auto chose in real runs, and how it went
npm run eval:replay               # list the cases made from real runs (Make this an eval); add a case id to play one again
```

- The baseline (`evals/baseline.json`) holds all 30 cases at five trials each; `--compare` sets a run beside it and `--write-baseline` records a new one.
- The `loop-*` cases (`evals/loop.ts`) hold the orchestration loop to its rules: plan order, the right crew, review after a change, resuming without repeats, budgets, two writers at once. Their rules never go to the judge, and `--dry` rehearses each against made-up good and bad runs.
- The `size-*` cases (`evals/size.ts`) are five jobs from a typo to a small build, to see whether the crew sent matches the size of the job.
- The cases are only run by hand, with your own key or Claude Code login: nothing in GitHub Actions calls a model. With `--compare`, a run fails only on a clear regression from the baseline.
