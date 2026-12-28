import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { summarizeHeaderLimit } from "@/shell/plan-limits-model";
import { useUsageDisplay } from "@/usage/display";
import { formatPct } from "@/usage/format";
import { useUsageHostId } from "@/usage/hosts";
import { useUsageHostReports } from "@/usage/queries";

export function useHeaderUsage(serverId: string | null) {
  const reports = useUsageHostReports({ serverId, shouldPoll: true });
  const { preferences } = useUsageDisplay(reports);
  const summary = useMemo(() => summarizeHeaderLimit(reports, preferences), [preferences, reports]);
  return { reports, summary };
}

/** "62% of Claude limit", or null while no agent reports one. */
export function useHeaderLimit(): string | null {
  const { t, i18n } = useTranslation();
  const { summary } = useHeaderUsage(useUsageHostId());
  if (!summary) return null;
  return t("shell.header.limit", {
    percent: formatPct(summary.percent, i18n.resolvedLanguage),
    source: summary.source,
  });
}
