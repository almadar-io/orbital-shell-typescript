import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const SET_LINK = 'http://localhost:3000/login?authCode=c9&email=a%40b.c&set=1';
const SIGN_IN_LINK = 'http://localhost:3000/login?authCode=c1&email=a%40b.c';
const completePasswordSet = vi.fn((_email: string, _link: string, _password: string) => Promise.resolve());
const signInWithEmailLink = vi.fn((_email: string, _link: string) => Promise.resolve());

vi.mock('../../AuthContext', () => ({
  useAuthContext: () => ({
    user: null,
    loading: false,
    error: null,
    signInWithGoogle: () => Promise.resolve(),
    signInWithEmail: () => Promise.resolve(),
    signUpWithEmail: () => Promise.resolve(),
    signInWithEmailLink,
    isSignInWithEmailLink: (link: string) => link === SIGN_IN_LINK,
    setPasswordLinkEmail: (link: string) => (link === SET_LINK ? 'a@b.c' : null),
    completePasswordSet,
    clearError: () => undefined,
  }),
}));

import Login from '../Login';

const at = (href: string) => {
  window.history.replaceState({}, '', href);
  return render(
    <MemoryRouter>
      <Login signUp={false} />
    </MemoryRouter>,
  );
};

afterEach(() => {
  cleanup();
  completePasswordSet.mockClear();
  signInWithEmailLink.mockClear();
  window.localStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('Login on a set-password link', () => {
  it('fills in the email the link names, asks for a new password, and completes the link with them', async () => {
    at(SET_LINK);
    expect(screen.getByText('Set a new password')).toBeTruthy();
    expect(screen.getByPlaceholderText('Enter your email')).toHaveProperty('value', 'a@b.c');
    fireEvent.change(screen.getByPlaceholderText('New password'), { target: { value: 'new-pw' } });
    fireEvent.click(screen.getByText('Set password and sign in'));
    await waitFor(() => expect(completePasswordSet).toHaveBeenCalledWith('a@b.c', SET_LINK, 'new-pw'));
    expect(signInWithEmailLink).not.toHaveBeenCalled();
  });

  it('control: a sign-in link still completes as a sign-in, with no password asked', async () => {
    window.localStorage.setItem('emailForSignIn', 'a@b.c');
    at(SIGN_IN_LINK);
    await waitFor(() => expect(signInWithEmailLink).toHaveBeenCalledWith('a@b.c', SIGN_IN_LINK));
    expect(screen.queryByPlaceholderText('New password')).toBeNull();
    expect(completePasswordSet).not.toHaveBeenCalled();
  });
});
