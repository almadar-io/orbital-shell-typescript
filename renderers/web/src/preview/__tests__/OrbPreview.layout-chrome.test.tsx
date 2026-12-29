// @vitest-environment jsdom
/** The app layout runs in the browser: on a page switch the next page's menu, with the signed-in person's items, is there while the server is silent; who may see the page's content is still the server's answer. */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { EntityRow, OrbitalSchema } from '@almadar/core';
import type { EventTransport } from '../../index';
import { OrbPreview } from '../OrbPreview';
import { createInProcessTransport, evaluateOnKernel } from '@almadar/shell-runtime';
import { nativeMemoryPersistence, openLocalKernel } from '../../runtime/index';
import { loadTestKernel } from '../../test-support/kernel-engine';
import { clientProgram } from '../../test-support/lolo-program';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

const page = (orbital: string, path: string, to: string, roles: string): string => `
orbital ${orbital} {
  uses AppShell from "std/behaviors/std-app-layout"
  uses PageGate from "std/behaviors/std-app-page-gate"
  entity ${orbital}View [runtime] {
    id : string!
    title : string = ""
  }
  trait ${orbital}Content -> ${orbital}View {
    initial: idle
    state idle {
      INIT -> idle
        (render-ui main { type: page-header, title: "${orbital} body" })
    }
  }
  trait ${orbital}Gate = PageGate.traits.AppPageGate {
    config {
      contentTrait: @trait.${orbital}Content
      allowedRoles: ${roles}
      viewerRole: @user.role
      accessDeniedTitle: "Not for you"
    }
  }
  trait ${orbital}Layout = AppShell.traits.AppLayout {
    config {
      contentTrait: @trait.${orbital}Gate
      viewerRole: @user.role
      navItems: [{ label: "Staff ${orbital}", href: "/staff", roles: ["staff"] }, { label: "Boss ${orbital}", href: "/boss", roles: ["boss"] }, { label: "Menu ${orbital}", href: "${path}" }, { label: "Go to ${to}", href: "${to}" }]
    }
  }
  page "${path}" as ${orbital}Page -> ${orbital}Layout [access: public]
}`;

/** The unsigned token is refused by validate, so the signer joins after the compile. */
const signing = (s: OrbitalSchema): OrbitalSchema => ({ ...s, orbitals: [...s.orbitals, {
  name: 'People',
  entity: { name: 'Member', identity: true, persistence: 'persistent', collection: 'members', read_policy: ['!=', '@user.id', 'anonymous'], fields: [{ name: 'id', type: 'string', required: true }, { name: 'role', type: 'string' }, { name: 'language', type: 'string' }], update_policy: ['=', '@user.id', '@entity.id'] },
  traits: [{ name: 'Signer', linkedEntity: 'Member', stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [{ key: 'SIGN_IN', name: 'Sign in', payloadSchema: [{ name: 'token', type: 'string', required: true }] }], transitions: [{ from: 'idle', to: 'idle', event: 'SIGN_IN', effects: [['let', [['v', ['jws/verify', '@payload.token', [], { issuer: 'tests@example.com', audience: 'test', allowUnsigned: true }]]], ['identity/sign-in', '@v']]] }] } }],
  pages: [],
}] } as OrbitalSchema);

const app = (tasksRoles: string): OrbitalSchema => signing(clientProgram(`app layout-chrome [
  version: "1.0.0"
]
${page('Notes', '/', '/tasks', '["staff"]')}
${page('Tasks', '/tasks', '/', tasksRoles)}
`));

const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${part({ alg: 'none', typ: 'JWT' })}.${part({ iss: 'tests@example.com', aud: 'test', sub: 'alice', exp: 4_000_000_000 })}.`;

/** A server whose visitor is signed in as a staff member; it answers until `silence`, and again after `release`. */
function serverOf(s: OrbitalSchema, person: EntityRow = {}): { transport: EventTransport; silence: () => void; release: () => void; kept: () => Promise<EntityRow | null> } {
  let stored: ReturnType<typeof nativeMemoryPersistence> | undefined;
  const engine = loadTestKernel().then(async (kernel) => {
    const persistence = nativeMemoryPersistence(kernel);
    stored = persistence;
    await persistence.create('members', { id: 'alice', role: 'staff', ...person });
    return openLocalKernel({ kernel, schema: s, halves: 'split', persistence, clockMoved: () => undefined });
  });
  type Asked = Parameters<typeof evaluateOnKernel>[1];
  const answer = async (orbital: string, request: Asked) => evaluateOnKernel({ engine: await engine, orbital }, request, request.locale);
  const base = createInProcessTransport(answer, { carriesCircuitState: false });
  let signedIn: Promise<void> | undefined;
  const signIn = async (clientId: Asked['clientId']): Promise<void> => {
    await answer('People', { event: 'INIT', clientId, mount: [] });
    const signed = await answer('People', { event: 'SIGN_IN', targetTrait: 'Signer', clientId, payload: { token } });
    expect(signed.rejections ?? []).toEqual([]);
  };
  let gate = Promise.resolve();
  let release = (): void => undefined;
  return {
    silence: () => { gate = new Promise<void>((resolve) => { release = resolve; }); },
    release: () => release(),
    kept: async () => (stored === undefined ? null : stored.getById('members', 'alice')),
    transport: { ...base, async post(orbital, request) { await gate; signedIn ??= signIn(request.clientId); await signedIn; return base.post(orbital, request); } },
  };
}

describe('the app layout on a page switch', { timeout: 60_000 }, () => {
  it.each([
    ['a page the person may see', '["staff"]', 'Tasks body', 'Not for you'],
    ['a page the person may not see', '["boss"]', 'Not for you', 'Tasks body'],
  ])('shows the menu with the person\'s items while the server is silent: %s', async (_, roles, shown, absent) => {
    const s = app(roles);
    const { transport, silence, release } = serverOf(s);
    render(<MemoryRouter><OrbPreview schema={s} transport={transport} authority="authenticated" viewerId="alice" isolated /></MemoryRouter>);
    await screen.findByText('Notes body', {}, { timeout: 8000 });
    expect(await screen.findAllByText('Staff Notes')).not.toHaveLength(0);
    expect(screen.queryByText('Boss Notes')).toBeNull();

    silence();
    fireEvent.click(screen.getAllByText('Go to /tasks')[0]);
    await waitFor(() => expect(screen.queryAllByText('Staff Tasks')).not.toHaveLength(0), { timeout: 4000 });
    expect(screen.queryByText('Boss Tasks')).toBeNull();
    expect(screen.queryByText('Notes body')).toBeNull();
    expect(screen.queryByText('Tasks body')).toBeNull();
    expect(screen.queryByText('Not for you')).toBeNull();

    release();
    await screen.findByText(shown, {}, { timeout: 8000 });
    expect(screen.queryByText(absent)).toBeNull();
    expect(screen.queryAllByText('Staff Tasks')).not.toHaveLength(0);
  });
});

const LANGUAGES = '[{ code: "en", label: "English" }, { code: "sl", label: "Slovene" }]';
const speaking = (): OrbitalSchema => signing(clientProgram(`app layout-language [
  version: "1.0.0"
  locales: [en, sl]
]

orbital Notes {
  uses AppShell from "std/behaviors/std-app-layout"
  uses KeptLanguage from "std/behaviors/std-kept-language"
  entity NotesView [runtime] {
    id : string!
  }
  expects entity Member [identity] {
    id : string!
    language : string
  }
  trait NotesContent -> NotesView [client] {
    initial: idle
    state idle {
      INIT -> idle
        (render-ui main { type: page-header, title: (str/concat "speaks " (default @locale "none")) })
    }
  }
  trait NotesLayout = AppShell.traits.AppLayout {
    config {
      contentTrait: @trait.NotesContent
      languages: ${LANGUAGES}
    }
  }
  trait Keeper = KeptLanguage.traits.KeptLanguage {
    config {
      languageEntity: Member
      viewerLanguage: @user.language
    }
    listens {
      KEEP_LANGUAGE { code : string! }
      PAGE_OPENED { }
      $MOUNT -> PAGE_OPENED
      *.LANGUAGE_CHOSEN -> KEEP_LANGUAGE
    }
  }
  page "/" as NotesPage -> NotesLayout [access: public]
  page boot as NotesStart -> Keeper
}
`));

describe('the language a person picks in the app layout', { timeout: 60_000 }, () => {
  const open = (person: EntityRow): ReturnType<typeof serverOf> => {
    const s = speaking();
    const server = serverOf(s, person);
    render(<MemoryRouter><OrbPreview schema={s} transport={server.transport} authority="authenticated" viewerId="alice" isolated /></MemoryRouter>);
    return server;
  };

  it("comes back on the first page of the next visit", async () => {
    open({ language: "sl" });
    await screen.findByText("speaks sl", {}, { timeout: 8000 });
  });

  it("control: with no language kept the address decides", async () => {
    open({});
    await screen.findByText("speaks en", {}, { timeout: 8000 });
  });

  it("is kept on the person\'s own row", async () => {
    const { kept } = open({});
    await screen.findByText("speaks en", {}, { timeout: 8000 });
    fireEvent.click((await screen.findAllByRole("button", { name: /English/ }))[0]);
    fireEvent.click((await screen.findAllByText("Slovene", {}, { timeout: 4000 }))[0]);
    await screen.findByText("speaks sl", {}, { timeout: 8000 });
    await waitFor(async () => expect((await kept())?.language).toBe("sl"), { timeout: 4000 });
  });
});
