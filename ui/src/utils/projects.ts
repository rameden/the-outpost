// The conversations filed under one project: its page lists them, and the projects page counts them.
import type { CampState } from "../types/camp.ts";

export const ofProject = (S: CampState, id: string) => S.history.conversations.filter((c) => c.project === id);
