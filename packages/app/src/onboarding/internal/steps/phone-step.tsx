import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { SettingsCard, SettingsDetailRow, SettingsSection } from "@/components/settings";
import { StatusBadge } from "@/components/ui/status-badge";
import { PairDeviceModal } from "@/desktop/components/pair-device-modal";

/** Connect the phone app: the home network pairs in a modal. */
export function PhoneStep({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const [isPairing, setIsPairing] = useState(false);
  const openPairing = useCallback(() => setIsPairing(true), []);
  const closePairing = useCallback(() => setIsPairing(false), []);
  const recommendedBadge = useMemo(
    () => (
      <StatusBadge
        size="xs"
        variant="success"
        label={t("onboarding.setup.steps.phone.recommended")}
      />
    ),
    [t],
  );

  return (
    <View style={styles.container}>
      <SettingsSection title={t("onboarding.setup.steps.phone.connectTitle")}>
        <SettingsCard>
          <SettingsDetailRow
            label={t("onboarding.setup.steps.phone.homeNetwork.title")}
            labelAccessory={recommendedBadge}
            hint={t("onboarding.setup.steps.phone.homeNetwork.hint")}
            onPress={openPairing}
            testID="onboarding-phone-home-network"
          />
        </SettingsCard>
      </SettingsSection>
      <PairDeviceModal
        serverId={serverId}
        visible={isPairing}
        onClose={closePairing}
        testID="onboarding-pair-device-card"
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: {
    gap: theme.spacing[6],
  },
}));
