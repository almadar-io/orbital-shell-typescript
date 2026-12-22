import type { EntityRow } from '@almadar/core';

export interface RowGroup {
  label: string;
  items: readonly EntityRow[];
}
