# Remote access

[← Back to the README](../README.md)

Out of the box an outpost listens on `127.0.0.1`, and only the machine it runs on can reach it. There are three ways to open it further, and each is something you turn on.

## At home (LAN mode)

By default only the machine the outpost runs on can reach it. Put `CAMP_LAN=1` in `.env` and start it with `npm run ui:serve`: it prints the address your other machines use (for example `http://winbox:4747/`) and a sign-in link for it. It's plain HTTP, so it's for a home network you trust: never an office or shared network, and never a port forwarded to the internet. The terminal pane only opens on the outpost's own machine (it's a shell there), and so does the browser (it reaches what that machine can), and from another machine you paste a folder's path instead of using the folder dialog. What lets the crew do more is also changed only there: from another machine you can lower the approval level and tighten the shell rules, but not raise or loosen them (an approval card's "Always allow commands like this" included: from there it runs the command once and keeps nothing), turn on the approval reviewer or self-editing, or set the Anthropic key. Linking Google Calendar, and turning Slack on, giving it a new token or adding someone to its list, are done there too; turning Slack off or taking someone off works from anywhere you're signed in. Each browser signs in once with a one-time link: the outpost's terminal prints one (only a terminal: under launchd or systemd, where the output goes to a file, it prints the plain address), `npm run outpost -- link <name>` makes one, or make one under Settings → Devices & uploads → Other devices. On Windows, allow Node through the firewall for private networks when it asks.

The star chart (`npm start`) has LAN mode too, so another machine at home can open it (`http://winbox:4700/`), see every outpost and enter one. It follows `CAMP_LAN`, `CAMP_HOST` and `CAMP_NAMES` in this checkout's `.env` (or the shell); `HUB_LAN=1` or `HUB_LAN=0` decides for the chart alone. From another machine the chart asks for a key of its own, since it can start outposts and sign you in to them: `npm start -- --link`, run on its machine while it's up, prints a one-time sign-in link. Enter takes you to the outpost's port on the name you came in on. The outposts the chart starts get LAN mode too; one started elsewhere without it can't be reached from the network, and the chart says so.

## On a machine of its own

Outpost can live on a machine nobody sits at (a NUC, say) and be used from your own. `scripts/keep/keep.sh install` keeps the star chart running there, started again whenever it stops and at every boot: under launchd on macOS, as a systemd user service on Linux. Outposts are started by the chart and nothing else: launch one from its page, or with `scripts/keep/keep.sh start Work` (Mae with no name), and the chart notes it and starts it again whenever it starts, a reboot included. `restart`, `status` and `uninstall` work the same way, and the script's header lists them.

On Linux the job is `~/.config/systemd/user/app.outpostmae.chart.service`, with its log in `~/.outpost-jobs/` as on a Mac. The script turns on lingering for you (`loginctl enable-linger`, with sudo if it has to), so it runs from boot whether you're logged in or not; run it from an SSH or console login, not `su`. Nothing keeps a Linux machine awake the way `caffeinate` does on a Mac, so on an always-on box mask sleep: `sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target`.

To reach it, use LAN mode at home, or the desktop app's remote mode (Outpost → Star Chart on Another Machine), which opens that machine's star chart and outposts through an SSH tunnel of its own: give it an alias in `~/.ssh/config` whose `LocalForward` lines carry the chart's and the outposts' ports. Through the tunnel the chart and its outposts see requests from their own machine, so nothing is opened to the network. To put a proxy of your own in front of an outpost on the same machine instead, list the names it serves the outpost under in `CAMP_PROXY_NAMES`; the outpost stays on `127.0.0.1`, treats everything the proxy passes on as from another machine, and still asks for its own key. The star chart turns away requests a proxy passed on.

On a Linux box with a screen (an always-on machine at home), `npm run panel:install` puts a dot in its top bar that says how Outpost is doing: green when the star chart is up and the checkout is current, amber while something wants doing (a pull, a restart, not on main), red when it's down. Its menu and the small panel it opens show the jobs, the code, the outposts with their runs and the machine, with buttons to start, stop and restart Outpost or one job, check out main and pull. It's `desktop/panel/`, a systemd user job of its own (`outpost-panel.service`) that starts with the desktop; `-- --remove` takes it away.

## From Slack

You don't need remote access to ask an outpost for something from elsewhere: with Slack connected (Settings → Connectors), a direct message or a mention from someone you listed starts a conversation, and the answer comes back in its thread ([Commands](commands.md#in-slack)). The outpost opens the connection out to Slack, so nothing new listens on your network. A conversation in a confidential project, or one with the web turned off, stays in the outpost, and approvals aren't given from Slack.

## Approvals from your phone

Nor do you need it to say yes from your phone: [phone approvals](safety.md#approvals-from-your-phone) go through ntfy and are set up under Settings → Phone.
