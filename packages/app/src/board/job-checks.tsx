import { ROUND_DATASET } from "@/styles/round";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { WorkMark } from "@/motion/work-mark";
import type { CheckState, JobChecks } from "@/board/job-timeline";
import type { ReviewCheck } from "@ganger/protocol/job-review";

const ENDS = { passed: "tick", failed: "cross", running: null, none: null } as const;

/** A check that was running when the host went away is not known to be running now. */
function CheckMark({ state, connected }: { state: CheckState; connected: boolean }) {
  return (
    <WorkMark working={state === "running" && connected} end={ENDS[state]} size={14}>
      <View dataSet={ROUND_DATASET} style={styles.notRun} />
    </WorkMark>
  );
}

/**
 * The footer under the job's tools: the project's own checks from Project setup once Ganger has
 * run them, otherwise the latest tests, type check and lint the agent ran, and who reviews.
 */
export function JobChecksBar({
  checks,
  projectChecks,
  reviewerLabel,
  connected,
}: {
  checks: JobChecks;
  projectChecks: readonly ReviewCheck[] | null;
  reviewerLabel: string | null;
  connected: boolean;
}) {
  const { t } = useTranslation();
  if (projectChecks) {
    return (
      <View style={styles.bar} testID="job-checks">
        <Text style={styles.title}>{t("job.checks.title")}</Text>
        {projectChecks.map((check) => (
          <View key={check.name} style={styles.check}>
            <CheckMark state={check.state} connected={connected} />
            <Text numberOfLines={1} style={styles.label}>
              {check.passed !== null
                ? t("review.job.checks.namedPassed", { name: check.name, count: check.passed })
                : check.name}
            </Text>
          </View>
        ))}
        <View style={styles.spacer} />
        {reviewerLabel ? (
          <Text numberOfLines={1} style={styles.reviewer}>
            {t("job.checks.reviewer", { agent: reviewerLabel })}
          </Text>
        ) : null}
      </View>
    );
  }
  const testsLabel =
    checks.tests.state === "passed" && checks.tests.passed !== null
      ? t("job.checks.testsPassed", { count: checks.tests.passed })
      : t("job.checks.tests");
  return (
    <View style={styles.bar} testID="job-checks">
      <Text style={styles.title}>{t("job.checks.title")}</Text>
      <View style={styles.check}>
        <CheckMark state={checks.tests.state} connected={connected} />
        <Text numberOfLines={1} style={styles.label}>
          {testsLabel}
        </Text>
      </View>
      <View style={styles.check}>
        <CheckMark state={checks.types.state} connected={connected} />
        <Text style={styles.label}>{t("job.checks.types")}</Text>
      </View>
      <View style={styles.check}>
        <CheckMark state={checks.lint.state} connected={connected} />
        <Text style={styles.label}>{t("job.checks.lint")}</Text>
      </View>
      <View style={styles.spacer} />
      {reviewerLabel ? (
        <Text numberOfLines={1} style={styles.reviewer}>
          {t("job.checks.reviewer", { agent: reviewerLabel })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  bar: {
    height: 44,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 18,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  title: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  check: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  label: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  notRun: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
  },
  spacer: {
    flex: 1,
  },
  reviewer: {
    flexShrink: 1,
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
}));
