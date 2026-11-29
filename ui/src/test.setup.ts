// Run before each UI test file: what the page keeps from the camp (services/cache.service.ts) is
// forgotten after each test, so one test's answers aren't the next one's.
import { afterEach } from "vitest";
import { clearCache } from "./services/cache.service.ts";

afterEach(() => { clearCache(); });
