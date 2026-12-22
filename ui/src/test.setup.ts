// Run before each UI test file: what the page keeps from the camp (services/cache.service.ts) is
// forgotten after each test, so one test's answers aren't the next one's. So are the attempts at
// sending something that are still open (services/sendonce.service.ts).
import { afterEach } from "vitest";
import { clearCache } from "./services/cache.service.ts";
import { forgetSends } from "./services/sendonce.service.ts";

afterEach(() => { clearCache(); forgetSends(); });
