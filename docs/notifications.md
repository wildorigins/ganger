# Notifications

Use `notification-open` for OS notification taps. It owns delivery, parsing,
process-local deduplication, startup readiness, and native acknowledgement.
Keep agent and workspace navigation in their existing navigation modules.
Import the pure API from `@/notification-open` and the app-shell component from
`@/notification-open/react`; senders must not load the React routing runtime.

Agent payloads name a host and agent. Ignore their workspace hint when opening:
the agent can move after a notification is sent. Use `navigateToAgent`, which
uses the current store record or the agent route to resolve the workspace from
the host. Terminal payloads name their workspace and use `navigateToWorkspace`.

See [agent targets and deferred opens](expo-router.md#agent-targets) for route
ownership and workspace recovery. Notification generation and presence remain
daemon concerns. Notifications are local: the app raises them while it is open,
and nothing reaches a closed phone app. A phone linked in Wild OS is told by the
daemon itself, see [linked-phone.md](linked-phone.md#alerts).

## Job notifications

The daemon decides which client is told (`agent-attention-policy.ts`: the
device the user touched last, nobody when they are looking at the agent). The
app then words it as a job (`@/notify`): which kinds are wanted, sound, and
quiet hours come from the host's `notifications` config, so every device agrees.
Quiet hours hold a notification in memory until the window ends and drop it if
the job no longer needs the user by then; nothing is persisted, so a reload
during quiet hours loses what was held, and the board still lists the job.

Buttons and the reply field come back as a `notification-action` desktop event
and are carried out by `@/notify/actions`, apart from the tap routing above.
Electron has no buttons or reply on Linux, so the desktop talks to
`org.freedesktop.Notifications` itself over the session bus
(`packages/desktop/src/features/dbus`). Plasma draws a reply field only for a
notification that offers the `inline-reply` action and says it can in
`GetCapabilities`. Signals from other apps' notifications arrive on the same
match rule; only ids Ganger raised are acted on.

## Native delivery

Keep the router instance at module scope. Android's `singleTask` Activity can
finish on Back while its JS context remains alive. A React ref is lost when the
root remounts; process-local handled IDs must survive that remount.

Clear `lastNotificationResponse` after dispatch. Reading a launch response does
not acknowledge it. Without clearing it, a later Activity launch can reopen the
old agent.

With expo-notifications 57, Android also replays its pending response list to
new native listeners. Clearing the last response does not drain that list.
Deduplication covers listener registration within one JS context. A development
JS reload creates another context and can replay a cold-launch response; do not
add persisted handled IDs to compensate. Recheck this limitation when upgrading
expo-notifications.

iOS drains pending responses when its delegate first handles them.

## Startup and verification

Wait for the root navigator, host registry, remembered selection, and startup
redirects before handing off a tap. A compact agent route must demand the host's
directory itself; its sidebar can be closed for the entire cold launch.

Verify warm and cold taps, stale and missing workspace hints, two distinct taps,
and Android Back followed by launcher reopen or a different notification tap. Check the focused tab and every
workspace's saved layout, since a foreign pinned tab survives navigation.
Use the daemon's payload shape on both iOS and Android; a browser event alone
does not test native replay or acknowledgement.
