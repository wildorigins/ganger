import type {
  GangerConfigRaw,
  GangerJobCheck,
  GangerJobsConfig,
} from "@ganger/protocol/ganger-config-schema";

/** The service Project setup writes when the project has none of its own yet. */
export const DEFAULT_PREVIEW_SCRIPT = "app";

/** The checks a project usually has, matched to its package.json scripts. */
const SUGGESTED_CHECKS: ReadonlyArray<{ name: string; script: string; enabled: boolean }> = [
  { name: "Tests", script: "test", enabled: true },
  { name: "Types", script: "typecheck", enabled: true },
  { name: "Lint", script: "lint", enabled: true },
  { name: "Build", script: "build", enabled: false },
];

function lines(value: unknown): string[] {
  if (typeof value === "string") return value.split("\n");
  if (Array.isArray(value))
    return value.filter((entry): entry is string => typeof entry === "string");
  return [];
}

export function readSetupScript(config: GangerConfigRaw | null): string {
  return lines(config?.worktree?.setup).join("\n");
}

/** One command per line, as ganger.json keeps them; blank lines are dropped. */
export function withSetupScript(config: GangerConfigRaw, text: string): GangerConfigRaw {
  const commands = text
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  const worktree = { ...config.worktree };
  if (commands.length > 0) worktree.setup = commands;
  else delete worktree.setup;
  return { ...config, worktree };
}

export function readJobs(config: GangerConfigRaw | null): GangerJobsConfig {
  return config?.jobs ?? {};
}

export function withJobs(
  config: GangerConfigRaw,
  patch: Partial<GangerJobsConfig>,
): GangerConfigRaw {
  return { ...config, jobs: { ...config.jobs, ...patch } };
}

/** The service Preview starts: the one Project setup named, else the first service there is. */
export function previewScriptName(config: GangerConfigRaw | null): string {
  const named = config?.jobs?.previewScript;
  if (named) return named;
  const service = Object.entries(config?.scripts ?? {}).find(
    ([, entry]) => entry.type === "service",
  );
  return service?.[0] ?? DEFAULT_PREVIEW_SCRIPT;
}

export function readRunCommand(config: GangerConfigRaw | null): string {
  const entry = config?.scripts?.[previewScriptName(config)];
  return lines(entry?.command).join("\n");
}

/** Saves the run command as a service, which the daemon starts on a free port in $PORT. */
export function withRunCommand(config: GangerConfigRaw, command: string): GangerConfigRaw {
  const name = previewScriptName(config);
  const scripts = { ...config.scripts };
  const trimmed = command.trim();
  if (trimmed) scripts[name] = { ...scripts[name], type: "service", command: trimmed };
  else delete scripts[name];
  return withJobs({ ...config, scripts }, { previewScript: trimmed ? name : undefined });
}

/**
 * The checks the project has, or until it has some, the usual four for the scripts its
 * package.json has, so turning one on is all it takes.
 */
export function readChecks(
  config: GangerConfigRaw | null,
  packageScripts: Readonly<Record<string, string>> | null,
): GangerJobCheck[] {
  const saved = config?.jobs?.checks;
  if (saved) return saved;
  return SUGGESTED_CHECKS.filter((check) => packageScripts?.[check.script] !== undefined).map(
    (check) => ({
      name: check.name,
      command: check.script === "test" ? "npm test" : `npm run ${check.script}`,
      enabled: false,
    }),
  );
}

export function withChecks(config: GangerConfigRaw, checks: GangerJobCheck[]): GangerConfigRaw {
  return withJobs(config, { checks });
}

/** "owner/repo" from a GitHub remote, in any of the forms git keeps it. */
export function githubRepo(remoteUrl: string | null | undefined): string | null {
  if (!remoteUrl) return null;
  const match = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(remoteUrl.trim());
  return match ? `${match[1]}/${match[2]}` : null;
}

/** A path under the home folder as people write it, starting with ~. */
export function shortenHome(path: string): string {
  return path.replace(/^\/(home|Users)\/[^/]+(?=\/|$)/, "~");
}

/** The scripts in a package.json, or null when it cannot be read. */
export function readPackageScripts(text: string | null): Record<string, string> | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { scripts?: unknown };
    if (!parsed.scripts || typeof parsed.scripts !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed.scripts).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return null;
  }
}
