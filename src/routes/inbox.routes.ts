// The one route a person with no key can use: sending in a single bug report, with an upload link
// you made for them in the Browser panel (services/browser/reportlinks.service.ts).
//
// It is let in by the link alone (byLink: the route's rule, which runs before anything of the
// request is read, refuses it or uses the link up). It takes an upload and answers that it
// arrived: it reads nothing back, of the report or of anything else. With no link waiting it
// answers as an address that doesn't exist does. What arrives is trusted no further than a file
// from a stranger (services/browser/reportimport.service.ts).

import type { ReportLink } from "../shared/bugreport.js";
import { importReport, MAX_REPORT_ARCHIVE } from "../services/browser/reportimport.service.js";
import { claimReportLink, REPORT_INBOX } from "../services/browser/reportlinks.service.js";
import { fixableOr, readBytes, send } from "../utils/http.js";
import { post, type Ctx, type Route } from "./router.js";

export const inboxRoutes: Route[] = [
  // The report's archive as the body, Authorization: Bearer <the link's token> → { ok: true }.
  post(REPORT_INBOX, async ({ req, res, body: link }: Ctx<ReportLink>) => {
    importReport(await readBytes(req, MAX_REPORT_ARCHIVE), { via: "link", name: link.name });
    return send(res, 200, { ok: true });
  }, { byLink: claimReportLink, raw: true, bodyLimit: MAX_REPORT_ARCHIVE, fails: fixableOr(500) }),
];
