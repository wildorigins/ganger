import { memo, useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { EditingTextInput } from "@/components/ui/text-input";
import type { ReviewDraftComment } from "@/review";
import { isWeb } from "@/constants/platform";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { formatCommentTime } from "./format";
import type { ReviewLineRow, ReviewRow, ReviewSide } from "./model";

export interface CommentTarget {
  filePath: string;
  side: ReviewSide;
  lineNumber: number;
  /** The saved comment being changed, or null for a new one. */
  commentId: string | null;
}

export interface ReviewDiffProps {
  filePath: string;
  rows: readonly ReviewRow[];
  comments: readonly ReviewDraftComment[];
  /** The line a comment is being written on, if any. */
  editing: CommentTarget | null;
  onEdit: (target: CommentTarget | null) => void;
  onSave: (target: CommentTarget, body: string) => void;
  onDelete: (commentId: string) => void;
}

const SIGNS: Record<ReviewLineRow["type"], string> = { add: "+", remove: "−", context: "" };

function isOnRow(target: { side: ReviewSide; lineNumber: number }, row: ReviewLineRow): boolean {
  return target.side === row.side && target.lineNumber === row.lineNumber;
}

export const ReviewDiff = memo(function ReviewDiff({
  filePath,
  rows,
  comments,
  editing,
  onEdit,
  onSave,
  onDelete,
}: ReviewDiffProps) {
  const { t } = useTranslation();
  const fileComments = comments.filter((comment) => comment.filePath === filePath);
  const fileEditing = editing?.filePath === filePath ? editing : null;
  return (
    <View style={styles.list} dataSet={CODE_SURFACE_DATASET}>
      {rows.map((row) =>
        row.kind === "hunk" ? (
          <Text key={row.key} numberOfLines={1} style={styles.hunk}>
            {row.label ? `@@ ${row.label}` : "@@"}
          </Text>
        ) : (
          <View key={row.key}>
            <DiffLine row={row} filePath={filePath} onEdit={onEdit} />
            <LineComments
              row={row}
              filePath={filePath}
              comments={fileComments}
              editing={fileEditing && isOnRow(fileEditing, row) ? fileEditing : null}
              onEdit={onEdit}
              onSave={onSave}
              onDelete={onDelete}
            />
          </View>
        ),
      )}
      <Text style={styles.hint}>{t("review.job.lineHint")}</Text>
    </View>
  );
});

function LineComments({
  row,
  filePath,
  comments,
  editing,
  onEdit,
  onSave,
  onDelete,
}: Omit<ReviewDiffProps, "rows"> & { row: ReviewLineRow }) {
  const lineComments = comments.filter((comment) => isOnRow(comment, row));
  if (lineComments.length === 0 && !editing) return null;
  return (
    <>
      {lineComments.map((comment) =>
        editing?.commentId === comment.id ? null : (
          <SavedComment
            key={comment.id}
            comment={comment}
            filePath={filePath}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ),
      )}
      {editing ? (
        <CommentEditor
          key={editing.commentId ?? "new"}
          target={editing}
          initialBody={lineComments.find((comment) => comment.id === editing.commentId)?.body ?? ""}
          onEdit={onEdit}
          onSave={onSave}
        />
      ) : null}
    </>
  );
}

const DiffLine = memo(function DiffLine({
  row,
  filePath,
  onEdit,
}: {
  row: ReviewLineRow;
  filePath: string;
  onEdit: ReviewDiffProps["onEdit"];
}) {
  const { t } = useTranslation();
  const press = useCallback(
    () => onEdit({ filePath, side: row.side, lineNumber: row.lineNumber, commentId: null }),
    [filePath, onEdit, row.lineNumber, row.side],
  );
  return (
    <PressHighlight
      accessibilityRole="button"
      accessibilityLabel={t("review.job.commentOnLine", { line: row.lineNumber })}
      onPress={press}
      style={styles.line}
      testID="review-diff-line"
    >
      {row.type === "context" ? null : (
        <View style={[styles.tint, row.type === "add" ? styles.tintAdd : styles.tintRemove]} />
      )}
      <Text style={styles.number}>{row.oldLineNumber ?? ""}</Text>
      <Text style={styles.number}>{row.newLineNumber ?? ""}</Text>
      <View style={styles.gap} />
      <Text style={styles.sign}>{SIGNS[row.type]}</Text>
      <Text numberOfLines={1} style={styles.code}>
        {row.content}
      </Text>
    </PressHighlight>
  );
});

function CommentHeader({ at }: { at: string | null }) {
  const { t } = useTranslation();
  return (
    <View style={styles.commentHeader}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{t("review.job.youInitial")}</Text>
      </View>
      <Text style={styles.author}>{t("review.job.you")}</Text>
      <Text style={styles.when}>{formatCommentTime(at, new Date(), t)}</Text>
    </View>
  );
}

function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <PressHighlight accessibilityRole="button" onPress={onPress} style={styles.link}>
      <Text numberOfLines={1} style={styles.linkText}>
        {label}
      </Text>
    </PressHighlight>
  );
}

function SavedComment({
  comment,
  filePath,
  onEdit,
  onDelete,
}: {
  comment: ReviewDraftComment;
  filePath: string;
  onEdit: ReviewDiffProps["onEdit"];
  onDelete: ReviewDiffProps["onDelete"];
}) {
  const { t } = useTranslation();
  const edit = useCallback(
    () =>
      onEdit({
        filePath,
        side: comment.side,
        lineNumber: comment.lineNumber,
        commentId: comment.id,
      }),
    [comment.id, comment.lineNumber, comment.side, filePath, onEdit],
  );
  const remove = useCallback(() => onDelete(comment.id), [comment.id, onDelete]);
  return (
    <View style={styles.comment} testID="review-comment">
      <CommentHeader at={comment.updatedAt} />
      <Text style={styles.commentBody}>{comment.body}</Text>
      <View style={styles.commentActions}>
        <TextLink label={t("review.job.edit")} onPress={edit} />
        <TextLink label={t("review.job.remove")} onPress={remove} />
      </View>
    </View>
  );
}

function CommentEditor({
  target,
  initialBody,
  onEdit,
  onSave,
}: {
  target: CommentTarget;
  initialBody: string;
  onEdit: ReviewDiffProps["onEdit"];
  onSave: ReviewDiffProps["onSave"];
}) {
  const { t } = useTranslation();
  const [body, setBody] = useState(initialBody);
  const [startedAt] = useState(() => new Date().toISOString());
  // The box grows with what is typed, from one line, so it reads like the comment it becomes.
  const [height, setHeight] = useState(COMMENT_LINE_HEIGHT);
  const save = useCallback(() => {
    if (body.trim()) onSave(target, body.trim());
  }, [body, onSave, target]);
  const cancel = useCallback(() => onEdit(null), [onEdit]);
  const grow = useCallback(
    (event: { nativeEvent: { contentSize: { height: number } } }) =>
      setHeight(Math.max(COMMENT_LINE_HEIGHT, event.nativeEvent.contentSize.height)),
    [],
  );
  return (
    <View style={styles.comment} testID="review-comment-editor">
      <CommentHeader at={startedAt} />
      <EditingTextInput
        autoFocus
        multiline
        numberOfLines={1}
        initialValue={initialBody}
        onChangeText={setBody}
        onContentSizeChange={grow}
        placeholder={t("review.job.commentPlaceholder")}
        accessibilityLabel={t("review.job.commentLabel")}
        style={[styles.commentInput, styles.commentInputHeight(height)]}
        placeholderTextColor={styles.placeholderColor.color}
      />
      <View style={styles.commentActions}>
        <Button
          variant="outline"
          size="md"
          disabled={!body.trim()}
          onPress={save}
          style={styles.outlineButton}
          textStyle={styles.buttonText}
          numberOfLines={1}
        >
          {t("review.job.addToSendBack")}
        </Button>
        <TextLink label={t("review.job.cancel")} onPress={cancel} />
      </View>
    </View>
  );
}

const LINE_HEIGHT = 24;
const COMMENT_LINE_HEIGHT = 19.5;
const NUMBER_WIDTH = 40;
// Line numbers, the gap and the sign: where code starts, and where a comment lines up.
const CODE_INSET = NUMBER_WIDTH * 2 + 12;

const styles = StyleSheet.create((theme) => ({
  list: {
    paddingVertical: theme.spacing[2],
  },
  line: {
    height: LINE_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
  },
  // The status colour at a tenth of its strength; theme colours are variables on the web, so
  // the fade is a layer rather than a mixed colour.
  tint: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.1,
  },
  tintAdd: {
    backgroundColor: theme.colors.statusDotSuccess,
  },
  tintRemove: {
    backgroundColor: theme.colors.statusDotDanger,
  },
  number: {
    width: NUMBER_WIDTH,
    flexShrink: 0,
    textAlign: "right",
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5,
    color: theme.colors.foregroundMuted,
  },
  gap: {
    width: 12,
    flexShrink: 0,
  },
  sign: {
    width: 14,
    flexShrink: 0,
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  code: {
    flex: 1,
    minWidth: 0,
    paddingRight: theme.spacing[4],
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5,
    color: theme.colors.foreground,
    // Indentation is meaning in code; the web would otherwise collapse it.
    ...(isWeb ? { whiteSpace: "pre" } : null),
  },
  hunk: {
    height: 28,
    lineHeight: 28,
    paddingLeft: CODE_INSET,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  hint: {
    paddingTop: 10,
    paddingRight: theme.spacing[4],
    paddingLeft: CODE_INSET,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  comment: {
    marginTop: 6,
    marginRight: theme.spacing[4],
    marginBottom: theme.spacing[2],
    marginLeft: CODE_INSET,
    paddingVertical: theme.spacing[3],
    paddingHorizontal: theme.spacing[3.5],
    gap: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceDialog,
  },
  commentHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface3,
  },
  avatarText: {
    fontSize: 11,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  author: {
    fontSize: 12.5,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  when: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  commentBody: {
    fontSize: 13,
    lineHeight: 19.5,
    color: theme.colors.foreground,
  },
  commentInput: {
    minHeight: 20,
    padding: 0,
    fontFamily: theme.fontFamily.ui,
    fontSize: 13,
    lineHeight: 19.5,
    color: theme.colors.foreground,
    ...(isWeb ? ({ outlineStyle: "none", outlineWidth: 0 } as object) : {}),
  },
  commentInputHeight: (height: number) => ({ height }),
  placeholderColor: {
    color: theme.colors.foregroundMuted,
  },
  commentActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  outlineButton: {
    borderColor: theme.colors.border,
  },
  buttonText: {
    fontSize: 13,
  },
  link: {
    height: 28,
    paddingHorizontal: 10,
    justifyContent: "center",
    borderRadius: 6,
  },
  linkText: {
    fontSize: 12.5,
    color: theme.colors.accent,
  },
}));
