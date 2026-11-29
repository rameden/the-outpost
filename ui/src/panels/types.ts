// What each of the records' panels is handed: the camp as it stands, and a way to ask for it afresh.

import type { CampState } from "../types/camp.ts";

export type Panel = { S: CampState; refresh: () => void };
