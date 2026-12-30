import { View } from "react-native";
import { withUnistyles } from "react-native-unistyles";
import { useProviderIcon, type ProviderIconComponent } from "@/components/provider-icons";

function Glyph({
  Icon,
  size,
  color,
}: {
  Icon: ProviderIconComponent;
  size: number;
  color: string;
}) {
  return <Icon size={size} color={color} />;
}

const FIXED = { flexShrink: 0 } as const;

const ThemedGlyph = withUnistyles(Glyph, (theme) => ({ color: theme.colors.foreground }));

/**
 * An agent's own logo in the text colour. Give it a label where the agent is not named beside it.
 */
export function ProviderLogo({
  provider,
  serverId,
  size = 16,
  label,
}: {
  provider: string;
  serverId?: string | null;
  size?: number;
  label?: string;
}) {
  const Icon = useProviderIcon(provider, serverId);
  return (
    <View
      accessible={Boolean(label)}
      accessibilityRole={label ? "image" : undefined}
      accessibilityLabel={label}
      aria-hidden={label ? undefined : true}
      style={FIXED}
      testID={`provider-logo-${provider}`}
    >
      <ThemedGlyph Icon={Icon} size={size} />
    </View>
  );
}
