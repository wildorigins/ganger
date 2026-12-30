import { useLayoutEffect, useState } from "react";
import { makeMutable, type SharedValue, useSharedValue } from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { useRetainedPanelActive } from "@/components/retained-panel";

const sharedTime = makeMutable(0);
const activeCount = makeMutable(0);
const clockRunning = makeMutable(false);
let nextListenerId = 1;

function advance(): void {
  "worklet";
  if (activeCount.value === 0) {
    clockRunning.value = false;
    return;
  }
  sharedTime.value = Date.now();
  requestAnimationFrame(advance);
}

function register(
  time: SharedValue<number>,
  registered: SharedValue<boolean>,
  listenerId: number,
): void {
  "worklet";
  if (registered.value) return;
  registered.value = true;
  time.value = Date.now();
  sharedTime.addListener(listenerId, (value) => {
    time.value = value;
  });
  activeCount.value += 1;
  if (!clockRunning.value) {
    clockRunning.value = true;
    requestAnimationFrame(advance);
  }
}

function unregister(registered: SharedValue<boolean>, listenerId: number): void {
  "worklet";
  if (!registered.value) return;
  registered.value = false;
  sharedTime.removeListener(listenerId);
  activeCount.value -= 1;
}

/** One UI-thread clock for every wheel. It stops when the last visible one goes. */
export function useMotionClock(): SharedValue<number> {
  const active = useRetainedPanelActive();
  // Hidden retained views must not subscribe their animated styles to the shared clock.
  const time = useSharedValue(Date.now());
  const registered = useSharedValue(false);
  const [listenerId] = useState(() => nextListenerId++);
  useLayoutEffect(() => {
    if (!active) return;
    scheduleOnUI(register, time, registered, listenerId);
    return () => {
      scheduleOnUI(unregister, registered, listenerId);
    };
  }, [active, listenerId, registered, time]);
  return time;
}
