/** Settings sections, one per tab (`/settings?tab=`). Plain module: the server page reads it. */
export const SETTINGS_TABS = [
  { id: "keys", label: "API keys" },
  { id: "provider", label: "Model provider" },
  { id: "scoring", label: "Online scoring" },
  { id: "alerts", label: "Alerts" },
  { id: "privacy", label: "Privacy" },
  { id: "project", label: "Project" },
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

export const settingsTab = (v: unknown): SettingsTab =>
  SETTINGS_TABS.find((t) => t.id === v)?.id ?? "keys";
