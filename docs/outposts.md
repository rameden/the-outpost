# Outposts

[← Back to the README](../README.md)

The app is Outpost, and each place it runs is an outpost with a name of its own: one for work and one for home, say, that know nothing of each other. This checkout is the first outpost, called Tosche Station until you rename it, with the `camp/` it has always had. The others live in `~/Outposts/<name>/` (set `OUTPOSTS_DIR` to put them elsewhere), each with its own crew, memory, settings, keys, jobs, skills and `.env`, and each runs as its own server on its own port.

`npm start` opens the star chart: every outpost on this machine, each a planet round the sun. Pick one to read about it, then launch it (or double-click it to start it, or enter it if it's already running); **New outpost** makes another, with an optional line on what it's for. An outpost started from the chart links back to it from the Outposts button in its header. Outposts started from the chart stop when you stop `npm start` (Ctrl-C).

**Release notes** open in a drawer at the chart's left edge: what's changed in Outpost itself, from the pull requests merged into its repository, front end and back end apart, newest first. Each running outpost writes new ones every 48 hours; the refresh button on the drawer's rail checks now, and `npm run release-notes` does the same from a terminal.

**Updates**, in the chart's header, brings this checkout up to date. The button counts the commits on `origin/main` that the checkout doesn't have yet, beside `restart` when one is due, and its panel lists them. **Update** moves `main` forward to them (a fast-forward only, never a merge or a rebase), runs `npm install` when `package.json` changed, rebuilds the desktop app's code when that changed, and builds what the next start runs: the page, and the server too when the chart runs the production build (`--prod`). The new build waits beside the one in use until the restart, so pages that are open carry on, and one that fails is said there with the file and line it stopped at, with **Update** to try it again. Nothing you've committed or edited is overwritten: a checkout on another branch, or one whose `main` has commits of its own, is left alone, and the panel says why. If a run is going or a request is waiting in any outpost that's running, or an outpost's background watcher is on a job, nothing is moved yet: the panel names the outposts, and any where it can't tell, and waits for **Update anyway** or **Not now**. The Linux box's panel asks the same way before it pulls or checks out main. A run in a terminal (`npm run cli`, a headless run) isn't on any record, so it isn't counted. What's running keeps the code it started with until it's restarted, though what it opens afresh (a helper it starts, a package's own files) would be the new one, so updating once the runs are done is surest. After a `git pull` in a terminal the panel says a restart is due just the same, and whether the page or the server still has to be built, which the restart does. In the desktop app, **Restart** stops the chart and the outposts it started and opens the app again on the new code, warning first if a run is going; under `npm start`, stop it (Ctrl-C) and start it again. On a machine where no star chart does this (the desktop app in remote mode shows another machine's chart), `npm run catch-up` moves this checkout's `main` forward to `origin/main` from a terminal, whatever branch the checkout is on: with `main` checked out it also installs packages and builds the desktop app's shell again when they changed, and on another branch, with `main` checked out nowhere, only its ref moves and no file changes. It is only ever a fast-forward, a `main` that has commits of its own and is also behind is left alone, and when files would change it's refused while work is going in an outpost (`--anyway` goes ahead). `--switch` also puts the checkout on `main` when nothing in it is uncommitted, `--dry-run` only says what would be done, and `--json` answers as one JSON object.

The same from the terminal:

<img src="shots/chart-dark.webp" alt="The star chart. Four outposts drawn as planets round a sun, named Mae, Juniper, Home and Work, each marked running or stopped, with a New outpost button in the corner." width="880">

*The star chart with three demo outposts beside the first one.*

```
npm run outpost                       # list them, and which are running
npm run outpost -- new Work           # make one, on the next free port (--port 4800 to choose, --about "…" to say what it's for)
npm run outpost -- start Work         # run it, serving the built page (like ui:serve)
npm run outpost -- start Work --dev   # run it with the page reloading as you edit (like npm run ui)
npm run outpost -- start Work --prod  # run the production build, built first when the code has changed
npm run outpost -- link Work          # a one-time sign-in link for a new browser
```

The header reads "Outpost" with the outpost's name under it. Rename an outpost from its Settings, General: the new name is kept in its `camp/outpost.json` and shows at once, while its folder stays where it is (`start` finds it by either name). The same page has **What this outpost is for**: one short paragraph ("Work: the payments team. Jira project PAY. Never touch personal repos.") that every crew member's prompt carries and the star chart shows on the outpost's card. Anything true of only one project belongs in that project instead. A new outpost starts empty: connect its models and accounts from its own Settings. Each outpost works as its own GitHub account ("Switch this outpost to …" in its status menu), so two outposts on one machine can push as two people without either changing the machine's `gh` account. A conversation can move to another outpost on this machine from its menu in the history list (**Move to another outpost…**), with its whole thread and attachments. Each outpost runs its own scheduled jobs while it's open; `npm run watch:install -- Work` keeps Work's running while it's closed ([How it works](how-it-works.md)). The crew's built-in skills are copied from this checkout and brought up to date each time an outpost starts, while skills an outpost learns stay in that outpost.

## The desktop app

Outpost also runs as a desktop app: the star chart in one window and each outpost you launch in a window of its own, beside your browser, not in it. It's a thin Electron shell (`desktop/`) that starts the chart as `npm start` does, or finds the one already up, and opens its pages. The servers and the page are unchanged, so the browser and your other machines at home reach an outpost as before.

```
npm run app                           # the app, started from a terminal (--dev and --prod as for npm start)
npm run app:build                     # macOS: make desktop/dist/Outpost.app, to open from Finder
npm run app:install                   # macOS: build it and put a copy in /Applications
npm run app:install -- --to ~/Applications   # or in another folder
```

- **Installed, it opens like any other app**, from Applications, Spotlight or the Dock. Opened that way the chart is started with your login shell's PATH, so `node` and `claude` are found, and what it prints is kept in `outpost.log` with the app's data (View → Show Log).
- **It's a launcher tied to this checkout**, not a self-contained app: it runs `desktop/dist/main.cjs` from the checkout it was made in, and says so in a box when that folder has moved or was never built. Run `npm run app:install` again after moving the checkout. Run it in the main checkout, never a linked git worktree. It's signed ad hoc, for this machine: there's no download to hand to someone else yet.
- **Installing is careful about what's there.** The copy in the folder is replaced only when the app as built differs from it, never while it's open, and never when it's an Outpost.app this command didn't make. It doesn't use sudo.
- **macOS may ask about a folder.** With the checkout under Documents, Desktop or Downloads, the first open asks whether Outpost may read that folder, and asks again after the app is made again. Allow it, or turn it on later under System Settings → Privacy & Security → Files and Folders.
- **Windows keep their places.** Each window reopens at the size and place it was left, kept per outpost. The title bar follows the page's light or dark.
- **Menus of its own:** Outpost, File, Edit, View and Window. Star Chart (⌘⇧O) is in the Window menu and the Dock menu, with every open outpost listed beside it.
- **Closing a window leaves its outpost running.** Quitting stops the outposts the chart started, and warns first when one of them has a run going. If the app is force-quit or crashes, the chart and its outposts keep running, so no run is cut off; until the app is opened again the chart's Updates panel won't restart it, since nothing would start it again. The next time the app opens it takes that chart over, and quitting and Restart work as before. A chart you started in a terminal, or one kept as a job, is never taken over.
- **Links that lead outside** open in your own browser.
- **Remote mode** (Outpost → Star Chart on Another Machine) opens another machine's star chart and outposts instead of this one's, through an SSH tunnel the app runs itself: at home on its home address, and away over Tailscale. [Remote access](remote-access.md#from-your-laptop-at-home-or-away) has the setup.

On Linux there's no app to install yet: `npm run app` opens the same windows from a terminal.

To reach an outpost from another machine or from your phone, see [Remote access](remote-access.md).
