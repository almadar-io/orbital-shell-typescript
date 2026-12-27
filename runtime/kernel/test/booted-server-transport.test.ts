import { describe, expect, it } from 'vitest';
import { bootedServerTransport, createHttpTransport } from '../src/client/EventTransport';

describe('the shipped client of an app whose server booted with it', () => {
  it('reports a server that holds the page state, and asks it nothing', async () => {
    const asked: string[] = [];
    const http = createHttpTransport({
      serverUrl: '/api/orbitals',
      refusalOf: () => ({}),
      fetch: async (url) => { asked.push(String(url)); return new Response('{}'); },
    });
    const { success, answer } = await bootedServerTransport(http).register({ name: 'app', orbitals: [] });
    expect(success).toBe(true);
    expect(answer).toEqual({ kind: 'answered', status: 200, body: JSON.stringify({ success: true, topology: 'stateful' }) });
    expect(asked).toEqual([]);
  });
});
