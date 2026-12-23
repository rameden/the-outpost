// The seven crew members every camp starts with, by handle. Kept apart from crew.service.ts (which reads
// camp/crew.json as it loads) so the star chart can count them without loading an outpost's crew.
export const BUILT_IN = ["quartermaster", "scout", "scribe", "artificer", "warden", "wizard", "surveyor"] as const;
// Velocity's own crew member, by handle. Not one of the seven: they are with the crew only while
// Velocity is on, they work Velocity and nothing else (nobody is sent a quest through them), and
// nothing that counts the crew an outpost starts with counts them.
export const OUTRIDER = "outrider";
