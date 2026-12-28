/**
 * A browser-stored entity (`[persistent: x, browser]`) on the runtime path with no
 * server: the written-out rows load from IndexedDB, an added row is stored
 * there, and it is still there when the preview mounts again.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { TRAIT_MOUNT_ERROR_TESTID, type LazyPage, type OrbitalSchema } from '@almadar/core';
import type { LoadResult, LoadedSchema, SchemaLoader } from '@almadar/shell-runtime/loader/schema-loader';
import { OrbPreview } from '../OrbPreview';
import { I18nProvider, createTranslate } from '../../core';
import { clientProgram, withInstances } from '../../test-support/lolo-program';

const books = `
app books [
  version: "1.0.0",
  locales: [en, ar]
]

orbital Books {
  entity Invoice [persistent: invoices, browser] {
    @create anyone
    @read true
    id : string!
    client : string = ""
  }

  trait InvoiceList -> Invoice [client] {
    initial: loading

    state loading {
      INIT -> loading
        (fetch Invoice { limit: 50, emit: { success: LOADED, failure: LOAD_FAILED } })
      LOAD_FAILED -> loading
        (render-ui main { type: "typography", variant: "body", content: "The invoices failed to load" })
      LOADED -> browsing
        (render-ui main { type: "stack", direction: "vertical", gap: "md", children: [
          { type: "button", label: "Add invoice", action: "ADD" },
          { type: "data-grid", entity: @payload.data, itemClickEvent: "OPEN", fields: [{ name: "client", label: "Client" }] }
        ] })
    }

    state browsing {
      OPEN -> browsing
      INIT -> loading
        (fetch Invoice { limit: 50, emit: { success: LOADED, failure: LOAD_FAILED } })
      ADD -> browsing
        (persist create Invoice { client: "Kozolec d.o.o." } { emit: { success: ADDED, failure: ADD_FAILED } })
      ADD_FAILED -> browsing
        (render-ui main { type: "typography", variant: "body", content: "The invoice was not added" })
      ADDED -> loading
        (fetch Invoice { limit: 50, emit: { success: LOADED, failure: LOAD_FAILED } })
    }

    emits {
      OPEN -> internal {
        row : @entity
        id : string
      }
      LOADED -> internal {
        data : [Invoice]
      }
      ADDED -> internal {
        id : string
      }
      LOAD_FAILED -> internal {
        error : string
      }
      ADD_FAILED -> internal {
        error : string
      }
    }
  }

  page "/" as Home -> InvoiceList
}
`;

// Compiled at collection: the compile lock is shared across test processes, so a wait on it inside a test spends its timeout.
const program = clientProgram(books);

function schema(name: string): OrbitalSchema {
  return {
    ...withInstances(structuredClone(program), 'Invoice',
      [{ id: 'INV-1042', client: 'Noor Logistics' }, { id: 'INV-1043', client: 'Bled Studio' }],
      { ar: [{ id: 'INV-1042', client: 'نور للخدمات اللوجستية' }, { id: 'INV-1043', client: 'استوديو بليد' }] }),
    name,
  };
}

describe('OrbPreview — browser-stored entity, no server', () => {
  it('shows the written-out rows, stores an added row, and keeps it across a remount', async () => {
    const app = schema(`books-${Math.random()}`);
    const first = render(<OrbPreview schema={app} isolated />);
    expect(await screen.findByText('Noor Logistics')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Add invoice' }));
    expect(await screen.findByText('Kozolec d.o.o.')).toBeTruthy();
    first.unmount();

    render(<OrbPreview schema={app} isolated />);
    expect(await screen.findByText('Kozolec d.o.o.')).toBeTruthy();
    expect(screen.getByText('Bled Studio')).toBeTruthy();
  }, 20_000);

  it('an Arabic viewer gets the Arabic rows, in its own store', async () => {
    const app = schema(`books-${Math.random()}`);
    render(
      <I18nProvider value={{ locale: 'ar', direction: 'rtl', t: createTranslate({}) }}>
        <OrbPreview schema={app} isolated />
      </I18nProvider>,
    );
    expect(await screen.findByText('نور للخدمات اللوجستية')).toBeTruthy();
    expect(screen.queryByText('Noor Logistics')).toBeNull();
  });
});

const notes = `
app notes [
  version: "1.0.0"
]

orbital Notes {
  entity Note [persistent: notes, browser] {
    @create anyone
    @read true
    id : string!
    title : string = ""
  }

  trait NoteList -> Note [client] {
    initial: loading

    state loading {
      INIT -> loading
        (fetch Note { limit: 50, emit: { success: LOADED, failure: LOAD_FAILED } })
      LOAD_FAILED -> loading
        (render-ui main { type: "typography", variant: "body", content: "The notes failed to load" })
      LOADED -> browsing
        (render-ui main { type: "data-grid", entity: @payload.data, itemClickEvent: "OPEN", fields: [{ name: "title", label: "Title" }] })
    }

    state browsing {
      OPEN -> browsing
      INIT -> loading
        (fetch Note { limit: 50, emit: { success: LOADED, failure: LOAD_FAILED } })
    }

    emits {
      OPEN -> internal {
        row : @entity
        id : string
      }
      LOADED -> internal {
        data : [Note]
      }
      LOAD_FAILED -> internal {
        error : string
      }
    }
  }

  page "/" as Home -> NoteList
}
`;

const notesProgram = clientProgram(notes);

/** `module` served as a lazy page at `path`. */
function servedAt(module: OrbitalSchema, path: string): OrbitalSchema {
  for (const orbital of module.orbitals) {
    if (typeof orbital === 'string' || !('pages' in orbital)) continue;
    for (const page of orbital.pages ?? []) {
      if (typeof page !== 'string' && 'path' in page) page.path = path;
    }
  }
  return module;
}

function notesModule(): OrbitalSchema {
  return servedAt(
    withInstances(structuredClone(notesProgram), 'Note', [{ id: 'N-1', title: 'Pack the crates' }]),
    '/notes',
  );
}

function lazyPage(path: string, orbital: string, trait: string, browserStores: Record<string, string>): LazyPage {
  return { path, name: `${orbital}Page`, orbital, orbRef: `lazy/${orbital}.orb`, traits: [{ name: trait, dispatchMode: 'hybridClientOnly', embeds: [] }], browserStores };
}

/** A boot program with one runtime-only page at `/home`. */
function runtimeBoot(name: string, lazyPages: LazyPage[]): OrbitalSchema {
  return {
    typeContractVersion: program.typeContractVersion,
    name,
    version: '1.0.0',
    orbitals: [
      {
        name: 'Home',
        entity: { name: 'Item', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [{
          name: 'HomeScreen',
          linkedEntity: 'Item', dispatch: 'client',
          stateMachine: {
            states: [{ name: 'idle', isInitial: true }],
            events: [],
            transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'typography', content: 'Home page' }]] }],
          },
        }],
        pages: [{ name: 'HomePage', path: '/home', traits: [{ ref: 'HomeScreen' }] }],
      },
    ],
    lazyPages,
  } as OrbitalSchema;
}

function loaderOf(modules: Readonly<Record<string, OrbitalSchema>>): SchemaLoader {
  return {
    async load(importPath): Promise<LoadResult<LoadedSchema>> {
      const module = modules[importPath];
      if (module === undefined) return { success: false, error: `no module ${importPath}` };
      return { success: true, data: { schema: structuredClone(module), sourcePath: importPath, importPath } };
    },
    resolvePath: (importPath) => ({ success: true, data: importPath }),
    clearCache: () => undefined,
    getCacheStats: () => ({ size: 0 }),
  };
}

describe('OrbPreview — browser-stored entity brought by a lazy page, no server', () => {
  it('shows the written-out rows of a lazy page whose boot program stores nothing', async () => {
    const app = `books-${Math.random()}`;
    const boot = runtimeBoot(app, [lazyPage('/books', 'Books', 'InvoiceList', { Invoice: 'invoices' })]);
    const loader = loaderOf({ 'lazy/Books.orb': servedAt(schema('Books'), '/books') });
    render(<OrbPreview schema={boot} lazyLoader={loader} initialPagePath="/books" isolated />);
    expect(await screen.findByText('Noor Logistics')).toBeTruthy();
  }, 20_000);

  it('a browser that refuses storage loses only the page that stores rows', async () => {
    const boot = runtimeBoot(`books-${Math.random()}`, [lazyPage('/books', 'Books', 'InvoiceList', { Invoice: 'invoices' })]);
    const loader = loaderOf({ 'lazy/Books.orb': servedAt(schema('Books'), '/books') });
    const refused = vi.spyOn(indexedDB, 'open').mockImplementation(() => { throw new Error('storage is refused'); });
    try {
      const home = render(<OrbPreview schema={boot} lazyLoader={loader} initialPagePath="/home" isolated />);
      expect(await screen.findByText('Home page')).toBeTruthy();
      home.unmount();
      render(<OrbPreview schema={boot} lazyLoader={loader} initialPagePath="/books" isolated />);
      expect(await screen.findByText(/storage is refused/)).toBeTruthy();
    } finally {
      refused.mockRestore();
    }
  }, 20_000);

  it('control: a boot program and a lazy page each with their own browser entity both show and keep their rows', async () => {
    const boot: OrbitalSchema = { ...schema(`books-${Math.random()}`), lazyPages: [lazyPage('/notes', 'Notes', 'NoteList', { Note: 'notes' })] };
    const loader = loaderOf({ 'lazy/Notes.orb': notesModule() });
    const open = (path: string): ReturnType<typeof render> => render(<OrbPreview schema={boot} lazyLoader={loader} initialPagePath={path} isolated />);
    const home = open('/');
    fireEvent.click(await screen.findByRole('button', { name: 'Add invoice' }));
    expect(await screen.findByText('Kozolec d.o.o.')).toBeTruthy();
    home.unmount();
    const notes = open('/notes');
    expect(await screen.findByText('Pack the crates')).toBeTruthy();
    notes.unmount();
    open('/');
    expect(await screen.findByText('Kozolec d.o.o.')).toBeTruthy();
  }, 40_000);

  it('control: a program with no browser entity, boot or lazy, opens no store', async () => {
    const app = `plain-${Math.random()}`;
    render(<OrbPreview schema={runtimeBoot(app, [])} initialPagePath="/home" isolated />);
    expect(await screen.findByText('Home page')).toBeTruthy();
    const opened = (await indexedDB.databases()).map((database) => database.name);
    expect(opened.filter((name) => name === `almadar:${app}` || name === `almadar:${app}:en`)).toEqual([]);
  });
});

const started = (entity: string, onInit: string, settles = '', emits = ''): string => `
app started [
  version: "1.0.0"
]

orbital Home {
  entity ${entity}

  trait HomeScreen -> Item {
    initial: idle

    state idle {
      INIT -> idle
${onInit}
        (render-ui main { type: "typography", variant: "body", content: "Home page" })
${settles}
    }
${emits}
  }

  page "/home" as HomePage -> HomeScreen
}
`;

const setsAField = clientProgram(started(`Item [runtime] {
    id : string!
    seen : string = ""
  }`, '        (set @entity.seen "yes")'));

const savesARow = clientProgram(started(`Item [persistent: items] {
    @create anyone
    @read true
    id : string!
    title : string = ""
  }`, '        (persist create Item { title: "first" } { emit: { success: SAVED, failure: SAVE_FAILED } })', `      SAVED -> idle
      SAVE_FAILED -> idle
        (render-ui main { type: "typography", variant: "body", content: "Not saved" })`, `
    emits {
      SAVED -> internal {
        id : string
      }
      SAVE_FAILED -> internal {
        error : string
      }
    }`));

/** A static program whose lazy page brings a browser-stored entity, so every page of it opens the store. */
function withStoredLazyPage(booted: OrbitalSchema): OrbitalSchema {
  return { ...structuredClone(booted), name: `started-${Math.random()}`, lazyPages: [lazyPage('/books', 'Books', 'InvoiceList', { Invoice: 'invoices' })] };
}

describe('OrbPreview — a server-run trait in a page with no server, a browser store open', () => {
  it('starts a trait whose INIT needs no data', async () => {
    render(<OrbPreview schema={withStoredLazyPage(setsAField)} initialPagePath="/home" isolated />);
    expect(await screen.findByText('Home page')).toBeTruthy();
    expect(screen.queryByTestId(TRAIT_MOUNT_ERROR_TESTID)).toBeNull();
  }, 20_000);

  it('control: an INIT that saves a server-stored row says the trait failed to start', async () => {
    render(<OrbPreview schema={withStoredLazyPage(savesARow)} initialPagePath="/home" isolated />);
    const error = await screen.findByTestId(TRAIT_MOUNT_ERROR_TESTID);
    expect(error.textContent).toContain('HomeScreen failed to start');
    expect(error.textContent).toContain('this host has no server');
    expect(screen.queryByTestId('request-unanswered')).toBeNull();
  }, 20_000);
});
