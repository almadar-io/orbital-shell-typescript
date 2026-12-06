import { describe, it, expect } from 'vitest';
import type { BrowserAuth, SignedInUser } from '@almadar/shell-browser/auth';
import { hostSignIn } from '../index';

const lena: SignedInUser = { uid: 'u1', email: 'lena@studio.test', name: 'Lena Kovač', claims: {} };

function fakeAuth(current: SignedInUser | null, token: string | undefined): BrowserAuth {
  const refuse = (): Promise<never> => Promise.reject(new Error('not used'));
  return {
    auth: null,
    currentUser: async () => current,
    signInWithCustomToken: refuse,
    signInWithEmail: refuse,
    signUpWithEmail: refuse,
    signInWithGoogle: refuse,
    googleCredential: refuse,
    googleDeviceCredential: refuse,
    sendSignInLinkToEmail: refuse,
    isSignInWithEmailLink: () => false,
    signInWithEmailLink: refuse,
    setPasswordLinkEmail: () => null,
    completePasswordSet: refuse,
    idToken: async () => token,
    onUserChanged: () => () => undefined,
    signOut: async () => undefined,
  };
}

describe('hostSignIn session', () => {
  it('answers who is signed in with the same fields as every other method', async () => {
    const answer = await hostSignIn(fakeAuth(lena, 'tok'))({ method: 'session' });
    expect(answer).toEqual({ uid: 'u1', email: 'lena@studio.test', displayName: 'Lena Kovač', idToken: 'tok' });
  });

  it('leaves out an email and a name the account does not have', async () => {
    const answer = await hostSignIn(fakeAuth({ uid: 'u2', claims: {} }, 'tok'))({ method: 'session' });
    expect(answer).toEqual({ uid: 'u2', idToken: 'tok' });
  });

  it('refuses when nobody is signed in', async () => {
    await expect(hostSignIn(fakeAuth(null, undefined))({ method: 'session' })).rejects.toThrow('No viewer is signed in');
  });
});
