# The landing page (the author's runbook)

[← Back to the README](../README.md)

This is the author's own operations note for the public landing page of the copy of Outpost at `outpostmae.app`. It's kept here because the script is in the repository. If you want to reach your own outpost from elsewhere, see [Remote access](remote-access.md).

`docs/landing.html` (the Promo page) is the public page at `https://outpostmae.app`, `docs/index.html` (the Tour) is at `https://outpostmae.app/about`, `docs/films.html` (the Films page) is at `https://outpostmae.app/films` and `docs/parts.html` (the Parts Catalog, the design system's own site) is at `https://outpostmae.app/parts`: a private S3 bucket behind CloudFront, with a free ACM certificate, and Route 53 pointing the domain and `www` (which redirects) at it. It's all one CloudFormation stack, `infra/site.yaml`, in us-east-1. It only touches the apex and `www` records. For another domain, set `SITE_DOMAIN` (its hosted zone must be in the same account).

The first three pages are built files: `npm run site:build` writes them from `docs/site/`, and they are never edited by hand (the `update-tour-promo` skill has the whole way of changing them). They carry no font, picture or film: they link them as files beside them, so the site has those too, at `/fonts/` (the app's four cuts, from `ui/src/styles/fonts/`), `/shots/` (the screenshots in `docs/shots/` that the pages name) and `/films/<name>.html` (the eight films in `docs/films/`).

- `npm run site -- stage [folder]` writes the site as it would go up into a folder and stops. It needs no AWS: serve the folder to look before a deploy. It stops if a page names a font, a screenshot or a film that isn't there.
- `npm run site -- deploy` stages the same way, then uploads every staged file and clears CloudFront's cache. Run it after the pages, a screenshot or a film change.
- `npm run site -- setup` makes the stack the first time (5–15 minutes), or updates it after `infra/site.yaml` changes, then deploys. The template is what gives a font its `access-control-allow-origin: *` (a film in the Tour's sandboxed frame can't use one without it), answers `/films` with `films.html`, and sends an address that ends in a slash to the one without.
- `npm run site -- status` checks it from outside: the stack, DNS, each page, and whether a font is answered with that header.
