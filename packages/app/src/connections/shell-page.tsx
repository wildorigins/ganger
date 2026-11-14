import type { ComponentType } from "react";
import { useLocalSearchParams } from "expo-router";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { CompactHeader } from "@/components/headers/compact-header";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useLocalDaemonServerId } from "@/hooks/use-is-local-daemon";
import { useHosts } from "@/runtime/host-runtime";

/**
 * The host a shell page such as Connections or Network shows: the one named in
 * `?host=`, else this PC's own daemon, else the first host the app knows.
 */
export function useShellHostId(): string | null {
  const params = useLocalSearchParams<{ host?: string }>();
  const localServerId = useLocalDaemonServerId();
  const hosts = useHosts();
  const requested = typeof params.host === "string" ? params.host : null;
  if (requested && hosts.some((host) => host.serverId === requested)) return requested;
  if (localServerId) return localServerId;
  return hosts[0]?.serverId ?? null;
}

/** A page in the app shell: a compact header on phones, a scrolling page everywhere. */
export function ShellPage({
  title,
  testID,
  screen: Screen,
}: {
  title: string;
  testID?: string;
  screen: ComponentType<{ serverId: string }>;
}) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const serverId = useShellHostId();
  return (
    <View style={styles.root} testID={testID}>
      {isCompact ? <CompactHeader navigation="menu" title={title} /> : null}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={isCompact ? styles.contentCompact : styles.content}
      >
        {serverId ? (
          <Screen serverId={serverId} />
        ) : (
          <Text style={styles.empty}>{t("settings.host.notFound")}</Text>
        )}
      </ScrollView>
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
  // The Settings boards inset their pages 36 px from the rail.
  content: {
    paddingTop: theme.spacing[6],
    paddingHorizontal: 36,
    paddingBottom: theme.spacing[8],
  },
  contentCompact: {
    paddingTop: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[6],
  },
  empty: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
}));
