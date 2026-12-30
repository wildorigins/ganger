import { Component, createRef, useMemo, type ReactNode } from "react";
import { View } from "react-native";
import type { TravellingCardsProps } from "./cards";
import { dropAfter, leaveBehind } from "./leave-behind.web";
import { move } from "./move";
import { ARRIVE, SMALL_TRAVEL, SPRINGS } from "./springs";

interface Place {
  rect: DOMRect;
  column: Element | null;
}

function cardsIn(board: HTMLElement): HTMLElement[] {
  return [...board.querySelectorAll<HTMLElement>("[data-card]")];
}

/**
 * Cards that travel from the column they were in to the one they are in now, while their neighbours
 * make room. A class, because only a class is told right before React moves them.
 */
export class TravellingCards extends Component<TravellingCardsProps> {
  private readonly board = createRef<View>();
  /** The pictures of the cards that are between two columns now. */
  private readonly travelling = new Map<string, HTMLElement>();

  private element(): HTMLElement | null {
    return this.board.current as unknown as HTMLElement | null;
  }

  override getSnapshotBeforeUpdate(before: TravellingCardsProps): Map<string, Place> | null {
    const board = this.element();
    const { scope, layout } = this.props;
    if (before.scope !== scope || before.layout === layout) return null;
    if (!board?.checkVisibility()) return null;
    return new Map(
      cardsIn(board).map((card) => [
        card.dataset.card ?? "",
        {
          // A card still on its way sets off again from where it has got to.
          rect: (this.travelling.get(card.dataset.card ?? "") ?? card).getBoundingClientRect(),
          column: card.parentElement,
        },
      ]),
    );
  }

  override componentDidUpdate(
    _props: TravellingCardsProps,
    _state: unknown,
    before: Map<string, Place> | null,
  ): void {
    const board = this.element();
    if (!board || !before || before.size === 0) return;
    const moves = cardsIn(board).map((card) => {
      const id = card.dataset.card ?? "";
      return { id, card, from: before.get(id), to: card.getBoundingClientRect() };
    });
    for (const { id, card, from, to } of moves) {
      if (!from) {
        const low = { opacity: 0, transform: `translateY(${SMALL_TRAVEL}px)` };
        move(card, [low, { opacity: 1, transform: "none" }], ARRIVE);
        continue;
      }
      const x = from.rect.left - to.left;
      const y = from.rect.top - to.top;
      if (!x && !y) continue;
      const frames = [{ transform: `translate(${x}px,${y}px)` }, { transform: "none" }];
      if (from.column === card.parentElement) {
        move(card, frames, SPRINGS.fold);
        continue;
      }
      // A column cuts off what is outside it, so a picture of the card makes the journey.
      this.travelling.get(id)?.parentElement?.remove();
      const picture = leaveBehind(card);
      if (!picture) continue;
      this.travelling.set(id, picture);
      const arrive = () => {
        if (this.travelling.get(id) === picture) this.travelling.delete(id);
      };
      const journey = move(picture, frames, SPRINGS.item);
      const { duration } = journey?.effect?.getComputedTiming() ?? {};
      if (journey) card.animate({ opacity: [0, 0] }, { duration: Number(duration) });
      journey?.finished.then(arrive, arrive);
      dropAfter(picture, journey);
    }
  }

  override render(): ReactNode {
    return (
      <View ref={this.board} style={this.props.style}>
        {this.props.children}
      </View>
    );
  }
}

export function TravellingCard({ id, children }: { id: string; children: ReactNode }) {
  const name = useMemo(() => ({ card: id }), [id]);
  return <View {...{ dataSet: name }}>{children}</View>;
}
