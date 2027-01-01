import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { MoveCheck } from "@ganger/protocol/share";
import type { BoardJob } from "@/board/board-model";
import { JobIcon, type JobIconName, type JobIconTone } from "@/board/job-icons";
import { formatClock } from "@/board/job-usage";
import { useBoard } from "@/board/use-board";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { Modal } from "@/components/ui/modal";
import { MotionView } from "@/components/ui/motion-view";
import { PressHighlight } from "@/components/ui/press-highlight";
import { agentNameFor } from "@ganger/protocol/agent-names";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { WEIGHT_MEDIUM, WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import { toErrorMessage } from "@/utils/error-messages";
import { MoveProgress } from "./card-place";
import { PcIcon } from "./pc-icon";
import { linkedPcs, type LinkedPc } from "./sharing-model";
import { closeJobPlace, useMoveJob, useSharing, useSharingStore } from "./use-sharing";

const ThemedSpinner = withUnistyles(LoadingSpinner, (theme) => ({
  color: theme.colors.foregroundSecondary,
}));

type Checked = { check: MoveCheck } | { error: string } | null;

function useMoveCheck(job: BoardJob, to: LinkedPc | null): Checked {
  const [checked, setChecked] = useState<Checked>(null);
  const { agentId, serverId } = job;
  const toServerId = to?.serverId ?? null;
  useEffect(() => {
    setChecked(null);
    const client = getHostRuntimeStore().getClient(serverId);
    if (!agentId || !toServerId || !client) return;
    let current = true;
    client.checkJobMove(agentId, toServerId).then(
      (check) => current && setChecked({ check }),
      (error: unknown) => current && setChecked({ error: toErrorMessage(error) }),
    );
    return () => {
      current = false;
    };
  }, [agentId, serverId, toServerId]);
  return checked;
}

function PcOption({
  pc,
  hasJob,
  chosen,
  working,
  disabled,
  onChoose,
}: {
  pc: LinkedPc;
  hasJob: boolean;
  chosen: boolean;
  working: boolean;
  disabled: boolean;
  onChoose: (pc: LinkedPc) => void;
}) {
  const { t } = useTranslation();
  const choose = useCallback(() => onChoose(pc), [onChoose, pc]);
  const accessibilityState = useMemo(() => ({ checked: chosen, disabled }), [chosen, disabled]);
  let state = t(pc.here ? "sharing.panel.thisPc" : "sharing.panel.connected");
  if (!pc.online) state = t("sharing.panel.off");
  else if (hasJob) state = t(working ? "sharing.panel.workingHere" : "sharing.panel.hereNow");
  return (
    <PressHighlight
      accessibilityRole="radio"
      accessibilityState={accessibilityState}
      disabled={disabled}
      onPress={choose}
      style={[styles.option, chosen && styles.optionChosen]}
      testID={`job-place-${pc.here ? "here" : pc.name}`}
    >
      <PcIcon type={pc.type} size={18} tone={pc.online ? "foreground" : "secondary"} />
      <View style={styles.lines}>
        <Text numberOfLines={1} style={styles.optionName}>
          {pc.name}
        </Text>
        <Text numberOfLines={1} style={styles.detail}>
          {state}
        </Text>
      </View>
      {chosen ? <JobIcon name="check" size={16} tone="accent" /> : null}
    </PressHighlight>
  );
}

function Line({
  icon,
  tone = "secondary",
  title,
  detail,
}: {
  icon: JobIconName;
  tone?: JobIconTone;
  title: string;
  detail: string;
}) {
  return (
    <View style={styles.line}>
      <View style={styles.lineIcon}>
        <JobIcon name={icon} size={16} tone={tone} />
      </View>
      <View style={styles.lines}>
        <Text style={styles.lineTitle}>{title}</Text>
        <Text style={styles.detail}>{detail}</Text>
      </View>
    </View>
  );
}

function WhatGoes({ check, to }: { check: MoveCheck; to: LinkedPc }) {
  const { t, i18n } = useTranslation();
  const list = new Intl.ListFormat(i18n.resolvedLanguage, { type: "conjunction" });
  const { changedFiles, settingsFiles, missingTools } = check;
  if (check.refusal) {
    return (
      <Line
        icon="cross"
        tone="danger"
        title={t("sharing.panel.cannotMove")}
        detail={check.refusal}
      />
    );
  }
  return (
    <>
      <Line
        icon="branch"
        title={t(changedFiles === 1 ? "sharing.panel.filesOne" : "sharing.panel.filesMany", {
          count: changedFiles,
        })}
        detail={t("sharing.panel.filesHint")}
      />
      <Line icon="job" title={t("sharing.panel.chat")} detail={t("sharing.panel.chatHint")} />
      <Line
        icon="check"
        tone="success"
        title={t("sharing.panel.signedIn", { agent: check.agentLabel })}
        detail={t("sharing.panel.onPc", { name: to.name })}
      />
      {missingTools.length === 0 ? (
        <Line icon="tool" title={t("sharing.panel.tools")} detail={t("sharing.panel.toolsHint")} />
      ) : (
        <Line
          icon="tool"
          tone="warning"
          title={t("sharing.panel.toolsMissing", { tools: list.format(missingTools) })}
          detail={t("sharing.panel.toolsMissingHint", { name: to.name })}
        />
      )}
      {settingsFiles.length > 0 ? (
        <Line
          icon="lock"
          title={t(
            settingsFiles.length === 1 ? "sharing.panel.settingsOne" : "sharing.panel.settingsMany",
            { count: settingsFiles.length },
          )}
          detail={t("sharing.panel.settingsHint", { files: list.format(settingsFiles) })}
        />
      ) : null}
    </>
  );
}

function MoveChoice({ job, to, onLeave }: { job: BoardJob; to: LinkedPc; onLeave: () => void }) {
  const { t } = useTranslation();
  const checked = useMoveCheck(job, to);
  const { moveJob } = useMoveJob();
  const start = useCallback(() => {
    if (!to.serverId) return;
    closeJobPlace();
    void moveJob(job, { serverId: to.serverId, name: to.name });
  }, [job, moveJob, to.name, to.serverId]);
  const check = checked && "check" in checked ? checked.check : null;
  return (
    <>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t("sharing.panel.whatGoes")}</Text>
        {checked === null ? (
          <View style={styles.checking}>
            <ThemedSpinner size={14} />
            <Text style={styles.detail}>{t("sharing.panel.looking")}</Text>
          </View>
        ) : null}
        {checked && "error" in checked ? <Text style={styles.error}>{checked.error}</Text> : null}
        {check ? <WhatGoes check={check} to={to} /> : null}
      </View>
      <View style={styles.buttons}>
        <Button variant="outline" onPress={onLeave} testID="job-place-leave">
          {t("sharing.panel.leaveIt")}
        </Button>
        <Button
          variant="default"
          onPress={start}
          disabled={!check || check.refusal !== null}
          testID="job-place-move"
        >
          {t(to.here ? "sharing.panel.bringHere" : "sharing.panel.moveIt")}
        </Button>
      </View>
    </>
  );
}

function CarryOnChoice({ job, copyAt }: { job: BoardJob; copyAt: string }) {
  const { t } = useTranslation();
  const { carryOn } = useMoveJob();
  const start = useCallback(() => {
    closeJobPlace();
    void carryOn(job);
  }, [carryOn, job]);
  const time = formatClock(new Date(copyAt));
  return (
    <>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t("sharing.panel.fromCopy", { time })}</Text>
        <Line
          icon="branch"
          title={t("sharing.panel.copyFiles")}
          detail={t("sharing.panel.copyFilesHint", { time })}
        />
        <Line icon="job" title={t("sharing.panel.chat")} detail={t("sharing.panel.chatHint")} />
        <Text style={styles.detail}>
          {t("sharing.panel.copyNote", { name: job.place?.pc.name ?? "" })}
        </Text>
      </View>
      <View style={styles.buttons}>
        <Button variant="outline" onPress={closeJobPlace}>
          {t("sharing.panel.leaveIt")}
        </Button>
        <Button variant="default" onPress={start} testID="job-place-carry-on">
          {t("sharing.card.carryOnHere")}
        </Button>
      </View>
    </>
  );
}

/** While the job stays: when the other PC last got a copy, and the way to move it. */
function LatestCopy({ job, onMove }: { job: BoardJob; onMove: (pc: LinkedPc) => void }) {
  const { t } = useTranslation();
  const sharing = useSharing();
  if (!sharing || !job.place) return null;
  const other = linkedPcs(sharing).find(
    (pc) => pc.serverId !== job.serverId && pc.online && pc.serverId,
  );
  const copiedAt = job.place.pc.here
    ? sharing.jobs.find((entry) => entry.agentId === job.agentId)?.copiedAt
    : job.place.copyAt;
  const holder = job.place.pc.here ? other : linkedPcs(sharing)[0];
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{t("sharing.panel.latestCopy")}</Text>
      {copiedAt && holder ? (
        <Line
          icon="rollBack"
          title={formatClock(new Date(copiedAt))}
          detail={
            job.place.pc.here
              ? t("sharing.panel.keptOn", { name: holder.name })
              : t("sharing.panel.keptOnFor", { name: holder.name, other: job.place.pc.name })
          }
        />
      ) : (
        <Text style={styles.detail}>{t("sharing.panel.noCopy")}</Text>
      )}
      {other ? <MoveTo pc={other} onMove={onMove} /> : null}
    </View>
  );
}

function MoveTo({ pc, onMove }: { pc: LinkedPc; onMove: (pc: LinkedPc) => void }) {
  const { t } = useTranslation();
  const choose = useCallback(() => onMove(pc), [onMove, pc]);
  return (
    <Button variant="outline" onPress={choose} style={styles.moveTo} testID="job-place-move-to">
      {t("sharing.panel.moveTo", { name: pc.name })}
    </Button>
  );
}

function PanelBody({ job }: { job: BoardJob }) {
  const { t } = useTranslation();
  const sharing = useSharing();
  const [target, setTarget] = useState<LinkedPc | null>(null);
  const stay = useCallback(() => setTarget(null), []);
  const choose = useCallback(
    (pc: LinkedPc) => setTarget(pc.serverId === job.serverId ? null : pc),
    [job.serverId],
  );
  if (!sharing || !job.place) return null;
  const { place } = job;
  const agent = job.providers.map((provider) => agentNameFor(provider, undefined)).join(", ");
  const moving = place.move !== null;
  const carriesOn = place.action === "carry-on" && place.copyAt;
  const chosenId = target?.serverId ?? job.serverId;
  let body = <LatestCopy job={job} onMove={choose} />;
  if (place.move) {
    body = (
      <View style={styles.section}>
        <MoveProgress step={place.move} />
      </View>
    );
  } else if (carriesOn) body = <CarryOnChoice job={job} copyAt={carriesOn} />;
  else if (target) {
    body = <MoveChoice key={target.serverId} job={job} to={target} onLeave={stay} />;
  }
  return (
    <>
      <View style={styles.head}>
        <View style={styles.lines}>
          <Text accessibilityRole="header" style={styles.title}>
            {job.title || t("board.newJob")}
          </Text>
          <Text numberOfLines={1} style={styles.detail}>
            {[agent, job.projectName].filter(Boolean).join(", ")}
          </Text>
        </View>
        <PressHighlight
          accessibilityRole="button"
          accessibilityLabel={t("common.actions.close")}
          onPress={closeJobPlace}
          style={styles.close}
          testID="job-place-close"
        >
          <JobIcon name="cross" size={16} />
        </PressHighlight>
      </View>
      <ScrollView style={styles.scroll}>
        <View style={styles.section} accessibilityRole="radiogroup">
          <Text style={styles.sectionTitle}>{t("sharing.panel.runsOn")}</Text>
          {linkedPcs(sharing).map((pc) => (
            <PcOption
              key={pc.serverId ?? pc.name}
              pc={pc}
              hasJob={pc.serverId === job.serverId}
              chosen={pc.serverId === chosenId}
              working={job.tone === "running"}
              disabled={moving || !pc.online || !pc.serverId || Boolean(carriesOn)}
              onChoose={choose}
            />
          ))}
        </View>
        {body}
      </ScrollView>
    </>
  );
}

/** The panel at the right that says where a job runs, and moves it. */
export function MovePanel() {
  const { t } = useTranslation();
  const openJobId = useSharingStore((store) => store.openJobId);
  const { columns } = useBoard();
  const job = openJobId
    ? Object.values(columns)
        .flat()
        .find((entry) => entry.agentId === openJobId)
    : undefined;
  const isGone = openJobId !== null && !job?.place;
  useEffect(() => {
    if (isGone) closeJobPlace();
  }, [isGone]);
  if (!job?.place) return null;
  return (
    <Modal transparent visible onRequestClose={closeJobPlace} animationType="none">
      <PressHighlight
        accessibilityLabel={t("common.actions.close")}
        style={styles.backdrop}
        onPress={closeJobPlace}
      />
      <MotionView motion="drawer" style={styles.panel} testID="job-place-panel">
        <PanelBody key={job.key} job={job} />
      </MotionView>
    </Modal>
  );
}

const styles = StyleSheet.create((theme) => ({
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  panel: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    width: 372,
    maxWidth: "100%",
    backgroundColor: theme.colors.surfaceDialog,
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.borderDialog,
    boxShadow: "-20px 0 60px rgba(0,0,0,0.35)",
  },
  head: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingTop: 20,
    paddingLeft: 20,
    paddingRight: 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  title: {
    fontSize: 16 * theme.textScale,
    lineHeight: 22 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
    color: theme.colors.foreground,
  },
  close: {
    width: 30,
    height: 30,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: {
    flex: 1,
  },
  section: {
    gap: 10,
    paddingTop: 18,
    paddingHorizontal: 20,
  },
  sectionTitle: {
    fontSize: 13 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
    color: theme.colors.foreground,
  },
  option: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  optionChosen: {
    borderColor: theme.colors.accent,
  },
  optionName: {
    fontSize: 13.5 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  lines: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  line: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  lineIcon: {
    width: 18,
    paddingTop: 1,
    alignItems: "center",
  },
  lineTitle: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.foreground,
  },
  detail: {
    fontSize: 12.5 * theme.textScale,
    lineHeight: 17 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  checking: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  error: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.statusDanger,
  },
  buttons: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    padding: 20,
  },
  moveTo: {
    alignSelf: "flex-start",
  },
}));
