// The camp's key as this server holds it (kept between starts: campToken in signin.service.ts), and
// whether what a request gave is that key.

import { sameSecret } from "../../utils/hash.js";
import { campToken } from "./signin.service.js";

export const TOKEN = campToken();

// Is this the camp's key? Compared in constant time, so how long a wrong one takes says nothing
// about how much of it was right.
export const isKey = (given: unknown): boolean => sameSecret(given, TOKEN);
