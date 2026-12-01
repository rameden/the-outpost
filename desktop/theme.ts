// The title bar's light or dark. macOS draws a window's title bar from the app's appearance, not
// from the page, so left alone it follows the system even when the page is dark. Each page says
// what it's wearing (its <html data-theme>: light, dark, or nothing for "match the system"), and
// the app takes the appearance of the window in front. There is one appearance for the whole app,
// so a window behind shows the one in front's until it's brought forward itself.

export type Appearance = "light" | "dark" | "system";

// The message a page's preload (desktop/preload.ts) sends whenever its theme changes.
export const THEME_CHANNEL = "outpost:theme";

// What a page said, as the app's appearance. Anything but light or dark is "match the system".
export const appearanceFor = (said: unknown): Appearance => (said === "light" || said === "dark" ? said : "system");
