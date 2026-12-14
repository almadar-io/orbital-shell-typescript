import { EVENT_PROCESSING_ERROR, type Refusal } from '@almadar/core/kernel-wire';

export type KernelRefusal = Refusal;

/** The refusal a failed dispatch is answered with: the `code` and `status` the kernel put on the error, else the generic one. */
export function refusalOf(error: Error): KernelRefusal {
  const code = Reflect.get(error, 'code');
  const status = Reflect.get(error, 'status');
  return typeof code === 'string' && typeof status === 'number' ? { code, status } : EVENT_PROCESSING_ERROR;
}
