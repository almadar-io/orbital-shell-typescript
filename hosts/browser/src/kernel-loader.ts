/**
 * The one browser loader of the WebAssembly kernel (`@almadar/kernel/client`): where the `.wasm` is served from, and
 * where the language data its operators are routed by comes from. The web template's client and the generated Chrome
 * worker both load the kernel here; what they differ in is only the two locations they pass.
 *
 * @packageDocumentation
 */

import { islandRunner, type IslandCallGlue, type IslandLearn, type IslandRun } from './islands.js';

/** The part of the kernel glue module a loader drives. */
export interface BrowserKernelGlue extends IslandCallGlue {
  /** Installs the language data (`LanguageBundle` as JSON) for a host with no `node_modules`; the first install wins. */
  installLanguage(bundleJson: string): void;
  /** The power an island imports as `kernel.pow`. */
  islandPow(base: number, exp: number): number;
}

export type { IslandLearn, IslandRun };

/** A kernel that takes in a program's compiled islands (its `islands` asset), run by `run`. */
export interface IslandHost {
  installIslands(islandsJson: string, run: IslandRun, learn: IslandLearn): void;
}

/** The islands a loader fetched and the runner that runs them: each kernel built from the loaded module takes them in once, right after it is built. */
export interface KernelIslands {
  installOn(kernel: IslandHost): void;
}

export interface BrowserKernelSource<Glue extends BrowserKernelGlue, Instance extends BrowserKernelGlue> {
  /** The glue module's default export: instantiates the WebAssembly from `module_or_path`. */
  readonly init: (input: { module_or_path: WebAssembly.Module }) => Promise<unknown>;
  /** The glue module namespace (`import * as glue from '@almadar/kernel/client'`). */
  readonly glue: Glue;
  /** `@almadar/kernel/client/instance`'s `createKernelInstance`: one more instance of the kernel with its own memory. */
  readonly createInstance: (module: WebAssembly.Module, languageBundle: string) => Promise<Instance>;
  /** Where the `.wasm` is served from. */
  readonly wasm: string;
  /** Where the language bundle is served from: every kernel evaluates through it. */
  readonly language: string;
  /** Where the program's compiled islands are served from (`client.json`'s `islands`); absent, the program has none. */
  readonly islands?: string;
}

/** A loaded kernel module that can make another instance of itself: its own memory, freed once nothing references it (G-ORBITAL-WASM-009). */
export type IsolatingKernel<Module extends BrowserKernelGlue, Instance extends BrowserKernelGlue> = Module & {
  readonly islands?: KernelIslands;
  isolate(): Promise<IsolatingKernel<Instance, Instance>>;
};

async function fetchOk(location: string): Promise<Response> {
  const response = await fetch(location);
  if (!response.ok) throw new Error(`${location}: ${response.status} ${response.statusText}`);
  return response;
}

/** The kernel module, compiled and initialised with its language installed, once; the language downloads while the wasm compiles. */
export async function loadBrowserKernel<Glue extends BrowserKernelGlue, Instance extends BrowserKernelGlue>(
  source: BrowserKernelSource<Glue, Instance>,
): Promise<IsolatingKernel<Glue, Instance>> {
  const [module, language, islands] = await Promise.all([
    // Compiled from the response itself, so the browser keeps the compiled code for the next page load.
    WebAssembly.compileStreaming(fetchOk(source.wasm)),
    fetchOk(source.language).then((response) => response.text()),
    source.islands === undefined ? undefined : fetchOk(source.islands).then((response) => response.text()),
  ]);
  await source.init({ module_or_path: module });
  source.glue.installLanguage(language);
  const runner = islands === undefined ? undefined : await islandRunner(islands, (base, exp) => source.glue.islandPow(base, exp), source.glue);
  const offered: { readonly islands?: KernelIslands } = islands !== undefined && runner !== undefined
    ? { islands: { installOn: (kernel) => kernel.installIslands(islands, runner.run, runner.learn) } }
    : {};
  const isolating = <M extends BrowserKernelGlue>(loaded: M): IsolatingKernel<M, Instance> => ({
    ...loaded,
    ...offered,
    isolate: () => source.createInstance(module, language).then(isolating),
  });
  return isolating(source.glue);
}
