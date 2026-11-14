import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { JobTemplate, JobTemplateInput } from "@ganger/protocol/messages";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { SelectField, type SelectFieldOption } from "@/components/ui/select-field";
import { confirmDialog } from "@/utils/confirm-dialog";
import { ShellTextInput } from "@/shell/shell-text-input";
import { agentName } from "@/jobs/jobs-model";
import {
  useAgentOptions,
  useModelOptions,
  useProjectChoices,
  type ProjectChoice,
} from "@/pages/project-options";
import {
  normalizeTime,
  scheduleChoice,
  scheduleFromChoice,
  WEEK_ORDER,
  DAY_KEYS,
  type ScheduleChoice,
} from "@/templates/templates-model";

const DEFAULT_TIME = "09:00";
const DEFAULT_MODEL = "";

interface TemplateDraft {
  name: string;
  description: string;
  prompt: string;
  projectKey: string | null;
  provider: string | null;
  model: string;
  choice: ScheduleChoice;
  time: string;
}

function draftFrom(template: JobTemplate | null, projects: ProjectChoice[]): TemplateDraft {
  const project = projects.find((entry) => entry.repoRoot === template?.projectRoot);
  return {
    name: template?.name ?? "",
    description: template?.description ?? "",
    prompt: template?.prompt ?? "",
    projectKey: (project ?? projects[0])?.key ?? null,
    provider: template?.provider ?? null,
    model: template?.model ?? DEFAULT_MODEL,
    choice: scheduleChoice(template?.schedule ?? null),
    time: template?.schedule?.time ?? DEFAULT_TIME,
  };
}

/** The template to save, or the i18n key of what is missing. */
export function buildTemplateInput(input: {
  draft: TemplateDraft;
  id: string | null;
  project: ProjectChoice | null;
  provider: string | null;
}): { ok: true; value: JobTemplateInput } | { ok: false; error: string } {
  const { draft } = input;
  const time = draft.choice === "none" ? DEFAULT_TIME : normalizeTime(draft.time);
  if (!draft.name.trim()) return { ok: false, error: "templates.editor.needName" };
  if (!draft.prompt.trim()) return { ok: false, error: "templates.editor.needPrompt" };
  if (!input.provider) return { ok: false, error: "templates.editor.noAgents" };
  if (!input.project) return { ok: false, error: "templates.editor.noProjects" };
  if (!time) return { ok: false, error: "templates.editor.timeInvalid" };
  return {
    ok: true,
    value: {
      ...(input.id ? { id: input.id } : {}),
      name: draft.name.trim(),
      description: draft.description.trim(),
      prompt: draft.prompt.trim(),
      provider: input.provider,
      model: draft.model || null,
      projectRoot: input.project.repoRoot,
      schedule: scheduleFromChoice(draft.choice, time),
    },
  };
}

function labelFor<T>(options: SelectFieldOption<T>[], value: T | null) {
  const option = options.find((entry) => entry.value === value);
  return option ? { label: option.label } : null;
}

/**
 * Keeps the template's own choice in the list when the host does not offer it right now, such as
 * a local model server that is not running, so editing does not quietly change it.
 */
function withCurrent(
  options: SelectFieldOption<string>[],
  value: string | null,
  label: string,
): SelectFieldOption<string>[] {
  if (!value || options.some((option) => option.value === value)) return options;
  return [...options, { id: value, value, label }];
}

function useScheduleOptions(): SelectFieldOption<ScheduleChoice>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      { id: "none", value: "none", label: t("templates.editor.choices.none") },
      { id: "daily", value: "daily", label: t("templates.editor.choices.daily") },
      { id: "weekdays", value: "weekdays", label: t("templates.editor.choices.weekdays") },
      ...WEEK_ORDER.map((day) => ({
        id: `day-${day}`,
        value: `day-${day}` as ScheduleChoice,
        label: t(`templates.editor.choices.${DAY_KEYS[day]}`),
      })),
    ],
    [t],
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

function Select<T>({
  label,
  value,
  options,
  onChange,
  placeholder,
  emptyText,
}: {
  label: string;
  value: T | null;
  options: SelectFieldOption<T>[];
  onChange: (value: T) => void;
  placeholder: string;
  emptyText: string;
}) {
  return (
    <View style={styles.cell}>
      <Field label={label}>
        <SelectField
          label={label}
          field={false}
          value={value}
          selectedDisplay={labelFor(options, value)}
          options={options}
          onChange={onChange}
          placeholder={placeholder}
          emptyText={emptyText}
        />
      </Field>
    </View>
  );
}

function EditorFooter({
  canDelete,
  saving,
  onDelete,
  onCancel,
  onSave,
}: {
  canDelete: boolean;
  saving: boolean;
  onDelete: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.footer}>
      {canDelete ? (
        <Button variant="ghost" onPress={onDelete} testID="template-delete">
          {t("templates.editor.delete")}
        </Button>
      ) : null}
      <View style={styles.spacer} />
      <Button variant="outline" onPress={onCancel}>
        {t("templates.editor.cancel")}
      </Button>
      <Button variant="default" onPress={onSave} loading={saving} testID="template-save">
        {t("templates.editor.save")}
      </Button>
    </View>
  );
}

/** Adds or changes a template, with an optional weekly or daily time to run it. */
export function TemplateEditorSheet({
  serverId,
  template,
  onSave,
  onDelete,
  onClose,
}: {
  serverId: string;
  template: JobTemplate | null;
  onSave: (input: JobTemplateInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const projects = useProjectChoices(serverId);
  const hostAgents = useAgentOptions(serverId);
  const agentOptions = useMemo(
    () =>
      withCurrent(
        hostAgents,
        template?.provider ?? null,
        agentName(template?.provider ?? "", template?.provider ?? ""),
      ),
    [hostAgents, template?.provider],
  );
  const scheduleOptions = useScheduleOptions();
  const [draft, setDraft] = useState(() => draftFrom(template, projects));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const change = useCallback(
    (patch: Partial<TemplateDraft>) => setDraft((current) => ({ ...current, ...patch })),
    [],
  );
  const project = projects.find((entry) => entry.key === draft.projectKey) ?? projects[0] ?? null;
  const provider = draft.provider ?? agentOptions[0]?.value ?? null;
  const modelOptions = useModelOptions(serverId, provider);
  const projectOptions = useMemo(
    () => projects.map((entry) => ({ id: entry.key, value: entry.key, label: entry.name })),
    [projects],
  );
  const fullModelOptions = useMemo(
    () =>
      withCurrent(
        [
          { id: "default", value: DEFAULT_MODEL, label: t("templates.editor.defaultModel") },
          ...modelOptions,
        ],
        draft.model || null,
        draft.model,
      ),
    [draft.model, modelOptions, t],
  );

  const save = useCallback(async () => {
    const built = buildTemplateInput({ draft, id: template?.id ?? null, project, provider });
    if (!built.ok) {
      setError(t(built.error));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(built.value);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }, [draft, onClose, onSave, project, provider, t, template]);

  const remove = useCallback(async () => {
    if (!template) return;
    const confirmed = await confirmDialog({
      title: t("templates.editor.deleteTitle"),
      message: t("templates.editor.deleteMessage", { name: template.name }),
      confirmLabel: t("templates.editor.delete"),
      destructive: true,
    });
    if (!confirmed) return;
    await onDelete(template.id);
    onClose();
  }, [onClose, onDelete, t, template]);

  const header = useMemo(
    () => ({ title: t(template ? "templates.editor.titleEdit" : "templates.editor.titleNew") }),
    [t, template],
  );
  const handleDelete = useCallback(() => void remove(), [remove]);
  const handleSave = useCallback(() => void save(), [save]);
  const footer = useMemo(
    () => (
      <EditorFooter
        canDelete={Boolean(template)}
        saving={saving}
        onDelete={handleDelete}
        onCancel={onClose}
        onSave={handleSave}
      />
    ),
    [handleDelete, handleSave, onClose, saving, template],
  );
  const setName = useCallback((name: string) => change({ name }), [change]);
  const setDescription = useCallback((description: string) => change({ description }), [change]);
  const setPrompt = useCallback((prompt: string) => change({ prompt }), [change]);
  const setProjectKey = useCallback((projectKey: string) => change({ projectKey }), [change]);
  const setProvider = useCallback(
    (value: string) => change({ provider: value, model: DEFAULT_MODEL }),
    [change],
  );
  const setModel = useCallback((model: string) => change({ model }), [change]);
  const setChoice = useCallback((choice: ScheduleChoice) => change({ choice }), [change]);
  const setTime = useCallback((time: string) => change({ time }), [change]);
  const scheduled = draft.choice !== "none";

  return (
    <AdaptiveModalSheet
      visible
      header={header}
      onClose={onClose}
      desktopMaxWidth={600}
      footer={footer}
      testID="template-editor"
    >
      <View style={styles.body}>
        <Field label={t("templates.editor.name")}>
          <ShellTextInput
            initialValue={draft.name}
            onChangeText={setName}
            placeholder={t("templates.editor.namePlaceholder")}
            accessibilityLabel={t("templates.editor.name")}
            style={styles.input}
            testID="template-name"
          />
        </Field>
        <Field label={t("templates.editor.description")}>
          <ShellTextInput
            initialValue={draft.description}
            onChangeText={setDescription}
            placeholder={t("templates.editor.descriptionPlaceholder")}
            accessibilityLabel={t("templates.editor.description")}
            style={styles.input}
            testID="template-description"
          />
        </Field>
        <Field label={t("templates.editor.prompt")}>
          <ShellTextInput
            initialValue={draft.prompt}
            onChangeText={setPrompt}
            multiline
            placeholder={t("templates.editor.promptPlaceholder")}
            accessibilityLabel={t("templates.editor.prompt")}
            style={[styles.input, styles.prompt]}
            testID="template-prompt"
          />
        </Field>
        <View style={styles.row}>
          <Select
            label={t("templates.editor.project")}
            value={project?.key ?? null}
            options={projectOptions}
            onChange={setProjectKey}
            placeholder={t("templates.editor.projectPlaceholder")}
            emptyText={t("templates.editor.noProjects")}
          />
          <Select
            label={t("templates.editor.agent")}
            value={provider}
            options={agentOptions}
            onChange={setProvider}
            placeholder={t("templates.editor.agentPlaceholder")}
            emptyText={t("templates.editor.noAgents")}
          />
          <Select
            label={t("templates.editor.model")}
            value={draft.model}
            options={fullModelOptions}
            onChange={setModel}
            placeholder={t("templates.editor.defaultModel")}
            emptyText={t("templates.editor.defaultModel")}
          />
        </View>
        <View style={styles.row}>
          <Select
            label={t("templates.editor.schedule")}
            value={draft.choice}
            options={scheduleOptions}
            onChange={setChoice}
            placeholder={t("templates.editor.choices.none")}
            emptyText={t("templates.editor.choices.none")}
          />
          <View style={styles.cell}>
            {scheduled ? (
              <Field label={t("templates.editor.time")}>
                <ShellTextInput
                  initialValue={draft.time}
                  onChangeText={setTime}
                  placeholder={DEFAULT_TIME}
                  accessibilityLabel={t("templates.editor.time")}
                  style={styles.input}
                  testID="template-time"
                />
              </Field>
            ) : null}
          </View>
          <View style={styles.cell} />
        </View>
        {scheduled ? <Text style={styles.hint}>{t("templates.editor.scheduleHint")}</Text> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: {
    gap: 14,
  },
  field: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundSecondary,
  },
  input: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.colors.borderField,
    backgroundColor: theme.colors.surfaceField,
    outlineWidth: 0,
    fontSize: 13.5,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
  },
  prompt: {
    minHeight: 96,
    lineHeight: 20,
    textAlignVertical: "top",
  },
  row: {
    flexDirection: { xs: "column", md: "row" },
    gap: theme.spacing[3],
  },
  cell: {
    flex: 1,
    minWidth: 0,
  },
  hint: {
    fontSize: 12,
    color: theme.colors.foregroundSecondary,
  },
  error: {
    fontSize: 12.5,
    color: theme.colors.statusDotDanger,
  },
  footer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  spacer: {
    flex: 1,
  },
}));
