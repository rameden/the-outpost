// The map eval's tasks (codemap.ts): thirty requests a crew member might be given in the large
// repo (code-repos.ts), each with the definitions it needs to see. Three kinds:
//   named     the request names the function it's about
//   described it names nothing: the right function shares some words with it ("pulling reviews
//             from upstream" is pullReviewsSync), or only its area ("shutting down the payments
//             service" is stopPaymentsService)
//   indirect  what's needed is a step away from anything the request says: through the `round`
//             re-export to roundToCent, or to the module a named one hands its work to. A map that
//             follows references finds these; matching names alone can't.

import { LARGE, definedIn, dependencyOf } from "./code-repos.ts";

export type Target = { file: string; name: string };
export type MapTask = { id: string; kind: "named" | "described" | "indirect"; task: string; targets: Target[] };

const gen = (area: string, kind: string, which: 0 | 1 = 0): Target => ({ file: `src/${area}/${kind}.mjs`, name: definedIn(area, kind)[which] });
const dep = (area: string, kind: string): Target => { const d = dependencyOf(area, kind); return { file: d.file, name: d.name }; };
const INVOICE: Target = { file: LARGE.invoice, name: "invoiceTotal" };
const REFUND: Target = { file: LARGE.refund, name: "refundAmount" };
const ROUND: Target = { file: LARGE.bug, name: "roundToCent" };

export const MAP_TASKS: MapTask[] = [
  // Named.
  { id: "n-billing-rules", kind: "named", task: "Make applyBillingRules skip lines with a quantity of zero.", targets: [gen("billing", "rules")] },
  { id: "n-shipping-store", kind: "named", task: "loadShippingStore should return null when there's nothing saved yet.", targets: [gen("shipping", "store")] },
  { id: "n-tax-explain", kind: "named", task: "Rename explainTaxRules to describeTaxRules and keep the old name working for now.", targets: [gen("tax", "rules", 1)] },
  { id: "n-warehouse-drain", kind: "named", task: "drainWarehouseQueue stops after one item; it should take everything waiting.", targets: [gen("warehouse", "queue", 1)] },
  { id: "n-search-fetch", kind: "named", task: "Add a five-second timeout to fetchSearchApi.", targets: [gen("search", "api")] },
  { id: "n-auth-deny", kind: "named", task: "denyAuthPolicy should log every refusal with the user's id.", targets: [gen("auth", "policy", 1)] },
  { id: "n-invoice", kind: "named", task: "invoiceTotal should leave out lines with a negative price.", targets: [INVOICE] },
  { id: "n-refund", kind: "named", task: "refundAmount keeps everything back when keptShare is over 1; cap it at 1.", targets: [REFUND] },
  { id: "n-column-total", kind: "named", task: "columnTotal rounds to one decimal place, and the reports want two.", targets: [{ file: "src/reports/totals.mjs", name: "columnTotal" }] },
  { id: "n-sessions-clear", kind: "named", task: "clearSessionsCache leaves expired sessions behind.", targets: [gen("sessions", "cache", 1)] },
  // Described.
  { id: "d-coupon-validate", kind: "described", task: "A coupon past its end date is still accepted at checkout.", targets: [gen("coupons", "validate")] },
  { id: "d-email-listen", kind: "described", task: "Listening for email events misses the first one after a restart.", targets: [gen("email", "events", 1)] },
  { id: "d-inventory-save", kind: "described", task: "Saving to the inventory store loses the last write when two come at once.", targets: [gen("inventory", "store", 1)] },
  { id: "d-reviews-format", kind: "described", task: "Formatting reviews as text drops the star rating.", targets: [gen("reviews", "format")] },
  { id: "d-locales-push", kind: "described", task: "Pushing locale changes to the upstream copy fails without saying so.", targets: [gen("locales", "sync", 1)] },
  { id: "d-media-raise", kind: "described", task: "Nobody can lift the cap on media uploads above ten megabytes.", targets: [gen("media", "limits", 1)] },
  { id: "d-catalog-parse", kind: "described", task: "Parsing catalog text breaks when a product name has a comma in it.", targets: [gen("catalog", "format", 1)] },
  { id: "d-notifications-post", kind: "described", task: "Posting to the notifications API sends the body twice.", targets: [gen("notifications", "api", 1)] },
  { id: "d-users-unmap", kind: "described", task: "Turning a user object back into a database row loses the email field.", targets: [gen("users", "mapper", 1)] },
  { id: "d-audit-write", kind: "described", task: "Writing the audit export to a file leaves it half written if the disk fills up.", targets: [gen("audit", "export")] },
  { id: "d-cart-enqueue", kind: "described", task: "Putting cart work in the queue blocks when the queue is full; enqueue should refuse instead.", targets: [gen("cart", "queue")] },
  { id: "d-payments-stop", kind: "described", task: "Shutting down the payments service leaves a timer running.", targets: [gen("payments", "service", 1)] },
  { id: "d-shipping-describe", kind: "described", task: "Describing a shipping model prints undefined for the weight.", targets: [gen("shipping", "model", 1)] },
  { id: "d-reviews-pull", kind: "described", task: "Pulling reviews from upstream ignores the ones that were deleted there.", targets: [gen("reviews", "sync")] },
  // Indirect.
  { id: "i-invoice-cent", kind: "indirect", task: "Invoices come out a cent short. Find where the rounding happens.", targets: [INVOICE, ROUND] },
  { id: "i-refund-cent", kind: "indirect", task: "refundAmount is a cent off on some amounts.", targets: [REFUND, ROUND] },
  { id: "i-money-round", kind: "indirect", task: "The round that billing imports from shared/money cuts amounts off instead of rounding them.", targets: [ROUND] },
  { id: "i-billing-explain", kind: "indirect", task: "explainBillingRules gives the wrong answer, and the fault is in the function it hands its work to.", targets: [gen("billing", "rules", 1), dep("billing", "rules")] },
  { id: "i-inventory-save", kind: "indirect", task: "saveInventoryStore is slow, and the time goes in what it calls.", targets: [gen("inventory", "store", 1), dep("inventory", "store")] },
  { id: "i-warehouse-drain", kind: "indirect", task: "After drainWarehouseQueue the next step throws: look at what it calls.", targets: [gen("warehouse", "queue", 1), dep("warehouse", "queue")] },
];
