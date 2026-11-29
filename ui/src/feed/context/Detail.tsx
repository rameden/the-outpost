import { createContext } from "react";
import type { FeedDetail } from "../condense.ts";

// Condensed (the default) folds the behind-the-scenes lines into one per stretch (condense.ts);
// detailed shows every one.
export const Detail = createContext<FeedDetail>("condensed");
