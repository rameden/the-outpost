#!/usr/bin/env bash
# Keep Mae (or another outpost, or the star chart) running on this machine: started at boot,
# started again whenever it stops. For a machine nobody sits at, such as a NUC you reach with the
# desktop app's remote mode (its own SSH tunnel) or in LAN mode.
#
#   scripts/keep/keep.sh install    keep Mae running (the built page, as npm run ui:serve)
#   scripts/keep/keep.sh restart    start Mae again, as it's kept (over SSH, when its page won't do)
#   scripts/keep/keep.sh uninstall  stop it and take its job away
#   scripts/keep/keep.sh status     whether its job runs and its page answers
#
# The star chart (scripts/launch.ts, every outpost on this machine and a way into each):
#
#   scripts/keep/keep.sh chart install    keep the chart running
#   scripts/keep/keep.sh chart restart    start the chart again, and the outposts it had going
#                                         (as Restart in its page's Updates panel does)
#   scripts/keep/keep.sh chart status     whether its job runs and its page answers
#   scripts/keep/keep.sh chart uninstall  stop it and take its job away
#
# Other outposts: name one after the command (or OUTPOST=Work) and every command works on it
# instead of Mae. Its job runs `npm run outpost -- start Work` from this checkout.
#
# The jobs are launchd's on macOS and systemd user services on Linux (scripts/keep/service.sh),
# labelled app.outpostmae.camp (Mae), app.outpostmae.<slug>.camp and app.outpostmae.chart, with
# their logs in ~/.outpost-jobs. For a sign-in link to an outpost kept this way, whose own link
# goes to its log: npm run outpost -- link [Name]; for the chart: npm start -- --link.

set -euo pipefail

# (`chart <command>`: the chart, run from this checkout, so outpost.sh is left on Mae.)
if [[ "${1:-}" == chart ]]; then CHART_CMD="${2:-}"; OUTPOST=""
else CHART_CMD=""; OUTPOST="${2:-${OUTPOST:-}}"; fi
source "$(dirname "$0")/outpost.sh"   # OUTPOST_NAME, SLUG, CAMP_PORT, CAMP_DIR, IS_MAE, LABEL_PREFIX

DIR="${OUTPOST_JOBS_DIR:-$HOME/.outpost-jobs}"
source "$(dirname "$0")/service.sh"   # job_put, job_remove, job_restart, job_loaded, job_state, listening, lasting_bin, KEEP_AWAKE
LABEL_CAMP="$LABEL_PREFIX.camp"

say() { printf '\033[1m%s\033[0m\n' "$*"; }

install() {
  if listening "$CAMP_PORT" && ! job_loaded "$LABEL_CAMP"; then
    sleep 3
    listening "$CAMP_PORT" && { echo "Something else is on port $CAMP_PORT ($([[ -n "$IS_MAE" ]] && echo "npm run ui" || echo "npm run outpost -- start $OUTPOST_NAME")?). Stop it first." >&2; exit 1; }
  fi
  # The built page, kept awake on a Mac (caffeinate -s holds off sleep while on mains power).
  if [[ -n "$IS_MAE" ]]; then
    job_put "$LABEL_CAMP" ${KEEP_AWAKE[@]+"${KEEP_AWAKE[@]}"} "$(lasting_bin npm)" run ui:serve
  else
    job_put "$LABEL_CAMP" ${KEEP_AWAKE[@]+"${KEEP_AWAKE[@]}"} "$(lasting_bin npm)" run outpost -- start "$OUTPOST_NAME"
  fi
  say "Running. Log: $DIR/$LABEL_CAMP.log"
}

uninstall() {
  job_remove "$LABEL_CAMP"
  say "Stopped."
}

restart() {
  job_restart "$LABEL_CAMP"
  say "$OUTPOST_NAME is starting again. Log: $DIR/$LABEL_CAMP.log"
}

status() {
  printf '%-28s %s\n' "$LABEL_CAMP" "$(job_state "$LABEL_CAMP")"
  printf '%-28s %s\n' "$OUTPOST_NAME here (:$CAMP_PORT)" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$CAMP_PORT/")"
}

# ---- the star chart ----

HUB_PORT="${HUB_PORT:-4700}"
LABEL_CHART=app.outpostmae.chart

chart_install() {
  if listening "$HUB_PORT" && ! job_loaded "$LABEL_CHART"; then
    sleep 3
    listening "$HUB_PORT" && { echo "Something else is on port $HUB_PORT (npm start?). Stop it first." >&2; exit 1; }
  fi
  IS_CHART=1 job_put "$LABEL_CHART" "$(lasting_bin npm)" start -- --no-open
  say "Running. Log: $DIR/$LABEL_CHART.log"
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
  say "The chart's job is starting again. Log: $DIR/$LABEL_CHART.log"
}

chart_status() {
  printf '%-28s %s\n' "$LABEL_CHART" "$(job_state "$LABEL_CHART")"
  printf '%-28s %s\n' "The chart here (:$HUB_PORT)" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$HUB_PORT/")"
}

chart_uninstall() {
  job_remove "$LABEL_CHART"
  say "Stopped."
}

if [[ "${1:-}" == chart ]]; then
  case "$CHART_CMD" in
    install|restart|status|uninstall) "chart_$CHART_CMD" ;;
    *) sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
  esac
  exit 0
fi

case "${1:-}" in
  install|restart|uninstall|status) "$1" ;;
  *) sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
