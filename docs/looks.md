# Looks

A look is a way of drawing the whole app: Wild, Terminal or Chat. The screens, state and components are the same in all three. Read this before you write `useLook()` anywhere.

## What a look may change

In this order:

1. **Theme tokens.** The Terminal colour sets are registered Unistyles themes (`packages/app/src/styles/terminal-palettes.ts`). Colours, fonts and text sizes come from here, so most components need no code for looks.
2. **Style variants** picked with `useLook()`, for padding, borders and width.
3. **How a row is drawn.** A message or a tool call has a Terminal and a Chat form in `packages/app/src/board/look-rows.tsx`. The rows come from one builder, `buildJobChatRows`.

Do not fork a screen, and do not hide a control in one look without another way to reach it there.

## Terminal colours

Wild night, Phosphor and Paper share one list of roles. `look.test.ts` fails when a text colour drops below 4.5 to 1 on any surface text sits on, so a new set only needs its values.

Paper is what a light theme looks like in Terminal. Picking Paper sets the theme to light, picking a dark set while light sets it to dark, and Follow Wild OS moves between Paper and the last dark set.

## Square corners

Unistyles writes numbers into its classes, so a theme cannot change a radius. One rule in `look-dom.web.tsx` squares every corner under `data-look="terminal"`. Put `dataSet={ROUND_DATASET}` (`packages/app/src/styles/round.ts`) on status dots, rings and radios, or they come out square.

## A look per tab

`LookScope` draws a tab in its own look by rewriting the theme's CSS variables on a wrapper. Changing it mounts the tab's content again, because the numbers in the old classes belong to the old theme. A menu or dialog opened from the tab is drawn outside the wrapper and needs `LookOverlay`.

Per-tab looks are for the web build. A phone has no tab strip.

## Keeping the place

The same chat has another height in each look, so a scroll offset means nothing after a switch. `useKeptScroll` stores which rows were on screen and puts the first one that still exists back at the same distance from the top. It stores several because a look can fold a tool call into its neighbours. Every row in the transcript needs `dataSet={rowDataSet(id)}`.

## Fonts

JetBrains Mono ships in `packages/app/public/fonts` with its licence. The list under Appearance also shows the monospaced fonts installed on the PC, which the desktop app reads with `fc-list`; a browser shows only the bundled one.
