import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import path from "node:path";
import { resolveCliInstallSourcePath, resolveCliShimPath } from "./path";

describe("cli-install-path", () => {
  it("uses the bundled shim for packaged macOS installs", () => {
    expect(
      resolveCliInstallSourcePath({
        platform: "darwin",
        isPackaged: true,
        executablePath: "/Applications/Ganger.app/Contents/MacOS/Ganger",
        shimPath: "/Applications/Ganger.app/Contents/Resources/bin/ganger",
      }),
    ).toBe("/Applications/Ganger.app/Contents/Resources/bin/ganger");
  });

  it("prefers the original AppImage path on linux", () => {
    expect(
      resolveCliInstallSourcePath({
        platform: "linux",
        isPackaged: true,
        executablePath: "/tmp/.mount_ganger123/ganger",
        shimPath: "/tmp/.mount_ganger123/resources/bin/ganger",
        appImagePath: "/home/user/Applications/Ganger.AppImage",
      }),
    ).toBe("/home/user/Applications/Ganger.AppImage");
  });

  it("uses the bundled shim for packaged linux installs outside an AppImage", () => {
    expect(
      resolveCliInstallSourcePath({
        platform: "linux",
        isPackaged: true,
        executablePath: "/opt/Ganger/Ganger",
        shimPath: "/opt/Ganger/resources/bin/ganger",
      }),
    ).toBe("/opt/Ganger/resources/bin/ganger");
  });

  it("falls back to the shim on windows and in development", () => {
    expect(
      resolveCliInstallSourcePath({
        platform: "win32",
        isPackaged: true,
        executablePath: "C:\\Users\\user\\AppData\\Local\\Programs\\Ganger\\Ganger.exe",
        shimPath: "C:\\Users\\user\\AppData\\Local\\Programs\\Ganger\\resources\\bin\\ganger.cmd",
      }),
    ).toBe("C:\\Users\\user\\AppData\\Local\\Programs\\Ganger\\resources\\bin\\ganger.cmd");

    expect(
      resolveCliInstallSourcePath({
        platform: "linux",
        isPackaged: false,
        executablePath: "/opt/Ganger/ganger",
        shimPath: "/opt/Ganger/resources/bin/ganger",
      }),
    ).toBe("/opt/Ganger/resources/bin/ganger");
  });
});

describe("CLI executable selection", () => {
  const resolveWorkspaceCli = () =>
    createRequire(import.meta.url).resolve("@ganger/cli/bin/ganger");

  it("uses the workspace CLI for an unpackaged Electron launcher", () => {
    expect(
      resolveCliShimPath({
        platform: "linux",
        isPackaged: false,
        executablePath: "/nix/store/electron/bin/electron",
        resolveWorkspaceCli,
      }),
    ).toBe(resolveWorkspaceCli());
  });

  it("uses the application shim for a packaged launcher", () => {
    expect(
      resolveCliShimPath({
        platform: "linux",
        isPackaged: true,
        executablePath: "/opt/Ganger/ganger",
        resolveWorkspaceCli,
      }),
    ).toBe(path.join("/opt/Ganger", "resources", "bin", "ganger"));
    expect(
      resolveCliShimPath({
        platform: "darwin",
        isPackaged: true,
        executablePath: "/Applications/Ganger.app/Contents/MacOS/Ganger",
        resolveWorkspaceCli,
      }),
    ).toBe(path.join("/Applications/Ganger.app", "Contents", "Resources", "bin", "ganger"));
  });
});
