import type { TextStyle } from "react-native";

// Albert Sans ships as a variable font, so the boards' in-between weights render as drawn. React
// Native's types only list the hundreds, hence the casts.
export const WEIGHT_REGULAR = "480" as TextStyle["fontWeight"];
export const WEIGHT_MEDIUM = "550" as TextStyle["fontWeight"];
export const WEIGHT_SEMIBOLD = "600" as TextStyle["fontWeight"];
