// Whether the camp prints its sign-in link (…/#k=<code>) or just its plain address.
//
// A sign-in code is good once, but until it's used it lets a browser in, so it's printed only
// where a person or the star chart reads it as it comes: a terminal, or a process that says it
// was started by something that reads the line from a pipe (the star chart, scripts/launch.ts,
// and `npm run ui`, scripts/ui-dev.ts), which sets CAMP_SIGN_IN_LINK=1 for it. Anywhere else
// (launchd, the relay's job, output sent to a file) stdout is a log, and a code would sit there
// in plain text, so the line has the plain address and no code.
//
// To get into an outpost that was started that way: a browser that has signed in there before
// opens the plain address by itself; for a new one, Launch on the star chart (which asks the
// outpost for a link with its key), `npm run outpost -- link <name>` (or
// Settings → Devices & uploads → Other devices in a signed-in browser, or
// scripts/relay/relay.sh link) makes a link.

export const SIGN_IN_LINK_ENV = "CAMP_SIGN_IN_LINK";

export function printsSignInLink(env: NodeJS.ProcessEnv = process.env, tty: boolean | undefined = process.stdout.isTTY): boolean {
  return tty === true || env[SIGN_IN_LINK_ENV] === "1";
}
