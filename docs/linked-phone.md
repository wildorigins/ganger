# Ganger on a linked phone

A phone linked in Wild OS shows the board, reads chats, answers questions, reviews and merges. The
Android app holds no state of its own. It opens a stream through Wild OS Link and the daemon tells it
everything. The code is `packages/server/src/server/phone/`.

## Who may open what

Wild OS Link pairs the devices and says what kind of device a stream comes from. `LinkSocket` allows a
phone the `phone` and `preview` kinds only, and a PC everything but those. A phone never gets a
Ganger session, so it can only do what is in the table of methods in `phone/index.ts`.

"Your phone and other PCs" on the Your PCs page decides whether any linked device gets in. While it is
Off, `LinkSocket` reports every device as one without Ganger, ends the streams they have, and answers a
phone's `phone` stream with `{"event":"off","data":{}}` so the app can say why.

Whoever holds the phone is the user. Its requests go through an in-process client with the user's
authority, so they pass the same checks as the app's. Its answers to an agent's questions go to
`AgentManager` as the user's own, because the question about an address accepts nobody else.

## The stream

One JSON object per line. The phone asks with an `id` and the daemon answers with the same one, or
sends an `event`. After `hello` comes a `snapshot` with every list, and a new one whenever it changed,
at most every 300 ms. A line over 1 MB ends the stream when the phone sends it, and becomes `failed`
when the daemon would.

While a phone reads slowly no new snapshot or chat is sent. It gets the state as it is once it has
caught up, not what it missed. One that stops reading while still asking is let go.

`JobBoard` decides which list a job is on, with the same rules as the app (`@ganger/protocol/board`).
Stopped jobs are in `upNext` after the planned ones. A planned job's ID is the ID its agent will have.
Open chats are on the same lists while they work or wait for an answer, marked `chat`, and in `chats`
while they are idle. They have nothing to review, merge or preview, and finishing a reply is no alert.
Jobs that moved to another PC are left out, and writing to one that is held gives `conflict`.

## Nothing happens twice

A link can drop after the daemon took a request and before the phone heard so. The user then taps
again, so each action has to notice that it was done:

- An answer to a question that is no longer open is a `conflict`.
- A second merge joins the one under way. After it, asking again returns the branch it went into.
- A plan starts once, however often it is asked.

Work goes on when its stream ends. Only what was sending to that stream is released.

## Questions

A form with several questions is shown one at a time, as `<request>#<n>`. The agent gets all the
answers together after the last. Until then they are in memory, so a restart asks from the start.

The proxy holds a command for a minute while the user is asked about an address. `holdUntil` says
until when. It is `null` once the command gave up. The question stays, and its answer counts for the
next try.

## Previews

A `preview` stream becomes a plain TCP connection to this PC, so the port is checked on every stream.
It has to be one the job's workspace runs as a service now, or one its chat printed whose listener
runs in the job's folder. An agent has a network of its own and can print any number, so the chat
alone proves nothing. The folder is read from `/proc`, so on other systems only services count.

## Alerts

`PhoneAlerts` sends a packet when a job starts to need the user, and another to clear it when it was
dealt with on any device. A question's alert ID is made from its request, and one for a review or an
error from the time the job asked for attention, so it is the same after a restart. When a phone
connects it gets the whole open set, which replaces what it had. At most 30 are open.
