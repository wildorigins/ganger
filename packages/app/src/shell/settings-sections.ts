import type { Href } from "expo-router";
import type { ShellIconName } from "@/shell/shell-icons";

export const GANGER_SETTINGS_SECTIONS = [
  "connections",
  "your-pcs",
  "network",
  "mcp-servers",
  "permissions",
  "notifications",
  "appearance",
  "storage",
] as const;

export type GangerSettingsSection = (typeof GANGER_SETTINGS_SECTIONS)[number];

export const GANGER_SETTINGS_ICONS: Record<GangerSettingsSection, ShellIconName> = {
  connections: "connections",
  "your-pcs": "monitor",
  network: "shield",
  "mcp-servers": "mcp",
  permissions: "permissions",
  notifications: "notifications",
  appearance: "appearance",
  storage: "storage",
};

/** The i18n key of each section's name in the Settings rail and the command palette. */
export const GANGER_SETTINGS_LABEL_KEYS: Record<GangerSettingsSection, string> = {
  connections: "shell.settingsNav.connections",
  "your-pcs": "sharing.yourPcs",
  network: "shell.settingsNav.network",
  "mcp-servers": "shell.settingsNav.mcpServers",
  permissions: "shell.settingsNav.permissions",
  notifications: "shell.settingsNav.notifications",
  appearance: "shell.settingsNav.appearance",
  storage: "shell.settingsNav.storage",
};

export function buildGangerSettingsRoute(section: GangerSettingsSection): Href {
  return `/settings/${section}` as Href;
}

/** The Ganger settings section a path shows, or null for any other page. */
export function gangerSettingsSectionFromPath(pathname: string): GangerSettingsSection | null {
  const match = /^\/settings\/([^/?#]+)\/?$/.exec(pathname);
  if (!match) return null;
  const slug = match[1];
  return (GANGER_SETTINGS_SECTIONS as readonly string[]).includes(slug)
    ? (slug as GangerSettingsSection)
    : null;
}
