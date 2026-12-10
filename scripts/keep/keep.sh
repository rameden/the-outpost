#!/usr/bin/env bash
# Keep Outpost running on this machine: the star chart as a job, started at boot and started
# again whenever it stops, and the outposts it starts. For a machine nobody sits at, such as a NUC
# you reach with the desktop app's remote mode (its own SSH tunnel) or in LAN mode.
#
#   scripts/keep/keep.sh install       keep the star chart running (a Mac is kept awake while it runs)
#   scripts/keep/keep.sh start [Name]  have the chart start an outpost (Mae with no name), and take
#                                      away any job the outpost used to run under on its own
#   scripts/keep/keep.sh restart       start the chart again, and the outposts it had going
#                                      (as Restart in its page's Updates panel does)
#   scripts/keep/keep.sh status [Name] whether the chart's job runs, and the chart and the outpost answer
#   scripts/keep/keep.sh uninstall     stop the chart (and the outposts it started) and take its job away
#
# Outposts are started from the star chart and nothing else. Kept running as a job, it notes the
# outposts it has going and starts them again whenever it starts, so launch an outpost from the
# chart once (its page, or `start` here) and it's back after every reboot.
#
# The job is launchd's on macOS and a systemd user service on Linux (scripts/keep/service.sh),
# labelled app.outpostmae.chart, with its log in ~/.outpost-jobs. For a sign-in link to an outpost
# the chart started, whose own link goes to the log: npm run outpost -- link [Name]; for the chart
# from another machine in LAN mode: npm start -- --link.

set -euo pipefail

OUTPOST="${2:-${OUTPOST:-}}"
source "$(dirname "$0")/outpost.sh"   # OUTPOST_NAME, CAMP_PORT, CAMP_DIR, IS_MAE, LABEL_PREFIX

DIR="${OUTPOST_JOBS_DIR:-$HOME/.outpost-jobs}"
IS_CHART=1   # the job is the chart's, which finds the outposts where this shell does (OUTPOSTS_DIR)
source "$(dirname "$0")/service.sh"   # job_put, job_remove, job_restart, job_loaded, job_state, listening, lasting_bin, KEEP_AWAKE
HUB_PORT="${HUB_PORT:-4700}"
LABEL_CHART=app.outpostmae.chart

say() { printf '\033[1m%s\033[0m\n' "$*"; }

install() {
  if listening "$HUB_PORT" && ! job_loaded "$LABEL_CHART"; then
    sleep 3
    listening "$HUB_PORT" && { echo "Something else is on port $HUB_PORT (npm start?). Stop it first." >&2; exit 1; }
  fi
  job_put "$LABEL_CHART" ${KEEP_AWAKE[@]+"${KEEP_AWAKE[@]}"} "$(lasting_bin npm)" start -- --no-open
  say "The star chart is kept running. Log: $DIR/$LABEL_CHART.log. Next: $0 start [Name], or launch an outpost from its page."
}

# The outpost as the chart knows it: Mae is this checkout's, the others go by their folder.
chart_id() { if [[ -n "$IS_MAE" ]]; then echo _here; else basename "$CAMP_DIR"; fi; }

# Ask the chart to start the outpost, as Enter on its page does, with the chart's key (read from
# its file in this checkout, which is yours to read). It notes it, and starts it again whenever it starts.
start() {
  job_loaded "$LABEL_CHART" || { echo "The star chart isn't kept running here: run '$0 install' first." >&2; exit 1; }
  # A job the outpost ran under on its own, as older scripts made: the chart starts it now.
  if job_loaded "$LABEL_PREFIX.camp"; then
    job_remove "$LABEL_PREFIX.camp"
    say "Took away $LABEL_PREFIX.camp: the star chart starts $OUTPOST_NAME now."
    local i; for i in 1 2 3 4 5 6 7 8 9 10; do listening "$CAMP_PORT" || break; sleep 1; done
  fi
  listening "$HUB_PORT" || { echo "The star chart isn't answering on port $HUB_PORT yet. Try again in a moment, or see $DIR/$LABEL_CHART.log." >&2; exit 1; }
  # (The key goes to curl in a file it reads, not as an argument other commands here could see.)
  local key
  key="$(cat "$REPO/camp/.chart-key" 2>/dev/null | tr -d '[:space:]' || true)"
  [[ "$key" =~ ^[0-9a-f]{48}$ ]] || { echo "The star chart has no key yet ($REPO/camp/.chart-key): it makes one as it starts. Start its job again: ANYWAY=1 $0 restart" >&2; exit 1; }
  curl -fsS -o /dev/null -m 150 -X POST -H @<(printf 'x-hub-token: %s\n' "$key") -H "content-type: application/json" \
    -d "{\"id\":\"$(chart_id)\"}" "http://127.0.0.1:$HUB_PORT/api/launch" \
    || { echo "The star chart didn't take it: one started before this checkout's key was asked for, or from another checkout, doesn't. Start its job again: ANYWAY=1 $0 restart" >&2; exit 1; }
  say "The star chart has started $OUTPOST_NAME, and starts it again whenever it starts."
}

# Asked of the running chart, so it notes the outposts it has going and starts them again once
# it's back; one that doesn't answer (stuck) has its job started again, which can't.
restart() {
  if listening "$HUB_PORT"; then
    (cd "$REPO" && HUB_PORT="$HUB_PORT" node --import tsx scripts/launch.ts --restart ${ANYWAY:+--anyway}) && return
    echo "The chart didn't take the restart (above)." >&2
    [[ -z "${ANYWAY:-}" ]] && { echo "To start its job again regardless, and stop the outposts it started: ANYWAY=1 $0 restart" >&2; exit 1; }
  fi
  job_restart "$LABEL_CHART"
  say "The chart's job is starting again. Log: $DIR/$LABEL_CHART.log"
}

status() {
  printf '%-28s %s\n' "$LABEL_CHART" "$(job_state "$LABEL_CHART")"
  printf '%-28s %s\n' "The chart here (:$HUB_PORT)" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$HUB_PORT/")"
  printf '%-28s %s\n' "$OUTPOST_NAME here (:$CAMP_PORT)" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$CAMP_PORT/")"
}

uninstall() {
  job_remove "$LABEL_CHART"
  say "Stopped the star chart and took its job away."
}

case "${1:-}" in
  install|start|restart|status|uninstall) "$1" ;;
  *) sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
