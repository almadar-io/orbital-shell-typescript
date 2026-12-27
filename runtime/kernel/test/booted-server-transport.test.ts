import { describe, expect, it } from 'vitest';
import { createHttpTransport } from '../src/client/EventTransport';

function server(hostHoldsProgram: boolean) {
  const asked: Array<{ url: string; body: string }> = [];
  const transport = createHttpTransport({
    serverUrl: '/api/orbitals',
    refusalOf: () => ({}),
    hostHoldsProgram,
    fetch: async (url, init) => {
      asked.push({ url: String(url), body: String(init?.body) });
      return new Response(JSON.stringify({ success: true, topology: 'stateless' }));
    },
  });
  return { asked, transport };
}

describe('the shipped client of an app whose server booted with it', () => {
  it('asks the server for its topology and sends it no program', async () => {
    const { asked, transport } = server(true);
    const { success, answer } = await transport.register({ name: 'app', orbitals: [] });
    expect(success).toBe(true);
    expect(answer).toEqual({ kind: 'answered', status: 200, body: JSON.stringify({ success: true, topology: 'stateless' }) });
    expect(asked).toEqual([{ url: '/api/orbitals/register', body: '{}' }]);
    await transport.unregister();
    expect(asked).toHaveLength(1);
  });

  it('control: any other client registers its program', async () => {
    const { asked, transport } = server(false);
    await transport.register({ name: 'app', orbitals: [] });
    expect(asked[0]?.body).toContain('"schema"');
  });
});
