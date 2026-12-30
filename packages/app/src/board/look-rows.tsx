import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { StyleSheet } from "react-native-unistyles";
import { useLook } from "@/appearance/look-context";
import { JobIcon, type JobIconName } from "@/board/job-icons";
import { WorkMark } from "@/motion/work-mark";
import { WorkingTerminalSpinner } from "@/motion/wheel";
import { foldOutput, type ToolLine, type ToolLineResult } from "@/board/tool-lines";
import { ToolCallDetailsContent } from "@/components/tool-call-details";
import { PressHighlight } from "@/components/ui/press-highlight";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { ROUND_DATASET } from "@/styles/round";
import type { TodoEntry } from "@/types/stream";
import type { ToolCallDetail } from "@ganger/protocol/agent-types";

const EXPANDED = { expanded: true } as const;
const COLLAPSED = { expanded: false } as const;
/** Lines of a tool's output the Terminal look shows before it is opened. */
const FOLDED_LINES = 3;
/** Opening a long log shows this much and says what is left out, so the chat stays quick. */
const OPEN_LINES = 400;

const ICONS: Partial<Record<ToolCallDetail["type"], JobIconName>> = {
  shell: "terminal",
  read: "eye",
  search: "eye",
  edit: "pencil",
  write: "pencil",
  fetch: "globe",
  sub_agent: "job",
};

function describeResult(result: ToolLineResult, t: TFunction): string {
  if (result.kind === "edit") return `+${result.added} -${result.removed}`;
  const one = result.count === 1 ? "One" : "";
  return t(`job.chat.result.${result.kind}${one}`, { count: result.count });
}

function formatDuration(ms: number): string {
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 60_000)}m`;
}

function hasDiff(tool: ToolLine): boolean {
  return tool.detail.type === "edit" || tool.detail.type === "write";
}

type DotTone = "agent" | "subagent" | ToolLine["state"];

/** Starts a line in the Terminal look: pink for the agent, green for a tool that worked. */
export function TerminalLine({ tone, children }: { tone: DotTone; children: ReactNode }) {
  return (
    <View style={styles.line}>
      <View style={styles.dotSlot}>
        {tone === "running" ? (
          <WorkingTerminalSpinner />
        ) : (
          <View dataSet={ROUND_DATASET} style={[styles.dot, styles.dotTone(tone)]} />
        )}
      </View>
      <View style={styles.lineBody}>{children}</View>
    </View>
  );
}

function toolTone(tool: ToolLine): DotTone {
  return tool.isSubagent && tool.state === "done" ? "subagent" : tool.state;
}

/** What hangs under a tool in the Terminal look, after the bracket. */
function TerminalOutput({ tool, open }: { tool: ToolLine; open: boolean }) {
  const { t } = useTranslation();
  const summary = tool.result ? describeResult(tool.result, t) : null;
  if (open && hasDiff(tool)) {
    return (
      <View style={styles.openDetail}>
        <ToolCallDetailsContent detail={tool.detail} />
      </View>
    );
  }
  const folded = foldOutput(tool.output, open ? OPEN_LINES : FOLDED_LINES);
  const showsText = folded.text !== "" && (open || !tool.result || tool.isSubagent);
  if (!showsText && !summary) return null;
  return (
    <View style={styles.outputRow}>
      <Text selectable={false} style={styles.bracket} aria-hidden>
        ⎿
      </Text>
      <Text selectable style={[styles.terminalText, styles.outputText]}>
        {showsText ? folded.text : null}
        {showsText && summary ? " · " : null}
        {summary}
        {showsText && folded.hidden > 0 ? (
          <Text style={styles.faint}>
            {`\n${t("job.chat.foldedLines", { count: folded.hidden })}`}
          </Text>
        ) : null}
      </Text>
    </View>
  );
}

function canOpen(tool: ToolLine): boolean {
  if (hasDiff(tool)) return true;
  if (!tool.output) return false;
  return tool.result !== null || foldOutput(tool.output, FOLDED_LINES).hidden > 0;
}

const TerminalToolRow = memo(function TerminalToolRow({ tool }: { tool: ToolLine }) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  return (
    <TerminalLine tone={toolTone(tool)}>
      <PressHighlight
        accessibilityRole="button"
        accessibilityState={open ? EXPANDED : COLLAPSED}
        disabled={!canOpen(tool)}
        onPress={toggle}
        testID="job-tool-line"
      >
        <Text numberOfLines={open ? undefined : 1} style={styles.terminalText}>
          <Text style={styles.toolName}>{tool.name}</Text>
          {tool.argument ? (
            <>
              (<Text style={styles.muted}>{tool.argument}</Text>)
            </>
          ) : null}
        </Text>
      </PressHighlight>
      <TerminalOutput tool={tool} open={open} />
    </TerminalLine>
  );
});

function ChatToolBody({ tool }: { tool: ToolLine }) {
  const { t } = useTranslation();
  if (hasDiff(tool)) {
    return (
      <View style={styles.pre}>
        <ToolCallDetailsContent detail={tool.detail} />
      </View>
    );
  }
  const shown = foldOutput(tool.output, OPEN_LINES);
  return (
    <View style={[styles.pre, styles.prePadded]}>
      <Text selectable style={styles.preText} dataSet={CODE_SURFACE_DATASET}>
        {tool.detail.type === "shell" ? (
          <Text style={styles.muted}>{`$ ${tool.argument}\n`}</Text>
        ) : null}
        {shown.text}
        {shown.hidden > 0 ? (
          <Text style={styles.muted}>
            {`\n${t("job.chat.foldedLines", { count: shown.hidden })}`}
          </Text>
        ) : null}
      </Text>
    </View>
  );
}

const TOOL_ENDS = { running: null, done: "tick", failed: "cross", stopped: null } as const;

function ToolMark({ tool }: { tool: ToolLine }) {
  const icon = ICONS[tool.detail.type] ?? "tool";
  return (
    <WorkMark working={tool.state === "running"} end={TOOL_ENDS[tool.state]} size={14}>
      <JobIcon name={icon} size={14} tone="secondary" />
    </WorkMark>
  );
}

const ChatToolRow = memo(function ChatToolRow({ tool }: { tool: ToolLine }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const hoverIn = useCallback(() => setHovered(true), []);
  const hoverOut = useCallback(() => setHovered(false), []);
  const opens = hasDiff(tool) || tool.output !== "";
  const end = [
    tool.result ? describeResult(tool.result, t) : null,
    tool.durationMs === null ? null : formatDuration(tool.durationMs),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View style={styles.chatTool}>
      <PressHighlight
        accessibilityRole="button"
        accessibilityState={open ? EXPANDED : COLLAPSED}
        disabled={!opens}
        onPress={toggle}
        onHoverIn={hoverIn}
        onHoverOut={hoverOut}
        style={[
          styles.chatToolRow,
          tool.isSubagent && styles.chatSubagent,
          hovered && opens && styles.chatToolRowHovered,
        ]}
        testID="job-tool-line"
      >
        <View style={styles.chatToolLine}>
          <ToolMark tool={tool} />
          <Text numberOfLines={1} style={styles.chatToolName}>
            {tool.name}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.chatToolArgument, !tool.isSubagent && styles.mono]}
            dataSet={tool.isSubagent ? undefined : CODE_SURFACE_DATASET}
          >
            {tool.argument}
          </Text>
          {end ? <Text style={styles.chatToolEnd}>{end}</Text> : null}
          {opens ? (
            <View style={open ? styles.chevronOpen : null}>
              <JobIcon name="chevron" size={13} tone="muted" />
            </View>
          ) : null}
        </View>
        {tool.isSubagent && tool.output && !open ? (
          <Text numberOfLines={1} style={styles.chatSubagentLast} dataSet={CODE_SURFACE_DATASET}>
            {tool.output}
          </Text>
        ) : null}
      </PressHighlight>
      {open ? <ChatToolBody tool={tool} /> : null}
    </View>
  );
});

export function ToolRow({ tool }: { tool: ToolLine }) {
  return useLook() === "terminal" ? <TerminalToolRow tool={tool} /> : <ChatToolRow tool={tool} />;
}

type TodoState = "completed" | "in_progress" | "pending";

function todoState(item: TodoEntry): TodoState {
  if (item.completed) return "completed";
  return item.status ?? "pending";
}

const TODO_GLYPHS = {
  completed: "☑",
  pending: "☐",
} as const;

function TodoGlyph({ state }: { state: TodoState }) {
  if (state === "in_progress") {
    return (
      <View style={styles.todoSpinner}>
        <WorkingTerminalSpinner />
      </View>
    );
  }
  return (
    <Text selectable={false} style={[styles.terminalText, styles.todoGlyph(state)]}>
      {TODO_GLYPHS[state]}
    </Text>
  );
}

function TodoMark({ state }: { state: TodoState }) {
  return (
    <WorkMark
      working={state === "in_progress"}
      end={state === "completed" ? "tick" : null}
      size={14}
    >
      <View style={styles.todoBox} />
    </WorkMark>
  );
}

/** The agent's steps: glyphs in the Terminal look, a card in the Chat look. */
export function TodoRows({ items }: { items: readonly TodoEntry[] }) {
  const { t } = useTranslation();
  const terminal = useLook() === "terminal";
  const rows = useMemo(
    () => items.map((item, index) => ({ item, key: item.id ?? `${index}:${item.text}` })),
    [items],
  );
  return (
    <View style={terminal ? styles.todosTerminal : styles.todosCard} testID="job-todos">
      {rows.map(({ item, key }) => {
        const state = todoState(item);
        return (
          <View
            key={key}
            style={styles.todo}
            accessible
            accessibilityLabel={`${item.text}, ${t(`job.chat.todo.${state}`)}`}
          >
            {terminal ? (
              <TodoGlyph state={state} />
            ) : (
              <View style={styles.todoMark}>
                <TodoMark state={state} />
              </View>
            )}
            <Text
              style={[
                terminal ? styles.terminalText : styles.todoText,
                state === "completed" && styles.todoDone,
              ]}
            >
              {item.text}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function useSecondsSince(start: Date | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!start) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [start]);
  return start ? Math.max(0, Math.floor((now - start.getTime()) / 1000)) : null;
}

function formatElapsed(seconds: number): string {
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** "✻ Writing up the plan… (12s · esc to interrupt)" */
export function TerminalActivity({
  activity,
  startedAt,
}: {
  activity: string;
  startedAt: Date | null;
}) {
  const { t } = useTranslation();
  const seconds = useSecondsSince(startedAt);
  const hint = [seconds === null ? null : formatElapsed(seconds), t("job.chat.escToStop")]
    .filter(Boolean)
    .join(" · ");
  return (
    <Text numberOfLines={1} style={[styles.terminalText, styles.muted]} testID="job-activity">
      <Text style={styles.accent}>✻</Text>
      {` ${activity.replace(/[.…]+$/, "")}… (${hint})`}
    </Text>
  );
}

const styles = StyleSheet.create((theme) => ({
  line: {
    flexDirection: "row",
    gap: 7,
  },
  dotSlot: {
    width: 8,
    height: 21 * theme.textScale,
    flexShrink: 0,
    justifyContent: "center",
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotTone: (tone: DotTone) => {
    const colors: Record<DotTone, string> = {
      agent: theme.colors.agent,
      subagent: theme.colors.subagent,
      done: theme.colors.statusDotSuccess,
      failed: theme.colors.statusDotDanger,
      running: theme.colors.accent,
      stopped: theme.colors.foregroundMuted,
    };
    return { backgroundColor: colors[tone] };
  },
  lineBody: {
    flex: 1,
    minWidth: 0,
  },
  terminalText: {
    fontSize: 13 * theme.textScale,
    lineHeight: 21 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  toolName: {
    fontWeight: theme.fontWeight.semibold,
  },
  muted: {
    color: theme.colors.foregroundMuted,
  },
  faint: {
    color: theme.colors.foregroundExtraMuted,
  },
  accent: {
    color: theme.colors.accent,
  },
  mono: {
    fontFamily: theme.fontFamily.mono,
  },
  outputRow: {
    flexDirection: "row",
    gap: 10,
    paddingLeft: 6,
  },
  bracket: {
    fontSize: 13 * theme.textScale,
    lineHeight: 21 * theme.textScale,
    color: theme.colors.foregroundExtraMuted,
  },
  outputText: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
  },
  openDetail: {
    marginTop: 4,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  chatTool: {
    gap: 12,
  },
  chatToolRow: {
    borderRadius: 8,
    paddingHorizontal: 10,
    backgroundColor: theme.colors.surfaceCard,
  },
  chatToolRowHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  chatSubagent: {
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: "transparent",
  },
  chatToolLine: {
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  chatToolName: {
    flexShrink: 0,
    maxWidth: "50%",
    fontSize: 12.5 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  chatToolArgument: {
    flex: 1,
    minWidth: 0,
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  chatToolEnd: {
    flexShrink: 0,
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  chatSubagentLast: {
    paddingBottom: 6,
    fontSize: 11.5 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  chevronOpen: {
    transform: [{ rotate: "90deg" }],
  },
  pre: {
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: theme.colors.surfaceCard,
  },
  prePadded: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  preText: {
    fontSize: 11.5 * theme.textScale,
    lineHeight: 18.5 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundSecondary,
  },
  todosTerminal: {
    paddingLeft: 15,
  },
  todosCard: {
    gap: 6,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: theme.colors.surfaceCard,
  },
  todo: {
    flexDirection: "row",
    gap: 8,
  },
  todoGlyph: (state: "completed" | "pending") => ({
    color: state === "completed" ? theme.colors.statusSuccess : theme.colors.foregroundMuted,
  }),
  todoSpinner: {
    height: 21 * theme.textScale,
    justifyContent: "center",
  },
  todoMark: {
    width: 14,
    height: 18 * theme.textScale,
    alignItems: "center",
    justifyContent: "center",
  },
  todoBox: {
    width: 12,
    height: 12,
    borderRadius: 3,
    borderWidth: 1,
    borderColor: theme.colors.foregroundMuted,
  },
  todoText: {
    flex: 1,
    minWidth: 0,
    fontSize: 13 * theme.textScale,
    lineHeight: 18 * theme.textScale,
    color: theme.colors.foreground,
  },
  todoDone: {
    textDecorationLine: "line-through",
    color: theme.colors.foregroundMuted,
  },
}));
