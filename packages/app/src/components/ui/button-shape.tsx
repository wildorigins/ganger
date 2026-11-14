import { createContext, useContext, type ReactNode } from "react";

// Wild OS dialogs square their action buttons off, while buttons on a page stay round. The
// dialog's footer says so once instead of every button in it.
export type ButtonShape = "pill" | "dialog";

const ButtonShapeContext = createContext<ButtonShape>("pill");

export function ButtonShapeProvider({
  shape,
  children,
}: {
  shape: ButtonShape;
  children: ReactNode;
}) {
  return <ButtonShapeContext.Provider value={shape}>{children}</ButtonShapeContext.Provider>;
}

export function useButtonShape(): ButtonShape {
  return useContext(ButtonShapeContext);
}
