/**
 * The kernel's reading of a host's refused answer: the one classifier every transport is built with.
 *
 * @packageDocumentation
 */
import { kernelEvaluator } from '@almadar/core';
import type { RefusalReader } from '@almadar/shell-runtime/client/EventTransport';

export const kernelRefusalOf: RefusalReader = (status, body) => kernelEvaluator().refusalOfAnswer(status, body);
