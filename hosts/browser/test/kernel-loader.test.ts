import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadBrowserKernel } from '../src/kernel-loader.js';

function glue(log: string[], name = 'main') {
  return {
    name,
    installLanguage: (bundle: string): void => { log.push(`install ${name} ${bundle}`); },
    islandPow: (base: number, exp: number): number => base ** exp,
    islandCallRegister: (): number => 0,
    islandCall: (): undefined => undefined,
  };
}

function islandKernel(calls: string[], name: string) {
  return { installIslands: (specs: string, _run: unknown, _learn: unknown): void => { calls.push(`${name} ${specs}`); } };
}

const compiled = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));

function stubWasm(log: string[], language = '{"bundle":1}') {
  vi.stubGlobal('fetch', async (url: string) => {
    log.push(`fetch ${url}`);
    return new Response(url.endsWith('.wasm') ? 'wasm-bytes' : language, url.endsWith('.wasm') ? { headers: { 'content-type': 'application/wasm' } } : undefined);
  });
  vi.spyOn(WebAssembly, 'compileStreaming').mockImplementation(async (source) => {
    const response = await source;
    log.push(`compile ${response.bodyUsed ? 'read' : 'streamed'}`);
    return compiled;
  });
  vi.spyOn(WebAssembly, 'compile').mockImplementation(async () => {
    log.push('compile bytes');
    return compiled;
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('loadBrowserKernel', () => {
  it('compiles the wasm once from its response as it streams, so the browser caches the compiled code, starts the module from it, then installs the language fetched from its own location', async () => {
    const log: string[] = [];
    stubWasm(log);
    const kernel = glue(log);
    const loaded = await loadBrowserKernel({
      init: async (input) => { log.push(`init ${input.module_or_path === compiled ? 'compiled' : 'other'}`); },
      glue: kernel,
      createInstance: async () => glue(log, 'unused'),
      wasm: '/kernel.wasm',
      language: '/language.json',
    });
    expect(loaded.name).toBe('main');
    expect(log).toEqual(['fetch /kernel.wasm', 'fetch /language.json', 'compile streamed', 'init compiled', 'install main {"bundle":1}']);
  });

  it('isolate makes a new instance from the same compiled module and language, without fetching or compiling again', async () => {
    const log: string[] = [];
    stubWasm(log, '{"bundle":2}');
    const made: Array<{ module: WebAssembly.Module; language: string }> = [];
    const loaded = await loadBrowserKernel({
      init: async () => undefined,
      glue: glue(log),
      createInstance: async (module, language) => {
        made.push({ module, language });
        return glue(log, `instance-${made.length}`);
      },
      wasm: '/kernel.wasm',
      language: '/language.json',
    });
    log.length = 0;
    const first = await loaded.isolate();
    const second = await first.isolate();
    expect([first.name, second.name]).toEqual(['instance-1', 'instance-2']);
    expect(made).toEqual([{ module: compiled, language: '{"bundle":2}' }, { module: compiled, language: '{"bundle":2}' }]);
    expect(log).toEqual([]);
  });

  it('edge: a wasm that fails to compile fails the load and installs nothing', async () => {
    const log: string[] = [];
    stubWasm(log);
    vi.spyOn(WebAssembly, 'compileStreaming').mockRejectedValue(new Error('bad wasm'));
    await expect(loadBrowserKernel({ init: async () => undefined, glue: glue(log), createInstance: async () => glue(log), wasm: '/k.wasm', language: '/language.json' }))
      .rejects.toThrow('bad wasm');
    expect(log.filter((l) => l.startsWith('install'))).toEqual([]);
  });

  it('edge: a wasm served without the wasm content type fails the load with the browser\'s reason, never compiled from bytes instead', async () => {
    const log: string[] = [];
    stubWasm(log);
    vi.spyOn(WebAssembly, 'compileStreaming').mockRejectedValue(new TypeError("Incorrect response MIME type. Expected 'application/wasm'."));
    await expect(loadBrowserKernel({ init: async () => undefined, glue: glue(log), createInstance: async () => glue(log), wasm: '/k.wasm', language: '/language.json' }))
      .rejects.toThrow('application/wasm');
    expect(log.filter((l) => l.startsWith('compile') || l.startsWith('install'))).toEqual([]);
  });

  it('edge: a wasm or language that cannot be fetched fails the load, naming it, and installs nothing', async () => {
    const log: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => (url.endsWith('.json') ? new Response('missing', { status: 404, statusText: 'Not Found' }) : new Response('wasm')));
    vi.spyOn(WebAssembly, 'compileStreaming').mockImplementation(async (source) => { await source; return compiled; });
    await expect(loadBrowserKernel({ init: async () => undefined, glue: glue(log), createInstance: async () => glue(log), wasm: '/k.wasm', language: '/language.json' }))
      .rejects.toThrow('/language.json: 404 Not Found');
    vi.stubGlobal('fetch', async (url: string) => (url.endsWith('.wasm') ? new Response('missing', { status: 404, statusText: 'Not Found' }) : new Response('{}')));
    await expect(loadBrowserKernel({ init: async () => undefined, glue: glue(log), createInstance: async () => glue(log), wasm: '/k.wasm', language: '/language.json' }))
      .rejects.toThrow('/k.wasm: 404 Not Found');
    expect(log).toEqual([]);
  });

  it('with an islands location, fetches it with the wasm and language and offers it to install on each kernel built from the module', async () => {
    const log: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      log.push(`fetch ${url}`);
      return new Response(url.endsWith('.wasm') ? 'wasm-bytes' : url.endsWith('islands.json') ? '[]' : '{"bundle":3}');
    });
    vi.spyOn(WebAssembly, 'compileStreaming').mockImplementation(async (source) => { await source; return compiled; });
    const loaded = await loadBrowserKernel({
      init: async () => undefined,
      glue: glue(log),
      createInstance: async () => glue(log, 'instance'),
      wasm: '/kernel.wasm',
      language: '/language.json',
      islands: '/islands.json',
    });
    const isolated = await loaded.isolate();
    expect(loaded.islands).toBeDefined();
    expect(isolated.islands).toBeDefined();
    expect(log).toEqual(['fetch /kernel.wasm', 'fetch /language.json', 'fetch /islands.json', 'install main {"bundle":3}']);
  });

  it('loader_hands_islands_to_each_kernel_instance', async () => {
    const log: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => new Response(url.endsWith('.wasm') ? 'wasm-bytes' : url.endsWith('islands.json') ? '[]' : '{}'));
    vi.spyOn(WebAssembly, 'compileStreaming').mockImplementation(async (source) => { await source; return compiled; });
    const loaded = await loadBrowserKernel({ init: async () => undefined, glue: glue(log), createInstance: async () => glue(log, 'instance'), wasm: '/k.wasm', language: '/language.json', islands: '/islands.json' });
    const calls: string[] = [];
    const first = islandKernel(calls, 'first');
    const second = islandKernel(calls, 'second');
    loaded.islands?.installOn(first);
    loaded.islands?.installOn(second);
    expect(calls).toEqual(['first []', 'second []']);
  });

  it('loader_without_islands_offers_no_install', async () => {
    const log: string[] = [];
    stubWasm(log);
    const loaded = await loadBrowserKernel({ init: async () => undefined, glue: glue(log), createInstance: async () => glue(log, 'instance'), wasm: '/k.wasm', language: '/language.json' });
    const isolated = await loaded.isolate();
    expect(loaded.islands).toBeUndefined();
    expect(isolated.islands).toBeUndefined();
  });

  it('control: without an islands location nothing more is fetched and no islands are installed', async () => {
    const log: string[] = [];
    stubWasm(log);
    const loaded = await loadBrowserKernel({ init: async () => undefined, glue: glue(log), createInstance: async () => glue(log, 'instance'), wasm: '/k.wasm', language: '/language.json' });
    await loaded.isolate();
    expect(log.filter((l) => l.startsWith('fetch'))).toEqual(['fetch /k.wasm', 'fetch /language.json']);
  });
});
