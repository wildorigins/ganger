import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve as resolvePath } from "node:path";

// Where the Ganger CLI lives, for the PATH entry and GANGER_HOOK_CLI every terminal gets. Kept
// apart from terminal.ts so the daemon can resolve it without loading node-pty.

const require = createRequire(import.meta.url);
const GANGER_CLI_BIN_ENTRY = "@ganger/cli/bin/ganger";

export function resolveExternalProcessPath(filePath: string): string {
  return filePath.replace(/\.asar(?=[/\\]|$)/, ".asar.unpacked");
}

export function resolveGangerCliBinDir(): string | null {
  const cliExecutable = resolveGangerCliExecutablePath();
  return cliExecutable ? dirname(cliExecutable) : null;
}

export function resolveGangerCliExecutablePath(): string | null {
  const configuredCli = process.env.GANGER_CLI?.trim();
  if (configuredCli) {
    return resolvePath(configuredCli);
  }

  const cliEntrypoint = resolveGangerCliBinEntrypoint();
  if (!cliEntrypoint) {
    return null;
  }

  const externalCliEntrypoint = resolveExternalProcessPath(cliEntrypoint);
  const npmBinDir = findNpmBinDir(dirname(externalCliEntrypoint));
  if (npmBinDir) {
    const shim = resolveGangerCliShim(npmBinDir);
    if (shim) {
      return shim;
    }
  }

  return externalCliEntrypoint;
}

function resolveGangerCliBinEntrypoint(): string | null {
  try {
    return require.resolve(GANGER_CLI_BIN_ENTRY);
  } catch {
    return null;
  }
}

function findNpmBinDir(startPath: string): string | null {
  let current = startPath;
  while (true) {
    const candidate = join(current, "node_modules", ".bin");
    if (hasGangerCliShim(candidate)) {
      return candidate;
    }

    const parent = dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

function hasGangerCliShim(binDir: string): boolean {
  return resolveGangerCliShim(binDir) !== null;
}

function resolveGangerCliShim(binDir: string): string | null {
  for (const name of gangerCliShimNames()) {
    const candidate = join(binDir, name);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function gangerCliShimNames(): string[] {
  return process.platform === "win32" ? ["ganger.cmd", "ganger.exe", "ganger"] : ["ganger"];
}
