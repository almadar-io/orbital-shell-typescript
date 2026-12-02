import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectIssuerAuth } from '@almadar/shell-web/auth/browser';

const b64 = (value: object): string => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ourIdToken = `${b64({ alg: 'ES256', typ: 'JWT' })}.${b64({ iss: 'https://auth.test', aud: 'kflow', sub: 'u1' })}.sig`;
const STATE = 'abcdefghijklmnopqrstuvwxyz012345';
const posted: string[] = [];

vi.mock('../config/auth', () => ({
  connectAppAuth: async () =>
    connectIssuerAuth(
      { issuer: 'https://auth.test', app: 'kflow', googleClientId: 'cid', persistence: 'memory' },
      {
        googleIdToken: async () => 'google-id-token',
        fetch: async (input) => {
          posted.push(new URL(String(input)).pathname);
          return new Response(JSON.stringify({ idToken: ourIdToken, refreshToken: 'our-refresh', expiresIn: 3600, user: { uid: 'u1' } }), { status: 200 });
        },
      },
    ),
}));

async function open(search: string): Promise<HTMLFormElement[]> {
  window.history.replaceState({}, '', `/native-sign-in.html${search}`);
  document.body.innerHTML = '<p id="status"></p><button id="sign-in" hidden></button>';
  const submitted: HTMLFormElement[] = [];
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
    submitted.push(this);
  });
  vi.resetModules();
  await import('../native-sign-in');
  await vi.waitFor(() => expect(document.getElementById('status')?.textContent).not.toBe(''));
  return submitted;
}

afterEach(() => {
  vi.restoreAllMocks();
  posted.length = 0;
});

describe('the desktop hand-off page on a site that declares our issuer', () => {
  it('posts our session, not a Firebase one, to the app on the loopback port', async () => {
    const submitted = await open(`?port=53123&state=${STATE}`);
    document.getElementById('sign-in')?.click();
    await vi.waitFor(() => expect(submitted).toHaveLength(1));
    const form = submitted[0];
    expect(form.action).toBe('http://127.0.0.1:53123/callback');
    const field = (name: string) => (form.querySelector(`input[name="${name}"]`) as HTMLInputElement | null)?.value;
    expect(field('state')).toBe(STATE);
    expect(field('idToken')).toBe(ourIdToken);
    expect(field('refreshToken')).toBe('our-refresh');
    expect(posted).toEqual(['/v1/google']);
  });

  it('control: a link with no valid state posts nothing and asks the issuer nothing', async () => {
    const submitted = await open('?port=53123&state=short');
    expect(document.getElementById('status')?.textContent).toContain('not valid');
    expect(submitted).toHaveLength(0);
    expect(posted).toEqual([]);
  });
});
