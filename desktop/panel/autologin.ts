// Logging in at boot, for the box whose own screen is the panel (kiosk.ts): GDM's automatic login,
// so the desktop, and the panel with it, comes up after a power cut with nobody there to log in.
// scripts/panel-install.ts reads GDM's custom.conf, makes the new text here and writes it with sudo
// (npm run panel:install -- --kiosk --autologin; --no-autologin takes it away).
//
// Nothing here imports Electron, so `node --test` runs it (desktop/panel/autologin.test.ts).

// Where GDM keeps it: Debian and Ubuntu, then Fedora and the rest.
export const GDM_CONFS = ["/etc/gdm3/custom.conf", "/etc/gdm/custom.conf"];

const KEY = /^\s*(AutomaticLoginEnable|AutomaticLogin)\s*=\s*(.*?)\s*$/i;
const SECTION = /^\s*\[([^\]]+)\]\s*$/;

// Each line with the section it's in ("" before the first).
function sectioned(conf: string): { line: string; section: string }[] {
  let section = "";
  return conf.split("\n").map((line) => {
    const m = SECTION.exec(line);
    if (m) section = m[1].trim().toLowerCase();
    return { line, section };
  });
}

// Who GDM logs in by itself, or null when nobody.
export function autologinOf(conf: string): string | null {
  let on = false, user: string | null = null;
  for (const { line, section } of sectioned(conf)) {
    const m = section === "daemon" ? KEY.exec(line) : null;
    if (!m) continue;
    if (m[1].toLowerCase() === "automaticloginenable") on = /^(true|1|yes)$/i.test(m[2]);
    else user = m[2] || null;
  }
  return on ? user : null;
}

// The conf with GDM logging `user` in by itself (or, with null, nobody). Only [daemon]'s two keys
// change; the commented examples GDM ships and every other line stay as they were.
export function withAutologin(conf: string, user: string | null): string {
  if (user !== null && !/^[a-z_][a-z0-9_.-]*\$?$/i.test(user)) throw new Error(`${user}: not a user name GDM can log in`);
  const lines = sectioned(conf).filter(({ line, section }) => !(section === "daemon" && KEY.test(line))).map((l) => l.line);
  if (user === null) return lines.join("\n");
  const ours = ["AutomaticLoginEnable=True", `AutomaticLogin=${user}`];
  const at = lines.findIndex((l) => SECTION.exec(l)?.[1].trim().toLowerCase() === "daemon");
  if (at >= 0) lines.splice(at + 1, 0, ...ours);
  else {
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    lines.push(...(lines.length ? [""] : []), "[daemon]", ...ours, "");
  }
  return lines.join("\n");
}
