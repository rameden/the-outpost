// The one route a person with no key can use: sending in a single bug report, with an upload link
// you made for them in the Browser panel (services/browser/reportlinks.service.ts).
//
// It is let in by the link alone (byLink: the route's rule, which runs before anything of the
// request is read, and refuses it or holds the link for this upload). The link is used up once
// the report has been taken in; an upload that comes to nothing leaves it good for another try.
// It takes an upload and answers that it arrived: it reads nothing back, of the report or of
// anything else. With no link waiting it answers as an address that doesn't exist does. What
// arrives is trusted no further than a file from a stranger
// (services/browser/reportimport.service.ts). The page is told a report came in (the feed says
// so, by the name you gave the link: nothing the sender wrote is put there).

import { importReport, MAX_REPORT_ARCHIVE } from "../services/browser/reportimport.service.js";
import { claimReportLink, holdsReportLink, REPORT_INBOX, settleReportLink, type ClaimedLink } from "../services/browser/reportlinks.service.js";
import { emit } from "../services/run/events.service.js";
import { fixableOr, readBytes, refuse, send } from "../utils/http.js";
import { post, type Ctx, type Route } from "./router.js";

export const inboxRoutes: Route[] = [
  // The report's archive as the body, Authorization: Bearer <the link's token> → { ok: true }.
  post(REPORT_INBOX, async ({ req, res, body: link }: Ctx<ClaimedLink>) => {
    try {
      const archive = await readBytes(req, MAX_REPORT_ARCHIVE);
      // (Nothing is waited for between this and the link being used up: one link takes in one report.)
      if (!holdsReportLink(link.id, link.claim)) throw refuse(409, "This upload took too long: the link has since been used, or gone to another upload. Ask for a new one if the report didn't arrive.");
      importReport(archive, { via: "link", name: link.name });
    } catch (e) { settleReportLink(link.id, false, link.claim); throw e; }
    settleReportLink(link.id, true, link.claim);
    emit({ type: "changed", what: "reports" });
    emit({ type: "notice", who: "Browser", emoji: "🐞", depth: 0, text: `A bug report came in through the upload link${link.name ? ` ${JSON.stringify(link.name)}` : ""}. It's with the bug reports in the Browser panel, marked as sent in.` });
    return send(res, 200, { ok: true });
  }, { byLink: claimReportLink, raw: true, bodyLimit: MAX_REPORT_ARCHIVE, fails: fixableOr(500) }),
];
