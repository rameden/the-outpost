# Outposts

[← Back to the README](../README.md)

The app is Outpost, and each place it runs is an outpost with a name of its own: one for work and one for home, say, that know nothing of each other. This checkout is the first outpost, Mae, with the `camp/` it has always had. The others live in `~/Outposts/<name>/` (set `OUTPOSTS_DIR` to put them elsewhere), each with its own crew, memory, settings, keys, jobs, skills and `.env`, and each runs as its own server on its own port.

`npm start` opens the star chart: every outpost on this machine, each a planet round the sun. Pick one to read about it, then launch it (or double-click it to start it, or enter it if it's already running); **New outpost** makes another, with an optional line on what it's for. An outpost started from the chart links back to it from the Outposts button in its header. Outposts started from the chart stop when you stop `npm start` (Ctrl-C).

**Release notes** open in a drawer at the chart's left edge: what's changed in Outpost itself, from the pull requests merged into its repository, front end and back end apart, newest first. Each running outpost writes new ones every 48 hours; the refresh button on the drawer's rail checks now, and `npm run release-notes` does the same from a terminal.

The same from the terminal:

<img src="shots/chart-dark.webp" alt="The star chart. Four outposts drawn as planets round a sun, named Mae, Juniper, Home and Work, each marked running or stopped, with a New outpost button in the corner." width="880">

*The star chart with three demo outposts beside Mae.*

```
npm run outpost                       # list them, and which are running
npm run outpost -- new Work           # make one, on the next free port (--port 4800 to choose, --about "…" to say what it's for)
npm run outpost -- start Work         # run it, serving the built page (like ui:serve)
npm run outpost -- start Work --dev   # run it with the page reloading as you edit (like npm run ui)
npm run outpost -- link Work          # a one-time sign-in link for a new browser
```

The header reads "Outpost" with the outpost's name under it. Rename an outpost from its Settings, General: the new name is kept in its `camp/outpost.json` and shows at once, while its folder stays where it is (`start` finds it by either name). The same page has **What this outpost is for**: one short paragraph ("Work: the payments team. Jira project PAY. Never touch personal repos.") that every crew member's prompt carries and the star chart shows on the outpost's card. Anything true of only one project belongs in that project instead. A new outpost starts empty: connect its models and accounts from its own Settings. Each outpost works as its own GitHub account ("Switch this outpost to …" in its status menu), so two outposts on one machine can push as two people without either changing the machine's `gh` account. A conversation can move to another outpost on this machine from its menu in the history list (**Move to another outpost…**), with its whole thread and attachments. Each outpost runs its own scheduled jobs while it's open; `npm run watch:install -- Work` keeps Work's running while it's closed ([How it works](how-it-works.md)). The crew's built-in skills are copied from this checkout and brought up to date each time an outpost starts, while skills an outpost learns stay in that outpost.

To reach an outpost from another machine or from your phone, see [Remote access](remote-access.md).
