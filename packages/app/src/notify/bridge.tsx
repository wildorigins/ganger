import { useEffect } from "react";
import { listenForNotificationActions } from "./actions";

/** Carries out what the user presses or types in a desktop notification. */
export function NotificationActionsBridge() {
  useEffect(() => listenForNotificationActions(), []);
  return null;
}
