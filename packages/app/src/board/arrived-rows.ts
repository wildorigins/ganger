export interface ArrivingRow {
  id: string;
  /** What the reader sent comes up from the box they typed it in. */
  sent: boolean;
}

/** The rows added at the end of a chat. One loading, or loading its past, has none. */
export function arrivedRows(
  before: readonly ArrivingRow[],
  after: readonly ArrivingRow[],
): ArrivingRow[] {
  const added = after.length - before.length;
  if (added <= 0 || (before.length === 0 && added > 1)) return [];
  const known = new Set(before.map((row) => row.id));
  return after.slice(-added).filter((row) => !known.has(row.id));
}
