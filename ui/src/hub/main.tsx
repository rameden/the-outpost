// The star chart's page (`npm start`): every outpost on this machine, and a way into each.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { startThemes } from "../stores/themes.store.ts";
import { Hub } from "./Hub.tsx";
import { signInChart } from "./key.ts";
import "../styles/index.css";
// What only the star chart draws: after the sheet it shares with the outpost's page, and never sent to that page.
import "../styles/hub.css";

startThemes();
// (A sign-in link's code is traded for the chart's key first, so the page's first asks carry it.)
void signInChart().then(() => createRoot(document.getElementById("root")!).render(<StrictMode><Hub /></StrictMode>));
// A sign-in link pasted into this tab's address bar only changes what follows the #: take it, and
// open the page again with the key it brought.
window.addEventListener("hashchange", () => { if (location.hash.includes("k=")) void signInChart().then(() => location.reload()); });
