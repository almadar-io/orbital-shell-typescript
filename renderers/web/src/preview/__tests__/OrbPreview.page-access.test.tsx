// @vitest-environment jsdom
/**
 * `access: authenticated` on the interpreter path: the page's circuit runs
 * only for an authenticated viewer; any other authority lands on the app's
 * declared `signIn` page with `returnTo` in its INIT payload, or — when
 * `signIn` is the host's own route — is handed to the host's sign-in. A public
 * page never waits for auth.
 */
import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { OrbitalSchema, ViewerAuthority } from '@almadar/core';
import { OrbPreview } from '../OrbPreview';
import { TEST_TYPE_CONTRACT_VERSION } from '../../test-support/kernel-engine';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

function orbital(name: string, path: string, content: string | string[], access?: 'public' | 'authenticated'): OrbitalSchema['orbitals'][number] {
  return {
    name,
    entity: { name: `${name}State`, persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{
      name: `${name}View`,
      linkedEntity: `${name}State`, dispatch: 'client',
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        events: [],
        transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'typography', content }]] }],
      },
    }],
    pages: [{ name: `${name}Page`, path, traits: [{ ref: `${name}View` }], ...(access ? { access } : {}) }],
  } as OrbitalSchema['orbitals'][number];
}

const app: OrbitalSchema = {
  typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
  name: 'shop',
  site: { signIn: '/welcome' },
  orbitals: [
    orbital('Home', '/', 'Public home', 'public'),
    orbital('Account', '/account', 'Private account', 'authenticated'),
    orbital('Login', '/welcome', ['str/concat', 'Sign in, then back to ', '@payload.returnTo'], 'public'),
  ],
};

function open(path: string, authority: ViewerAuthority, onPageChange = vi.fn()) {
  render(
    <MemoryRouter>
      <OrbPreview
        schema={app}
        initialPagePath={path}
        authority={authority}
        {...(authority === 'authenticated' ? { user: { id: 'maya' } } : {})}
        onPageChange={onPageChange}
        isolated
      />
    </MemoryRouter>,
  );
  return onPageChange;
}

describe('page access on the interpreter', () => {
  it('runs an authenticated page for an authenticated viewer', async () => {
    open('/account', 'authenticated');
    expect(await screen.findByText('Private account')).toBeTruthy();
  });

  it('never runs an authenticated page for an anonymous viewer and lands on sign-in with the return path', async () => {
    const onPageChange = open('/account', 'anonymous');
    expect(await screen.findByText('Sign in, then back to /account')).toBeTruthy();
    expect(screen.queryByText('Private account')).toBeNull();
    expect(onPageChange).toHaveBeenCalledWith('/welcome', true);
  });

  it('treats a host with no sign-in (no authority given) as unavailable', async () => {
    render(
      <MemoryRouter>
        <OrbPreview schema={app} initialPagePath="/account" isolated />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Sign in, then back to /account')).toBeTruthy();
    expect(screen.queryByText('Private account')).toBeNull();
  });

  it('renders nothing of an authenticated page while authority is pending', async () => {
    const onPageChange = open('/account', 'pending');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Private account')).toBeNull();
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it('control: a public page renders while authority is pending', async () => {
    open('/', 'pending');
    expect(await screen.findByText('Public home')).toBeTruthy();
  });

  it('hands a viewer to the host sign-in when signIn is the host route, with no page of its own', async () => {
    const onSignIn = vi.fn();
    const onPageChange = vi.fn();
    const hosted: OrbitalSchema = { ...app, site: { signIn: '/login' }, orbitals: app.orbitals.slice(0, 2) };
    render(
      <MemoryRouter>
        <OrbPreview schema={hosted} initialPagePath="/account" authority="anonymous" onSignIn={onSignIn} onPageChange={onPageChange} isolated />
      </MemoryRouter>,
    );
    await vi.waitFor(() => expect(onSignIn).toHaveBeenCalledWith('/account', expect.stringMatching(/^\/login\?returnTo=.*account$/)));
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Private account')).toBeNull();
    expect(onPageChange).not.toHaveBeenCalledWith('/login');
  });

  const hostedApp: OrbitalSchema = { ...app, site: { signIn: '/login' }, orbitals: app.orbitals.slice(0, 2) };
  const view = (authority: ViewerAuthority, onViewerChanged: (path?: string) => void, viewerId?: string) => (
    <MemoryRouter>
      <OrbPreview schema={hostedApp} initialPagePath="/account" authority={authority} onSignIn={() => undefined} onViewerChanged={onViewerChanged} {...(viewerId !== undefined ? { viewerId } : {})} isolated />
    </MemoryRouter>
  );
  const quiet = () => new Promise((r) => setTimeout(r, 50));

  it('tells the host once when an anonymous viewer signs in, with the return path', async () => {
    const onViewerChanged = vi.fn();
    const { rerender } = render(view('anonymous', onViewerChanged));
    await quiet();
    rerender(view('authenticated', onViewerChanged, 'maya'));
    await vi.waitFor(() => expect(onViewerChanged).toHaveBeenCalledWith('/account'));
    await quiet();
    expect(onViewerChanged).toHaveBeenCalledTimes(1);
  });

  it('control: the first settle of a restored session is no viewer change', async () => {
    const onViewerChanged = vi.fn();
    const { rerender } = render(view('pending', onViewerChanged));
    await quiet();
    rerender(view('authenticated', onViewerChanged, 'maya'));
    expect(await screen.findByText('Private account')).toBeTruthy();
    await quiet();
    expect(onViewerChanged).not.toHaveBeenCalled();
  });

  it('tells the host when another user replaces the signed-in one with no sign-out between', async () => {
    const onViewerChanged = vi.fn();
    const { rerender } = render(view('authenticated', onViewerChanged, 'maya'));
    expect(await screen.findByText('Private account')).toBeTruthy();
    expect(onViewerChanged).not.toHaveBeenCalled();
    rerender(view('authenticated', onViewerChanged, 'omar'));
    await vi.waitFor(() => expect(onViewerChanged).toHaveBeenCalled());
    await quiet();
    expect(onViewerChanged).toHaveBeenCalledTimes(1);
    expect(onViewerChanged.mock.calls).toEqual([['/account']]);
  });

  it('a host that hears no viewer change gets the next user on the same page, in a fresh mount', async () => {
    const own = (viewerId: string) => (
      <MemoryRouter>
        <OrbPreview schema={hostedApp} initialPagePath="/account" authority="authenticated" onSignIn={() => undefined} viewerId={viewerId} isolated />
      </MemoryRouter>
    );
    const { rerender } = render(own('maya'));
    const first = await screen.findByText('Private account');
    rerender(own('omar'));
    await vi.waitFor(() => expect(first.isConnected).toBe(false));
    expect(await screen.findByText('Private account')).toBeTruthy();
  });

  it('a host whose address follows to the sign-in screen is told of it once', async () => {
    const onSignIn = vi.fn();
    const at = (path: string) => (
      <MemoryRouter>
        <OrbPreview schema={hostedApp} initialPagePath={path} authority="anonymous" onSignIn={onSignIn} onPageChange={() => undefined} isolated />
      </MemoryRouter>
    );
    const { rerender } = render(at('/account'));
    await vi.waitFor(() => expect(onSignIn).toHaveBeenCalledTimes(1));
    rerender(at(String(onSignIn.mock.calls[0]?.[1])));
    await quiet();
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('control: the same user rendered again tells the host nothing', async () => {
    const onViewerChanged = vi.fn();
    const { rerender } = render(view('authenticated', onViewerChanged, 'maya'));
    expect(await screen.findByText('Private account')).toBeTruthy();
    rerender(view('authenticated', onViewerChanged, 'maya'));
    await quiet();
    expect(onViewerChanged).not.toHaveBeenCalled();
  });

  it('edge: a host offering no sign-in leaves the authenticated page unmounted', async () => {
    const hosted: OrbitalSchema = { ...app, site: { signIn: '/login' }, orbitals: app.orbitals.slice(0, 2) };
    render(
      <MemoryRouter>
        <OrbPreview schema={hosted} initialPagePath="/account" authority="unavailable" isolated />
      </MemoryRouter>,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Private account')).toBeNull();
  });
});
