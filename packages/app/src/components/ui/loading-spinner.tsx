import { useMemo } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { Wheel } from "@/motion/wheel";

interface LoadingSpinnerProps {
  color: string;
  size?: "small" | "large" | number;
  style?: StyleProp<ViewStyle>;
}

const SIZES = { small: 16, large: 32 } as const;

export function LoadingSpinner({ color, size = "small", style }: LoadingSpinnerProps) {
  const pixels = typeof size === "number" ? size : SIZES[size];
  const containerStyle = useMemo(() => [CENTRED, style], [style]);
  return (
    <View role="progressbar" style={containerStyle}>
      <Wheel size={pixels} color={color} />
    </View>
  );
}

const CENTRED = { alignItems: "center", justifyContent: "center" } as const;
