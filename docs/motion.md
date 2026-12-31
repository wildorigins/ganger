# Motion

How Ganger moves on the desktop and in a browser. The springs and timings are the ones Wild OS uses, so a change to its `Style.qml` belongs in `packages/app/src/motion/springs.ts` too.

## Rules

- Take a spring or timing from `springs.ts`. Don't write a duration or a curve where you use it.
- Nothing may animate when nothing is happening. The loops (wheel, light on the status words, terminal characters) are plain CSS in `sheet.web.ts`, so the browser drops them with their element. Check with `document.getAnimations()` on a screen at rest: the list is empty.
- Everything else goes through `move()`. It plays once through the Web Animations API, leaves no inline style, and does nothing with reduced motion on or when the element is not on screen.
- The wheel follows the agent's real state. When the host is out of reach its state is unknown, so the wheel goes and the words say so.

## What to use

| You have                                           | Use                                                                                      |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Something working                                  | `LoadingSpinner`, or `WorkMark` when it ends in a tick or a cross                        |
| A number or a status that changes                  | `Roll`, or `Shine` for what is happening now                                             |
| A row that opens                                   | `Fold` and `Turn`                                                                        |
| One of several items that is selected              | `useSlidingHighlight`, with a group name the items share                                 |
| A menu, popover, tooltip or dialog of your own     | `FloatingSurface` or `MotionView`. `AdaptiveModalSheet`, menus and comboboxes already do |
| A panel that slides in from the side               | `MotionView` with the `drawer` kind                                                      |
| An icon that turns into another in the same button | `SwapScope` and `SwapIn`                                                                 |

## Gotchas

- **A closed surface is a picture.** React removes it at once and `leaveBehind()` puts an inert copy in its place to fade or shrink, so closing never waits for an animation. The copy is made in a layout effect's clean-up, which only runs before the element is removed when the component itself unmounts. A hook in the parent runs too late and leaves nothing. That is why `MotionView` is a component.
- **Cards cross columns as pictures too**, because a column clips what is outside it.
- **Wheels share one clock.** `shareClock` sets every loop's start time to zero, so wheels that mount at different moments turn together.
- **Reduced motion has two sources.** The browser's media query, and on the desktop the Wild OS setting, which Electron does not pass on (`packages/desktop/src/motion.ts`). Read it with `isMotionReduced()`. The wheel then keeps turning at a steady speed.
- **The phone apps have their own path.** Files without `.web` hold it. There the wheel and its tick move, and highlights, rows and pages change at once.
