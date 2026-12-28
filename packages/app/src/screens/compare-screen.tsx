import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { JOB_LABELS, type JobState } from "@ganger/protocol/jobs";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useToast } from "@/contexts/toast-api-context";
import { useFetchQuery } from "@/data/query";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useSessionStore, type Agent } from "@/stores/session-store";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { confirmDialog } from "@/utils/confirm-dialog";
import { buildHostJobRoute } from "@/utils/host-routes";
import { ToneDot } from "@/board/board-card";
import {
  buildAttemptFacts,
  readAttempt,
  suggestAttempt,
  type AttemptFacts,
  type AttemptLetter,
} from "@/board/compare-model";
import { JobIcon } from "@/board/job-icons";
import { formatTokens, jobRunningMs, splitMinutes } from "@/board/job-usage";
import { PillButton } from "@/board/pill-button";
import { agentNameFor } from "@/connections/agent-name";
import { leaveJob } from "@/board/job-header";

const TIMELINE_TAIL = 200;

interface Attempt {
  letter: AttemptLetter;
  agent: Agent;
}

function useAttempts(serverId: string, group: string): Attempt[] {
  const agents = useSessionStore((state) => state.sessions[serverId]?.agents ?? null);
  return useMemo(() => {
    const found: Attempt[] = [];
    for (const agent of agents?.values() ?? []) {
      const attempt = readAttempt(agent.labels);
      if (attempt?.group === group && !agent.archivedAt) {
        found.push({ letter: attempt.letter, agent });
      }
    }
    return found.sort((a, b) => a.letter.localeCompare(b.letter));
  }, [agents, group]);
}

/** What one attempt did: read again whenever its agent does something. */
function useAttemptFacts(agent: Agent) {
  const client = useHostRuntimeClient(agent.serverId);
  return useFetchQuery({
    queryKey: ["attempt-facts", agent.serverId, agent.id, agent.lastActivityAt.getTime()],
    queryFn: async () => {
      if (!client) return null;
      const [page, diff, state] = await Promise.all([
        client.fetchAgentTimeline(agent.id, {
          direction: "tail",
          limit: TIMELINE_TAIL,
          projection: "projected",
        }),
        client.getCheckoutDiff(agent.cwd, { mode: "all" }),
        client.getJobState(agent.id).catch(() => null),
      ]);
      return {
        facts: buildAttemptFacts({
          files: diff.files,
          items: page.entries.map((entry) => entry.item),
        }),
        state,
      };
    },
    enabled: Boolean(client),
    dataShape: "value",
    staleTimeMs: 10_000,
  });
}

function FactRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.factRow}>
      <Text style={styles.factLabel}>{label}</Text>
      {children}
    </View>
  );
}

function AttemptFactRows({ facts, state }: { facts: AttemptFacts | null; state: JobState | null }) {
  const { t } = useTranslation();
  const tests = facts?.tests ?? null;
  const total = tests ? tests.passed + tests.failed : 0;
  const minutes = state ? splitMinutes(jobRunningMs(state, new Date())).total : null;
  return (
    <View>
      <FactRow label={t("job.compare.filesChanged")}>
        <Text style={styles.factValue}>{facts ? facts.filesChanged : "-"}</Text>
      </FactRow>
      <FactRow label={t("job.compare.lines")}>
        <Text style={styles.factValue}>{facts ? `+${facts.added} -${facts.removed}` : "-"}</Text>
      </FactRow>
      <FactRow label={t("job.compare.tests")}>
        <Text
          style={[styles.factValue, tests && (tests.failed > 0 ? styles.factBad : styles.factGood)]}
        >
          {tests
            ? t("job.compare.testsValue", { passed: tests.passed, total })
            : t("job.compare.testsNone")}
        </Text>
      </FactRow>
      <FactRow label={t("job.compare.timeTokens")}>
        <Text style={styles.factValue}>
          {state && minutes !== null
            ? `${t("job.duration.minutes", { count: minutes })} · ${formatTokens(state.tokens)}`
            : "-"}
        </Text>
      </FactRow>
    </View>
  );
}

function AttemptCard({
  attempt,
  providerLabel,
  suggested,
  onFacts,
  onKeep,
  keeping,
}: {
  attempt: Attempt;
  providerLabel: string;
  suggested: boolean;
  onFacts: (letter: AttemptLetter, facts: AttemptFacts) => void;
  onKeep: (attempt: Attempt) => void;
  keeping: boolean;
}) {
  const { t } = useTranslation();
  const query = useAttemptFacts(attempt.agent);
  const facts = query.data?.facts ?? null;
  const state = query.data?.state ?? null;
  useEffect(() => {
    if (facts) onFacts(attempt.letter, facts);
  }, [attempt.letter, facts, onFacts]);
  const keep = useCallback(() => onKeep(attempt), [attempt, onKeep]);
  const seeAll = useCallback(
    () => router.navigate(buildHostJobRoute(attempt.agent.serverId, attempt.agent.id)),
    [attempt.agent.id, attempt.agent.serverId],
  );
  return (
    <View style={styles.card} testID={`attempt-${attempt.letter}`}>
      <View style={styles.cardHead}>
        <View style={styles.avatar}>
          <Text style={styles.avatarLetter}>{providerLabel.slice(0, 1).toUpperCase()}</Text>
        </View>
        <View style={styles.cardTitles}>
          <Text style={styles.cardTitle}>
            {t("job.compare.attempt", { letter: attempt.letter })}
          </Text>
          <Text style={styles.cardAgent}>{providerLabel}</Text>
        </View>
        {suggested ? (
          <View style={styles.chip}>
            <Text style={styles.chipText}>{t("job.compare.better")}</Text>
          </View>
        ) : null}
      </View>
      <Text numberOfLines={3} style={styles.summary}>
        {facts?.summary ?? t("job.compare.noSummary")}
      </Text>
      <AttemptFactRows facts={facts} state={state} />
      {facts?.excerpt ? (
        <View style={styles.code}>
          <Text style={styles.codeText} dataSet={CODE_SURFACE_DATASET}>
            {facts.excerpt}
          </Text>
        </View>
      ) : null}
      <View style={styles.buttons}>
        <PillButton
          variant={suggested ? "primary" : "outline"}
          height={32}
          label={t("job.compare.keep")}
          onPress={keep}
          busy={keeping}
          testID={`attempt-${attempt.letter}-keep`}
        />
        <PillButton height={32} label={t("job.compare.seeAll")} onPress={seeAll} />
      </View>
    </View>
  );
}

function describeAttemptsStatus(working: number, total: number): string {
  if (working === 0) return "job.compare.bothFinished";
  if (working === total) return "job.compare.bothWorking";
  return "job.compare.oneWorking";
}

/** Two attempts at one job side by side, to keep the better one and throw the other away. */
export function CompareScreen({ serverId, group }: { serverId: string; group: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const attempts = useAttempts(serverId, group);
  const { entries } = useProvidersSnapshot(serverId);
  const [facts, setFacts] = useState<Partial<Record<AttemptLetter, AttemptFacts>>>({});
  const [keeping, setKeeping] = useState<AttemptLetter | null>(null);
  const recordFacts = useCallback((letter: AttemptLetter, next: AttemptFacts) => {
    setFacts((current) => (current[letter] === next ? current : { ...current, [letter]: next }));
  }, []);
  const suggested = suggestAttempt(facts);
  const first = attempts[0]?.agent ?? null;
  const working = attempts.filter((attempt) => attempt.agent.status === "running").length;
  const statusKey = describeAttemptsStatus(working, attempts.length);
  const keep = useCallback(
    (attempt: Attempt) => {
      const other = attempts.find((entry) => entry.letter !== attempt.letter);
      if (!client || !other) return;
      void (async () => {
        const confirmed = await confirmDialog({
          title: t("job.compare.confirmTitle", { letter: attempt.letter }),
          message: t("job.compare.confirmMessage", {
            letter: attempt.letter,
            other: other.letter,
          }),
          confirmLabel: t("job.compare.keep"),
        });
        if (!confirmed) return;
        setKeeping(attempt.letter);
        try {
          if (other.agent.workspaceId) await client.archiveWorkspace(other.agent.workspaceId);
          else await client.archiveAgent(other.agent.id);
          await client.updateAgent(attempt.agent.id, {
            labels: { [JOB_LABELS.attempt]: "kept" },
          });
          toast.show(t("job.compare.kept", { letter: attempt.letter }));
          router.navigate(buildHostJobRoute(serverId, attempt.agent.id));
        } catch (error) {
          toast.error(error instanceof Error ? error.message : t("job.compare.keepFailed"));
        } finally {
          setKeeping(null);
        }
      })();
    },
    [attempts, client, serverId, t, toast],
  );
  const labelFor = (provider: string) => agentNameFor(provider, entries);

  return (
    <View style={styles.screen} testID="compare-screen">
      <View style={styles.header}>
        <PressHighlight
          accessibilityRole="button"
          accessibilityLabel={t("board.job.back")}
          onPress={leaveJob}
          style={styles.back}
        >
          <JobIcon name="back" size={18} tone="foreground" />
        </PressHighlight>
        <View style={styles.headerText}>
          <View style={styles.titleRow}>
            <Text numberOfLines={1} style={styles.title}>
              {first?.title?.trim() || t("board.newJob")}
            </Text>
            {attempts.length > 0 ? (
              <View style={styles.status}>
                <ToneDot tone={working === 0 ? "success" : "running"} />
                <Text style={styles.statusText}>{t(statusKey)}</Text>
              </View>
            ) : null}
          </View>
          <Text numberOfLines={1} style={styles.meta}>
            {[first?.projectPlacement?.projectName, t("job.compare.meta")]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      </View>
      {attempts.length < 2 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>
            {t(attempts.length === 0 ? "job.compare.missing" : "job.compare.loading")}
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.body}>
          {attempts.map((attempt) => (
            <AttemptCard
              key={attempt.agent.id}
              attempt={attempt}
              providerLabel={labelFor(attempt.agent.provider)}
              suggested={suggested === attempt.letter}
              onFacts={recordFacts}
              onKeep={keep}
              keeping={keeping === attempt.letter}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface0,
  },
  header: {
    height: 72,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  back: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  title: {
    flexShrink: 1,
    fontSize: 18 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  statusText: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  meta: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  body: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 18,
    paddingVertical: 22,
    paddingHorizontal: 28,
  },
  card: {
    flex: 1,
    minWidth: 0,
    gap: 14,
    padding: 20,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  cardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surfaceCardHover,
  },
  avatarLetter: {
    fontSize: 15 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  cardTitles: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  cardTitle: {
    fontSize: 15 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  cardAgent: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  chip: {
    height: 22,
    justifyContent: "center",
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: theme.colors.surfaceCardHover,
  },
  chipText: {
    fontSize: 11.5 * theme.textScale,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundSecondary,
  },
  summary: {
    fontSize: 13.5 * theme.textScale,
    lineHeight: 21,
    color: theme.colors.foregroundSecondary,
  },
  factRow: {
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  factLabel: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  factValue: {
    fontSize: 13 * theme.textScale,
    fontVariant: ["tabular-nums"],
    color: theme.colors.foreground,
  },
  factGood: {
    color: theme.colors.statusDotSuccess,
  },
  factBad: {
    color: theme.colors.statusDotDanger,
  },
  code: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceField,
  },
  codeText: {
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5 * theme.textScale,
    lineHeight: 20,
    color: theme.colors.foreground,
  },
  buttons: {
    flexDirection: "row",
    gap: 8,
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
  },
}));
