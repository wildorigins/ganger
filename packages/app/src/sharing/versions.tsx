import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { JobVersion, JobVersions } from "@ganger/protocol/share";
import { formatClock } from "@/board/job-usage";
import { useBoard } from "@/board/use-board";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { useToast } from "@/contexts/toast-api-context";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import { toErrorMessage } from "@/utils/error-messages";
import { PcIcon } from "./pc-icon";
import { jobsWithTwoVersions, type LinkedPc } from "./sharing-model";
import { useSharing, useSharingStore } from "./use-sharing";

function useJobTitle(agentId: string | null): string {
  const { t } = useTranslation();
  const { agents } = useBoard();
  return agents.find((agent) => agent.id === agentId)?.title?.trim() || t("board.newJob");
}

/** The next job that went on in two places, unless the user put it off. */
function useSplitJob() {
  const sharing = useSharing();
  const later = useSharingStore((store) => store.later);
  return useMemo(
    () =>
      sharing
        ? (jobsWithTwoVersions(sharing).find((job) => !later.includes(job.agentId)) ?? null)
        : null,
    [later, sharing],
  );
}

/** Above the board when a PC comes back with more work on a job this one carried on with. */
export function VersionsBanner() {
  const split = useSplitJob();
  if (!split) return null;
  return <SplitJobBanner key={split.agentId} {...split} />;
}

function SplitJobBanner({ agentId, peerName }: { agentId: string; peerName: string }) {
  const { t } = useTranslation();
  const title = useJobTitle(agentId);
  const versions = useVersions(agentId);
  const compare = useCallback(
    () => useSharingStore.setState({ comparedJobId: agentId }),
    [agentId],
  );
  const minutes = versions.found ? Math.round(versions.found.there.workedMs / 60_000) : 0;
  const more = minutes === 1 ? "sharing.versions.backOne" : "sharing.versions.backMany";
  return (
    <View style={styles.banner} testID="job-versions-banner">
      <View style={styles.lines}>
        <Text style={styles.bannerTitle}>
          {minutes > 0
            ? t(more, { name: peerName, count: minutes, title })
            : t("sharing.versions.back", { name: peerName, title })}
        </Text>
        <Text style={styles.detail}>{t("sharing.versions.why")}</Text>
      </View>
      <Button variant="outline" size="sm" onPress={compare} testID="job-versions-compare">
        {t("sharing.versions.compare")}
      </Button>
    </View>
  );
}

function useVersions(agentId: string): { found: JobVersions | null; error: string | null } {
  const [found, setFound] = useState<JobVersions | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const selfId = useSharingStore.getState().state?.self.serverId;
    const client = selfId ? getHostRuntimeStore().getClient(selfId) : null;
    if (!client) return;
    let current = true;
    client.getJobVersions(agentId).then(
      (versions) => current && setFound(versions),
      (reason: unknown) => current && setError(toErrorMessage(reason)),
    );
    return () => {
      current = false;
    };
  }, [agentId]);
  return { found, error };
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.figure}>
      <Text style={styles.detail}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const NO_PEER = { name: "", type: "desktop" } as const;

const CHECKS = {
  passed: "sharing.versions.passed",
  failed: "sharing.versions.failed",
  running: "sharing.versions.running",
} as const;

function VersionCard({
  pc,
  version,
  busy,
  onKeep,
  testID,
}: {
  pc: Pick<LinkedPc, "name" | "type">;
  version: JobVersion;
  busy: boolean;
  onKeep: () => void;
  testID: string;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.cardHead}>
        <PcIcon type={pc.type} size={17} tone="foreground" />
        <Text numberOfLines={1} style={styles.bannerTitle}>
          {pc.name}
        </Text>
      </View>
      <Text numberOfLines={4} style={styles.summary}>
        {version.summary ?? t("sharing.versions.noSummary")}
      </Text>
      <View>
        <Figure label={t("sharing.versions.files")} value={String(version.files)} />
        <Figure
          label={t("sharing.versions.lines")}
          value={`+${version.added} \u2212${version.removed}`}
        />
        <Figure
          label={t("sharing.versions.tests")}
          value={t(version.checks ? CHECKS[version.checks] : "sharing.versions.notRun")}
        />
        <Figure
          label={t("sharing.versions.since")}
          value={t("job.duration.minutes", { count: Math.round(version.workedMs / 60_000) })}
        />
      </View>
      <Button variant="outline" disabled={busy} onPress={onKeep} testID={`${testID}-keep`}>
        {t("sharing.versions.keep")}
      </Button>
    </View>
  );
}

function CompareVersions({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const sharing = useSharing();
  const title = useJobTitle(agentId);
  const { found, error } = useVersions(agentId);
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => useSharingStore.setState({ comparedJobId: null }), []);
  const decideLater = useCallback(
    () =>
      useSharingStore.setState((store) => ({
        comparedJobId: null,
        later: [...store.later, agentId],
      })),
    [agentId],
  );
  const selfId = sharing?.self.serverId;
  const keep = useCallback(
    async (which: "here" | "there", name: string) => {
      const client = selfId ? getHostRuntimeStore().getClient(selfId) : null;
      if (!client) return;
      setBusy(true);
      try {
        await client.chooseJobVersion(agentId, which);
        close();
        toast.show(t("sharing.versions.kept", { name }));
      } catch (reason) {
        toast.error(toErrorMessage(reason));
      } finally {
        setBusy(false);
      }
    },
    [agentId, close, selfId, t, toast],
  );
  const peer = sharing?.peers.find((entry) => entry.name === found?.peerName) ?? NO_PEER;
  const selfName = sharing?.self.name ?? "";
  const peerName = found?.peerName ?? "";
  const keepHere = useCallback(() => void keep("here", selfName), [keep, selfName]);
  const keepThere = useCallback(() => void keep("there", peerName), [keep, peerName]);
  const header = useMemo<SheetHeader>(() => ({ title: t("sharing.versions.title") }), [t]);
  const footer = useMemo(
    () => (
      <Button variant="outline" onPress={decideLater} testID="job-versions-later">
        {t("sharing.versions.later")}
      </Button>
    ),
    [decideLater, t],
  );
  if (!sharing) return null;
  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={close}
      desktopMaxWidth={640}
      footer={footer}
      testID="job-versions"
    >
      <Text style={styles.detail}>
        {found
          ? t("sharing.versions.sameUntil", {
              title,
              time: formatClock(new Date(found.sameUntil)),
            })
          : (error ?? t("sharing.panel.looking"))}
      </Text>
      {found ? (
        <View style={styles.cards}>
          <VersionCard
            pc={sharing.self}
            version={found.here}
            busy={busy}
            onKeep={keepHere}
            testID="job-version-here"
          />
          <VersionCard
            pc={peer}
            version={found.there}
            busy={busy}
            onKeep={keepThere}
            testID="job-version-there"
          />
        </View>
      ) : null}
    </AdaptiveModalSheet>
  );
}

export function VersionsDialog() {
  const agentId = useSharingStore((store) => store.comparedJobId);
  return agentId ? <CompareVersions key={agentId} agentId={agentId} /> : null;
}

const styles = StyleSheet.create((theme) => ({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    paddingVertical: 12,
    paddingLeft: 16,
    paddingRight: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceCard,
  },
  bannerTitle: {
    flexShrink: 1,
    fontSize: 13.5 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  lines: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  detail: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  cards: {
    flexDirection: { xs: "column", md: "row" },
    gap: 12,
  },
  card: {
    flex: 1,
    minWidth: 0,
    gap: 12,
    padding: 16,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  cardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  summary: {
    flexGrow: 1,
    fontSize: 13 * theme.textScale,
    lineHeight: 19 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  figure: {
    minHeight: 28,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  value: {
    fontSize: 12.5 * theme.textScale,
    fontVariant: ["tabular-nums"],
    color: theme.colors.foreground,
  },
}));
