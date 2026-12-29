import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

type ReadText = (filePath: string) => string | null;

const readTextSync: ReadText = (filePath) => {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
};

// wildos-base installs its own copy under /usr/lib/wildos and points /usr/lib/os-release at
// it, whatever /etc/os-release says. Wild OS Settings reads them in the same order.
const OS_RELEASE_PATHS = ["/usr/lib/wildos/os-release", "/etc/os-release", "/usr/lib/os-release"];

export function parseOsReleaseId(text: string): string | null {
  for (const line of text.split("\n")) {
    const match = /^ID=(.*)$/.exec(line.trim());
    if (match) return match[1].trim().replace(/^["']|["']$/g, "") || null;
  }
  return null;
}

export function isRunningOnWildOs(
  input: { platform?: NodeJS.Platform; readText?: ReadText } = {},
): boolean {
  if ((input.platform ?? process.platform) !== "linux") return false;
  const readText = input.readText ?? readTextSync;
  for (const candidate of OS_RELEASE_PATHS) {
    const text = readText(candidate);
    if (text === null || text.trim() === "") continue;
    return parseOsReleaseId(text) === "wildos";
  }
  return false;
}

// Wild OS lifts a slow app's icon to the middle of the screen until its window opens. The part
// of its window manager that does so is newer than some installs, and only runs on Wayland.
const WILD_OS_OPENING_EFFECT =
  "/usr/lib/x86_64-linux-gnu/qt6/plugins/kwin/effects/plugins/wildos_opening.so";

export function desktopShowsOpening(
  input: {
    platform?: NodeJS.Platform;
    readText?: ReadText;
    env?: NodeJS.ProcessEnv;
    exists?: (path: string) => boolean;
  } = {},
): boolean {
  const env = input.env ?? process.env;
  if (!env.WAYLAND_DISPLAY) return false;
  return isRunningOnWildOs(input) && (input.exists ?? existsSync)(WILD_OS_OPENING_EFFECT);
}

/** kdeglobals [KDE] AnimationDurationFactor, the animation speed slider in KDE and Wild OS. */
export function parseKdeAnimationFactor(text: string): number | null {
  let inKdeGroup = false;
  let factor: number | null = null;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("[")) {
      inKdeGroup = line === "[KDE]";
      continue;
    }
    if (!inKdeGroup) continue;
    const match = /^AnimationDurationFactor\s*=\s*(.+)$/.exec(line);
    if (match) {
      const value = Number.parseFloat(match[1]);
      if (Number.isFinite(value)) factor = value;
    }
  }
  return factor;
}

function kdeglobalsPaths(env: NodeJS.ProcessEnv, home: string): string[] {
  const configHome = env.XDG_CONFIG_HOME?.trim() || path.join(home, ".config");
  const configDirs = (env.XDG_CONFIG_DIRS?.trim() || "/etc/xdg").split(":").filter(Boolean);
  return [
    path.join(configHome, "kdeglobals"),
    ...configDirs.map((dir) => path.join(dir, "kdeglobals")),
  ];
}

/**
 * Whether the person has asked for less motion. Chromium already answers for Windows, macOS
 * and GNOME; KDE and Wild OS turn animations off by setting the speed to instant, which
 * Chromium does not read, so the main process reads it the way Wild OS's own apps do.
 */
export function prefersReducedMotion(input: {
  systemPrefersReducedMotion: boolean;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
  readText?: ReadText;
}): boolean {
  if (input.systemPrefersReducedMotion) return true;
  if ((input.platform ?? process.platform) !== "linux") return false;
  const readText = input.readText ?? readTextSync;
  for (const candidate of kdeglobalsPaths(input.env ?? process.env, input.home ?? os.homedir())) {
    const text = readText(candidate);
    if (text === null) continue;
    const factor = parseKdeAnimationFactor(text);
    if (factor !== null) return factor <= 0;
  }
  return false;
}
