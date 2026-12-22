'use client';
import { useEffect } from 'react';
import type { createLogger } from '@almadar/logger';

/** The names of the list props that hold a present non-list value (an unresolved binding), logged once per change. */
export function useNonListProps(
  log: ReturnType<typeof createLogger>,
  props: Readonly<Record<string, readonly object[] | string | null | undefined>>,
): readonly string[] {
  const names = Object.entries(props)
    .filter(([, value]) => value !== undefined && value !== null && !Array.isArray(value))
    .map(([name]) => name);
  const key = names.join(',');
  useEffect(() => {
    if (key) log.error('prop-not-a-list', { props: key });
  }, [log, key]);
  return names;
}
