import { Clock, Plus } from "lucide-react-native";
import { memo, useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { JobTemplate } from "@ganger/protocol/messages";
import { CompactHeader } from "@/components/headers/compact-header";
import { useShellHostId } from "@/connections/shell-page";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useToast } from "@/contexts/toast-api-context";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { agentName, isLocalProvider } from "@/jobs/jobs-model";
import { startProjectJob } from "@/jobs/start-project-job";
import { PageHeader, PillButton } from "@/pages/page-kit";
import { useNewJobProjects } from "@/sharing/new-job-pcs";
import { useProjectChoices } from "@/pages/project-options";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import { TemplateEditorSheet } from "@/templates/template-editor-sheet";
import { agentBadge, describeSchedule, inRows } from "@/templates/templates-model";
import { useTemplates } from "@/templates/use-templates";
import { resolveProviderLabel } from "@/utils/provider-definitions";
import type { Theme } from "@/styles/theme";

/** The label agents get when a template starts them, so a job can say where it came from. */
export const TEMPLATE_LABEL = "ganger-template";

const COLUMNS = 3;
const ThemedClock = withUnistyles(Clock);
const secondaryMapping = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });

/** How many templates there are, shown beside Templates in the rail. */
export function useTemplateCount(): number | null {
  const { templates } = useTemplates(useShellHostId());
  return templates ? templates.length : null;
}

function AgentLine({ serverId, template }: { serverId: string; template: JobTemplate }) {
  const { entries } = useProvidersSnapshot(serverId);
  const name = agentName(template.provider, resolveProviderLabel(template.provider, entries));
  // A model on this PC is named with its model, as "Ollama · gpt-oss:20b", without a badge.
  if (template.model && isLocalProvider(template.provider)) {
    return (
      <Text numberOfLines={1} style={styles.metaText}>
        {`${name} · ${template.model}`}
      </Text>
    );
  }
  return (
    <View style={styles.agent}>
      <View style={styles.badge}>
        <Text style={styles.badgeText}>{agentBadge(template.provider, name)}</Text>
      </View>
      <Text numberOfLines={1} style={styles.metaText}>
        {template.model ? `${name} · ${template.model}` : name}
      </Text>
    </View>
  );
}

const TemplateCard = memo(function TemplateCard({
  serverId,
  template,
  onUse,
  onEdit,
  starting,
}: {
  serverId: string;
  template: JobTemplate;
  onUse: (template: JobTemplate) => void;
  onEdit: (template: JobTemplate) => void;
  starting: boolean;
}) {
  const { t, i18n } = useTranslation();
  const use = useCallback(() => onUse(template), [onUse, template]);
  const edit = useCallback(() => onEdit(template), [onEdit, template]);
  const schedule = template.schedule ? describeSchedule(template.schedule, i18n.language) : null;
  return (
    <View style={styles.card} testID="template-card">
      <Text numberOfLines={1} style={styles.cardTitle}>
        {template.name}
      </Text>
      <Text style={styles.cardDescription}>{template.description || template.prompt}</Text>
      <View style={styles.meta}>
        <AgentLine serverId={serverId} template={template} />
        {schedule ? (
          <View style={styles.schedule}>
            <ThemedClock size={13} strokeWidth={2} uniProps={secondaryMapping} />
            <Text numberOfLines={1} style={styles.metaText}>
              {t(schedule.key, schedule.values)}
            </Text>
          </View>
        ) : (
          <Text numberOfLines={1} style={styles.noSchedule}>
            {t("templates.noSchedule")}
          </Text>
        )}
      </View>
      <View style={styles.actions}>
        <PillButton
          primary
          label={t("templates.use")}
          onPress={use}
          loading={starting}
          testID="template-use"
        />
        <PillButton label={t("templates.edit")} onPress={edit} testID="template-edit" />
      </View>
    </View>
  );
});

type Editing = { template: JobTemplate | null } | null;

/** Board 19.13: jobs you run often, each started in a click or on a schedule. */
export function TemplatesScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const isCompact = useIsCompactFormFactor();
  const serverId = useShellHostId();
  const { templates, loadError, save, remove } = useTemplates(serverId);
  const projects = useProjectChoices(serverId);
  const newJobProjects = useNewJobProjects();
  const [editing, setEditing] = useState<Editing>(null);
  const [starting, setStarting] = useState<string | null>(null);

  const openNew = useCallback(() => setEditing({ template: null }), []);
  const openEdit = useCallback((template: JobTemplate) => setEditing({ template }), []);
  const close = useCallback(() => setEditing(null), []);

  const use = useCallback(
    async (template: JobTemplate) => {
      const own = projects.find((entry) => entry.repoRoot === template.projectRoot);
      const project = newJobProjects.find((entry) => entry.name === own?.name) ?? own;
      const client = project ? getHostRuntimeStore().getClient(project.serverId) : null;
      if (!project || !client) {
        toast.error(t("templates.noProject"));
        setEditing({ template });
        return;
      }
      setStarting(template.id);
      try {
        await startProjectJob(client, {
          projectId: project.projectId,
          repoRoot: project.repoRoot,
          title: template.name,
          prompt: template.prompt,
          provider: template.provider,
          model: template.model,
          labels: { [TEMPLATE_LABEL]: template.id },
        });
        toast.show(t("templates.started", { name: template.name }));
      } catch (error) {
        toast.error(
          t("templates.startFailed", {
            name: template.name,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      } finally {
        setStarting(null);
      }
    },
    [newJobProjects, projects, t, toast],
  );
  const handleUse = useCallback((template: JobTemplate) => void use(template), [use]);

  const newButton = useMemo(
    () => (
      <PillButton
        primary
        icon={Plus}
        label={t("templates.new")}
        onPress={openNew}
        testID="templates-new"
      />
    ),
    [openNew, t],
  );
  const columns = isCompact ? 1 : COLUMNS;

  return (
    <View style={styles.root} testID="templates-screen">
      {isCompact ? <CompactHeader navigation="menu" title={t("shell.pages.templates")} /> : null}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.page, isCompact && styles.pageCompact]}
      >
        <PageHeader
          title={t("shell.pages.templates")}
          subtitle={t("templates.subtitle")}
          action={newButton}
          showTitle={!isCompact}
        />
        {templates && templates.length === 0 ? (
          <Text style={styles.empty}>{t("templates.empty")}</Text>
        ) : null}
        {loadError ? <Text style={styles.empty}>{loadError}</Text> : null}
        <View style={styles.grid}>
          {serverId
            ? inRows(templates ?? [], columns).map((row) => (
                <View key={row[0]!.id} style={styles.gridRow}>
                  {row.map((template) => (
                    <TemplateCard
                      key={template.id}
                      serverId={serverId}
                      template={template}
                      onUse={handleUse}
                      onEdit={openEdit}
                      starting={starting === template.id}
                    />
                  ))}
                  {Array.from({ length: columns - row.length }, (_, index) => (
                    <View key={`gap-${index}`} style={styles.cardGap} />
                  ))}
                </View>
              ))
            : null}
        </View>
      </ScrollView>
      {editing && serverId ? (
        <TemplateEditorSheet
          serverId={serverId}
          template={editing.template}
          onSave={save}
          onDelete={remove}
          onClose={close}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface0,
  },
  scroll: {
    flex: 1,
  },
  page: {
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
  grid: {
    gap: 16,
  },
  gridRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 16,
  },
  card: {
    flex: 1,
    minWidth: 0,
    gap: 10,
    padding: 18,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  // Takes a card's room in a short last row, padding and border included, so widths match.
  cardGap: {
    flex: 1,
    padding: 18,
    borderWidth: 1,
    borderColor: "transparent",
  },
  cardTitle: {
    fontSize: 15 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
    color: theme.colors.foreground,
  },
  cardDescription: {
    flexGrow: 1,
    fontSize: 13 * theme.textScale,
    lineHeight: 19.5,
    color: theme.colors.foregroundSecondary,
  },
  meta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  agent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  badge: {
    width: 18,
    height: 18,
    borderRadius: 5,
    backgroundColor: theme.colors.surfaceCardHover,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    fontSize: 10.5 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
    color: theme.colors.foreground,
  },
  metaText: {
    flexShrink: 1,
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  schedule: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  },
  noSchedule: {
    flexShrink: 0,
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  actions: {
    flexDirection: "row",
    gap: theme.spacing[2],
    paddingTop: 2,
  },
  empty: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
}));
