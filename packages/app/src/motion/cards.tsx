import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

export interface TravellingCardsProps {
  /** Changes when the cards are a different set, such as another project's, and nothing travels. */
  scope: string;
  /** The cards of each column, in order. */
  layout: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}

export function TravellingCards({ style, children }: TravellingCardsProps) {
  return <View style={style}>{children}</View>;
}

export function TravellingCard({ children }: { id: string; children: ReactNode }) {
  return children;
}
