import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../AuthContext', () => ({
  useAuthContext: () => ({
    user: null,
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

const renderLogin = (signUp: boolean) =>
  render(
    <MemoryRouter>
      <Login signUp={signUp} />
    </MemoryRouter>,
  );

describe('Login sign-up declaration', () => {
  it('a program declaring signUp offers the toggle and the sign-up form', () => {
    renderLogin(true);
    fireEvent.click(screen.getByText("Don't have an account? Sign up"));
    expect(screen.getByText('Create your account')).toBeTruthy();
    expect(screen.getByPlaceholderText('Display Name')).toBeTruthy();
    cleanup();
  });

  it('control: a program that does not declare it is sign-in only', () => {
    renderLogin(false);
    expect(screen.queryByText("Don't have an account? Sign up")).toBeNull();
    expect(screen.queryByPlaceholderText('Display Name')).toBeNull();
    expect(screen.getByText('Sign in to your account')).toBeTruthy();
    expect(screen.getByText('Sign in with Google')).toBeTruthy();
    expect(screen.getByPlaceholderText('Email address')).toBeTruthy();
    cleanup();
  });
});
