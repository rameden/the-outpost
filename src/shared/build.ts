// Which build of the page this is: the hash in the name of its main script ("/assets/index-abc123.js").
// The camp reads it from the built index.html and tells every page that connects; a page reads it from
// its own script tag. When they differ, the page in a tab is older than what the camp serves.
// Null when there's no such script (the dev server, or a page that hasn't been built).

const MAIN_SCRIPT = /\/assets\/index-([\w-]+)\.js/;

export const buildIdOf = (text: string | null | undefined): string | null => MAIN_SCRIPT.exec(text ?? "")?.[1] ?? null;
