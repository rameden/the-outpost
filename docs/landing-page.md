# The landing page (the author's runbook)

[← Back to the README](../README.md)

This is the author's own operations note for the public landing page of the copy of Outpost at `outpostmae.app`. It's kept here because the script is in the repository. If you want to reach your own outpost from elsewhere, see [Remote access](remote-access.md).

`docs/landing.html` is the public page at `https://outpostmae.app`, and `docs/index.html` (the Tour) is at `https://outpostmae.app/about`: a private S3 bucket behind CloudFront, with a free ACM certificate, and Route 53 pointing the domain and `www` (which redirects) at it. It's all one CloudFormation stack, `infra/site.yaml`, in us-east-1. `npm run site -- setup` makes it the first time (5–15 minutes), `npm run site -- deploy` puts up both pages (with the film, favicon and screenshots they use) after you change them, and `npm run site -- status` checks it from outside. It only touches the apex and `www` records. For another domain, set `SITE_DOMAIN` (its hosted zone must be in the same account).
