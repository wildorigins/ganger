/** Largest WebSocket message the daemon accepts. A bigger one closes the connection with 1009. */
export const MAX_WEBSOCKET_MESSAGE_BYTES = 100 * 1024 * 1024;

/** Largest frame sent over the encrypted channel. */
export const MAX_SECURE_CHANNEL_MESSAGE_BYTES = 32 * 1024 * 1024;
