import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import type { BrowserAuth, SignedInUser } from '@almadar/shell-browser/auth';
import { AuthProvider, useAuth, type AuthContextValue } from '../index';

const ann: SignedInUser = { uid: 'u1', email: 'a@b.c', claims: {} };
const SET_LINK = 'https://app.test/login?authCode=c9&email=a%40b.c&set=1';

function fakeAuth(calls: string[]): BrowserAuth {
  const refuse = (): Promise<never> => Promise.reject(new Error('not used'));
  return {
    currentUser: async () => null,
    signInWithEmail: refuse,
    signUpWithEmail: refuse,
    signInWithGoogle: refuse,
    signInAsPersona: refuse,
    googleCredential: refuse,
    googleDeviceCredential: refuse,
    offersGoogle: false,
    sendSignInLinkToEmail: refuse,
    isSignInWithEmailLink: () => false,
    signInWithEmailLink: refuse,
    setPasswordLinkEmail: (link) => (link === SET_LINK ? 'a@b.c' : null),
    completePasswordSet: async (email, link, password) => {
      calls.push(`${email}|${link}|${password}`);
      return ann;
    },
    idToken: async () => undefined,
    onUserChanged: (listener) => {
      listener(null);
      return () => undefined;
    },
    signOut: async () => undefined,
  };
}

let seen: AuthContextValue | undefined;
function Probe(): React.ReactElement {
  seen = useAuth();
  return <span>{seen.authority}</span>;
}

afterEach(() => {
  cleanup();
  seen = undefined;
});

describe('the set-password hook through the auth context', () => {
  it('a set-password link is recognised and completed with the new password on the connected surface', async () => {
    const calls: string[] = [];
    const auth = fakeAuth(calls);
    render(<AuthProvider connect={async () => auth}><Probe /></AuthProvider>);
    await screen.findByText('anonymous');
    expect(seen?.setPasswordLinkEmail(SET_LINK)).toBe('a@b.c');
    await act(() => seen!.completePasswordSet('a@b.c', SET_LINK, 'new-pw'));
    expect(calls).toEqual([`a@b.c|${SET_LINK}|new-pw`]);
    expect(seen?.error).toBeNull();
  });

  it('control: with no sign-in surface no link is a set-password link and completing it is refused', async () => {
    render(<AuthProvider connect={async () => null}><Probe /></AuthProvider>);
    await screen.findByText('unavailable');
    expect(seen?.setPasswordLinkEmail(SET_LINK)).toBeNull();
    await act(() => seen!.completePasswordSet('a@b.c', SET_LINK, 'new-pw'));
    expect(seen?.error).toBe('Sign-in is not configured for this app');
  });
});
