import { describe, expect, it } from "vitest";
import {
  desktopShowsOpening,
  isRunningOnWildOs,
  parseKdeAnimationFactor,
  parseOsReleaseId,
  prefersReducedMotion,
} from "./splash-platform.js";

const WILD_OS_RELEASE = `PRETTY_NAME="Wild OS 0.1 Alpha 2"
NAME="Wild OS"
ID=wildos
ID_LIKE=debian
`;

function files(entries: Record<string, string>) {
  return (filePath: string) => entries[filePath] ?? null;
}

describe("Wild OS detection", () => {
  it("reads the os-release ID", () => {
    expect(parseOsReleaseId(WILD_OS_RELEASE)).toBe("wildos");
    expect(parseOsReleaseId('ID="debian"\n')).toBe("debian");
    expect(parseOsReleaseId("NAME=x\n")).toBeNull();
  });

  it("trusts the copy wildos-base installs over /etc/os-release", () => {
    expect(
      isRunningOnWildOs({
        platform: "linux",
        readText: files({
          "/usr/lib/wildos/os-release": WILD_OS_RELEASE,
          "/etc/os-release": "ID=debian\n",
        }),
      }),
    ).toBe(true);
  });

  it("falls back to /etc/os-release and then /usr/lib/os-release", () => {
    expect(
      isRunningOnWildOs({
        platform: "linux",
        readText: files({ "/etc/os-release": "ID=wildos\n" }),
      }),
    ).toBe(true);
    expect(
      isRunningOnWildOs({
        platform: "linux",
        readText: files({ "/usr/lib/os-release": "ID=fedora\n" }),
      }),
    ).toBe(false);
  });

  it("is never Wild OS off Linux, even with ID_LIKE pointing at it", () => {
    expect(isRunningOnWildOs({ platform: "win32", readText: files({}) })).toBe(false);
    expect(
      isRunningOnWildOs({
        platform: "linux",
        readText: files({ "/etc/os-release": "ID=ubuntu\nID_LIKE=wildos\n" }),
      }),
    ).toBe(false);
  });
});

describe("reduced motion", () => {
  const env = { XDG_CONFIG_HOME: "/home/dan/.config" };

  it("follows the system setting Chromium reports", () => {
    expect(prefersReducedMotion({ systemPrefersReducedMotion: true, platform: "win32" })).toBe(
      true,
    );
    expect(prefersReducedMotion({ systemPrefersReducedMotion: false, platform: "darwin" })).toBe(
      false,
    );
  });

  it("treats KDE's instant animation speed as reduced motion", () => {
    expect(
      prefersReducedMotion({
        systemPrefersReducedMotion: false,
        platform: "linux",
        env,
        home: "/home/dan",
        readText: files({ "/home/dan/.config/kdeglobals": "[KDE]\nAnimationDurationFactor=0\n" }),
      }),
    ).toBe(true);
  });

  it("keeps motion at any other speed and without a setting", () => {
    expect(
      prefersReducedMotion({
        systemPrefersReducedMotion: false,
        platform: "linux",
        env,
        home: "/home/dan",
        readText: files({
          "/home/dan/.config/kdeglobals": "[KDE]\nAnimationDurationFactor=0.5\n",
        }),
      }),
    ).toBe(false);
    expect(
      prefersReducedMotion({
        systemPrefersReducedMotion: false,
        platform: "linux",
        env,
        home: "/home/dan",
        readText: files({}),
      }),
    ).toBe(false);
  });

  it("reads the system-wide default when the person has not set one", () => {
    expect(
      prefersReducedMotion({
        systemPrefersReducedMotion: false,
        platform: "linux",
        env,
        home: "/home/dan",
        readText: files({
          "/home/dan/.config/kdeglobals": "[General]\nColorScheme=WildOSDark\n",
          "/etc/xdg/kdeglobals": "[KDE]\nAnimationDurationFactor=0\n",
        }),
      }),
    ).toBe(true);
  });

  it("reads the factor only from the [KDE] group", () => {
    expect(parseKdeAnimationFactor("[Other]\nAnimationDurationFactor=0\n")).toBeNull();
    expect(parseKdeAnimationFactor("[KDE]\nAnimationDurationFactor=0.25\n")).toBe(0.25);
  });
});

describe("who shows the app opening", () => {
  const wildOs = {
    platform: "linux" as const,
    readText: files({ "/etc/os-release": "ID=wildos\n" }),
    env: { WAYLAND_DISPLAY: "wayland-0" },
    exists: () => true,
  };

  it("is the desktop on a Wild OS new enough to do it", () => {
    expect(desktopShowsOpening(wildOs)).toBe(true);
    expect(desktopShowsOpening({ ...wildOs, exists: () => false })).toBe(false);
  });

  it("is Ganger on X11 and everywhere else", () => {
    expect(desktopShowsOpening({ ...wildOs, env: {} })).toBe(false);
    expect(
      desktopShowsOpening({ ...wildOs, readText: files({ "/etc/os-release": "ID=debian\n" }) }),
    ).toBe(false);
  });
});
