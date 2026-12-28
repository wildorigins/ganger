import { createElement, useCallback, useEffect, useState } from "react";
import { Platform, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { PressHighlight } from "@/components/ui/press-highlight";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { ShellTextInput } from "@/shell/shell-text-input";
import { JobIcon } from "@/board/job-icons";

const PHONE_WIDTH = 390;
const SELECTED = { selected: true } as const;
const UNSELECTED = { selected: false } as const;
// The page runs its own scripts and forms; it gets no access to Ganger's window.
const FRAME_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-modals";

/** The address as the bar shows it: no scheme, no trailing slash on a bare host. */
export function displayAddress(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/^([^/]+)\/$/, "$1");
}

/** What the user typed, made into an address the frame can load. */
export function normaliseAddress(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  return /^https?:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`;
}

/**
 * The project's dev server inside the job view, with its own address bar. It shows the server
 * the job started, or one of the workspace's services.
 */
export function JobPreview({ initialUrl }: { initialUrl: string | null }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(initialUrl);
  const [draft, setDraft] = useState(initialUrl ? displayAddress(initialUrl) : "");
  const [reloads, setReloads] = useState(0);
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    if (!initialUrl) return;
    setUrl((current) => current ?? initialUrl);
  }, [initialUrl]);
  const go = useCallback(() => {
    const next = normaliseAddress(draft);
    if (!next) return;
    setUrl(next);
    setReloads((value) => value + 1);
  }, [draft]);
  const reload = useCallback(() => setReloads((value) => value + 1), []);
  const togglePhone = useCallback(() => setPhone((value) => !value), []);
  const canFrame = Platform.OS === "web";
  return (
    <View style={styles.root} testID="job-preview">
      <View style={styles.bar}>
        <PressHighlight
          accessibilityRole="button"
          accessibilityLabel={t("job.preview.reload")}
          onPress={reload}
          style={styles.iconButton}
        >
          <JobIcon name="reload" size={15} />
        </PressHighlight>
        <View style={styles.address}>
          <JobIcon name="lock" size={13} tone="muted" />
          <ShellTextInput
            key={initialUrl ?? "none"}
            initialValue={initialUrl ? displayAddress(initialUrl) : ""}
            onChangeText={setDraft}
            onSubmitEditing={go}
            accessibilityLabel={t("job.preview.address")}
            style={styles.addressInput}
            dataSet={CODE_SURFACE_DATASET}
          />
        </View>
        <PressHighlight
          accessibilityRole="button"
          accessibilityState={phone ? SELECTED : UNSELECTED}
          onPress={togglePhone}
          style={styles.phoneButton}
        >
          <JobIcon name="phone" size={14} tone="foreground" />
          <Text numberOfLines={1} style={styles.phoneLabel}>
            {t(phone ? "job.preview.full" : "job.preview.phone")}
          </Text>
        </PressHighlight>
      </View>
      <View style={styles.frame}>
        {url && canFrame ? (
          <View style={[styles.page, phone && styles.pagePhone]}>
            {createElement("iframe", {
              key: `${url}#${reloads}`,
              src: url,
              sandbox: FRAME_SANDBOX,
              title: t("job.preview.address"),
              style: { border: 0, width: "100%", height: "100%" },
            })}
          </View>
        ) : (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {t(canFrame ? "job.preview.empty" : "job.preview.nativeOnly")}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: {
    flex: 1,
    minHeight: 0,
  },
  bar: {
    height: 44,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
  },
  iconButton: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  address: {
    flex: 1,
    minWidth: 0,
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: theme.colors.surfaceField,
  },
  addressInput: {
    flex: 1,
    minWidth: 0,
    height: 30,
    fontSize: 12.5 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundSecondary,
  },
  phoneButton: {
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: theme.colors.surfaceCardHover,
  },
  phoneLabel: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foreground,
  },
  frame: {
    flex: 1,
    minHeight: 0,
    marginHorizontal: 12,
    borderRadius: 10,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: "center",
  },
  page: {
    flex: 1,
    alignSelf: "stretch",
  },
  pagePhone: {
    alignSelf: "center",
    width: PHONE_WIDTH,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: theme.colors.border,
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
  },
  emptyText: {
    maxWidth: 360,
    textAlign: "center",
    fontSize: 13 * theme.textScale,
    lineHeight: 19,
    color: theme.colors.foregroundMuted,
  },
}));
