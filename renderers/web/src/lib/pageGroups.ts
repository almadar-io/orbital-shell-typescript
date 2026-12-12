import type { EntityRow, FieldValue } from '@almadar/core';

export interface RowGroup {
  label: string;
  items: readonly EntityRow[];
}

/** Takes the first `limit` rows across the program's groups; a group left empty is dropped. */
export function pageGroups(groups: readonly RowGroup[], limit: number): RowGroup[] {
  let left = limit;
  const out: RowGroup[] = [];
  for (const group of groups) {
    if (left <= 0) break;
    const items = group.items.slice(0, left);
    left -= items.length;
    if (items.length > 0) out.push({ label: group.label, items });
  }
  return out;
}

/** Repaints each group's items in the order `ordered` holds them (the drag gesture); items absent from it keep their given order after. An empty `ordered` (no drag) keeps the program's order. */
export function orderGroups(
  groups: readonly RowGroup[],
  ordered: readonly EntityRow[],
  idField: string,
): RowGroup[] {
  const rank = new Map<FieldValue | undefined, number>();
  ordered.forEach((row, i) => rank.set(row[idField], i));
  return groups.map((group) => {
    const known: EntityRow[] = [];
    const rest: EntityRow[] = [];
    for (const item of group.items) (rank.has(item[idField]) ? known : rest).push(item);
    known.sort((a, b) => (rank.get(a[idField]) ?? 0) - (rank.get(b[idField]) ?? 0));
    return { label: group.label, items: [...known, ...rest] };
  });
}
