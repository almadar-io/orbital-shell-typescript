import { describe, expect, it, vi } from 'vitest';
import { answerRequest, type KernelHostPorts } from '../src/kernel/host.js';
import { InFlightCalls } from '../src/effects/in-flight-calls.js';
import { createBrowserSecretPorts, createSecretPorts, envTailsOf, type SecretPorts } from '../src/kernel/secret-ports.js';
import { CredentialVault, type CredentialRowsPort, type CredentialVaultKernel, type TokenReply } from '../src/credentials/vault.js';

function ports(secretPorts: SecretPorts | undefined): KernelHostPorts {
  return {
    persistence: {
      create: async () => { throw new Error('unexpected store call'); },
      update: async () => { throw new Error('unexpected store call'); },
      delete: async () => { throw new Error('unexpected store call'); },
      getById: async () => { throw new Error('unexpected store call'); },
      list: async () => { throw new Error('unexpected store call'); },
    },
    callService: async () => null,
    programEffect: () => undefined,
    inFlightCalls: new InFlightCalls(),
    servicePorts: () => { throw new Error('unexpected service call'); },
    deliverLive: () => undefined,
    deferCallOutcome: () => undefined,
    clockMoved: vi.fn(),
    ...(secretPorts !== undefined ? { secretPorts } : {}),
  };
}

const scope = { orbital: 'Main' };
const FULL_VALUE = 'abcdefgh6789';
const ask = { kind: 'credentialEnvTails' as const, names: ['ENV_LONG', 'ENV_SHORT', 'ENV_UNSET', 'ENV_EMPTY'] };

describe('one refresh-token exchange of a credential at a time', () => {
  const rows: CredentialRowsPort = { list: async () => [], create: async () => {}, update: async () => {}, delete: async () => false };

  function refreshingKernel(): CredentialVaultKernel {
    let fresh = false;
    let tickets = 0;
    const request = () => ({ kind: 'form', endpoint: 'https://token.example', headers: [], body: '', ticket: ++tickets });
    const unused = (): never => { throw new Error('unexpected vault call'); };
    return {
      enabled: true,
      load: () => 0,
      resolve: () => (fresh ? 'new' : 'old'),
      label: unused, snapshotEnv: unused, entries: unused, listing: unused, set: unused,
      replace: unused, persist: unused, remove: unused, rotate: unused,
      takeWrites: () => '[]',
      connectBegin: () => JSON.stringify({ ok: request() }),
      refreshBegin: () => JSON.stringify({ ok: fresh ? { resolved: 'new' } : { exchange: request() } }),
      connectFinish: () => { fresh = true; return JSON.stringify({ ok: { connected: true } }); },
      connectAbandon: () => true,
    };
  }

  function heldPost() {
    const sent: Array<(reply: TokenReply) => void> = [];
    const post = () => new Promise<TokenReply>((done) => { sent.push(done); });
    return { sent, post };
  }

  const reply = { status: 200, body: '{}' };

  it('a resolve waits for a running refresh_token connect and sends nothing of its own', async () => {
    const vault = await CredentialVault.open(refreshingKernel(), rows);
    const { sent, post } = heldPost();
    const connected = vault.connect({ grant: 'refresh_token', name: 'MAIL', tokenEndpoint: 'https://token.example', code: '', redirectUri: '', clientId: 'ID', clientAuth: 'body', scopes: [] }, post);
    const resolved = vault.resolveFresh('MAIL', undefined, post);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    sent[0](reply);
    expect(await connected).toEqual({ ok: { connected: true } });
    expect(await resolved).toBe('new');
    expect(sent).toHaveLength(1);
  });

  it('concurrent resolves send one exchange; control: another credential does not wait', async () => {
    const vault = await CredentialVault.open(refreshingKernel(), rows);
    const { sent, post } = heldPost();
    const first = vault.resolveFresh('MAIL', undefined, post);
    const second = vault.resolveFresh('MAIL', undefined, post);
    const other = vault.resolveFresh('DRIVE', undefined, post);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    for (const done of sent) done(reply);
    expect(await Promise.all([first, second, other])).toEqual(['new', 'new', 'new']);
    expect(sent).toHaveLength(2);
  });
});

describe('credentialEnvTails (twin of the Rust host_effects credential-list env tests)', () => {
  it('the node host answers the last four of a value of eight or more, none for a shorter one, and omits what is unset or empty', async () => {
    const env = { ENV_LONG: FULL_VALUE, ENV_SHORT: 'abcde', ENV_EMPTY: '', OTHER: 'zzzzzzzzzzzz' };
    const answer = await answerRequest(ports({ ...createSecretPorts({ env: envTailsOf(env) }) }), ask, scope);
    expect(answer).toEqual({
      kind: 'credentialEnvTails',
      result: { ok: { kind: 'held', tails: [{ name: 'ENV_LONG', last4: '6789' }, { name: 'ENV_SHORT' }] } },
    });
    expect(JSON.stringify(answer)).not.toContain(FULL_VALUE);
  });

  it('control: a value of exactly eight characters has a tail and seven does not', () => {
    expect(envTailsOf({ A: '12345678', B: '1234567' })(['A', 'B'])).toEqual([{ name: 'A', last4: '5678' }, { name: 'B' }]);
  });

  it('a browser-role host answers a typed unsupported', async () => {
    const answer = await answerRequest(ports(createBrowserSecretPorts()), ask, scope);
    expect(answer).toEqual({ kind: 'credentialEnvTails', result: { ok: { kind: 'unsupported' } } });
  });

  it('a host given no secret ports answers a typed unsupported', async () => {
    expect(await answerRequest(ports(undefined), ask, scope)).toEqual({ kind: 'credentialEnvTails', result: { ok: { kind: 'unsupported' } } });
  });

  it('a failing environment read is the ask error, not an unsupported', async () => {
    const failing = ports({ ...createBrowserSecretPorts(), env: () => { throw new Error('env unreadable'); } });
    expect(await answerRequest(failing, ask, scope)).toEqual({ kind: 'credentialEnvTails', result: { error: 'env unreadable' } });
  });
});
