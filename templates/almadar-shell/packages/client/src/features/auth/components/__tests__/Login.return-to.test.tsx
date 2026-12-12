import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const navigate = vi.fn();
let signedIn = false;

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

vi.mock('../../AuthContext', () => ({
  useAuthContext: () => ({
    user: signedIn ? { uid: 'u' } : null,
    loading: false,
    error: null,
    signInWithGoogle: () => Promise.resolve(),
    signInWithEmail: () => Promise.resolve(),
    signUpWithEmail: () => Promise.resolve(),
    signInWithEmailLink: () => Promise.resolve(),
    isSignInWithEmailLink: () => false,
    setPasswordLinkEmail: () => null,
    completePasswordSet: () => Promise.resolve(),
    clearError: () => undefined,
  }),
}));

import Login from '../Login';

describe('Login returns the viewer to the page the gate sent them from', () => {
  beforeEach(() => {
    navigate.mockClear();
    window.localStorage.clear();
    signedIn = false;
  });

  it('keeps the page across a reload that drops the navigation state (the email-link round trip)', () => {
    render(<MemoryRouter initialEntries={[{ pathname: '/login', state: { returnTo: '/home' } }]}><Login signUp={false} /></MemoryRouter>);
    cleanup();
    signedIn = true;
    render(<MemoryRouter initialEntries={['/login']}><Login signUp={false} /></MemoryRouter>);
    expect(navigate).toHaveBeenCalledWith('/home', { replace: true });
    expect(window.localStorage.getItem('returnToAfterSignIn')).toBeNull();
    cleanup();
  });

  it('control: with no page kept the viewer lands on the root', () => {
    signedIn = true;
    render(<MemoryRouter initialEntries={['/login']}><Login signUp={false} /></MemoryRouter>);
    expect(navigate).toHaveBeenCalledWith('/', { replace: true });
    cleanup();
  });
});
