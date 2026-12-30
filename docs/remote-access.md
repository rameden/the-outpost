# Remote access

[← Back to the README](../README.md)

Out of the box an outpost listens on `127.0.0.1`, and only the machine it runs on can reach it. Each way to open it further is something you turn on: LAN mode at home, or an SSH tunnel from the desktop app, at home or away (over Tailscale when away).

## At home (LAN mode)

By default only the machine the outpost runs on can reach it. Put `CAMP_LAN=1` in `.env` and start it with `npm run ui:serve`: it prints the address your other machines use (for example `http://winbox:4747/`) and a sign-in link for it. It's plain HTTP, so it's for a home network you trust: never an office or shared network, and never a port forwarded to the internet. The terminal pane only opens on the outpost's own machine (it's a shell there), and so does the browser (it reaches what that machine can), and from another machine you paste a folder's path instead of using the folder dialog. What lets the crew do more is also changed only there: from another machine you can lower the approval level and tighten the shell rules, but not raise or loosen them (an approval card's "Always allow commands like this" included: from there you can only allow the command this once or decline it), raise or remove a budget (the outpost's or a project's), turn on the approval reviewer, self-editing or the crew's writing to Jira, or set the Anthropic key. Linking Google Calendar, and turning Slack on, giving it a new token or adding someone to its list, are done there too; turning Slack off or taking someone off works from anywhere you're signed in. Each browser signs in once with a one-time link: the outpost's terminal prints one (only a terminal: under launchd or systemd, where the output goes to a file, it prints the plain address), `npm run outpost -- link <name>` makes one, or make one under Settings → Devices & uploads → Other devices.

The star chart (`npm start`) has LAN mode too, so another machine at home can open it (`http://winbox:4700/`), see every outpost and enter one. It follows `CAMP_LAN`, `CAMP_HOST` and `CAMP_NAMES` in this checkout's `.env` (or the shell); `HUB_LAN=1` or `HUB_LAN=0` decides for the chart alone. The chart asks for a key of its own, since it can start outposts and sign you in to them, and it asks every browser, on its own machine too: being on the machine isn't enough, because a command the crew runs can reach its port. `npm start` opens it signed in and so does the desktop app; any other browser signs in once with a one-time link, which `npm start -- --link`, run on the chart's machine while it's up, prints for that machine and for each name it has on the network. Enter takes you to the outpost's port on the name you came in on. The outposts the chart starts get LAN mode too; one started elsewhere without it can't be reached from the network, and the chart says so.

## On a machine of its own

Outpost can live on a machine nobody sits at (a NUC, say) and be used from your own. `scripts/keep/keep.sh install` keeps the star chart running there, started again whenever it stops and at every boot: under launchd on macOS, as a systemd user service on Linux. Outposts are started by the chart and nothing else: launch one from its page, or with `scripts/keep/keep.sh start Work` (the first outpost with no name), and the chart notes it and starts it again whenever it starts, a reboot included. `restart`, `status` and `uninstall` work the same way, and the script's header lists them.

On Linux the job is `~/.config/systemd/user/app.outpostmae.chart.service`, with its log in `~/.outpost-jobs/` as on a Mac. The script turns on lingering for you (`loginctl enable-linger`, with sudo if it has to), so it runs from boot whether you're logged in or not; run it from an SSH or console login, not `su`. Nothing keeps a Linux machine awake the way `caffeinate` does on a Mac, so on an always-on box mask sleep: `sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target`.

To reach it, use LAN mode at home, or the desktop app's remote mode (below), which works at home and away. To put a proxy of your own in front of an outpost on the same machine instead, list the names it serves the outpost under in `CAMP_PROXY_NAMES`; the outpost stays on `127.0.0.1`, treats everything the proxy passes on as from another machine, and still asks for its own key. The star chart turns away requests a proxy passed on.

On a Linux box with a screen (an always-on machine at home), `npm run panel:install` puts a dot in its top bar that says how Outpost is doing: green when the star chart is up and the checkout is current, amber while something wants doing (a pull, a restart, not on main), red when it's down. Its menu and the small panel it opens show the jobs, the code, the outposts with their runs and the machine, with buttons to start, stop and restart Outpost or one job, check out main and pull. It's `desktop/panel/`, a systemd user job of its own (`outpost-panel.service`) that starts with the desktop; `-- --remove` takes it away. With a small touch screen on the box (made for a 5" 800x480 one), `npm run panel:install -- --kiosk` has the panel fill that screen and stay. Most of the time it's a desk clock: the Outpost wallpapers turning every few minutes behind the time and date, with the dot's colour and line in a corner; a tap shows the dashboard, and a minute untouched goes back (`--wallpapers=<folder>` for pictures of your own). The screen stays on while it runs, nothing on it closes it, it comes back if its page crashes, and it asks on the screen before anything that stops Outpost, a job or changes the code. With more than one screen it takes the smallest; `--screen=800x480` names it by size instead. Add `--autologin` for GDM to log you in at boot (it edits GDM's config with sudo), so the screen comes back with the panel after a power cut; `--no-autologin` undoes it.

## From your laptop, at home or away

The desktop app's remote mode (Outpost → Star Chart on Another Machine) opens that machine's star chart and outposts in its windows, through an SSH tunnel the app runs itself while it's open. Through the tunnel the chart and its outposts see requests from their own machine, so nothing is opened to the network, and the chart and each outpost still ask for their own keys.

1. Give the box an alias in `~/.ssh/config` whose `LocalForward` lines carry the chart's port and each outpost's:

   ```
   Host outpost-box
     HostName 192.168.1.20
     User you
     SessionType none
     ExitOnForwardFailure yes
     LocalForward 4700 127.0.0.1:4700
     LocalForward 4747 127.0.0.1:4747
     LocalForward 4748 127.0.0.1:4748
   ```

2. Load its key into the agent (`ssh-add`, or `UseKeychain yes` and `AddKeysToAgent yes` on a Mac so it's there after a reboot). The app's ssh never asks for a passphrase: a key that isn't loaded fails at once, and the waiting window says so.
3. Name the alias in `remote.json` in the app's own folder (`~/Library/Application Support/Outpost/` on a Mac): `{ "remote": true, "machine": "Outpost box", "tunnel": "outpost-box" }`. The menu item turns `remote` on and off; `machine` (the name the waiting window shows) and `tunnel` are written by hand.

In remote mode the app never starts a chart of its own, since one would take the port the tunnel needs: stop this machine's own chart first (`npm run stop`, which quits the app too). The app tells the two apart: while this machine's own chart still has the port, a window says so and waits for it to stop, and with remote mode off it doesn't open another machine's chart that a tunnel of your own has put there. Until the box's chart answers, a window says it's waiting and, when ssh fails, why. A tunnel that drops is started again, a little later each time.

The first time, the chart's window asks to be signed in: run `npm start -- --link` in the checkout on the box, and paste the `http://localhost:4700/#k=…` link it prints into the field in that window. The app keeps the box's key from then on, apart from this machine's own chart's, so turning remote mode off and on doesn't ask again. What the pages store (their sign-ins, page settings and unsent messages) is kept apart for each machine too, by the `machine` name in `remote.json`, or the `tunnel` when there's no name: a new name there is a new machine, and is signed in once.

### Away from home

Away from the box's network the tunnel needs another way to its SSH port. [Tailscale](https://tailscale.com) gives one with nothing opened to the internet: put the box and your laptop on the same tailnet, and have the alias use the box's home address when it answers and its tailnet name when it doesn't. So at home nothing goes through Tailscale, and away the same alias, tunnel and windows work as they do at home.

```
# The home address when this machine can reach it (a one-second check of its SSH port)…
Match originalhost outpost-box exec "nc -z -G 1 192.168.1.20 22"
  HostName 192.168.1.20

# …and the tailnet everywhere else. Both check the same host key.
Host outpost-box
  HostName box.your-tailnet.ts.net
  HostKeyAlias outpost-box
```

ssh takes the first value it finds for each setting, so the `Match` goes above the `Host` lines. `-G 1` is the macOS `nc`'s timeout; on Linux it's `-w 1`. `HostKeyAlias` keeps one entry in `known_hosts` for both addresses, so a different machine that happens to answer at the home address on someone else's network is refused rather than trusted. The box's tailnet address (`100.x.y.z`) works in place of its name and survives renaming it.

Tailscale is only the network the tunnel rides. Outpost doesn't use Tailscale Serve, Funnel or Tailscale SSH: the box keeps its own sshd and keys, and the outposts stay on `127.0.0.1`. Tailscale signs a machine out when its key expires (every 180 days unless you turn key expiry off for the box in its admin console), and the away route stops until you sign it in again; at home the alias still works. Any other VPN that reaches the box's SSH port does the same job.

## From Slack

You don't need remote access to ask an outpost for something from elsewhere: with Slack connected (Settings → Connectors), a direct message or a mention from someone you listed starts a conversation, and the answer comes back in its thread ([Commands](commands.md#in-slack)). The outpost opens the connection out to Slack, so nothing new listens on your network. A conversation in a confidential project, or one with the web turned off, stays in the outpost, and approvals aren't given from Slack.

## Approvals from your phone

Nor do you need it to say yes from your phone: [phone approvals](safety.md#approvals-from-your-phone) go through ntfy and are set up under Settings → Phone.
