// On the subscription: read the plan's usage as the camp starts, and again whenever the page asks
// for its state and the figures are more than five minutes old (it costs nothing; see refreshPlanUsage).

import { refreshPlanUsage } from "../../providers/claude-code.provider.js";
import { usageMeasuredAt } from "../../stores/limits.store.js";
import { campRuntime } from "./settings.service.js";

const USAGE_STALE = 5 * 60_000;
export const freshenUsage = () => { if (campRuntime() === "claude-code" && Date.now() - usageMeasuredAt() > USAGE_STALE) void refreshPlanUsage(); };
