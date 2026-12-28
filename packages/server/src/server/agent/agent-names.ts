import { AUTOMATIC_TITLE_LABEL } from "@ganger/protocol/agent-labels";

/** Who chose a title: the person using Ganger, or Ganger and its agents. */
export type AgentTitleSource = "typed" | "automatic";

export interface AgentNameChange {
  title?: string | null;
  labels?: Record<string, string | null>;
}

/**
 * What renaming an agent changes. A typed name keeps the automatic title in a label: the label is
 * how later automatic titles know to stay out of the way, and what an empty name puts back.
 */
export function resolveNameChange(
  current: { title?: string | null; labels: Record<string, string> },
  name: string,
  source: AgentTitleSource,
): AgentNameChange {
  const title = name.trim();
  const automatic = current.labels[AUTOMATIC_TITLE_LABEL];
  if (source === "automatic") {
    if (!title) return {};
    return automatic === undefined ? { title } : { labels: { [AUTOMATIC_TITLE_LABEL]: title } };
  }
  if (title) {
    if (automatic !== undefined) return { title };
    return { title, labels: { [AUTOMATIC_TITLE_LABEL]: current.title?.trim() ?? "" } };
  }
  if (automatic === undefined) return {};
  return { title: automatic || null, labels: { [AUTOMATIC_TITLE_LABEL]: null } };
}
