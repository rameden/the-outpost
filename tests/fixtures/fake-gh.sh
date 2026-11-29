#!/bin/sh
# Stands in for the GitHub CLI in tests: its account commands, and enough of the rest to see
# which account a command ran as. The signed-in accounts are $FAKE_GH_ACCOUNTS (space-separated),
# each with the token "tok-<login>". The machine-wide active account is kept in $FAKE_GH_STATE
# (the first account until `auth switch` writes it: the camp never should, and tests check the
# file stays unwritten). Every other command is written to $FAKE_GH_LOG as "<login>: <arguments>",
# where the login is the one whose token it was given (GH_TOKEN), else the active one.
active=$(cat "$FAKE_GH_STATE" 2>/dev/null || echo "${FAKE_GH_ACCOUNTS%% *}")
if [ "$1 $2" = "auth status" ]; then
  # As the real one: given a token, that token's account is the one in use.
  using="$active"
  [ -n "$GH_TOKEN" ] && using="${GH_TOKEN#tok-}"
  printf '{"hosts":{"github.com":['
  sep=""
  for a in $FAKE_GH_ACCOUNTS; do
    [ "$a" = "$using" ] && on=true || on=false
    printf '%s{"login":"%s","active":%s,"state":"success","host":"github.com"}' "$sep" "$a" "$on"
    sep=","
  done
  printf ']}}\n'
  exit 0
fi
if [ "$1 $2" = "auth switch" ]; then
  shift 2
  while [ $# -gt 0 ]; do
    case "$1" in --user) user="$2"; shift ;; esac
    shift
  done
  echo "$user" > "$FAKE_GH_STATE"
  echo "✓ Switched active account for github.com to $user" >&2
  exit 0
fi
# One account's token, without switching to it (as the real one: it goes by --user, not GH_TOKEN).
if [ "$1 $2" = "auth token" ]; then
  shift 2
  user="$active"
  while [ $# -gt 0 ]; do
    case "$1" in --user) user="$2"; shift ;; esac
    shift
  done
  for a in $FAKE_GH_ACCOUNTS; do
    if [ "$a" = "$user" ]; then echo "tok-$a"; exit 0; fi
  done
  echo "no oauth token found for github.com account $user" >&2
  exit 1
fi
# Git asking for github.com's credentials: the token this gh was given, else the active account's.
if [ "$1 $2" = "auth git-credential" ]; then
  cat > /dev/null
  [ "$3" = "get" ] || exit 0
  printf 'protocol=https\nhost=github.com\nusername=x-access-token\npassword=%s\n' "${GH_TOKEN:-tok-$active}"
  exit 0
fi
if [ -n "$GH_TOKEN" ]; then who="${GH_TOKEN#tok-}"; else who="$active"; fi
[ -n "$FAKE_GH_LOG" ] && echo "$who: $*" >> "$FAKE_GH_LOG"
case "$1 $2" in
  "api user") echo "$who"; exit 0 ;;
  "pr create") echo "https://github.com/acme/web/pull/7"; exit 0 ;;
  "pr view") echo "no pull requests found for branch" >&2; exit 1 ;;
esac
echo "unexpected: $*" >&2; exit 2
