import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const declared = vi.hoisted(() => ({ offersGoogle: true, signedIn: false }));
const navigate = vi.hoisted(() => vi.fn());

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

vi.mock('../../AuthContext', () => ({
  useAuthContext: () => ({
    user: declared.signedIn ? { uid: 'u' } : null,
    offersGoogle: declared.offersGoogle,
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

describe('Login Google declaration', () => {
  it('the Google button shows when the issuer declares a Google client', () => {
    declared.offersGoogle = true;
    renderLogin(false);
    expect(screen.getByText('Sign in with Google')).toBeTruthy();
    cleanup();
  });

  it('no Google button when the issuer declares none, and the email form stays', () => {
    declared.offersGoogle = false;
    renderLogin(false);
    expect(screen.queryByText('Sign in with Google')).toBeNull();
    expect(screen.getByPlaceholderText('Email address')).toBeTruthy();
    declared.offersGoogle = true;
    cleanup();
  });
});

describe('Login leaves landing to the kernel', () => {
  it('login_reports_only: a signed-in viewer is not navigated by the form and no return page is read or stored', () => {
    declared.signedIn = true;
    window.localStorage.setItem('returnToAfterSignIn', '/home');
    const address = window.location.href;
    renderLogin(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(window.location.href).toBe(address);
    expect(window.localStorage.getItem('returnToAfterSignIn')).toBe('/home');
    expect(window.localStorage.length).toBe(1);
    window.localStorage.clear();
    declared.signedIn = false;
    cleanup();
  });
});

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

  it('the sign-in page is one main region with one level-one heading', () => {
    renderLogin(false);
    expect(document.querySelectorAll('main').length).toBe(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Sign in to your account');
    cleanup();
  });

  it('control: the sign-up form keeps the same landmark and heading level', () => {
    renderLogin(true);
    fireEvent.click(screen.getByText("Don't have an account? Sign up"));
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Create your account');
    cleanup();
  });

  it('the sign-in page says it has arrived, so a boot loader kept from the last page leaves', () => {
    renderLogin(false);
    expect(document.querySelectorAll('main[data-orb-settled]').length).toBe(1);
    cleanup();
  });
});
