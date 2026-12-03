import { describe, expect, it } from 'vitest';
import { refusalOf } from '../src/runtime/kernelRefusal.js';

// EXEC-CALL-1: the same kernel failure is the same (code, status) on every host. Twin of the Rust shell's
// `a_kernel_failure_answers_its_own_code_and_status_and_an_internal_fault_the_generic_one`.
describe('kernel refusal', () => {
  it('answers a failure carrying its own code and status with them', () => {
    const crashed = Object.assign(new Error('the dispatch panicked'), { code: 'DISPATCH_CRASHED', status: 500 });
    expect(refusalOf(crashed)).toEqual({ code: 'DISPATCH_CRASHED', status: 500 });
  });

  it('control: any other failure keeps the generic 500 EVENT_PROCESSING_ERROR', () => {
    expect(refusalOf(new Error('boom'))).toEqual({ code: 'EVENT_PROCESSING_ERROR', status: 500 });
  });
});
