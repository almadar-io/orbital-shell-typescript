/**
 * The kernel's reading of a host's refused answer: the one classifier every transport is built with.
 *
 * @packageDocumentation
 */
import { kernelEvaluator } from '@almadar/core';
import type { RefusalWire } from '@almadar/core/kernel-wire';
import type { RefusalReader } from '@almadar/shell-runtime/client/EventTransport';

export const kernelRefusalOf: RefusalReader = (status, body) => {
  const wire: RefusalWire = JSON.parse(kernelEvaluator().refusalOfAnswer(status, body));
  return wire.sessionEnded ? { sessionEnded: true, reason: wire.reason ?? 'the session ended' } : { sessionEnded: false };
};
