// Small error helpers several parts of the camp had each written out for themselves.
//
// Pure: no Node APIs and no imports.

// An error the person can put right (a bad name, a missing line): the server answers it with a 400 and
// its message, not a 500.
export const fixable = (message: string) => Object.assign(new Error(message), { fixable: true });

// What went wrong, in one short line for a note or the feed: an error's message (or the thing
// thrown itself), whitespace closed up, at most 200 characters.
export const errorLine = (e: unknown) => String((e as any)?.message ?? e).replace(/\s+/g, " ").slice(0, 200);
