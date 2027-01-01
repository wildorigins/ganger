# Linked PCs

Two PCs that are linked in Wild OS share one board. Jobs can move between them, and each keeps a
copy of the other's jobs. There is no relay and no second pairing. Every byte goes over the
connection wildos-link already has.

It is off unless a file named `linked-pcs` is in `$GANGER_HOME`, on both PCs. Without it a linked PC
counts as one without Ganger. Phones are not affected.

"Your phone and other PCs" on the same page comes first. While it is Off, no linked PC or phone gets in.

## The link

wildos-link connects to `$GANGER_HOME/link.sock`, which only the user can open and which sandboxed
agents cannot see. `LinkSocket` speaks that protocol. A linked PC's daemon then becomes an ordinary
[connected host](connected-hosts.md), and the app talks to it like any other host. Moves, copies
and settings use their own stream, wrapped by `PeerChannel`. A phone is refused on it.

`FakeLink` joins two daemons in one test process. `two-pcs.e2e.test.ts` is the example to copy.

## One owner

A job runs on one PC at a time. Each PC writes down who has a job in `SharedJobStore`, with an
`epoch` that goes up with every move:

| State      | Meaning                                                                      |
| ---------- | ---------------------------------------------------------------------------- |
| `here`     | This PC has it. Only this state may start the agent or write to its chat     |
| `arriving` | Its files are being put in place. Undone after a restart, unless `go` is set |
| `away`     | Another PC has it. The chat and the worktree stay, archived and read only    |
| `held`     | Both PCs worked on it. Waits for the user to pick a version                  |

A move goes: let the current step finish, pack, send what the other side lacks, let it build and
check its copy, write `away` here, then tell it to start. The order matters. Until the other PC has
checked everything the job is still ours, and after `away` is on disk this PC never runs it again
by itself. A link that drops in between leaves the job where it was, and the next try only sends
what is missing. `assertMayWrite` guards the paths that send to an agent. A new one must call it.

Carrying on from a copy while the other PC is off starts a new version. If the other PC did nothing
in the meantime it gives way when it is back. If it did, both are kept until the user picks, and the
one not picked is archived with `OTHER_VERSION_LABEL`.

## What goes with a job

- Commits as a git bundle, and changed and new files, saved or not. Files git ignores stay behind.
- `.env` files, unless the user turned that off. In a kept copy they are in the keyring, never on disk.
- The agent's own chat file, with the paths of the old folder rewritten. Claude Code, Codex and
  Gemini find a chat by its folder, so without this they can't resume. Other agents can't move.
- Never an agent's sign-in. A move to a PC where the agent is not signed in is refused.

Tools the project asks for and the other PC lacks are named before the move. Nothing is installed.

## Copies

Every finished turn is sent to the linked PCs, and so is a job that has just moved. Copies of one
job queue behind each other (`withCopy`). Never hold that queue while calling the other PC, or two
PCs copying to each other lock up.

## Kept the same

`KeptSame` compares templates, schedules, allowed addresses and MCP servers by what changed last on
each PC. Each kind can be turned off. A schedule belongs to one PC, which is the one that runs it.

## Before the PC goes

Wild OS calls `BeforeLeaving` on `io.wildos.Ganger` when the user shuts down, restarts or sleeps from
one of its menus. Ganger answers true only once a window has the question on screen, and then does
the action itself. No answer within half a second means the PC goes ahead, so nothing here may make
that answer slower. See `packages/desktop/src/features/leaving.ts`.

## New jobs

"New jobs run on" picks the PC when a job is made, in the app (`useNewJobProjects`). A whole plan runs
on one PC. If a part of a plan moves away, the parts that wait for it wait until it is back.
