import { w } from "../utils/words.ts";
import type { IconName } from "../components/bits.tsx";
// Settings' sections by name, apart from Settings.tsx so the page's main script can read a
// section off a link (or type one) without loading Settings itself, which loads when it's opened.
export const SETTINGS_SECTIONS = [
  "general", "appearance", "notifications", "devices", "crew", "approvals", "limits", "phone", "memory", "skills", "connectors", "folders", "terminal", "models", "voice", "velocity", "automatic",
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export const isSettingsSection = (s: string | null): s is SettingsSection => (SETTINGS_SECTIONS as readonly string[]).includes(s ?? "");
// A tile on Settings → Connectors, for a way in that means one of them and has it open on arrival (the
// second word of openSettings, or of /connectors): an account by its id ("jira", "linear", "figma", "gcal",
// "slack"), an MCP server by its name in camp/mcp.json, which may be an account's too.
export const serverTile = (name: string) => `mcp:${name}`;

export type NavItem = [SettingsSection, string, IconName];
// The navigation, in groups. A label is a function where it names the outpost or a theme-pack noun.
export const settingsGroups = (): { title: string; items: NavItem[] }[] => [
  { title: w("Camp"), items: [["general", "General", "gear"], ["models", "Models", "cpu"], ["crew", `${w("Crew")}`, "users"], ["automatic", "Automatic work", "spark"], ["connectors", "Connectors", "plug"], ["folders", "Folders", "folder"]] },
  { title: "Look & sound", items: [["appearance", "Appearance", "theme"], ["notifications", "Notifications", "bell"], ["voice", "Voice", "speaker"], ["velocity", "Velocity", "mic"]] },
  { title: "Safety", items: [["approvals", "Approvals", "shield"], ["limits", "Limits & budget", "gauge"]] },
  { title: "Access", items: [["devices", "Devices & uploads", "link"], ["phone", "Phone", "phone"], ["terminal", "Terminal", "terminal"]] },
  { title: "Knowledge", items: [["memory", "Memory", "bookmark"], ["skills", "Skills", "bolt"]] },
];

