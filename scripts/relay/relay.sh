#!/usr/bin/env bash
# Mae from anywhere, through a small Lightsail server of your own.
#
#   your phone ──HTTPS──▶ Lightsail (Caddy + Google sign-in) ──SSH tunnel──▶ this machine (Mae on 127.0.0.1:4747)
#
# This machine keeps an outbound SSH connection open to the server and forwards the server's
# 127.0.0.1:4748 back to Mae. Nothing here is opened to the network, and the server's only
# open ports are 22 (SSH), 80 (certificate checks, redirects to HTTPS) and 443.
#
# Two locks: your Google account at the door (oauth2-proxy lets in only the addresses you list,
# or Caddy's password instead), then Mae's own key behind it. Caddy adds
# X-Forwarded-For to everything it passes on, so Mae treats every relayed request as coming from
# another machine (no terminal pane, no folder dialog), even though the tunnel arrives from here.
#
#   scripts/relay/relay.sh create     make the server, its static IP, its firewall and the DNS record
#   scripts/relay/relay.sh server     install Caddy and the tunnel's key on the server
#   scripts/relay/relay.sh google     sign in with Google at the door (prompts for the OAuth client)
#   scripts/relay/relay.sh password   or: a password at the door instead (prompts; never echoed)
#   scripts/relay/relay.sh install    keep the tunnel to Mae running on this machine (Mae itself is
#                                     the star chart's to start: chart install first)
#   scripts/relay/relay.sh camp       take away the job Mae used to run under on its own (install does)
#   scripts/relay/relay.sh restart    start the chart again, and Mae with it (over SSH, when a page won't do)
#   scripts/relay/relay.sh uninstall  stop the tunnel and take its job away (Mae keeps running)
#   scripts/relay/relay.sh link       a one-time sign-in link for a phone or laptop (lasts 10 minutes)
#   scripts/relay/relay.sh status     what's running, and whether the page answers from outside
#
# The star chart (scripts/launch.ts, every outpost on this machine and a way into each) can be the
# way in from anywhere too, at an address of its own (outposts.outpostmae.app), so every outpost
# keeps its own:
#
#   scripts/relay/relay.sh chart door       its DNS record, tunnel key and Caddy site, behind the
#                                           same Google sign-in as Mae (set that up first)
#   scripts/relay/relay.sh chart install    keep the chart running on this machine, and its tunnel
#                                           once its door is up
#   scripts/relay/relay.sh chart link       a one-time sign-in link for the chart (lasts 10 minutes)
#   scripts/relay/relay.sh chart restart    start the chart again, and the outposts it had going
#                                           (as Restart in its page's Updates panel does)
#   scripts/relay/relay.sh chart status     what's running, and whether it answers from outside
#   scripts/relay/relay.sh chart uninstall  stop both and take their jobs away
#
# Outposts are started from the star chart and nothing else. Its job (chart install) keeps them
# running: it notes the outposts it has going and starts them again whenever it starts, so
# launch an outpost from the chart once and it's back after every reboot. An outpost's own job,
# as these scripts used to make (…camp), is taken away by install, and the chart starts the outpost
# in its place.
#
# The chart has two locks as an outpost has: Google at the door, then a key of its own behind it
# (camp/.chart-key; its sign-in link sets it in the browser). From there, Enter takes you to the
# outpost's own relay address, so an outpost is entered that way only once it's on the relay
# itself (create, server, google and install it, as above).
#
# Settings: override with environment variables. Keys and the server's address live in ~/.mae-relay.
# The jobs are launchd's on macOS and systemd user services on Linux (scripts/relay/service.sh).
#
# Tailscale is the backup way in (scripts/tailscale.sh): the outposts the chart starts answer to
# this machine's tailnet name too (HUB_TAILNET on the chart's job), so both routes work at once.
#
# Other outposts: name one after the command (or OUTPOST=Work) and every command works on it
# instead of Mae, on the same server: scripts/relay/relay.sh create Work, then server, google
# and install the same way. Each gets its own address (work.outpostmae.app: a subdomain, so the
# page's own paths need nothing new), its own tunnel key, server-side port (its port + 1000) and
# jobs (app.outpostmae.work.camp, …tunnel), and its own Caddy site in
# /etc/caddy/sites/. Google sign-in is shared: set it up for Mae first; the outpost's door then
# sends you through Mae's address to sign in once for all of them, with the same allowed list.
# The chart starts it, as it does Mae. Mae, with no name given, is set up exactly as before.

set -euo pipefail

# (`chart <command>`: the chart, run from this checkout, so outpost.sh is left on Mae.)
if [[ "${1:-}" == chart ]]; then CHART_CMD="${2:-}"; OUTPOST=""
else CHART_CMD=""; OUTPOST="${2:-${OUTPOST:-}}"; fi
source "$(dirname "$0")/outpost.sh"   # OUTPOST_NAME, SLUG, CAMP_PORT, CAMP_DIR, IS_MAE, LABEL_PREFIX, TS_PORT

NAME="${RELAY_NAME:-mae-relay}"
ZONE="${RELAY_ZONE:-outpostmae.app}"
REGION="${RELAY_REGION:-eu-west-1}"
BUNDLE="${RELAY_BUNDLE:-nano_3_0}"           # the smallest Lightsail plan
BLUEPRINT="${RELAY_BLUEPRINT:-ubuntu_24_04}"
DIR="$HOME/.mae-relay"
ADMIN_KEY="$DIR/admin_rsa"                    # full SSH access to the server, for setup (RSA: Lightsail imports it)
if [[ -n "$IS_MAE" ]]; then
  DOMAIN="${RELAY_DOMAIN:-mae.outpostmae.app}"
  RELAY_PORT="${RELAY_PORT:-4748}"           # on the server, loopback only
  TUNNEL_KEY="$DIR/tunnel_ed25519"            # can only hold open the one port forward
  DOOR_USER=mae; FOR=""
else
  DOMAIN="${RELAY_DOMAIN:-$SLUG.$ZONE}"
  RELAY_PORT="$((CAMP_PORT + 1000))"          # on the server, one per outpost (Mae's is 4748)
  TUNNEL_KEY="$DIR/tunnel-${SLUG}_ed25519"
  DOOR_USER="$SLUG"; FOR=" '$OUTPOST_NAME'"   # for the "Next:" hints
fi
source "$(dirname "$0")/service.sh"   # job_put, job_remove, job_loaded, job_state, listening, KEEP_AWAKE, IS_MAC
LABEL_CAMP="$LABEL_PREFIX.camp"
OAUTH2_PROXY_VERSION="${OAUTH2_PROXY_VERSION:-v7.15.6}"
LABEL_TUNNEL="$LABEL_PREFIX.tunnel"
SITES=/etc/caddy/sites                        # one Caddy site per outpost but Mae, imported by the Caddyfile

say() { printf '\033[1m%s\033[0m\n' "$*"; }
ip_of() { [[ -f "$DIR/ip" ]] || { echo "No server yet: run '$0 create' first." >&2; exit 1; }; cat "$DIR/ip"; }
admin() { ssh -i "$ADMIN_KEY" -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$DIR/known_hosts" "ubuntu@$(ip_of)" "$@"; }

create() {
  mkdir -p "$DIR"; chmod 700 "$DIR"
  [[ -f "$ADMIN_KEY" ]] || ssh-keygen -q -t rsa -b 4096 -N "" -C "$NAME-admin" -f "$ADMIN_KEY"
  [[ -f "$TUNNEL_KEY" ]] || ssh-keygen -q -t ed25519 -N "" -C "$NAME-$([[ -n "$IS_MAE" ]] || printf '%s-' "$SLUG")tunnel" -f "$TUNNEL_KEY"

  if ! aws lightsail get-key-pair --region "$REGION" --key-pair-name "$NAME-key" >/dev/null 2>&1; then
    say "Uploading the admin key to Lightsail"
    aws lightsail import-key-pair --region "$REGION" --key-pair-name "$NAME-key" --public-key-base64 "$(cat "$ADMIN_KEY.pub")" >/dev/null
  fi
  if ! aws lightsail get-instance --region "$REGION" --instance-name "$NAME" >/dev/null 2>&1; then
    say "Creating the server ($BUNDLE, $BLUEPRINT, $REGION)"
    local zone_az; zone_az="$(aws lightsail get-regions --include-availability-zones --query "regions[?name=='$REGION'].availabilityZones[0].zoneName" --output text)"
    aws lightsail create-instances --region "$REGION" --instance-names "$NAME" --availability-zone "$zone_az" \
      --blueprint-id "$BLUEPRINT" --bundle-id "$BUNDLE" --key-pair-name "$NAME-key" >/dev/null
  fi
  say "Waiting for it to start"
  until [[ "$(aws lightsail get-instance-state --region "$REGION" --instance-name "$NAME" --query state.name --output text)" == running ]]; do sleep 5; done

  if ! aws lightsail get-static-ip --region "$REGION" --static-ip-name "$NAME-ip" >/dev/null 2>&1; then
    say "Giving it a static IP"
    aws lightsail allocate-static-ip --region "$REGION" --static-ip-name "$NAME-ip" >/dev/null
    aws lightsail attach-static-ip --region "$REGION" --static-ip-name "$NAME-ip" --instance-name "$NAME" >/dev/null
  fi
  aws lightsail get-static-ip --region "$REGION" --static-ip-name "$NAME-ip" --query staticIp.ipAddress --output text > "$DIR/ip"

  say "Firewall: 22, 80, 443"
  aws lightsail put-instance-public-ports --region "$REGION" --instance-name "$NAME" --port-infos \
    fromPort=22,toPort=22,protocol=tcp fromPort=80,toPort=80,protocol=tcp fromPort=443,toPort=443,protocol=tcp >/dev/null

  dns_point "$DOMAIN"
  say "Done. Next: $0 server$FOR"
}

# An A record for a name under the zone, pointing at the server.
dns_point() {
  say "DNS: $1 → $(ip_of)"
  local zone_id; zone_id="$(aws route53 list-hosted-zones-by-name --dns-name "$ZONE" --max-items 1 --query 'HostedZones[0].Id' --output text)"
  aws route53 change-resource-record-sets --hosted-zone-id "$zone_id" --change-batch "{\"Changes\":[{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"$1\",\"Type\":\"A\",\"TTL\":300,\"ResourceRecords\":[{\"Value\":\"$(ip_of)\"}]}}]}" >/dev/null
}

server() {
  say "Waiting for SSH on $(ip_of)"
  until admin true 2>/dev/null; do sleep 5; done
  local pub key; pub="$(cat "$TUNNEL_KEY.pub")"; key="$(awk '{print $2}' "$TUNNEL_KEY.pub")"
  admin "sudo bash -s" <<EOF
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
if ! command -v caddy >/dev/null; then
  apt-get update -q
  apt-get install -yq debian-keyring debian-archive-keyring apt-transport-https curl gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q && apt-get install -yq caddy
fi
apt-get install -yq unattended-upgrades >/dev/null

# The tunnel's own account: each outpost's key may hold open its one forward and do nothing else.
# This outpost's line is replaced; the other outposts' lines are kept.
id tunnel >/dev/null 2>&1 || useradd --create-home --shell /usr/sbin/nologin tunnel
install -d -m 700 -o tunnel -g tunnel /home/tunnel/.ssh
f=/home/tunnel/.ssh/authorized_keys; touch "\$f"
{ grep -vF "$key" "\$f" || true; echo 'restrict,port-forwarding,permitlisten="127.0.0.1:$RELAY_PORT",command="/bin/false" $pub'; } > "\$f.new"
mv "\$f.new" "\$f"
chown tunnel:tunnel "\$f"; chmod 600 "\$f"
cat > /etc/ssh/sshd_config.d/50-mae-relay.conf <<'SSHD'
PasswordAuthentication no
ClientAliveInterval 30
ClientAliveCountMax 3
SSHD
systemctl reload ssh

# Until a door is set, it's shut: every request gets 503.
if [[ "$IS_MAE" == 1 && ! -f /etc/caddy/mae-password ]]; then
  cat > /etc/caddy/Caddyfile <<'CADDY'
$DOMAIN {
	respond "Set a password first: scripts/relay/relay.sh password" 503
}
CADDY
fi
# The other outposts' sites, each in a file of its own.
mkdir -p $SITES
grep -q '^import $SITES/' /etc/caddy/Caddyfile || printf '\nimport $SITES/*.caddy\n' >> /etc/caddy/Caddyfile
if [[ "$IS_MAE" != 1 && ! -f $SITES/$SLUG.caddy ]]; then
  cat > $SITES/$SLUG.caddy <<'CADDY'
$DOMAIN {
	respond "Set a door first: scripts/relay/relay.sh google$FOR" 503
}
CADDY
fi
systemctl reload caddy || systemctl restart caddy
EOF
  if [[ -n "$IS_MAE" ]]; then say "Done. Next: $0 password (or $0 google)"
  else say "Done. Next: $0 google$FOR (or $0 password$FOR)"; fi
}

# The part of the site that hands requests to Mae, the same whichever door is in front.
to_mae() {
  cat <<EOF
		reverse_proxy 127.0.0.1:$RELAY_PORT {
			# Mae answers only to its own address; the tunnel hands it over on this machine.
			header_up Host 127.0.0.1:$CAMP_PORT
			flush_interval -1
		}
EOF
}
site_headers() {
  printf '\theader {\n\t\tStrict-Transport-Security "max-age=31536000"\n\t\t-Server\n\t}\n'
}
# Write Mae's Caddyfile on the server (from stdin), with the other outposts' sites imported after
# it, check it, and reload.
put_caddyfile() {
  { cat; printf '\nimport %s/*.caddy\n' "$SITES"; } \
    | admin "sudo bash -c 'mkdir -p $SITES && cat > /etc/caddy/Caddyfile.new && caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile >/dev/null 2>&1 && mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile && systemctl reload caddy'"
}
# Write this outpost's site (from stdin) into $SITES, check the whole config with it, and reload;
# if Caddy refuses it, put back what was there.
put_site() {
  admin "sudo bash -s" <<EOF
set -euo pipefail
mkdir -p $SITES
grep -q '^import $SITES/' /etc/caddy/Caddyfile || printf '\nimport $SITES/*.caddy\n' >> /etc/caddy/Caddyfile
EOF
  admin "sudo bash -c 'f=$SITES/$SLUG.caddy; [[ -f \$f ]] && cp \$f \$f.old; cat > \$f; if caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then rm -f \$f.old; systemctl reload caddy; else echo \"Caddy refused the new site.\" >&2; if [[ -f \$f.old ]]; then mv \$f.old \$f; else rm -f \$f; fi; exit 1; fi'"
}
# Mae's Caddyfile, or this outpost's site.
put_door() { if [[ -n "$IS_MAE" ]]; then put_caddyfile; else put_site; fi; }

# The site with Google sign-in at the door: Caddy asks oauth2-proxy about every request; without a
# session a page is sent to Google, and a call from the page is told 401. What's behind the door is
# $UPSTREAM's: to_mae (Mae, or the outpost named), or to_chart for the star chart.
UPSTREAM=to_mae
google_site() {
  cat <<EOF
$DOMAIN {
	handle /oauth2/* {
		reverse_proxy 127.0.0.1:4180 {
			header_up X-Real-IP {remote_host}
			header_up X-Forwarded-Uri {uri}
		}
	}
	handle {
		forward_auth 127.0.0.1:4180 {
			uri /oauth2/auth
			header_up X-Real-IP {remote_host}
			@out status 401
			handle_response @out {
				# Only a page being opened is sent to sign in, and it comes back to its path alone: a
				# query can hold the outpost's key (/events?t=...), and the address to come back to
				# goes through Google. A call from the page is told 401, marked as the relay's own,
				# so the page can tell "sign in with Google again" from "the key is no good".
				@page {
					method GET
					not path /api/* /events /events/*
				}
				handle @page {
					redir * /oauth2/start?rd={scheme}://{host}{path}
				}
				handle {
					header X-Outpost-Relay sign-in
					header Cache-Control no-store
					respond 401
				}
			}
		}
EOF
  "$UPSTREAM"
  printf '\t}\n'
  site_headers
  printf '}\n'
}

# Another outpost behind the Google sign-in Mae already has: oauth2-proxy's cookie is made to cover
# every name under the zone, and it may send you back to any of them after signing in. Google
# still returns to Mae's address, so the Google client needs nothing new.
google_outpost() {
  admin "systemctl is-active --quiet oauth2-proxy" || { echo "Google sign-in isn't on for Mae yet: run '$0 google' first." >&2; exit 1; }
  admin "sudo bash -s" <<EOF
set -euo pipefail
f=/etc/oauth2-proxy/oauth2-proxy.cfg
grep -q '^cookie_domains' "\$f" || echo 'cookie_domains = [".$ZONE"]' >> "\$f"
grep -q '^whitelist_domains' "\$f" || echo 'whitelist_domains = [".$ZONE"]' >> "\$f"
systemctl restart oauth2-proxy
EOF
  google_site | put_site
  say "Google sign-in is on at https://$DOMAIN (the same Google addresses as Mae). Next (if not yet): $0 install$FOR"
}

google() {
  [[ -n "$IS_MAE" ]] || { google_outpost; return; }
  local id secret emails cookie
  cat <<EOF
In Google Cloud Console (https://console.cloud.google.com/apis/credentials):
  OAuth consent screen: External, in Testing, with your Google address as a test user.
  Create credentials → OAuth client ID → Web application, with
    Authorized redirect URI: https://$DOMAIN/oauth2/callback
EOF
  read -rp "Client ID: " id
  read -rsp "Client secret (not shown): " secret; echo
  read -rp "Google addresses allowed in (comma-separated): " emails
  [[ "$id" == *.apps.googleusercontent.com ]] || { echo "That doesn't look like a Google client ID (…apps.googleusercontent.com)." >&2; exit 1; }
  [[ -n "$secret" && "$emails" == *@* ]] || { echo "Need the secret and at least one address." >&2; exit 1; }
  cookie="$(openssl rand -base64 32 | tr -- '+/' '-_')"

  say "Installing oauth2-proxy $OAUTH2_PROXY_VERSION on the server"
  admin "sudo bash -s" <<EOF
set -euo pipefail
if [[ "\$(/usr/local/bin/oauth2-proxy --version 2>/dev/null | awk '{print \$2}')" != "$OAUTH2_PROXY_VERSION" ]]; then
  t=\$(mktemp -d); cd "\$t"
  f=oauth2-proxy-$OAUTH2_PROXY_VERSION.linux-amd64.tar.gz
  curl -fsSLO "https://github.com/oauth2-proxy/oauth2-proxy/releases/download/$OAUTH2_PROXY_VERSION/\$f"
  curl -fsSLO "https://github.com/oauth2-proxy/oauth2-proxy/releases/download/$OAUTH2_PROXY_VERSION/\$f-sha256sum.txt"
  sha256sum -c "\$f-sha256sum.txt"
  tar xzf "\$f" && install -m 755 oauth2-proxy-$OAUTH2_PROXY_VERSION.linux-amd64/oauth2-proxy /usr/local/bin/oauth2-proxy
  cd / && rm -rf "\$t"
fi
id oauth2-proxy >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin oauth2-proxy
install -d -m 750 -o root -g oauth2-proxy /etc/oauth2-proxy
cat > /etc/systemd/system/oauth2-proxy.service <<'UNIT'
[Unit]
Description=oauth2-proxy (Google sign-in for Mae)
After=network-online.target
[Service]
User=oauth2-proxy
ExecStart=/usr/local/bin/oauth2-proxy --config=/etc/oauth2-proxy/oauth2-proxy.cfg
Restart=always
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
EOF

  # The secrets travel on stdin, never on a command line.
  { cat <<EOF
http_address = "127.0.0.1:4180"
reverse_proxy = true
provider = "google"
client_id = "$id"
client_secret = "$secret"
cookie_secret = "$cookie"
cookie_secure = true
cookie_samesite = "lax"
cookie_expire = "168h"
redirect_url = "https://$DOMAIN/oauth2/callback"
cookie_domains = [".$ZONE"]
whitelist_domains = [".$ZONE"]
authenticated_emails_file = "/etc/oauth2-proxy/emails"
upstreams = ["static://202"]
skip_provider_button = true
EOF
  } | admin "sudo bash -c 'umask 027; cat > /etc/oauth2-proxy/oauth2-proxy.cfg; chgrp oauth2-proxy /etc/oauth2-proxy/oauth2-proxy.cfg'"
  tr ',' '\n' <<<"$emails" | sed 's/^ *//; s/ *$//' | grep @ | tr 'A-Z' 'a-z' \
    | admin "sudo bash -c 'umask 027; cat > /etc/oauth2-proxy/emails; chgrp oauth2-proxy /etc/oauth2-proxy/emails'"
  admin "sudo systemctl enable --now oauth2-proxy >/dev/null 2>&1; sudo systemctl restart oauth2-proxy; sleep 2; systemctl is-active oauth2-proxy"

  google_site | put_caddyfile
  say "Google sign-in is on at https://$DOMAIN. Next (if not yet): $0 install"
}

password() {
  local pw pw2 hash
  read -rsp "Password for $DOMAIN (user: $DOOR_USER): " pw; echo
  read -rsp "Again: " pw2; echo
  [[ "$pw" == "$pw2" ]] || { echo "They don't match." >&2; exit 1; }
  [[ ${#pw} -ge 12 ]] || { echo "Use at least 12 characters." >&2; exit 1; }
  hash="$(printf '%s' "$pw" | admin "caddy hash-password")"
  # Mae's password replaces the Google sign-in; another outpost's leaves it on for the rest.
  [[ -n "$IS_MAE" ]] && admin "sudo systemctl disable --now oauth2-proxy >/dev/null 2>&1 || true"
  { printf '%s {\n\tbasic_auth {\n\t\t%s %s\n\t}\n' "$DOMAIN" "$DOOR_USER" "$hash"; to_mae; site_headers; printf '}\n'; } | put_door
  [[ -n "$IS_MAE" ]] && admin "sudo touch /etc/caddy/mae-password"
  say "Password set. Next: $0 install$FOR"
}

# This machine's tailnet name, when Tailscale is installed and connected (else nothing).
tailnet_name() {
  local t; t="$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)"
  [[ -x "$t" ]] || return 0
  "$t" status --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);if(j.BackendState==="Running")process.stdout.write(j.Self.DNSName.replace(/\.$/,""))}catch{}})' || true
}

# The outpost as the star chart knows it: Mae is this checkout's, the others go by their folder.
chart_id() { if [[ -n "$IS_MAE" ]]; then echo _here; else basename "$CAMP_DIR"; fi; }

# Ask the chart to start the outpost, as Enter on its page does (with the token its page carries,
# so it's asked from this machine only). It notes it, and starts it again whenever it starts.
chart_launch() {
  local tok
  tok="$(curl -fsS "http://127.0.0.1:$HUB_PORT/" 2>/dev/null | sed -n 's/.*name="hub-token" content="\([0-9a-zA-Z_-]*\)".*/\1/p' | head -1)"
  [[ -n "$tok" ]] || return 1
  curl -fsS -o /dev/null -m 150 -X POST -H "x-hub-token: $tok" -H "content-type: application/json" \
    -d "{\"id\":\"$(chart_id)\"}" "http://127.0.0.1:$HUB_PORT/api/launch"
}

need_chart() {
  job_loaded "$LABEL_CHART" || { echo "The star chart isn't kept running here, and it's what starts $OUTPOST_NAME now: run '$0 chart install' first." >&2; exit 1; }
}

# Outposts are started from the star chart, and nowhere else: the job the outpost used to run under
# on its own is taken away, and the chart starts the outpost in its place.
camp() {
  if [[ -n "$IS_MAE" && -n "$IS_MAC" ]]; then job_remove app.outpostmae.tailnet; fi   # the old Tailscale-only job
  job_loaded "$LABEL_CAMP" || return 0
  job_remove "$LABEL_CAMP"
  say "Took away $LABEL_CAMP: the star chart starts $OUTPOST_NAME now."
  local i; for i in 1 2 3 4 5 6 7 8 9 10; do listening "$CAMP_PORT" || break; sleep 1; done
  if job_loaded "$LABEL_CHART" && chart_launch; then say "The star chart has started $OUTPOST_NAME, and starts it again whenever it starts."
  else say "Launch $OUTPOST_NAME from the star chart (http://localhost:$HUB_PORT/): from then on it starts it again whenever it starts."; fi
}

install() {
  need_chart
  camp
  # The tunnel: its job starts it again whenever it drops (Wi-Fi gone, server rebooted…).
  job_put "$LABEL_TUNNEL" /usr/bin/ssh -N -i "$TUNNEL_KEY" \
    -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
    -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$DIR/known_hosts" -o BatchMode=yes \
    -R "127.0.0.1:$RELAY_PORT:127.0.0.1:$CAMP_PORT" "tunnel@$(ip_of)"
  say "Running. Logs: $DIR/*.log"
  listening "$CAMP_PORT" || say "$OUTPOST_NAME isn't running yet: launch it from the star chart (http://localhost:$HUB_PORT/)."
}

uninstall() {
  for l in "$LABEL_CAMP" "$LABEL_TUNNEL"; do job_remove "$l"; done
  say "Stopped the tunnel. $OUTPOST_NAME keeps running here: stop it from the star chart. (The server is still there; delete it in Lightsail when you're done with it.)"
}

link() {
  local token; token="$(cat "$CAMP_DIR/camp/.token")"
  curl -fsS -X POST -H "x-camp-token: $token" -H "content-type: application/json" -d '{}' "http://127.0.0.1:$CAMP_PORT/api/login/link" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const l=JSON.parse(s).link;console.log(l.replace(/^[^#]*/,"https://'"$DOMAIN"'/"))})'
}

# The star chart starts its outposts, so starting one again is starting the chart again.
restart() {
  chart_restart
}

status() {
  for l in "$LABEL_CHART" "$LABEL_TUNNEL"; do
    printf '%-28s %s\n' "$l" "$(job_state "$l")"
  done
  printf '%-28s %s\n' "$OUTPOST_NAME here (:$CAMP_PORT)" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$CAMP_PORT/")"
  printf '%-28s %s\n' "https://$DOMAIN" "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "https://$DOMAIN/" | cut -c1-60) (302 to /oauth2 = Google sign-in; 401 = password)"
}

# ---- the star chart ----

HUB_PORT="${HUB_PORT:-4700}"
CHART_DOMAIN="${RELAY_CHART_DOMAIN:-outposts.$ZONE}"
CHART_RELAY_PORT="$((HUB_PORT + 1000))"           # on the server, loopback only (an outpost's is its port + 1000, Mae's 4748)
CHART_TUNNEL_KEY="$DIR/chart-tunnel_ed25519"      # (not tunnel-<slug>_…: no outpost's slug can take it)
LABEL_CHART=app.outpostmae.chart
LABEL_CHART_TUNNEL=app.outpostmae.chart-tunnel    # (not ….chart.tunnel, which an outpost called Chart would have)
CHART_SITE="$SITES/_chart.caddy"                  # (an outpost's slug never starts with _)

# The part of the chart's site that hands requests to it. The chart answers to its own name
# (HUB_PROXY_NAMES on its job), so the Host header goes on as the browser sent it; the
# X-Forwarded-For Caddy adds tells the chart the request is from elsewhere, so it asks for its key.
to_chart() {
  cat <<EOF
		reverse_proxy 127.0.0.1:$CHART_RELAY_PORT {
			flush_interval -1
		}
EOF
}

chart_door() {
  admin "systemctl is-active --quiet oauth2-proxy" || { echo "Google sign-in isn't on for Mae yet: run '$0 google' first. The chart shares it." >&2; exit 1; }
  mkdir -p "$DIR"; chmod 700 "$DIR"
  [[ -f "$CHART_TUNNEL_KEY" ]] || ssh-keygen -q -t ed25519 -N "" -C "$NAME-chart-tunnel" -f "$CHART_TUNNEL_KEY"
  dns_point "$CHART_DOMAIN"
  local pub key; pub="$(cat "$CHART_TUNNEL_KEY.pub")"; key="$(awk '{print $2}' "$CHART_TUNNEL_KEY.pub")"
  say "The chart's tunnel key, and its site behind the Google sign-in"
  admin "sudo bash -s" <<EOF
set -euo pipefail
f=/home/tunnel/.ssh/authorized_keys
[[ -f "\$f" ]] || { echo "No tunnel account on the server yet: run '$0 server' first." >&2; exit 1; }
{ grep -vF "$key" "\$f" || true; echo 'restrict,port-forwarding,permitlisten="127.0.0.1:$CHART_RELAY_PORT",command="/bin/false" $pub'; } > "\$f.new"
mv "\$f.new" "\$f"; chown tunnel:tunnel "\$f"; chmod 600 "\$f"
# The Google sign-in's cookie covers every name under the zone, and may send you back to any of them.
c=/etc/oauth2-proxy/oauth2-proxy.cfg
grep -q '^cookie_domains' "\$c" || echo 'cookie_domains = [".$ZONE"]' >> "\$c"
grep -q '^whitelist_domains' "\$c" || echo 'whitelist_domains = [".$ZONE"]' >> "\$c"
systemctl restart oauth2-proxy
mkdir -p $SITES
grep -q '^import $SITES/' /etc/caddy/Caddyfile || printf '\nimport $SITES/*.caddy\n' >> /etc/caddy/Caddyfile
EOF
  # Checked with the rest of Caddy's config before it's reloaded, and put back as it was if refused.
  ( DOMAIN="$CHART_DOMAIN"; UPSTREAM=to_chart; google_site ) \
    | admin "sudo bash -c 'f=$CHART_SITE; [[ -f \$f ]] && cp \$f \$f.old; cat > \$f; if caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then rm -f \$f.old; systemctl reload caddy; else echo \"Caddy refused the chart's site.\" >&2; if [[ -f \$f.old ]]; then mv \$f.old \$f; else rm -f \$f; fi; exit 1; fi'"
  say "The chart's door is up at https://$CHART_DOMAIN. Next: $0 chart install"
}

# The chart's job, with its tunnel when its door is up (chart door); without one, the chart is kept
# running here for the outposts it starts, and is reached on this machine alone. Its outposts answer
# to this machine's tailnet name too, while Tailscale is connected (HUB_TAILNET), and a Mac is kept
# awake while it runs (caffeinate -s holds off sleep while on mains power). Starting it again stops
# its outposts; it notes them first, and starts them again as it comes back.
chart_install() {
  if listening "$HUB_PORT" && ! job_loaded "$LABEL_CHART"; then
    sleep 3
    listening "$HUB_PORT" && { echo "Something else is on port $HUB_PORT (npm start?). Stop it first." >&2; exit 1; }
  fi
  local door="" relay_at="https://{slug}.$ZONE/"; [[ -f "$CHART_TUNNEL_KEY" ]] && door=1
  # Through its door, the chart answers to its relay name, and sends you into each outpost at that
  # outpost's own relay address: mae.$ZONE for Mae, <slug>.$ZONE for the others (outpost.sh's SLUG).
  IS_CHART=1 HUB_PROXY_NAMES="${door:+$CHART_DOMAIN}" HUB_RELAY="${door:+$relay_at}" HUB_TAILNET="$(tailnet_name)" \
    job_put "$LABEL_CHART" ${KEEP_AWAKE[@]+"${KEEP_AWAKE[@]}"} "$(lasting_bin npm)" start -- --no-open
  if [[ -z "$door" ]]; then
    say "The chart is kept running here (no door yet, so this machine only). Logs: $DIR/$LABEL_CHART.log"
    return 0
  fi
  job_put "$LABEL_CHART_TUNNEL" /usr/bin/ssh -N -i "$CHART_TUNNEL_KEY" \
    -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
    -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$DIR/known_hosts" -o BatchMode=yes \
    -R "127.0.0.1:$CHART_RELAY_PORT:127.0.0.1:$HUB_PORT" "tunnel@$(ip_of)"
  say "Running. Logs: $DIR/$LABEL_CHART.log. Next: $0 chart link"
}

chart_link() {
  local keyfile="$REPO/camp/.chart-key"
  [[ -f "$keyfile" ]] || { echo "The chart has no key yet: it makes one when it starts with its relay name ('$0 chart install')." >&2; exit 1; }
  curl -fsS -X POST -H "x-hub-token: $(cat "$keyfile")" -H "content-type: application/json" -d '{}' "http://127.0.0.1:$HUB_PORT/api/login/link" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const l=JSON.parse(s).link;console.log(l.replace(/^[^#]*/,"https://'"$CHART_DOMAIN"'/"))})'
}

# Asked of the running chart, so it notes the outposts it has going and starts them again once
# it's back; one that doesn't answer (stuck) has its job started again, which can't.
chart_restart() {
  if listening "$HUB_PORT"; then
    (cd "$REPO" && HUB_PORT="$HUB_PORT" node --import tsx scripts/launch.ts --restart ${ANYWAY:+--anyway}) && return
    echo "The chart didn't take the restart (above)." >&2
    [[ -z "${ANYWAY:-}" ]] && { echo "To start its job again regardless, and stop the outposts it started: ANYWAY=1 $0 chart restart" >&2; exit 1; }
  fi
  job_restart "$LABEL_CHART"
  say "The chart's job is starting again. Logs: $DIR/$LABEL_CHART.log"
}

chart_status() {
  for l in "$LABEL_CHART" "$LABEL_CHART_TUNNEL"; do
    printf '%-28s %s\n' "$l" "$(job_state "$l")"
  done
  printf '%-28s %s\n' "The chart here (:$HUB_PORT)" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$HUB_PORT/")"
  printf '%-28s %s\n' "https://$CHART_DOMAIN" "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "https://$CHART_DOMAIN/" | cut -c1-60) (302 to /oauth2 = Google sign-in)"
}

chart_uninstall() {
  for l in "$LABEL_CHART" "$LABEL_CHART_TUNNEL"; do job_remove "$l"; done
  say "Stopped. (Its site is still on the server: delete $CHART_SITE there and reload Caddy to take it down.)"
}

if [[ "${1:-}" == chart ]]; then
  case "$CHART_CMD" in
    door|install|link|restart|status|uninstall) "chart_$CHART_CMD" ;;
    *) sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
  esac
  exit 0
fi

case "${1:-}" in
  create|server|google|password|install|camp|restart|uninstall|link|status) "$1" ;;
  *) sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
