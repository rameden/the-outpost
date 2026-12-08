// The star chart's page (`npm start`): every outpost on this machine, and a way into each.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { startThemes } from "../stores/themes.store.ts";
import { Hub } from "./Hub.tsx";
import { signInChart } from "./key.ts";
import "../styles/index.css";

startThemes();
// (A sign-in link's code is traded for the chart's key first, so the page's first asks carry it.)
void signInChart().then(() => createRoot(document.getElementById("root")!).render(<StrictMode><Hub /></StrictMode>));
