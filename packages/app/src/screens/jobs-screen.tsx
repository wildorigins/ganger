import { ROUND_DATASET } from "@/styles/round";
import { router } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { JobOutcomeFilter } from "@ganger/protocol/messages";
import { CompactHeader } from "@/components/headers/compact-header";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { resolveProviderLabel } from "@/utils/provider-definitions";
import { buildHostJobRoute } from "@/utils/host-routes";
import { useBoardClock } from "@/board/use-board";
import {
  formatAgent,
  formatChanges,
  formatFinished,
  formatTokens,
  OUTCOME_KEY,
  OUTCOME_TONE,
  type OutcomeTone,
} from "@/jobs/jobs-model";
import { useJobs, type HostJob } from "@/jobs/use-jobs";
import { FilterTabs, PageHeader, SearchBox, type FilterOption } from "@/pages/page-kit";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";

const SEARCH_DELAY_MS = 250;

function useFilterOptions(): FilterOption<JobOutcomeFilter>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      { value: "all", label: t("jobs.filter.all") },
      { value: "merged", label: t("jobs.filter.merged") },
      { value: "not_kept", label: t("jobs.filter.notKept") },
      { value: "stopped", label: t("jobs.filter.stopped") },
    ],
    [t],
  );
}

function OutcomeDot({ tone }: { tone: OutcomeTone }) {
  return <View dataSet={ROUND_DATASET} style={[styles.dot, styles.dotTone(tone)]} />;
}

/** Two attempts at one job share its title, so each says which attempt it is. */
function jobTitle(job: HostJob, t: TFunction): string {
  const title = job.title?.trim() || t("jobs.untitled");
  return job.attempt ? t("jobs.attemptTitle", { title, letter: job.attempt }) : title;
}

function useProviderLabel(serverId: string, provider: string): string {
  const { entries } = useProvidersSnapshot(serverId);
  return resolveProviderLabel(provider, entries);
}

const JobRow = memo(function JobRow({
  job,
  now,
  first,
}: {
  job: HostJob;
  now: Date;
  first: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [hovered, setHovered] = useState(false);
  const providerLabel = useProviderLabel(job.serverId, job.provider);
  const open = useCallback(
    () => router.navigate(buildHostJobRoute(job.serverId, job.agentId)),
    [job.agentId, job.serverId],
  );
  const hoverIn = useCallback(() => setHovered(true), []);
  const hoverOut = useCallback(() => setHovered(false), []);
  const title = jobTitle(job, t);
  const tokens = formatTokens(job);
  const finished = formatFinished(job.finishedAt, now, i18n.language);
  return (
    <PressHighlight
      accessibilityRole="link"
      accessibilityLabel={title}
      onPress={open}
      onHoverIn={hoverIn}
      onHoverOut={hoverOut}
      style={[styles.row, !first && styles.rowDivider, hovered && styles.rowHovered]}
      testID="jobs-row"
    >
      <Text numberOfLines={1} style={[styles.cellJob, styles.jobTitle]}>
        {title}
      </Text>
      <Text numberOfLines={1} style={[styles.cellFlex, styles.cellText]}>
        {job.projectName ?? ""}
      </Text>
      <Text numberOfLines={1} style={[styles.cellFlex, styles.cellText]}>
        {formatAgent(job, providerLabel)}
      </Text>
      <View style={styles.cellOutcome}>
        <OutcomeDot tone={OUTCOME_TONE[job.outcome]} />
        <Text numberOfLines={1} style={[styles.cellText, styles.shrink]}>
          {t(OUTCOME_KEY[job.outcome])}
        </Text>
      </View>
      <Text
        numberOfLines={1}
        style={[styles.cellChanges, styles.mono]}
        dataSet={CODE_SURFACE_DATASET}
      >
        {formatChanges(job.changes) ?? ""}
      </Text>
      <Text numberOfLines={1} style={[styles.cellTokens, styles.cellText, styles.numbers]}>
        {tokens ? t(tokens.key, tokens.values) : ""}
      </Text>
      <Text numberOfLines={1} style={[styles.cellFinished, styles.finished]}>
        {t(finished.key, finished.values)}
      </Text>
    </PressHighlight>
  );
});

/** On a phone the table becomes a list: the title, then where and how it ended. */
const CompactJobRow = memo(function CompactJobRow({ job, now }: { job: HostJob; now: Date }) {
  const { t, i18n } = useTranslation();
  const providerLabel = useProviderLabel(job.serverId, job.provider);
  const open = useCallback(
    () => router.navigate(buildHostJobRoute(job.serverId, job.agentId)),
    [job.agentId, job.serverId],
  );
  const finished = formatFinished(job.finishedAt, now, i18n.language);
  const meta = [job.projectName, formatAgent(job, providerLabel), t(finished.key, finished.values)]
    .filter(Boolean)
    .join(" · ");
  return (
    <PressHighlight
      accessibilityRole="link"
      onPress={open}
      style={styles.compactRow}
      testID="jobs-row"
    >
      <Text numberOfLines={1} style={styles.jobTitle}>
        {jobTitle(job, t)}
      </Text>
      <Text numberOfLines={1} style={styles.finished}>
        {meta}
      </Text>
      <View style={styles.compactOutcome}>
        <OutcomeDot tone={OUTCOME_TONE[job.outcome]} />
        <Text numberOfLines={1} style={[styles.cellText, styles.shrink]}>
          {t(OUTCOME_KEY[job.outcome])}
        </Text>
        <Text style={styles.mono} dataSet={CODE_SURFACE_DATASET}>
          {formatChanges(job.changes) ?? ""}
        </Text>
      </View>
    </PressHighlight>
  );
});

function TableHeader() {
  const { t } = useTranslation();
  return (
    <View style={styles.tableHeader}>
      <Text style={[styles.cellJob, styles.headerText]}>{t("jobs.columns.job")}</Text>
      <Text style={[styles.cellFlex, styles.headerText]}>{t("jobs.columns.project")}</Text>
      <Text style={[styles.cellFlex, styles.headerText]}>{t("jobs.columns.agent")}</Text>
      <Text style={[styles.cellOutcomeHeader, styles.headerText]}>{t("jobs.columns.outcome")}</Text>
      <Text style={[styles.cellChanges, styles.headerText]}>{t("jobs.columns.changes")}</Text>
      <Text style={[styles.cellTokens, styles.headerText]}>{t("jobs.columns.tokens")}</Text>
      <Text style={[styles.cellFinished, styles.headerText]}>{t("jobs.columns.finished")}</Text>
    </View>
  );
}

function EmptyState({ searching, error }: { searching: boolean; error: string | null }) {
  const { t } = useTranslation();
  let text = t("jobs.empty");
  if (error) text = t("jobs.loadFailed", { error });
  else if (searching) text = t("jobs.noMatches");
  return <Text style={styles.empty}>{text}</Text>;
}

/** Board 19.12: every job, finished or not, searched through titles, chats and changes. */
export function JobsScreen() {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const now = useBoardClock();
  const [rawQuery, setQuery] = useState("");
  const query = useDebouncedValue(rawQuery, SEARCH_DELAY_MS);
  const [outcome, setOutcome] = useState<JobOutcomeFilter>("all");
  const filterOptions = useFilterOptions();
  const { jobs, isLoading, error } = useJobs({ query, outcome });
  const searching = query.trim().length > 0 || outcome !== "all";

  return (
    <View style={styles.root} testID="jobs-screen">
      {isCompact ? <CompactHeader navigation="menu" title={t("shell.pages.jobs")} /> : null}
      <View style={[styles.page, isCompact && styles.pageCompact]}>
        <PageHeader
          title={t("shell.pages.jobs")}
          subtitle={t("jobs.subtitle")}
          showTitle={!isCompact}
        />
        <View style={[styles.toolbar, isCompact && styles.toolbarCompact]}>
          <SearchBox
            placeholder={t("jobs.searchPlaceholder")}
            accessibilityLabel={t("jobs.searchLabel")}
            onChangeText={setQuery}
            style={isCompact ? styles.searchCompact : undefined}
            testID="jobs-search"
          />
          <FilterTabs
            options={filterOptions}
            value={outcome}
            onChange={setOutcome}
            testID="jobs-filter"
          />
        </View>
        {isCompact ? (
          <ScrollView style={styles.scroll} contentContainerStyle={styles.compactList}>
            {jobs.map((job) => (
              <CompactJobRow key={`${job.serverId}:${job.agentId}`} job={job} now={now} />
            ))}
            {jobs.length === 0 && !isLoading ? (
              <EmptyState searching={searching} error={error} />
            ) : null}
          </ScrollView>
        ) : (
          <View style={styles.table}>
            <TableHeader />
            <ScrollView style={styles.tableBody}>
              {jobs.map((job, index) => (
                <JobRow
                  key={`${job.serverId}:${job.agentId}`}
                  job={job}
                  now={now}
                  first={index === 0}
                />
              ))}
              {jobs.length === 0 && !isLoading ? (
                <EmptyState searching={searching} error={error} />
              ) : null}
            </ScrollView>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface0,
  },
  page: {
    flex: 1,
    minHeight: 0,
    paddingTop: 24,
    paddingHorizontal: 36,
    paddingBottom: 24,
    gap: 18,
  },
  pageCompact: {
    paddingTop: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    gap: theme.spacing[3],
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[3],
  },
  toolbarCompact: {
    flexDirection: "column",
    alignItems: "stretch",
  },
  searchCompact: {
    width: "100%",
  },
  table: {
    flexShrink: 1,
    minHeight: 0,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  tableBody: {
    flexGrow: 0,
  },
  tableHeader: {
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 18,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  headerText: {
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  row: {
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 18,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  rowHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  cellJob: {
    flexGrow: 2.4,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  cellFlex: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  cellOutcomeHeader: {
    flexGrow: 1.1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  cellOutcome: {
    flexGrow: 1.1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  cellChanges: {
    width: 90,
  },
  cellTokens: {
    width: 80,
    textAlign: "right",
  },
  cellFinished: {
    width: 90,
    textAlign: "right",
  },
  jobTitle: {
    fontSize: 13 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  cellText: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  shrink: {
    flexShrink: 1,
    minWidth: 0,
  },
  mono: {
    fontSize: 12 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundSecondary,
  },
  numbers: {
    fontVariant: ["tabular-nums"],
  },
  finished: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: theme.borderRadius.full,
    flexShrink: 0,
  },
  dotTone: (tone: OutcomeTone) => ({
    backgroundColor: {
      merged: theme.colors.statusDotMerged,
      muted: theme.colors.foregroundMuted,
      warning: theme.colors.statusDotWarning,
      danger: theme.colors.statusDotDanger,
      running: theme.colors.statusDotRunning,
      success: theme.colors.statusDotSuccess,
    }[tone],
  }),
  empty: {
    paddingVertical: theme.spacing[6],
    paddingHorizontal: 18,
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  scroll: {
    flex: 1,
  },
  compactList: {
    gap: theme.spacing[2],
    paddingBottom: theme.spacing[6],
  },
  compactRow: {
    gap: theme.spacing[1],
    padding: theme.spacing[3],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceCard,
  },
  compactOutcome: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
}));
