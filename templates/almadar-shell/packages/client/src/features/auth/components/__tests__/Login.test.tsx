import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const declared = vi.hoisted(() => ({ offersGoogle: true }));

vi.mock('../../AuthContext', () => ({
  useAuthContext: () => ({
    user: null,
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
