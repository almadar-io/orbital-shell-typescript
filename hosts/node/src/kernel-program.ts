/**
 * Node-only: run one `.lolo`/`.orb` program on the kernel engine and read what it emits. The program's own atoms
 * (for example `std-llm`) do the work; this host answers the secret, random and credential asks. An `os` ask is answered by the native add-on's `OsHost` (`orbital-core`'s `os_host`, in Rust, under the program's grants) on `engine: 'native'`, each in place; on the wasm engine every `os` ask is `unsupported` (owner ruling 2026-10-16: no JS `os/`).
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { KernelMemoryStoreExports, EmittedEvent, EventRequest, EntityRow, EventPayload, InboundAnswer, InboundDelivery, OrbitalSchema, TransitionRejection, UserContext } from '@almadar/core';
import { KernelEngine, NativeMemoryPersistenceAdapter, InboundWaits, dispatchInbound, createSecretPorts, InFlightCalls, type KernelHostPorts, type SecretPorts, type SecretPortsOptions, type KernelModule, type OsHostPort, type ProgramHalves } from '@almadar/shell-runtime';
import { resolveOrbBinary } from '@almadar/core/behavior-package';
import { readDefsJson } from '@almadar/shell-runtime/kernel/blobs';
import { installNodeHostPorts } from './host-ports.js';
import { nativeOsHost } from './os-native.js';
import { createNodeTokenPost } from './token-post.js';
import { WakeClock } from './wake-clock.js';
import { loadKernelModule, loadNativeKernelModule, resolveNativeAddon, type LoadedKernel } from './kernel-loader.js';

export interface KernelProgramOptions {
  /** Which kernel runs the program: the WebAssembly module (default; the only one in a browser) or the native add-on. The host's ports are the same for both. */
  engine?: 'wasm' | 'native';
  /** The native kernel add-on (`kernel.node`); absent, `resolveNativeAddon(options.languageFrom)`. Used only by `engine: 'native'`. */
  nativeAddon?: string;
  /** The directory of the built `@almadar/kernel` package (the one holding `pkg/`); absent, `resolveKernelDir()`. */
  kernelDir?: string;
  /** Where the installed `@almadar/core` and `@almadar/std` are found, node-style. */
  languageFrom: string;
  /** Whether another kernel runs the other half of the program (EXEC-TICK-3): `'split'` for a program that serves pages to browsers. */
  halves: ProgramHalves;
  /** Overrides of the secret store and the CSPRNG. */
  secretPorts?: Pick<SecretPortsOptions, 'secrets' | 'random'>;
  /** Rows the program's in-memory store starts with, by entity name (a catalog the host already holds). */
  seed?: Record<string, EntityRow[]>;
}

export interface ProgramRun {
  success: boolean;
  /** Every event the dispatch emitted, in order: the program's `-> external` results among them. */
  emits: EmittedEvent[];
  /** Why a transition or one of its effects did not run (an `effect-failed` carries the error); empty when all ran. */
  rejections: TransitionRejection[];
  error?: string;
}

/** `ALMADAR_KERNEL_DIR`, else the `@almadar/kernel` package that `from` (default: the working directory) resolves. */
function resolveKernelDir(from: string = process.cwd()): string {
  const named = process.env.ALMADAR_KERNEL_DIR;
  if (named !== undefined && named !== '') return named;
  const entry = createRequire(join(resolve(from), 'resolve.js')).resolve('@almadar/kernel');
  return dirname(dirname(entry));
}

/** The payload of the first emit named `event`, read through `read`; `undefined` when the run emitted none. */
export function emitPayload<T>(run: ProgramRun, event: string, read: (payload: EventPayload) => T): T | undefined {
  const found = run.emits.find((emit) => emit.event === event);
  return found === undefined ? undefined : read(found.payload ?? {});
}

/**
 * `orb resolve`: the program with every `uses` flattened, as the kernel engine takes it. `orb` is the binary to run,
 * by default the one `resolveOrbBinary` picks.
 */
export async function resolveProgramFile(path: string, cwd: string = dirname(resolve(path)), orb: string = resolveOrbBinary(cwd)): Promise<OrbitalSchema> {
  return (await resolveProgram(path, cwd, orb)).schema;
}

/** The program document text `orb resolve` writes, as written. */
export async function resolveProgramText(path: string, cwd: string = dirname(resolve(path)), orb: string = resolveOrbBinary(cwd)): Promise<string> {
  return (await resolveProgram(path, cwd, orb)).text;
}

/** `orb resolve`'s whole stdout, which is the program document. */
function resolveProgram(path: string, cwd: string, orb: string): Promise<{ text: string; schema: OrbitalSchema }> {
  const absolute = resolve(path);
  return new Promise((done, fail) => {
    const child = spawn(orb, ['resolve', absolute], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', fail);
    child.on('close', (code) => {
      if (code !== 0) {
        fail(new Error(`orb resolve ${absolute} exited ${code}: ${Buffer.concat(err).toString('utf8')}`));
        return;
      }
      const text = Buffer.concat(out).toString('utf8');
      try {
        done({ text, schema: readDefsJson<OrbitalSchema>(text) });
      } catch (cause) {
        fail(new Error(`orb resolve ${absolute} wrote no program document: ${cause instanceof Error ? cause.message : String(cause)}`));
      }
    });
  });
}

function noPort(channel: string): never {
  throw new Error(`KernelProgram has no ${channel} channel`);
}

export class KernelProgram {
  private readonly inboundWaits = new InboundWaits(() => this.clock.arm());
  /** The one wake timer: it settles the inbound deliveries the kernel keeps open. */
  private readonly clock = new WakeClock(
    () => this.engine,
    async (orbital, request) => (await this.runDue(orbital, request)).emits,
    () => undefined,
    this.inboundWaits,
  );

  private constructor(
    private readonly engine: KernelEngine,
    private readonly schema: OrbitalSchema,
    private readonly secretPorts: SecretPorts,
    private readonly persistence: NativeMemoryPersistenceAdapter,
    private readonly os: OsHostPort | undefined,
  ) {}

  static async open(schema: OrbitalSchema, options: KernelProgramOptions): Promise<KernelProgram> {
    return KernelProgram.start({ schema }, options);
  }

  /** Opens on program document text as written; the kernel reads the text itself. */
  static async openDocument(programText: string, options: KernelProgramOptions): Promise<KernelProgram> {
    return KernelProgram.start({ text: programText, schema: readDefsJson<OrbitalSchema>(programText) }, options);
  }

  private static async start(program: { schema: OrbitalSchema; text?: string }, options: KernelProgramOptions): Promise<KernelProgram> {
    const { schema, text } = program;
    const languageFrom = { languageFrom: options.languageFrom };
    const native = options.engine === 'native';
    const addon: LoadedKernel | undefined = native ? await loadNativeKernelModule(options.nativeAddon ?? resolveNativeAddon(options.languageFrom), languageFrom) : undefined;
    const kernelDir = addon === undefined ? (options.kernelDir ?? resolveKernelDir()) : '';
    const kernel: KernelModule & KernelMemoryStoreExports = addon ?? (await loadKernelModule(kernelDir, languageFrom));
    installNodeHostPorts();
    let engine: KernelEngine | undefined;
    const requireEngine = (): KernelEngine => {
      if (engine === undefined) throw new Error('KernelProgram: an ask arrived before the program opened');
      return engine;
    };
    const tokenPost = createNodeTokenPost({ egressAllows: (url) => requireEngine().egressAllows(url), isPublicAddress: (ip) => kernel.isPublicAddress(ip) });
    const secretPorts = createSecretPorts({ tokenPost, ...options.secretPorts });
    const persistence = new NativeMemoryPersistenceAdapter(new kernel.MemoryStore());
    for (const [entityType, rows] of Object.entries(options.seed ?? {})) {
      for (const row of rows) await persistence.writeWhere({ kind: 'upsert', entityType, data: row });
    }
    let opened: KernelProgram | undefined;
    const ports: KernelHostPorts = {
      clockMoved: () => opened?.armClock(),
      persistence,
      callService: async () => noPort('service'),
      programEffect: () => noPort('program host'),
      inFlightCalls: new InFlightCalls(),
      servicePorts: (caller, _user, message) => ({
        caller,
        message,
        inputs: () => noPort('input'),
        readableEntities: () => noPort('entity read'),
        dispatchInput: async () => noPort('input'),
        read: async () => noPort('entity read'),
      }),
      deliverLive: () => noPort('live'),
      deferCallOutcome: () => undefined,
      secretPorts,
    };
    const os = nativeOsHost(kernel, () => requireEngine().serverHandle());
    if (os !== undefined) ports.os = os;
    engine = text === undefined ? KernelEngine.open(kernel, schema, ports, options.halves) : KernelEngine.openDocument(kernel, text, ports, options.halves);
    opened = new KernelProgram(engine, schema, secretPorts, persistence, os);
    return opened;
  }

  private armClock(): void {
    this.clock.arm();
  }

  /** Fire `event` at the orbital as `user` (the program's `@user`), wait for its whole cascade (every secret ask included), and return what it emitted. */
  async dispatch(orbital: string, event: string, payload: EventPayload = {}, targetTrait?: string, user?: UserContext): Promise<ProgramRun> {
    const response = await this.engine.evaluate(
      orbital,
      { event, payload, ...(targetTrait !== undefined ? { targetTrait } : {}), ...(user !== undefined ? { user } : {}) },
      { orbital },
    );
    return {
      success: response.success,
      emits: response.emittedEvents,
      rejections: response.rejections ?? [],
      ...(response.error !== undefined ? { error: response.error } : {}),
    };
  }

  /** Evaluate a `runTick` request the kernel built for a due tick; the kernel evaluates the tick's guard and effects. */
  private async runDue(orbital: string, request: EventRequest): Promise<ProgramRun> {
    const response = await this.engine.evaluate(orbital, request, { orbital });
    return {
      success: response.success,
      emits: response.emittedEvents,
      rejections: response.rejections ?? [],
      ...(response.error !== undefined ? { error: response.error } : {}),
    };
  }

  /** Deliver an `/api/hooks/<name>` request to the program and return the answer it gave (EXEC-INBOUND-1): the kernel decides, keeps the delivery open while a state-scoped tick is pending and settles it from the one wake timer. */
  async deliverInbound(name: string, delivery: InboundDelivery): Promise<InboundAnswer> {
    return dispatchInbound(
      this.engine,
      this.inboundWaits,
      name,
      delivery,
      async (orbital, request) => this.engine.evaluate(orbital, request, { orbital }),
      (credential) => this.secretPorts.secrets.get(credential, undefined),
      () => performance.now(),
    );
  }

  /** The rows the host's in-memory store holds for `entity` (empty when the native kernel keeps its own `store`). */
  async rows(entity: string): Promise<EntityRow[]> {
    return this.persistence.list(this.engine.storeOf(entity));
  }

  close(): void {
    this.clock.close();
    this.os?.close();
    this.engine.dispose();
  }
}
