import type { EgressStatePayload } from "@ganger/protocol/messages";

export interface BlockedHostView {
  host: string;
  count: number;
  /** The latest refusal. */
  lastAt: string;
  /** Who tried last: a job's title, or null when Ganger cannot tell. */
  agentTitle: string | null;
  fromTerminal: boolean;
}

/** Today's refusals, one row per host, latest first. */
export function groupBlocked(blocked: EgressStatePayload["blocked"]): BlockedHostView[] {
  const byHost = new Map<string, BlockedHostView>();
  for (const entry of blocked) {
    const existing = byHost.get(entry.host);
    if (existing) {
      existing.count += 1;
      continue;
    }
    byHost.set(entry.host, {
      host: entry.host,
      count: 1,
      lastAt: entry.at,
      agentTitle: entry.agentTitle,
      fromTerminal: entry.agentId === "terminal",
    });
  }
  return Array.from(byHost.values());
}

export type NetworkSummary =
  | { kind: "locked"; allowedHosts: string[]; blockedToday: number }
  | { kind: "listed"; reason: string; blockedToday: number };

/**
 * What the sidebar card says. "Locked down" only when this system actually
 * keeps agents to the list.
 */
export function summarizeEgress(egress: EgressStatePayload): NetworkSummary {
  const blockedToday = egress.today.blocked;
  if (!egress.enforcement.enforced) {
    return { kind: "listed", reason: egress.enforcement.reason ?? "", blockedToday };
  }
  const allowedHosts = egress.allowed
    .filter((entry) => entry.enabled)
    .sort((a, b) => b.today - a.today)
    // An address such as 127.0.0.1 reads better as what uses it, such as Ollama.
    .map((entry) =>
      /^[\d.:]+$/.test(entry.host) && entry.reason ? entry.reason : shortHostName(entry.host),
    );
  return {
    kind: "locked",
    allowedHosts: Array.from(new Set(allowedHosts)),
    blockedToday,
  };
}

/**
 * "Claude, OpenAI and GitHub": at most three names, then "and N more", joined
 * the way the language joins a list.
 */
export function joinNames(
  names: readonly string[],
  locale: string,
  more: (count: number) => string,
) {
  const shown = names.slice(0, 3);
  const parts = names.length > 3 ? [...shown, more(names.length - 3)] : shown;
  try {
    // Ganger's English is British, which joins the last item without a comma before "and".
    const listLocale = locale === "en" || locale === "en-US" ? "en-GB" : locale;
    return new Intl.ListFormat(listLocale, { style: "long", type: "conjunction" }).format(parts);
  } catch {
    return parts.join(", ");
  }
}

export function formatTime(iso: string, locale?: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

const KNOWN_NAMES: Record<string, string> = {
  anthropic: "Claude",
  claude: "Claude",
  openai: "OpenAI",
  chatgpt: "OpenAI",
  github: "GitHub",
  githubcopilot: "GitHub",
  npmjs: "npm",
};

/** A short name for a host in the sidebar card, such as GitHub for github.com. */
export function shortHostName(host: string): string {
  const bare = host.replace(/^\*\./, "");
  if (/^[\d.:]+$/.test(bare)) return bare;
  const labels = bare.split(".");
  const domain = labels.length > 1 ? labels[labels.length - 2] : labels[0];
  if (!domain) return bare;
  return KNOWN_NAMES[domain] ?? domain.charAt(0).toUpperCase() + domain.slice(1);
}
