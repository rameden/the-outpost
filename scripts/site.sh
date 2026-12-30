#!/usr/bin/env bash
# The public site at https://outpostmae.app, from your own AWS account: the Promo page
# (docs/landing.html) at /, the Tour (docs/index.html) at /about, the Films page (docs/films.html)
# at /films and the Parts Catalog (docs/parts.html) at /parts, with what they load beside them:
# the fonts at /fonts/, the screenshots at /shots/ and the films at /films/<name>.html.
#
#   visitor ──HTTPS──▶ CloudFront (ACM certificate) ──▶ private S3 bucket (index.html, about.html, …)
#                ▲
#   Route 53: outpostmae.app and www.outpostmae.app → CloudFront (www redirects to the bare domain)
#
# Everything is one CloudFormation stack (infra/site.yaml) in us-east-1, the one region CloudFront
# takes certificates from. Only the apex and www records are touched: subdomains and anything
# else in the zone are left as they are.
#
#   scripts/site.sh setup    make (or update) the stack, then put the pages up; first run ~5–15 minutes
#   scripts/site.sh deploy   put the current pages up and clear CloudFront's cache
#   scripts/site.sh status   the stack, the DNS answers, and whether the pages answer over HTTPS
#   scripts/site.sh stage [folder]   write the site as deploy would put it up into a folder (a new
#                            temporary one when none is named) and stop: nothing is uploaded, and
#                            it needs no AWS at all. Serve the folder to look before a deploy.
#
# The three pages are built files (npm run site:build writes them from docs/site/). What goes up
# with them is what they name and nothing else: a font, a screenshot or a film a page names that
# isn't there stops the deploy before anything is uploaded.
#
# setup, deploy and status need the AWS CLI signed in to the account that holds the hosted zone
# (aws login, or AWS_PROFILE=… for another profile). Settings: SITE_DOMAIN (default outpostmae.app)
# and SITE_STACK (default outpostmae-site).

set -euo pipefail

DOMAIN="${SITE_DOMAIN:-outpostmae.app}"
STACK="${SITE_STACK:-outpostmae-site}"
REGION=us-east-1
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEMPLATE="$ROOT/infra/site.yaml"
DOCS="$ROOT/docs"
FONTS="$ROOT/ui/src/styles/fonts"   # the app's own, which the pages and the films are set in

say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

signed_in() {
  aws sts get-caller-identity --query Account --output text >/dev/null 2>&1 \
    || die "The AWS CLI isn't signed in. Run: aws login   (or set AWS_PROFILE to a profile that is)"
}

zone_id() {
  local id name
  read -r id name < <(aws route53 list-hosted-zones-by-name --dns-name "$DOMAIN" --max-items 1 \
    --query 'HostedZones[0].[Id,Name]' --output text)
  [[ "$name" == "$DOMAIN." ]] || die "No Route 53 hosted zone for $DOMAIN in this account (found: ${name:-none})."
  echo "${id#/hostedzone/}"
}

output() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

stack_exists() { aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" >/dev/null 2>&1; }

# The stack makes the apex and www records itself, and CloudFormation won't take over a record
# that's already there. Say which ones are in the way before it starts, not 10 minutes in.
check_records_free() {
  local zone="$1" taken
  taken="$(aws route53 list-resource-record-sets --hosted-zone-id "$zone" --output text \
    --query "ResourceRecordSets[?(Name=='$DOMAIN.' || Name=='www.$DOMAIN.') && (Type=='A' || Type=='AAAA' || Type=='CNAME')].[Name,Type]")"
  if [[ -n "$taken" ]]; then
    printf '%s\n' "These records already exist and the stack needs to make them itself:" "$taken" \
      "Delete them in Route 53 (console → Hosted zones → $DOMAIN), then run this again." >&2
    exit 1
  fi
}

cmd_setup() {
  signed_in
  local zone; zone="$(zone_id)"
  say "Hosted zone for $DOMAIN: $zone"
  if ! stack_exists; then check_records_free "$zone"; fi
  say "Making the stack $STACK in $REGION (the certificate and CloudFront take a while the first time)…"
  aws cloudformation deploy --region "$REGION" --stack-name "$STACK" --template-file "$TEMPLATE" \
    --parameter-overrides "DomainName=$DOMAIN" "HostedZoneId=$zone" --no-fail-on-empty-changeset
  cmd_deploy
}

# Every file of one kind the given pages name, one a line: `named shots a.html b.html` prints
# plan-light.webp, plan-dark.webp… (A page writes them as shots/<name>, a film as ../fonts/<name>.)
named() {
  local kind="$1" ext; shift
  case "$kind" in fonts) ext=woff2 ;; shots) ext=webp ;; films) ext=html ;; esac
  { grep -ohE "(^|[^a-z0-9.-])$kind/[a-z0-9-]+\\.$ext" "$@" || true; } | sed -E "s|.*$kind/||" | sort -u
}

# The site as it goes up, written into the folder given: the pages with their links pointed at the
# public addresses, and beside them every font, screenshot and film they name. No AWS. It stops,
# with nothing half-made left to upload, when a page or a file a page names isn't there.
stage() {
  local out="$1" f
  for f in landing.html index.html films.html parts.html brand/favicon.svg og.png; do [[ -f "$DOCS/$f" ]] || die "No file at $DOCS/$f"; done
  mkdir -p "$out/films" "$out/brand" "$out/shots" "$out/fonts"
  # The Promo page is the home page; its links to the Tour go to /about.
  sed -e 's|href="index.html"|href="/about"|g' "$DOCS/landing.html" > "$out/index.html"
  # The Tour, at /about. Served by no outpost, it wears the Guild pack and its logo goes to the top
  # of the page. Its links to the Films page go to /films, and to the Promo page to / on this site.
  sed -e 's|href="films.html|href="/films|g' -e 's|href="https://outpostmae.app/"|href="/"|g' "$DOCS/index.html" > "$out/about.html"
  # The Films page, at /films. Its links to the Tour go to /about, and to the Promo page to /.
  sed -e 's|href="index.html"|href="/about"|g' -e 's|href="https://outpostmae.app/"|href="/"|g' "$DOCS/films.html" > "$out/films.html"
  # The Parts Catalog (scripts/parts-site.ts writes it): one file with everything in it. Its links
  # to the Tour and the Promo page go to /about and /.
  sed -e 's|href="index.html"|href="/about"|g' -e 's|href="landing.html"|href="/"|g' "$DOCS/parts.html" > "$out/parts.html"
  local pages=("$out/index.html" "$out/about.html" "$out/films.html") name missing=""
  # The films the pages frame and link: each is a page of its own, at /films/<name>.html.
  for name in $(named films "${pages[@]}"); do
    if [[ -f "$DOCS/films/$name" ]]; then cp "$DOCS/films/$name" "$out/films/"; else missing+="  docs/films/$name"$'\n'; fi
  done
  # The screenshots the pages show: the ones they name, and no others from docs/shots.
  for name in $(named shots "${pages[@]}"); do
    if [[ -f "$DOCS/shots/$name" ]]; then cp "$DOCS/shots/$name" "$out/shots/"; else missing+="  docs/shots/$name"$'\n'; fi
  done
  # The fonts the pages and the films are set in: the app's own, at /fonts/.
  local films=(); for f in "$out"/films/*.html; do [[ -f "$f" ]] && films+=("$f"); done
  for name in $(named fonts "${pages[@]}" ${films[@]+"${films[@]}"}); do
    if [[ -f "$FONTS/$name" ]]; then cp "$FONTS/$name" "$out/fonts/"; else missing+="  ui/src/styles/fonts/$name"$'\n'; fi
  done
  [[ -z "$missing" ]] || die "The pages name files that aren't there. Nothing was uploaded."$'\n'"$missing"
  # The favicon, the picture a link preview shows (og:image: the mark and the name, 1200x630), and
  # what a crawler may read.
  cp "$DOCS/brand/favicon.svg" "$out/brand/"
  cp "$DOCS/og.png" "$out/og.png"
  printf 'User-agent: *\nAllow: /\n' > "$out/robots.txt"
}

# The staged files as addresses under the folder, one a line, in a fixed order.
staged() { (cd "$1" && find . -type f | sed 's|^\./||' | LC_ALL=C sort); }

cmd_stage() {
  local out="${1:-}"
  if [[ -z "$out" ]]; then out="$(mktemp -d)"; else mkdir -p "$out"; [[ -z "$(ls -A "$out")" ]] || die "$out isn't empty. Name a new folder, or none for a temporary one."; fi
  stage "$out"
  staged "$out"
  say "Staged in $out: $(staged "$out" | wc -l | tr -d ' ') files, $(du -sk "$out" | cut -f1) KB. Nothing was uploaded."
}

cmd_deploy() {
  signed_in
  stack_exists || die "No stack $STACK yet. Run: scripts/site.sh setup"
  local bucket dist
  bucket="$(output BucketName)"; dist="$(output DistributionId)"
  out="$(mktemp -d)"; trap 'rm -rf "$out"' EXIT   # global: the trap runs after this function returns
  stage "$out"
  say "Uploading to s3://$bucket …"
  put() { aws s3 cp "$out/$1" "s3://$bucket/$1" --region "$REGION" --content-type "$2" --cache-control "$3" --only-show-errors; }
  local html="text/html; charset=utf-8" short="public, max-age=300" long="public, max-age=86400" f
  for f in $(staged "$out"); do
    case "$f" in
      *.html) put "$f" "$html" "$short" ;;
      *.woff2) put "$f" "font/woff2" "$long" ;;
      *.webp) put "$f" "image/webp" "$long" ;;
      *.svg) put "$f" "image/svg+xml" "$long" ;;
      *.png) put "$f" "image/png" "$long" ;;
      robots.txt) put "$f" "text/plain; charset=utf-8" "$long" ;;
      *) die "Staged $f, and nothing says what kind of file it is." ;;
    esac
  done
  say "Clearing CloudFront's cache…"
  aws cloudfront create-invalidation --distribution-id "$dist" --paths "/*" \
    --query Invalidation.Id --output text >/dev/null
  say "Up: https://$DOMAIN/  (new edges pick it up within a minute or two)"
}

cmd_status() {
  signed_in
  if stack_exists; then
    aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" \
      --query 'Stacks[0].[StackName,StackStatus]' --output text
    echo "CloudFront: $(output DistributionDomain)"
  else
    echo "No stack $STACK yet."
  fi
  echo "DNS $DOMAIN: $(dig +short "$DOMAIN" A | head -3 | tr '\n' ' ')"
  echo "DNS www.$DOMAIN: $(dig +short "www.$DOMAIN" A | head -3 | tr '\n' ' ')"
  echo "https://$DOMAIN/ → $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$DOMAIN/" || echo 'no answer')"
  echo "https://$DOMAIN/about → $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$DOMAIN/about" || echo 'no answer')"
  echo "https://$DOMAIN/films → $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$DOMAIN/films" || echo 'no answer')"
  echo "https://$DOMAIN/parts → $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$DOMAIN/parts" || echo 'no answer')"
  # A font, asked for as a film in the Tour's sandboxed frame asks: the answer has to say any origin may read it.
  echo "https://$DOMAIN/fonts/outpost-sans-regular.woff2 → $(curl -s -o /dev/null -H 'Origin: null' -w '%{http_code}' --max-time 10 "https://$DOMAIN/fonts/outpost-sans-regular.woff2" || echo 'no answer'), access-control-allow-origin: $(curl -s -o /dev/null -D - -H 'Origin: null' --max-time 10 "https://$DOMAIN/fonts/outpost-sans-regular.woff2" | tr -d '\r' | awk -F': ' 'tolower($1)=="access-control-allow-origin"{print $2}' | head -1)"
  echo "https://www.$DOMAIN/ → $(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 10 "https://www.$DOMAIN/" || echo 'no answer')"
}

case "${1:-}" in
  setup) cmd_setup ;;
  deploy) cmd_deploy ;;
  status) cmd_status ;;
  stage) cmd_stage "${2:-}" ;;
  *) sed -n '2,29p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
