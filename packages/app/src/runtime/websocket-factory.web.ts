import { defaultWebSocketFactory } from "@ganger/client/internal/daemon-client-websocket-transport";
import type { WebSocketFactory } from "@ganger/client/internal/daemon-client-transport-types";

export function createAppWebSocketFactory(): WebSocketFactory {
  return defaultWebSocketFactory;
}
