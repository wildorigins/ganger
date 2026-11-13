import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { findExecutableWithoutProbing } from "../executable-resolution/executable-resolution.js";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const LIST_MODELS_TIMEOUT_MS = 15_000;
const LOCAL_PROBE_TIMEOUT_MS = 1_500;

export function normalizeApiBaseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("Enter the service's full address, starting with https://");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("The address must start with https:// or http://");
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  url.search = "";
  url.hash = "";
  return url;
}

/**
 * Asks an OpenAI-compatible service which models it offers. The app sends this
 * only when the user adds or tests a connection.
 */
export async function listOpenAiCompatibleModels(input: {
  baseUrl: string;
  apiKey?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): Promise<string[]> {
  const base = normalizeApiBaseUrl(input.baseUrl);
  const url = `${base.href.replace(/\/$/, "")}/models`;
  const headers: Record<string, string> = { accept: "application/json" };
  if (input.apiKey?.trim()) headers.authorization = `Bearer ${input.apiKey.trim()}`;

  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(url, {
      headers,
      signal: AbortSignal.timeout(input.timeoutMs ?? LIST_MODELS_TIMEOUT_MS),
    });
  } catch (error) {
    const reason =
      error instanceof Error && error.name === "TimeoutError"
        ? "did not answer"
        : "could not be reached";
    throw new Error(`${base.host} ${reason}.`, { cause: error });
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(`${base.host} did not accept the key.`);
  }
  if (!response.ok) {
    throw new Error(`${base.host} answered ${response.status}. Check the address.`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(`${base.host} did not answer like an OpenAI-compatible service.`);
  }
  return readModelIds(body);
}

function readModelIds(body: unknown): string[] {
  const list =
    body && typeof body === "object"
      ? ((body as { data?: unknown; models?: unknown }).data ??
        (body as { models?: unknown }).models)
      : undefined;
  if (!Array.isArray(list)) {
    throw new Error("The service did not return a model list.");
  }
  const ids = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const id = (entry as { id?: unknown; name?: unknown }).id ?? (entry as { name?: unknown }).name;
    if (typeof id === "string" && id.trim()) ids.add(id.trim());
  }
  return Array.from(ids).sort((a, b) => a.localeCompare(b));
}

export interface LocalModelRuntime {
  id: string;
  label: string;
  baseUrl: string;
  installed: boolean;
  running: boolean;
  models: string[];
}

interface LocalRuntimeDefinition {
  id: string;
  label: string;
  baseUrl: string;
  executables: string[];
  /** Flatpak app ids, for installs that put no command on PATH. */
  flatpaks?: string[];
}

export const LOCAL_MODEL_RUNTIMES: readonly LocalRuntimeDefinition[] = [
  { id: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", executables: ["ollama"] },
  {
    id: "lmstudio",
    label: "LM Studio",
    baseUrl: "http://127.0.0.1:1234/v1",
    executables: ["lms", "lm-studio"],
    flatpaks: ["ai.lmstudio.lm-studio"],
  },
];

/**
 * Looks for model servers on this PC. Every probe goes to 127.0.0.1, so
 * nothing leaves the machine.
 */
export async function listLocalModelRuntimes(
  options: {
    fetchImpl?: FetchLike;
    isInstalled?: (executables: string[], flatpaks: string[]) => Promise<boolean>;
  } = {},
): Promise<LocalModelRuntime[]> {
  const isInstalled = options.isInstalled ?? isRuntimeInstalled;
  return Promise.all(
    LOCAL_MODEL_RUNTIMES.map(async (runtime) => {
      const [models, installed] = await Promise.all([
        listOpenAiCompatibleModels({
          baseUrl: runtime.baseUrl,
          fetchImpl: options.fetchImpl,
          timeoutMs: LOCAL_PROBE_TIMEOUT_MS,
        }).catch(() => null),
        isInstalled(runtime.executables, runtime.flatpaks ?? []).catch(() => false),
      ]);
      return {
        id: runtime.id,
        label: runtime.label,
        baseUrl: runtime.baseUrl,
        installed: installed || models !== null,
        running: models !== null,
        models: (models ?? []).filter((id) => !isCloudModel(id)),
      };
    }),
  );
}

/**
 * Ollama lists models it runs on its own cloud (`gpt-oss:120b-cloud`) next to
 * local ones. Those send prompts off the PC, so they are not local models.
 */
function isCloudModel(id: string): boolean {
  return /(^|[-:])cloud$/i.test(id);
}

const FLATPAK_EXPORTS = [
  path.join(os.homedir(), ".local/share/flatpak/exports/share/applications"),
  "/var/lib/flatpak/exports/share/applications",
];

async function isRuntimeInstalled(executables: string[], flatpaks: string[]): Promise<boolean> {
  const desktopFiles = flatpaks.flatMap((id) =>
    FLATPAK_EXPORTS.map((dir) => path.join(dir, `${id}.desktop`)),
  );
  const found = await Promise.all(
    desktopFiles.map((file) =>
      access(file).then(
        () => true,
        () => false,
      ),
    ),
  );
  return found.includes(true) || anyExecutableOnPath(executables);
}

async function anyExecutableOnPath(executables: string[]): Promise<boolean> {
  for (const name of executables) {
    if (await findExecutableWithoutProbing(name, { cwd: os.homedir() })) return true;
  }
  return false;
}
