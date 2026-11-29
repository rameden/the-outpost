import { useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { complain } from "../components/StatusLine.tsx";
import type { GithubStatus } from "../types/camp.ts";

// Which GitHub account this outpost works as: its pull requests and pushes go out under it. Click
// to choose another of the accounts gh is signed in to. It's this outpost's choice alone: gh's own
// active account (your terminal's) and your other outposts stay as they are. Hidden without gh.
export function useGithub() {
  const [st, setSt] = useState<GithubStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    const load = () => api<GithubStatus>("/api/github").then((s) => { if (!gone) setSt(s); }).catch(() => {});
    load();
    window.addEventListener("focus", load); // you may have signed in or out in a terminal meanwhile
    return () => { gone = true; window.removeEventListener("focus", load); };
  }, []);
  const accounts = st?.available ? st.accounts : [];
  const login = st?.available ? st.login : null;
  // It chose an account gh is no longer signed in to: nothing is pushed until that's put right.
  const signedOut = !!st?.available && st.signedOut;
  const mine = accounts.find((a) => a.login === login);
  const others = accounts.filter((a) => a !== mine);
  // Two accounts: swap. More: go round them in order.
  const next = others.length === 1 ? others[0] : accounts[(accounts.findIndex((a) => a === mine) + 1) % Math.max(accounts.length, 1)];
  const canSwitch = !!next && next !== mine;
  const name = !login ? "No account" : signedOut ? `${login} is signed out` : login;
  const title = `GitHub: this outpost works as ${login ?? "no account"}. Its pull requests and pushes go out under that account; your terminal and your other outposts keep their own.` +
    (signedOut ? ` gh is no longer signed in to it, so pushes and pull requests are refused. Run \`gh auth login\`${canSwitch ? `, or click to switch this outpost to ${next.login}` : ""}.` : "") +
    (mine && !mine.ok ? " Its sign-in has a problem: run `gh auth login` again." : "") +
    (signedOut ? "" : canSwitch ? ` Click to switch this outpost to ${next.login}.` : " Sign in to another account with `gh auth login` to choose between them here.");
  async function swap() {
    if (!canSwitch || busy) return;
    setBusy(true);
    try { setSt(await api<GithubStatus>("/api/github/switch", { login: next.login })); }
    catch (e) { complain(errorText(e)); }
    setBusy(false);
  }
  return { available: !!st?.available, name, next, canSwitch, signedOut, busy, title, swap, problem: signedOut || (!!mine && !mine.ok) };
}
