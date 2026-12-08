import { createContext } from "react";
import type { FindingNow } from "../findingsDock.ts";

// What's become of the findings in the feed's reviews, by findingKey (findingsNow in
// findingsDock.ts): the list in a review locks the ones being fixed or fixed already, as the
// findings dock does, so they can't be sent to be fixed twice. Feed provides it.
export const FindingsNow = createContext<ReadonlyMap<string, FindingNow>>(new Map());
