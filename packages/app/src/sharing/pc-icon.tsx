import { ToneIcon, type ShellIconTone } from "@/shell/shell-icons";
import type { LinkedPc } from "./sharing-model";

export function PcIcon({
  type,
  size = 15,
  tone,
}: {
  type: LinkedPc["type"];
  size?: number;
  tone?: ShellIconTone;
}) {
  return <ToneIcon name={type === "laptop" ? "laptop" : "monitor"} size={size} tone={tone} />;
}
