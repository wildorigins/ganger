import { memo } from "react";
import { StatusRingFrame, type StatusRingProps } from "@/components/status-ring/frame";
import { STATUS_RING_SIZE } from "@/components/status-ring/geometry";
import { WorkingWheel } from "@/motion/wheel";

/** An agent at work, small enough for a row or the corner of an icon. */
export const StatusRing = memo(function StatusRing({ backdrop }: StatusRingProps) {
  return (
    <StatusRingFrame backdrop={backdrop}>
      <WorkingWheel size={STATUS_RING_SIZE} />
    </StatusRingFrame>
  );
});
