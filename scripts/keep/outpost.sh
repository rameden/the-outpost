# Which outpost scripts/keep/keep.sh works on. Sourced, not run.
#
# OUTPOST=<name> (or the name after the command: keep.sh install Work) picks one; with neither
# it's Tosche Station, exactly as before outposts. The outpost is found the way `npm run outpost` finds it
# (scripts/outpost.ts where): Tosche Station is this checkout, the others are ~/Outposts/<slug>/ with their
# own camp/outpost.json.
#
# Sets:
#   OUTPOST_NAME  Tosche Station, Work…  SLUG    tosche-station, work…
#   CAMP_PORT     where it listens       CAMP_DIR   its folder (camp/.token is in there)
#   IS_MAE        1 for this checkout's outpost (Tosche Station until it's renamed), else empty
#   LABEL_PREFIX  app.outpostmae for this checkout's outpost, app.outpostmae.<slug> for another

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

if [[ -z "${OUTPOST:-}" ]]; then
  OUTPOST_NAME="Tosche Station"; SLUG=tosche-station; CAMP_DIR="$REPO"; IS_MAE=1
  CAMP_PORT="${CAMP_PORT:-4747}"
else
  _kind=""
  IFS=$'\t' read -r OUTPOST_NAME SLUG CAMP_PORT CAMP_DIR _kind < <(cd "$REPO" && node --import tsx scripts/outpost.ts where "$OUTPOST") || true
  [[ -n "$_kind" ]] || exit 1   # outpost.ts has said why (no such outpost)
  IS_MAE=""; [[ "$_kind" == mae ]] && IS_MAE=1
  unset _kind
fi

if [[ -n "$IS_MAE" ]]; then LABEL_PREFIX="app.outpostmae"
else LABEL_PREFIX="app.outpostmae.$SLUG"; fi
