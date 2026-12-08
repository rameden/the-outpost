# The relay and the landing page (the author's runbook)

[← Back to the README](../README.md)

This is the author's own operations note for the copy of Outpost at `outpostmae.app`: the Lightsail relay that lets its outposts be reached from anywhere, and the public landing page. It's kept here because the scripts are in the repository. If you only want to reach your own outpost from elsewhere, start with [Remote access](remote-access.md).

## The relay and Tailscale

Two ways in, both on at once: the Lightsail relay (`scripts/relay/relay.sh`: your own small server with Caddy and Google sign-in at the door, reached through an SSH tunnel from this machine) and Tailscale as the backup (`scripts/tailscale.sh`: tailnet only, no public address). Outposts are started from the star chart and nothing else: its job (`relay.sh chart install`, under launchd on macOS or as a systemd user service on Linux: [Remote access](remote-access.md#from-anywhere)) keeps the chart running, and the chart starts again the outposts it had going whenever it starts, a reboot included. Launch an outpost from the chart once and it stays up. Each script's header lists its steps. The relay script's defaults are the author's own setup: before you run it, set `RELAY_ZONE` to a domain you own (and `RELAY_DOMAIN`, `RELAY_NAME` and `RELAY_REGION` if you want other than `mae.<zone>`, `mae-relay` and `eu-west-1`); the `outpostmae.app` addresses below are examples of what you get. With no name they reach Mae, as they always have. Name an outpost after the command (or set `OUTPOST=Work`) to reach that one too:

On a Linux box with a screen (an always-on machine at home), `npm run panel:install` puts a dot in its top bar that says how Outpost is doing: green when the star chart is up and the checkout is current, amber while something wants doing (a pull, a restart, not on main), red when it's down. Its menu and the small panel it opens show the jobs, the code, the outposts with their runs and the machine, with buttons to start, stop and restart Outpost or one job, check out main and pull. It's `desktop/panel/`, a systemd user job of its own (`outpost-panel.service`) that starts with the desktop; `-- --remove` takes it away.

```
scripts/relay/relay.sh create Work    # its DNS record (the server is shared)
scripts/relay/relay.sh server Work    # its tunnel key and an empty Caddy site
scripts/relay/relay.sh google Work    # Google sign-in, shared with Mae's (or: password Work)
scripts/relay/relay.sh install Work   # its tunnel, kept running (the chart starts Work)
scripts/relay/relay.sh link Work      # a sign-in link for a phone
scripts/tailscale.sh install Work     # and on the tailnet
```

On the relay each outpost gets a subdomain of its own (`work.outpostmae.app`), its own tunnel key and port on the server (its port + 1000), its own Caddy site in `/etc/caddy/sites/` and its own tunnel job (`app.outpostmae.work.tunnel`); the star chart starts the outpost itself. An outpost that still has a job of its own from before (`app.outpostmae.work.camp`) has it taken away by `relay.sh install Work` (or `relay.sh camp Work`), and the chart starts it in its place. A subdomain needs no change to the page or Caddy's routing, where a path per outpost would. Google sign-in is set up once, for Mae: the other outposts' doors send you through Mae's address to sign in, with the same allowed addresses, and one sign-in then covers them all. Each outpost still has its own key behind the door. On Tailscale a machine has one name, so each outpost but Mae is served on its own port there: `https://<this-machine>.<tailnet>.ts.net:4748/` for an outpost on 4748.

### The star chart through the relay

The star chart (`npm start`) can be the way in from anywhere, at an address of its own, so a phone sees every outpost and enters one. Set up Google sign-in for Mae first; the chart shares it.

```
scripts/relay/relay.sh chart door      # outposts.outpostmae.app: DNS, tunnel key, Caddy site behind Google
scripts/relay/relay.sh chart install   # the chart and its tunnel, kept running (app.outpostmae.chart, …chart-tunnel)
scripts/relay/relay.sh chart link      # a one-time sign-in link for the chart
```

It has its own address rather than taking Mae's, so every outpost keeps its own (`mae.outpostmae.app` still opens Mae). Behind the Google door the chart asks for a key of its own, `camp/.chart-key` in this checkout (the same one LAN mode uses), which its sign-in link sets in the browser; from this machine it stays keyless at `http://localhost:4700/`. Enter takes you to the outpost's own relay address (`https://<slug>.outpostmae.app/`, from `HUB_RELAY` on the chart's job), so an outpost is entered that way once it's on the relay itself. To sign every browser out of the chart, delete `camp/.chart-key` and restart its job.

#### Restarting it from afar

On a machine nobody sits at (a NUC, say), the chart can restart itself: Restart in its page's Updates panel stops the chart and the outposts it started, its job starts it again, and it starts those outposts again. The page waits through it and loads again once the chart is back. It works because the job tells the chart it's kept running (`OUTPOST_SUPERVISED=1` in the job, which `relay.sh chart install` writes); a chart whose job was installed before that needs `relay.sh chart install` once more. Over SSH, the same restart:

```
scripts/relay/relay.sh chart restart   # asks the chart, as its page does (ANYWAY=1 to cut off runs going, or to start a stuck job again)
scripts/relay/relay.sh restart         # the same: the chart starts its outposts, so it's what starts again
npm start -- --restart                 # the chart's restart, asked on its machine however it was started
```

## The landing page

`docs/landing.html` is the public page at `https://outpostmae.app`, and `docs/index.html` (the Tour) is at `https://outpostmae.app/about`: a private S3 bucket behind CloudFront, with a free ACM certificate, and Route 53 pointing the domain and `www` (which redirects) at it. It's all one CloudFormation stack, `infra/site.yaml`, in us-east-1. `npm run site -- setup` makes it the first time (5–15 minutes), `npm run site -- deploy` puts up both pages (with the film, favicon and screenshots they use) after you change them, and `npm run site -- status` checks it from outside. It only touches the apex and `www` records, so the relay's `mae.outpostmae.app` and the outposts' subdomains stay as they are. For another domain, set `SITE_DOMAIN` (its hosted zone must be in the same account).
