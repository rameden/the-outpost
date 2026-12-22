# Keeping a job running on this machine for scripts/keep/keep.sh:
# launchd on macOS, a systemd user service on Linux. Sourced after outpost.sh, not run.
#
#   job_put <label> <program> [args…]   write the job and (re)start it, now and at every boot
#   job_remove <label>                   stop it and take it away
#   job_restart <label>                  stop it and start it again, now
#   job_loaded <label>                   true when the job is there
#   job_state <label>                    what it's doing (running, active, failed…) or "not loaded"
#   listening <port>                     true when something on this machine listens on the port
#   lasting_bin <program>                its path, past a version manager's per-shell folder
#   KEEP_AWAKE                           an array to put before a program so this machine doesn't
#                                        sleep while it runs (caffeinate on macOS; empty on Linux,
#                                        where an always-on box masks sleep instead: see job_put)
#
# Each job runs from this checkout with node's folder on its PATH (a lasting one: lasting_bin),
# CAMP_PROXY_NAMES (a proxy on this machine, if you put one in front) and OUTPOSTS_DIR passed on
# when set, and its output appended to $DIR/<label>.log. It's started again whenever it
# stops (15 s apart), as KeepAlive does on a Mac. OUTPOST_SUPERVISED=1 tells what it runs so:
# the star chart can then restart itself when asked from its page, by exiting.
#
# On Linux the job is ~/.config/systemd/user/<label>.service, and lingering is turned on for you
# (loginctl enable-linger, with sudo if it has to) so it runs from boot, logged in or not.

UNITS="$HOME/.config/systemd/user"
AGENTS="$HOME/Library/LaunchAgents"
if [[ "$(uname -s)" == Darwin ]]; then IS_MAC=1; KEEP_AWAKE=(/usr/bin/caffeinate -is)
else IS_MAC=""; KEEP_AWAKE=(); fi

# Where a program is, as a path that lasts past this shell. fnm puts the Node it picked on PATH
# through a folder of this shell's own (…/fnm_multishells/<pid>_<time>/bin, under /run/user or a
# temp folder) that's gone at the next boot, and a job written with it would never start again; for
# a folder like that, the real one it points to. Any other path is kept as it is, so Homebrew's
# /opt/homebrew/bin/node still follows upgrades.
lasting_bin() {
  local p; p="$(command -v "$1")" || { echo "$1 isn't on PATH." >&2; return 1; }
  case "$p" in
    */fnm_multishells/*|/run/*|/tmp/*) echo "$(cd -P "$(dirname "$p")" && pwd -P)/$(basename "$p")" ;;
    *) echo "$p" ;;
  esac
}

job_path() {
  local extra=/usr/local/bin node; [[ -n "$IS_MAC" ]] && extra=/opt/homebrew/bin
  node="$(lasting_bin node)" || exit 1
  echo "$(dirname "$node"):$HOME/.local/bin:$extra:/usr/bin:/bin:/usr/sbin:/sbin"
}

plist() { # label, then the program and its arguments
  local label="$1"; shift
  printf '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n'
  printf '  <key>Label</key><string>%s</string>\n  <key>ProgramArguments</key><array>\n' "$label"
  for a in "$@"; do printf '    <string>%s</string>\n' "$a"; done
  printf '  </array>\n  <key>WorkingDirectory</key><string>%s</string>\n' "$REPO"
  printf '  <key>EnvironmentVariables</key><dict>\n    <key>PATH</key><string>%s</string>\n' "$(job_path)"
  printf '    <key>OUTPOST_SUPERVISED</key><string>1</string>\n'
  local v; for v in CAMP_PROXY_NAMES CAMP_CMD_MEMORY CAMP_GIT_LIMIT; do
    [[ -n "${!v:-}" ]] && printf '    <key>%s</key><string>%s</string>\n' "$v" "${!v}"
  done
  # So `npm run outpost -- start` (and the star chart) finds the outposts where this shell does.
  [[ ( -z "$IS_MAE" || -n "${IS_CHART:-}" ) && -n "${OUTPOSTS_DIR:-}" ]] && printf '    <key>OUTPOSTS_DIR</key><string>%s</string>\n' "$OUTPOSTS_DIR"
  printf '  </dict>\n'
  printf '  <key>RunAtLoad</key><true/>\n  <key>KeepAlive</key><true/>\n  <key>ThrottleInterval</key><integer>15</integer>\n'
  printf '  <key>StandardOutPath</key><string>%s/%s.log</string>\n  <key>StandardErrorPath</key><string>%s/%s.log</string>\n' "$DIR" "$label" "$DIR" "$label"
  printf '</dict></plist>\n'
}

# One word for a unit file, in double quotes, with what systemd would otherwise expand escaped.
sd_quote() { printf '"%s"' "$(printf '%s' "$1" | sed -e 's/[\\"]/\\&/g' -e 's/%/%%/g' -e 's/\$/$$/g')"; }

unit() { # label, then the program and its arguments
  local label="$1" a cmd=""; shift
  for a in "$@"; do cmd+="${cmd:+ }$(sd_quote "$a")"; done
  printf '[Unit]\nDescription=Outpost: %s\n# Keep starting it again however often it stops, as KeepAlive does on a Mac.\nStartLimitIntervalSec=0\n\n' "$label"
  printf '[Service]\nWorkingDirectory=%s\nExecStart=%s\n' "$REPO" "$cmd"
  printf 'Environment=%s\n' "$(sd_quote "PATH=$(job_path)")"
  printf 'Environment=OUTPOST_SUPERVISED=1\n'
  local v; for v in CAMP_PROXY_NAMES CAMP_CMD_MEMORY CAMP_GIT_LIMIT; do
    [[ -n "${!v:-}" ]] && printf 'Environment=%s\n' "$(sd_quote "$v=${!v}")"
  done
  [[ ( -z "$IS_MAE" || -n "${IS_CHART:-}" ) && -n "${OUTPOSTS_DIR:-}" ]] && printf 'Environment=%s\n' "$(sd_quote "OUTPOSTS_DIR=$OUTPOSTS_DIR")"
  # Out of memory, the kernel kills one process: without this systemd then stops the whole unit,
  # the chart and every outpost, for what one command did.
  printf 'OOMPolicy=continue\n'
  printf 'Restart=always\nRestartSec=15\n'
  printf 'StandardOutput=append:%s/%s.log\nStandardError=append:%s/%s.log\n\n' "$DIR" "$label" "$DIR" "$label"
  printf '[Install]\nWantedBy=default.target\n'
}

sd() { systemctl --user "$@"; }

# Linux: the user's own systemd must be there, and lingering on, so the jobs start at boot and
# keep running after you log out.
sd_ready() {
  sd show-environment >/dev/null 2>&1 || { echo "No systemd user session here. Log in to this machine over SSH or at its console (not with su or sudo -u), and run this again." >&2; exit 1; }
  if [[ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]]; then
    loginctl enable-linger "$USER" 2>/dev/null || {
      printf '\033[1m%s\033[0m\n' "Asking sudo to let your jobs run while you're logged out (loginctl enable-linger)"
      sudo loginctl enable-linger "$USER"
    }
  fi
}

job_put() {
  local label="$1"; mkdir -p "$DIR"
  if [[ -n "$IS_MAC" ]]; then
    mkdir -p "$AGENTS"
    plist "$@" > "$AGENTS/$label.plist"
    launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$AGENTS/$label.plist"
  else
    sd_ready
    mkdir -p "$UNITS"
    unit "$@" > "$UNITS/$label.service"
    sd daemon-reload
    sd enable --quiet "$label.service"
    sd restart "$label.service"
    # An always-on box shouldn't sleep; caffeinate's job on a Mac is the machine's own setting here.
    [[ "$(systemctl is-enabled suspend.target 2>/dev/null)" == masked ]] \
      || echo "Note: this machine can still go to sleep. For an always-on box: sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target" >&2
  fi
}

job_remove() {
  local label="$1"
  if [[ -n "$IS_MAC" ]]; then
    launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
    rm -f "$AGENTS/$label.plist"
  elif [[ -f "$UNITS/$label.service" ]]; then
    sd disable --now "$label.service" >/dev/null 2>&1 || true
    rm -f "$UNITS/$label.service"
    sd daemon-reload 2>/dev/null || true
  fi
}

job_restart() {
  job_loaded "$1" || { echo "There's no job $1 on this machine." >&2; return 1; }
  if [[ -n "$IS_MAC" ]]; then launchctl kickstart -k "gui/$(id -u)/$1"
  else sd restart "$1.service"; fi
}

job_loaded() {
  if [[ -n "$IS_MAC" ]]; then launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1
  else [[ -f "$UNITS/$1.service" ]]; fi
}

job_state() {
  if ! job_loaded "$1"; then echo "not loaded"
  elif [[ -n "$IS_MAC" ]]; then launchctl print "gui/$(id -u)/$1" 2>/dev/null | awk '/state =/{print $3; exit}'
  else sd is-active "$1.service" 2>/dev/null || true; fi
}

listening() {
  if command -v lsof >/dev/null; then lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null
  else ss -Hltn "sport = :$1" 2>/dev/null | grep -q .; fi
}
