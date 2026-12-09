// G-ORBITAL-SHELL-TYPESCRIPT-154 (twin of the Rust host's G-STD-249 test, EXEC-INBOUND awaited answer, EXEC-TICK-1): a hook whose answer
// comes from a `[background]` tick that names its state (`every ... in waiting`) stays open while that tick is pending, and answers 200 once the tick ran.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KernelProgram, resolveProgramFile, type KernelProgramOptions } from '../src/index.js';

const program = fileURLToPath(new URL('./fixtures/tick-answer/tick-answer.lolo', import.meta.url));
const options: KernelProgramOptions = { languageFrom: fileURLToPath(new URL('..', import.meta.url)) };

describe('the Node host and a hook answered by a background tick', () => {
  it('holds the delivery open until the tick that names its state answers it', async () => {
    const p = await KernelProgram.open(await resolveProgramFile(program, process.cwd()), options);
    try {
      expect(await p.deliverInbound('tick-echo', { headers: {}, rawBody: '{}' })).toEqual({ status: 200, body: '{"ticked":true}' });
    } finally {
      p.close();
    }
  }, 20_000);
});
