import { describe, expect, it, vi } from 'vitest';
import type { TransitionRejection } from '@almadar/core';

const warn = vi.hoisted(() => vi.fn());

vi.mock('@almadar/logger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@almadar/logger')>();
  return {
    ...actual,
    createLogger: (namespace: string) => {
      const real = actual.createLogger(namespace);
      if (namespace !== 'almadar:ui:kernel-client') return real;
      return { ...real, warn };
    },
  };
});

import { reportRejections } from '../kernel-client';

describe('reportRejections', () => {
  it('logs once with the rejection trait, event and reason when a response carries one rejection', () => {
    warn.mockClear();
    const rejection: TransitionRejection = { code: 'cascade-capped', trait: 'Cart', event: 'ADD', from: 'idle' };
    reportRejections([rejection]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('transition-rejected', expect.objectContaining({ trait: 'Cart', event: 'ADD', reason: 'cascade-capped', from: 'idle' }));
  });

  it('logs nothing when a response carries no rejections', () => {
    warn.mockClear();
    reportRejections([]);
    expect(warn).not.toHaveBeenCalled();
  });
});
