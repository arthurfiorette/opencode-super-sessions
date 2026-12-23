// The order the user gives a shelf's rows by dragging them, over the rows' keys.

/** Where a row was dropped on another; `inside` is the middle half of that row. */
export type Placement = 'before' | 'inside' | 'after';

/**
 * `keys` with `dragged` moved next to `target`. A drop in the middle of a row takes that row's
 * place: the row moves out of the way, toward where the dragged one came from.
 */
export function movedKeys(
  keys: readonly string[],
  dragged: string,
  target: string,
  placement: Placement
): string[] {
  const from = keys.indexOf(dragged);
  const to = keys.indexOf(target);
  if (from === -1 || to === -1 || from === to) return [...keys];
  const after = placement === 'after' || (placement === 'inside' && from < to);
  const rest = keys.filter((key) => key !== dragged);
  rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, dragged);
  return rest;
}

/**
 * `items` in the user's `order`. Items the user never placed come first, in the order they are
 * in, so a session that newly needs the user is not lost under placed ones.
 */
export function inOrder<T extends { readonly key: string }>(
  items: readonly T[],
  order: readonly string[]
): T[] {
  const places = new Map(order.map((key, index) => [key, index]));
  const place = (item: T) => places.get(item.key) ?? -1;
  // The sort is stable, so the unplaced ones keep their order.
  return [...items].sort((a, b) => place(a) - place(b));
}
