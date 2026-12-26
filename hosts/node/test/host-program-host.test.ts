import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { vi, afterAll, afterEach, describe, expect, it } from 'vitest';
import { isProgramEffect } from '@almadar/shell-runtime';
import { behaviorCatalog, behaviorDescribe, behaviorResolve, behaviorSource, programCompose, programEval, programPrint, programRead, programValidate, runProgramEffect } from '../src/program/index.js';
import { BehaviorDescriptionSchema, readValidatedProgram, readValidatedProgramValue, toPayloadValue, type JsonValue } from '@almadar/core';
import { installWorkspaceHost, installedWorkspaceHost, uninstallWorkspaceHost, workspaceOwnerSegment, type WorkspaceHost } from '../src/program/workspace-host.js';

// Each case starts a real `orb`, which compiles its program.
vi.setConfig({ testTimeout: 30_000 });

// The program host runs the real `orb` (no mock of the thing under test). It
// needs an installed binary; ORB_BIN names it explicitly in CI.
const ORB = process.env['ORB_BIN'] ?? join(process.env['HOME'] ?? '', 'bin', 'orb-dev');

// orb resolves behavior packages by walking up from the project directory, so the
// test projects live under this package, where an installed @almadar/std is reachable.
const TMP_ROOT = join(import.meta.dirname, '.tmp-program-host');

/** A program as an effect argument: plain JSON, where an absent field is no key. */
const arg = (value: object): JsonValue => toPayloadValue(value);
function stdReachable(from: string): boolean {
  for (let dir = from; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'node_modules', '@almadar', 'std', 'package.json'))) return true;
    if (dirname(dir) === dir) return false;
  }
}
const hasOrb = existsSync(ORB) && stdReachable(import.meta.dirname);

const VALID = `orbital Hello {
  entity Greeting [runtime] {
    id : string!
  }

  trait Greet -> Greeting {
    initial: idle

    state idle {
      INIT -> idle
        (render-ui main { type: typography, content: "hi" })
    }
  }

  page "/" -> Greet
}
`;

// A disk host standing in for the runtime's std-workspace host: the program host's own logic (the access
// check, the written path, the snapshot call) is under test here; the real kernel host is tested in @almadar/runtime.
function localWorkspaceHost(projectRoot: string): WorkspaceHost {
  const root = join(projectRoot, 'workspaces');
  const history = new Map<string, Array<{ id: string; timestamp: number; reason: string }>>();
  return {
    root,
    async open(workspace, context) {
      if (context.principal === undefined || context.principal === '') throw new Error('A workspace needs a signed-in caller');
      const workDir = join(root, workspaceOwnerSegment(context.principal), workspaceOwnerSegment(workspace));
      return {
        workDir,
        async writeFile(relPath, content) {
          mkdirSync(dirname(join(workDir, relPath)), { recursive: true });
          writeFileSync(join(workDir, relPath), content);
        },
        async snapshot(reason) {
          const list = history.get(workDir) ?? [];
          list.push({ id: `oid-${list.length}`, timestamp: Date.now(), reason });
          history.set(workDir, list);
          return { oid: `oid-${list.length - 1}` };
        },
        async listSnapshots() {
          return history.get(workDir) ?? [];
        },
      };
    },
  };
}

const dirs: string[] = [];
function project(): string {
  mkdirSync(TMP_ROOT, { recursive: true });
  const d = mkdtempSync(join(TMP_ROOT, 'p-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
afterAll(() => rmSync(TMP_ROOT, { recursive: true, force: true }));

describe.skipIf(!hasOrb)('program host (real orb)', () => {
  it('program/read lowers .lolo text to the .orb IR', async () => {
    const program = await programRead(VALID, { cwd: project(), orbBin: ORB });
    expect(program.orbitals.map((o) => o.name)).toEqual(['Hello']);
  });

  it('program/read of text that lowers but does not validate fails with the validator issues as data', async () => {
    const fieldless = VALID.replace('    id : string!\n', '');
    const out = await runProgramEffect('program/read', [fieldless], { cwd: project(), orbBin: ORB });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.errors?.map((e) => e.code)).toContain('ORB_E_NO_FIELDS');
  }, 30000);

  it('control: a parse error stays a read failure naming the line', async () => {
    const out = await runProgramEffect('program/read', ['app broken [version: "1.0.0"]\norbital {'], { cwd: project(), orbBin: ORB });
    expect(out).toMatchObject({ ok: false });
    if (out.ok) return;
    expect(out.error).toContain('LOLO parse error');
  });

  it('program/eval writes the validated program into orbitals/ and returns its traits as values', async () => {
    const cwd = project();
    const program = await programRead(VALID, { cwd, orbBin: ORB });
    const out = await programEval({ ...program, name: 'HelloApp' }, { cwd, orbBin: ORB });
    expect(out).toEqual({ ok: true, result: { behavior: './orbitals/HelloApp', traits: [{ behavior: './orbitals/HelloApp', trait: 'Greet' }], value: { behavior: './orbitals/HelloApp' } } });
    expect(existsSync(join(cwd, 'orbitals', 'HelloApp.orb'))).toBe(true);
  });

  it('program/eval writes the stamped program text byte for byte, keeping keys the TS schema does not know', async () => {
    const cwd = project();
    const stampedText = JSON.stringify({
      name: 'RawApp',
      version: '1.0.0',
      orbitals: [{
        name: 'Hello',
        entity: { name: 'Greeting', persistence: 'runtime', fields: [{ name: 'id', type: 'string', required: true, unique: true, update: { policy: 'owner' }, futureKey: { kept: true } }] },
        traits: [{ name: 'Greet', linkedEntity: 'Greeting', stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [], transitions: [] } }],
        pages: [],
      }],
    });
    const fake = join(cwd, 'fake-orb.sh');
    writeFileSync(fake, `#!/bin/sh\nif [ "$1" = stamp ]; then printf '%s' '${stampedText}' > "$4"; else echo '{"success":true,"valid":true,"errors":[],"warnings":[]}'; fi\n`, { mode: 0o755 });
    const out = await programEval(readValidatedProgram(stampedText), { cwd, orbBin: fake });
    expect(out).toMatchObject({ ok: true, result: { behavior: './orbitals/RawApp', traits: [{ behavior: './orbitals/RawApp', trait: 'Greet' }] } });
    expect(readFileSync(join(cwd, 'orbitals', 'RawApp.orb'), 'utf-8')).toBe(stampedText);
  });

  describe('into a workspace', () => {
    afterEach(() => uninstallWorkspaceHost());
    const owner = { principal: 'user-a' };

    it('writes into the caller\'s workspace, snapshots it, and the value resolves for its owner', async () => {
      const cwd = project();
      installWorkspaceHost(localWorkspaceHost(cwd));
      const program = await programRead(VALID, { cwd, orbBin: ORB });
      const out = await runProgramEffect('program/eval', [arg({ ...program, name: 'HelloApp' }), { workspace: 'app-1' }], { cwd, orbBin: ORB }, owner);
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      const result = out.result as { behavior: string; value: { behavior: string } };
      expect(result.behavior).toMatch(/^\.\/workspaces\/user-a\/[A-Za-z0-9_-]+\/orbitals\/HelloApp$/);
      expect(result.value).toEqual({ behavior: result.behavior });
      expect(existsSync(join(cwd, `${result.behavior}.orb`))).toBe(true);
      expect(existsSync(join(cwd, 'orbitals'))).toBe(false);
      const history = await (await installedWorkspaceHost()!.open('app-1', owner)).listSnapshots();
      expect(JSON.stringify(history)).toContain('HelloApp');
      expect((await runProgramEffect('behavior/source', [result.value], { cwd, orbBin: ORB }, owner)).ok).toBe(true);
    });

    it('another user cannot read a program from someone else\'s workspace', async () => {
      const cwd = project();
      installWorkspaceHost(localWorkspaceHost(cwd));
      const program = await programRead(VALID, { cwd, orbBin: ORB });
      const out = await runProgramEffect('program/eval', [arg({ ...program, name: 'HelloApp' }), { workspace: 'app-1' }], { cwd, orbBin: ORB }, owner);
      if (!out.ok) throw new Error(out.error);
      const value = (out.result as { value: { behavior: string } }).value;
      const other = await runProgramEffect('behavior/source', [value], { cwd, orbBin: ORB }, { principal: 'user-b' });
      expect(other).toMatchObject({ ok: false, error: expect.stringMatching(/another user's workspace/) });
      const anonymous = await runProgramEffect('behavior/source', [value], { cwd, orbBin: ORB });
      expect(anonymous.ok).toBe(false);
      const otherResolve = await runProgramEffect('behavior/resolve', [value], { cwd, orbBin: ORB }, { principal: 'user-b' });
      expect(otherResolve).toMatchObject({ ok: false, error: expect.stringMatching(/another user's workspace/) });
      expect(await runProgramEffect('behavior/resolve', [value], { cwd, orbBin: ORB }, owner)).toMatchObject({ ok: true });
    });

    it('a principal with spaces (an identity row id) builds into its workspace and reads the program back', async () => {
      const cwd = project();
      installWorkspaceHost(localWorkspaceHost(cwd));
      const spaced = { principal: 'StudioUser Id 1' };
      const program = await programRead(VALID, { cwd, orbBin: ORB });
      const out = await runProgramEffect('program/eval', [arg({ ...program, name: 'HelloApp' }), { workspace: 'app-1' }], { cwd, orbBin: ORB }, spaced);
      if (!out.ok) throw new Error(out.error);
      const value = (out.result as { value: { behavior: string } }).value;
      expect(value.behavior.startsWith('./workspaces/StudioUser_20Id_201/')).toBe(true);
      expect((await runProgramEffect('behavior/source', [value], { cwd, orbBin: ORB }, spaced)).ok).toBe(true);
    });

    it('a workspace eval without a signed-in caller fails and writes nothing', async () => {
      const cwd = project();
      installWorkspaceHost(localWorkspaceHost(cwd));
      const program = await programRead(VALID, { cwd, orbBin: ORB });
      const out = await runProgramEffect('program/eval', [arg({ ...program, name: 'HelloApp' }), { workspace: 'app-1' }], { cwd, orbBin: ORB });
      expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/signed-in/) });
      expect(existsSync(join(cwd, 'workspaces'))).toBe(false);
    });

    it('control: a workspace eval on a host with no workspace host fails, naming it', async () => {
      const cwd = project();
      const program = await programRead(VALID, { cwd, orbBin: ORB });
      const out = await runProgramEffect('program/eval', [arg({ ...program, name: 'HelloApp' }), { workspace: 'app-1' }], { cwd, orbBin: ORB }, owner);
      expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/workspace host/) });
    });

    it('the retired into option is refused', async () => {
      const cwd = project();
      const program = await programRead(VALID, { cwd, orbBin: ORB });
      const out = await runProgramEffect('program/eval', [arg({ ...program, name: 'HelloApp' }), { into: cwd }], { cwd, orbBin: ORB }, owner);
      expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/unsupported option "into"/) });
    });
  });

  it('a prior keeps the stamped ids of a re-evaluation', async () => {
    const cwd = project();
    const program = { ...(await programRead(VALID, { cwd, orbBin: ORB })), name: 'HelloApp' };
    await programEval(program, { cwd, orbBin: ORB });
    const first = readFileSync(join(cwd, 'orbitals', 'HelloApp.orb'), 'utf-8');
    const prior = JSON.parse(first);
    await programEval(program, { cwd, orbBin: ORB, prior });
    expect(readFileSync(join(cwd, 'orbitals', 'HelloApp.orb'), 'utf-8')).toBe(first);
  });

  it('control: an invalid program comes back as errors, writes nothing', async () => {
    const cwd = project();
    const program = { ...(await programRead(VALID, { cwd, orbBin: ORB })), name: 'Broken' };
    const broken = { ...program, orbitals: program.orbitals.map((o) => ({ ...o, pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Missing' }] }] })) };
    const out = await programEval(broken, { cwd, orbBin: ORB });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors.length).toBeGreaterThan(0);
    expect(existsSync(join(cwd, 'orbitals'))).toBe(false);
  });

  it('program/eval and program/validate refuse the retired final option alike', async () => {
    const cwd = project();
    const program = { name: 'app', orbitals: [] };
    for (const op of ['program/eval', 'program/validate'] as const) {
      expect(await runProgramEffect(op, [program, { final: true }], { cwd, orbBin: ORB })).toEqual({ ok: false, error: `${op}: unsupported option "final"` });
    }
    expect(existsSync(join(cwd, 'orbitals'))).toBe(false);
  });

  it('program/validate reports a valid program as valid with no findings, and writes nothing', async () => {
    const cwd = project();
    const program = { ...(await programRead(VALID, { cwd, orbBin: ORB })), name: 'HelloApp' };
    const before = readdirSync(cwd);
    const out = await runProgramEffect('program/validate', [arg(program)], { cwd, orbBin: ORB });
    expect(out).toEqual({ ok: true, result: { valid: true, errors: [], warnings: [] } });
    expect(isProgramEffect('program/validate')).toBe(true);
    expect(readdirSync(cwd)).toEqual(before);
    expect(existsSync(join(cwd, 'orbitals'))).toBe(false);
  });

  it('control: program/validate of an invalid program returns the same diagnostics program/eval fails with, and writes nothing', async () => {
    const cwd = project();
    const program = { ...(await programRead(VALID, { cwd, orbBin: ORB })), name: 'Broken' };
    const broken = { ...program, orbitals: program.orbitals.map((o) => ({ ...o, pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Missing' }] }] })) };
    const report = await programValidate(broken, { cwd, orbBin: ORB });
    const evaluated = await programEval(broken, { cwd, orbBin: ORB });
    expect(report.valid).toBe(false);
    expect(report.errors.length).toBeGreaterThan(0);
    expect(evaluated.ok).toBe(false);
    if (!evaluated.ok) expect([...report.errors, ...report.warnings]).toEqual(evaluated.errors);
    expect(existsSync(join(cwd, 'orbitals'))).toBe(false);
  });

  it('control: program/validate refuses a non-program and an unsupported option before orb runs', async () => {
    const cwd = project();
    expect((await runProgramEffect('program/validate', ['not a program'], { cwd, orbBin: ORB })).ok).toBe(false);
    const program = { ...(await programRead(VALID, { cwd, orbBin: ORB })), name: 'HelloApp' };
    const out = await runProgramEffect('program/validate', [arg(program), { workspace: 'x' }], { cwd, orbBin: ORB });
    expect(out).toEqual({ ok: false, error: 'program/validate: unsupported option "workspace"' });
  });

  it('a program argument orb validate refuses is refused as a validation failure', async () => {
    const cwd = project();
    const program = { ...(await programRead(VALID, { cwd, orbBin: ORB })), name: 'Broken' };
    const broken = { ...program, orbitals: program.orbitals.map((o) => ({ ...o, pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Missing' }] }] })) };
    const out = await runProgramEffect('program/print', [arg(broken)], { cwd, orbBin: ORB });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toContain('program/print: not a program');
  });

  it('control: a valid program argument reaches the op unchanged, keeping a field update policy', async () => {
    const cwd = project();
    const program = await programRead(
      VALID.replace('id : string!', 'id : string!\n    note : string @update server "set by the greeting flow" = ""'),
      { cwd, orbBin: ORB },
    );
    const out = await runProgramEffect('program/print', [arg(program)], { cwd, orbBin: ORB });
    expect(out.ok).toBe(true);
    if (out.ok) expect(JSON.stringify(out.result)).toContain('@update server \\"set by the greeting flow\\"');
  });

  const PROVE_PROGRAM = (guarded: boolean) => ({
    name: 'ShopApp', version: '1.0.0',
    orbitals: [{
      name: 'Shop',
      entity: { name: 'Order', collection: 'orders', persistence: 'persistent', fields: [{ name: 'id', type: 'string', required: true }, { name: 'total', type: 'number', required: true }] },
      expects: [{ kind: 'entity', name: 'Order', invariants: [['>=', '@entity.total', 0]], strict: true }],
      traits: [{ name: 'Checkout', linkedEntity: 'Order', stateMachine: {
        states: [{ name: 'open', isInitial: true }],
        events: [{ key: 'INIT', name: 'Init' }, { key: 'ADD', name: 'Add', payloadSchema: [{ name: 'total', type: 'number', required: true }] }],
        transitions: [{ from: 'open', to: 'open', event: 'ADD', ...(guarded ? { guard: ['>=', '@payload.total', 0] } : {}), effects: [['persist', 'create', 'Order', { total: '@payload.total' }]] }],
      } }],
      pages: [],
    }],
  });

  it('program/prove answers a confirmed counterexample as violated, and control: the guarded program has no finding', async () => {
    const cwd = project();
    const broken = await runProgramEffect('program/prove', [arg(PROVE_PROGRAM(false))], { cwd, orbBin: ORB });
    expect(broken.ok).toBe(true);
    if (broken.ok && typeof broken.result === 'object' && broken.result !== null && 'findings' in broken.result) {
      expect(broken.result.findings).toHaveLength(1);
      expect(broken.result.findings[0]?.verdict).toBe('violated');
      expect(broken.result.findings[0]?.proposition.kind).toBe('row');
      expect(broken.result.findings[0]?.proposition.entity).toBe('Order');
      expect(broken.result.findings[0]?.reason).toContain('`(>= @entity.total 0)` is false on the counterexample');
    }
    expect(await runProgramEffect('program/prove', [arg(PROVE_PROGRAM(true))], { cwd, orbBin: ORB })).toEqual({ ok: true, result: { findings: [] } });
  });

  it('control: program/prove refuses a non-program, a relative path and an unsupported option before orb runs', async () => {
    const cwd = project();
    expect((await runProgramEffect('program/prove', ['not a program'], { cwd, orbBin: ORB })).ok).toBe(false);
    expect(await runProgramEffect('program/prove', [null, { path: 'shop.orb' }], { cwd, orbBin: ORB })).toEqual({ ok: false, error: 'program/prove: path must be an absolute path' });
    expect(await runProgramEffect('program/prove', [arg(PROVE_PROGRAM(true)), { final: true }], { cwd, orbBin: ORB })).toEqual({ ok: false, error: 'program/prove: unsupported option "final"' });
  });

  const GRANT_PROGRAM = (granted: boolean) => ({
    name: 'files', version: '1.0.0',
    orbitals: [{
      name: 'Files',
      ...(granted ? { osGrants: { fs: [{ glob: '/data/**', modes: ['read'] }] } } : {}),
      entity: { name: 'Row', persistence: 'runtime', fields: [{ name: 'id', type: 'string', required: true }] },
      traits: [{ name: 'Reader', linkedEntity: 'Row', stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        events: [{ key: 'INIT', name: 'Init' }],
        transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['os/read-file', granted ? '/data/a' : '/etc/passwd']] }],
      } }],
      pages: [],
    }],
  });

  it('program/os-grants answers a missing grant, and control: the covered program has no finding', async () => {
    const cwd = project();
    const broken = await runProgramEffect('program/os-grants', [arg(GRANT_PROGRAM(false))], { cwd, orbBin: ORB });
    expect(broken.ok).toBe(true);
    if (broken.ok && typeof broken.result === 'object' && broken.result !== null && 'findings' in broken.result) {
      expect(broken.result.findings.map((f) => f.code)).toEqual(['missing']);
      expect(broken.result.findings[0]?.call).toBe('os/read-file');
    }
    expect(await runProgramEffect('program/os-grants', [arg(GRANT_PROGRAM(true))], { cwd, orbBin: ORB })).toEqual({ ok: true, result: { findings: [] } });
  });

  it('a program with a validate error is refused by the op that runs it and reported by the op that reports on it', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    const request = [{ orbital: 'Files', trait: 'Reader', from: 'idle', event: 'INIT', payload: {} }];
    expect(await runProgramEffect('program/step', [arg(GRANT_PROGRAM(false)), request], opts)).toMatchObject({ ok: false, error: expect.stringContaining('program/step: not a program') });
    expect(await runProgramEffect('program/os-grants', [arg(GRANT_PROGRAM(false))], opts)).toMatchObject({ ok: true, result: { findings: [{ code: 'missing' }] } });
    expect(await runProgramEffect('program/step', [arg(GRANT_PROGRAM(true)), request], opts)).toMatchObject({ ok: true });
  });

  it('control: program/os-grants refuses a non-program, a relative path, a non-boolean final and an unsupported option before orb runs', async () => {
    const cwd = project();
    expect((await runProgramEffect('program/os-grants', ['not a program'], { cwd, orbBin: ORB })).ok).toBe(false);
    expect(await runProgramEffect('program/os-grants', [null, { path: 'files.orb' }], { cwd, orbBin: ORB })).toEqual({ ok: false, error: 'program/os-grants: path must be an absolute path' });
    expect(await runProgramEffect('program/os-grants', [arg(GRANT_PROGRAM(true)), { final: 'yes' }], { cwd, orbBin: ORB })).toEqual({ ok: false, error: 'program/os-grants: final must be a boolean' });
    expect(await runProgramEffect('program/os-grants', [arg(GRANT_PROGRAM(true)), { bogus: true }], { cwd, orbBin: ORB })).toEqual({ ok: false, error: 'program/os-grants: unsupported option "bogus"' });
  });

  it('rejects a program name that is not a file name', async () => {
    const cwd = project();
    const program = { ...(await programRead(VALID, { cwd, orbBin: ORB })), name: '../escape' };
    const out = await programEval(program, { cwd, orbBin: ORB });
    expect(out).toEqual({ ok: false, errors: [{ code: 'PROGRAM_NAME_INVALID', message: 'program name "../escape" is not a file name' }] });
  });
});

describe.skipIf(!hasOrb)('reflection + print + mount (real orb)', () => {
  const ACCORDION = { behavior: 'almadar-std/ui-accordion', trait: 'AccordionRender' };

  it('behavior/catalog lists only the behaviors under the scope folder', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    const molecules = await behaviorCatalog({ paths: ['almadar-std/ui/core/molecules'] }, opts);
    expect(molecules.length).toBeGreaterThan(0);
    expect(molecules.every((e) => e.topic === 'ui/core')).toBe(true);
    const accordion = molecules.find((e) => e.behavior === ACCORDION.behavior);
    expect(accordion?.traits).toContainEqual(ACCORDION);
    expect(accordion).toMatchObject({ vectors: {}, model: '' });
    expect(Object.keys(accordion?.vectors ?? {})).toEqual([]);
  });

  it('control: a different folder does not list the molecules', async () => {
    const agents = await behaviorCatalog({ paths: ['almadar-std/agent'] }, { cwd: project(), orbBin: ORB });
    expect(agents.some((e) => e.behavior === ACCORDION.behavior)).toBe(false);
  });

  it('behavior/describe returns the knobs of a trait value', async () => {
    const d = await behaviorDescribe(ACCORDION, { cwd: project(), orbBin: ORB });
    expect(d.value).toEqual(ACCORDION);
    expect(d.knobs.length).toBeGreaterThan(0);
  });

  it('control: describing a trait the behavior does not declare is a host failure', async () => {
    await expect(behaviorDescribe({ ...ACCORDION, trait: 'Nope' }, { cwd: project(), orbBin: ORB })).rejects.toThrow(/no inline trait `Nope` in `ui-accordion`/);
  });

  it('behavior/describe on a whole behavior names each orbital with the entities it borrows', async () => {
    const d = await behaviorDescribe({ behavior: 'almadar-std/std-agent-assistant' }, { cwd: project(), orbBin: ORB });
    expect('orbitals' in d).toBe(true);
    if (!('orbitals' in d)) return;
    const assistant = d.orbitals.find((o) => o.value.orbital === 'AgentAssistantOrbital');
    expect(assistant?.borrows).toEqual(['AgentRun']);
    expect(d.orbitals.find((o) => o.value.orbital === 'AgentRecordsOrbital')?.entity?.name).toBe('AgentRun');
  });

  it('behavior/describe on an orbital value describes only that orbital', async () => {
    const out = await runProgramEffect('behavior/describe', [{ behavior: 'almadar-std/std-agent-assistant', orbital: 'AgentRecordsOrbital' }], { cwd: project(), orbBin: ORB });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(BehaviorDescriptionSchema.parse(out.result).orbitals.map((o) => o.value.orbital)).toEqual(['AgentRecordsOrbital']);
  });

  it('control: an orbital the behavior does not declare is a failure as data', async () => {
    const out = await runProgramEffect('behavior/describe', [{ behavior: 'almadar-std/std-agent-assistant', orbital: 'NoSuchOrbital' }], { cwd: project(), orbBin: ORB });
    expect(out.ok).toBe(false);
  });

  it('behavior/source returns the behavior as a program, and program/print reads back to the same orbitals', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    const program = await behaviorSource(ACCORDION, opts);
    const text = await programPrint(program, opts);
    const reread = await programRead(text, opts);
    expect(reread.orbitals.map((o) => o.name)).toEqual(program.orbitals.map((o) => o.name));
  });

  it('behavior/source takes a whole behavior or an orbital value as well as a trait value', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    const byTrait = await runProgramEffect('behavior/source', [ACCORDION], opts);
    const byBehavior = await runProgramEffect('behavior/source', [{ behavior: ACCORDION.behavior }], opts);
    const byOrbital = await runProgramEffect('behavior/source', [{ behavior: 'almadar-std/std-agent-assistant', orbital: 'AgentRecordsOrbital' }], opts);
    expect(byBehavior).toEqual(byTrait);
    expect(byOrbital).toMatchObject({ ok: true });
  });

  it('behavior/resolve returns the behavior with every composed trait inlined', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    const value = { behavior: 'almadar-std/std-agent-assistant' };
    const resolved = await behaviorResolve(value, opts);
    if ('error' in resolved) throw new Error(`expected a program, got ${resolved.error}`);
    const traits = resolved.orbitals.flatMap((o) => o.traits);
    expect(traits.length).toBeGreaterThan(0);
    expect(traits.every((t) => typeof t === 'object' && 'stateMachine' in t)).toBe(true);
  });

  it('control: behavior/source of the same behavior keeps its composed traits as references', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    const source = await behaviorSource({ behavior: 'almadar-std/std-agent-assistant' }, opts);
    const traits = source.orbitals.flatMap((o) => o.traits);
    expect(traits.some((t) => typeof t === 'object' && 'ref' in t)).toBe(true);
  });

  it('behavior/resolve takes a trait value as well as a whole behavior', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    const byTrait = await runProgramEffect('behavior/resolve', [ACCORDION], opts);
    const byBehavior = await runProgramEffect('behavior/resolve', [{ behavior: ACCORDION.behavior }], opts);
    expect(byTrait).toMatchObject({ ok: true });
    expect(byBehavior).toEqual(byTrait);
  });

  const IDLE = {
    name: 'Idle',
    linkedEntity: 'Item',
    stateMachine: {
      states: [{ name: 'idle', isInitial: true }],
      events: [{ key: 'INIT', name: 'Init' }],
      transitions: [{ from: 'idle', to: 'idle', event: 'INIT' }],
    },
  };

  it('behavior/dependencies maps each orbital to its imports and places every reached behavior in its layer', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    const program = {
      name: 'App',
      orbitals: [{ name: 'Shop', entity: { name: 'Item', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] }, uses: [{ as: 'Browse', from: 'almadar-std/std-browse' }], traits: [IDLE], pages: [] }],
    };
    const out = await runProgramEffect('behavior/dependencies', [program], opts);
    if (!out.ok || typeof out.result !== 'object' || out.result === null || !('behaviors' in out.result)) throw new Error(`expected a graph, got ${JSON.stringify(out)}`);
    expect(out.result.orbitals).toEqual({ Shop: ['std-browse'] });
    const layers = Object.fromEntries(Object.entries(out.result.behaviors).map(([n, b]) => [n, b.layer]));
    expect(layers['std-browse']).toBe('std');
    expect(Object.values(layers)).toContain('primitive');
  }, 30000);

  it('control: a program that imports nothing has no dependencies', async () => {
    const program = { name: 'App', orbitals: [{ name: 'Shop', entity: { name: 'Item', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] }, traits: [IDLE], pages: [] }] };
    expect(await runProgramEffect('behavior/dependencies', [program], { cwd: project(), orbBin: ORB })).toEqual({ ok: true, result: { orbitals: { Shop: [] }, behaviors: {} } });
  }, 30000);

  it('a timer fires while behavior/dependencies runs orb', async () => {
    const program = { name: 'App', orbitals: [{ name: 'Shop', entity: { name: 'Item', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] }, traits: [IDLE], pages: [] }] };
    const opts = { cwd: project(), orbBin: ORB };
    let fired = false;
    const timer = setTimeout(() => { fired = true; }, 0);
    try {
      await runProgramEffect('behavior/dependencies', [program], opts);
      expect(fired).toBe(true);
    } finally {
      clearTimeout(timer);
    }
  }, 30000);

  it('edge: an import that is not installed is listed with layer unknown and no imports', async () => {
    const program = { name: 'App', orbitals: [{ name: 'Shop', entity: { name: 'Item', fields: [{ name: 'id', type: 'string' }] }, uses: [{ as: 'Ghost', from: 'almadar-std/std-no-such-behavior' }], traits: [], pages: [] }] };
    const out = await runProgramEffect('behavior/dependencies', [program], { cwd: project(), orbBin: ORB });
    expect(out).toEqual({ ok: true, result: { orbitals: { Shop: ['std-no-such-behavior'] }, behaviors: { 'std-no-such-behavior': { layer: 'unknown', imports: [] } } } });
  }, 30000);

  it('control: behavior/dependencies without a program is refused', async () => {
    expect(await runProgramEffect('behavior/dependencies', ['not a program'], { cwd: project(), orbBin: ORB })).toMatchObject({ ok: false });
  });

  const MODES = {
    name: 'EditorApp',
    orbitals: [{
      name: 'Editor',
      entity: { name: 'Doc', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }, { name: 'mode', type: 'string', default: 'normal' }] },
      pages: [],
      traits: [{
        name: 'Modes',
        linkedEntity: 'Doc',
        stateMachine: {
          states: [{ name: 'NORMAL', isInitial: true }, { name: 'INSERT', isTerminal: true }, { name: 'VISUAL', isTerminal: true }],
          events: [{ key: 'KEY', name: 'Key', listened: true, payloadSchema: [{ name: 'key', type: 'string', required: true }] }],
          transitions: [
            { from: 'NORMAL', to: 'INSERT', event: 'KEY', guard: ['=', '@payload.key', 'i'], effects: [['set', '@entity.mode', 'insert']] },
            { from: 'NORMAL', to: 'VISUAL', event: 'KEY', guard: ['=', '@payload.key', 'v'] },
          ],
        },
      }],
    }],
  };

  it('program/step plays each request from its own state and returns it played, with the circuit it ran', async () => {
    const out = await runProgramEffect('program/step', [arg(MODES), [
      { orbital: 'Editor', trait: 'Modes', from: 'NORMAL', event: 'KEY', payload: { key: 'i' } },
      { orbital: 'Editor', trait: 'Modes', from: 'NORMAL', event: 'KEY', payload: { key: 'v' } },
    ]], { cwd: project(), orbBin: ORB });
    expect(out).toEqual({ ok: true, result: [
      { orbital: 'Editor', trait: 'Modes', from: 'NORMAL', event: 'KEY', payload: { key: 'i' }, result:
        { trait: 'Modes', event: 'KEY', transitionFired: true, guard: 'pass', firedArm: 0, entityAfter: { mode: 'insert' }, state: { before: 'NORMAL', after: 'INSERT' }, ensures: [], pendingAsks: [],
          effects: [{ type: 'set', args: ['@entity.mode', 'insert'], status: 'executed', routed: false }], emitted: [],
          guards: [{ arm: 0, guard: ['=', '@payload.key', 'i'], passed: true, trace: [] }],
          outcomes: [{ orbital: 'Editor', trait: 'Modes', event: 'KEY', from: 'NORMAL', to: 'INSERT', arm: 0, fired: true, effects: [{ type: 'set', args: ['@entity.mode', 'insert'], status: 'executed', routed: false }], emitted: [] }] } },
      { orbital: 'Editor', trait: 'Modes', from: 'NORMAL', event: 'KEY', payload: { key: 'v' }, result:
        { trait: 'Modes', event: 'KEY', transitionFired: true, guard: 'pass', firedArm: 1, entityAfter: { mode: 'insert' }, state: { before: 'NORMAL', after: 'VISUAL' }, ensures: [], pendingAsks: [],
          effects: [], emitted: [],
          guards: [{ arm: 0, guard: ['=', '@payload.key', 'i'], passed: false, trace: [] }, { arm: 1, guard: ['=', '@payload.key', 'v'], passed: true, trace: [] }],
          outcomes: [{ orbital: 'Editor', trait: 'Modes', event: 'KEY', from: 'NORMAL', to: 'VISUAL', arm: 1, fired: true, effects: [], emitted: [] }] } },
    ] });
  });

  it('control: a request no guard admits fails its guard and fires nothing', async () => {
    const out = await runProgramEffect('program/step', [arg(MODES), [{ orbital: 'Editor', trait: 'Modes', from: 'NORMAL', event: 'KEY', payload: { key: 'x' } }]], { cwd: project(), orbBin: ORB });
    expect(out).toMatchObject({ ok: true, result: [{ result: { transitionFired: false, guard: 'fail', state: { before: 'NORMAL', after: 'NORMAL' }, effects: [] } }] });
    if (out.ok && Array.isArray(out.result)) expect(out.result[0]).not.toHaveProperty('result.firedArm');
  });

  it('edge: a request for a trait the program does not have is a failure as data', async () => {
    const out = await runProgramEffect('program/step', [arg(MODES), [{ orbital: 'Editor', trait: 'Nope', from: 'NORMAL', event: 'KEY', payload: {} }]], { cwd: project(), orbBin: ORB });
    expect(out).toMatchObject({ ok: false });
  });

  const GATE = {
    name: 'GateApp',
    orbitals: [{
      name: 'Gating',
      entity: { name: 'Gate', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }, { name: 'owner', type: 'string', default: '' }] },
      pages: [],
      traits: [{
        name: 'G',
        linkedEntity: 'Gate',
        stateMachine: {
          states: [{ name: 'ready', isInitial: true }, { name: 'open', isTerminal: true }],
          events: [{ key: 'OPEN', name: 'Open', listened: true }, { key: 'LATE', name: 'Late', listened: true }],
          transitions: [
            { from: 'ready', to: 'open', event: 'OPEN', guard: ['=', '@entity.owner', 'ann'] },
            { from: 'ready', to: 'open', event: 'LATE', guard: ['>', ['time/diff', '@now', ['default', ['time/parse', '1970-01-01T00:00:00Z'], '@now']], 1000] },
          ],
        },
      }],
    }],
  };
  const gate = (extra: object) => ({ orbital: 'Gating', trait: 'G', from: 'ready', payload: {}, ...extra });

  it('program/step seeds the entity and pins @now for that request only', async () => {
    const out = await runProgramEffect('program/step', [arg(GATE), arg([
      gate({ event: 'OPEN', entity: { owner: 'ann' } }),
      gate({ event: 'OPEN', entity: { owner: 'bob' } }),
      gate({ event: 'LATE', now: 0 }),
      gate({ event: 'LATE' }),
    ])], { cwd: project(), orbBin: ORB });
    expect(out).toMatchObject({ ok: true, result: [
      { entity: { owner: 'ann' }, result: { guard: 'pass' } },
      { result: { guard: 'fail' } },
      { now: 0, result: { guard: 'fail' } },
      { result: { guard: 'pass' } },
    ] });
  });

  const KNOB = {
    name: 'KnobApp',
    orbitals: [{
      name: 'Knob',
      entity: { name: 'K', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      pages: [],
      traits: [{
        name: 'T',
        linkedEntity: 'K',
        config: { mode: { type: 'string', default: 'off' } },
        stateMachine: {
          states: [{ name: 'idle', isInitial: true }, { name: 'on', isTerminal: true }],
          events: [{ key: 'GO', name: 'Go', listened: true }],
          transitions: [{ from: 'idle', to: 'on', event: 'GO', guard: ['=', '@config.mode', 'on'] }],
        },
      }],
    }],
  };

  it('program/step overrides a config knob for the call', async () => {
    const go = { orbital: 'Knob', trait: 'T', from: 'idle', event: 'GO', payload: {} };
    const opts = { cwd: project(), orbBin: ORB };
    const out = await runProgramEffect('program/step', [arg(KNOB), arg([{ ...go, config: { mode: 'on' } }])], opts);
    expect(out).toMatchObject({ ok: true, result: [{ config: { mode: 'on' }, result: { guard: 'pass' } }] });
    expect(await runProgramEffect('program/step', [arg(KNOB), arg([go])], opts)).toMatchObject({ ok: true, result: [{ result: { guard: 'fail' } }] });
    expect(await runProgramEffect('program/step', [arg(KNOB), arg([{ ...go, config: { mode: 'on' } }, { ...go, config: { mode: 'off' } }])], opts)).toMatchObject({ ok: false });
  });

  it('program/step leaves a keyed os ask pending: reported, neither run nor failed', async () => {
    const OS = { name: 'OsApp', osGrants: { env: ['HOME'] }, orbitals: [{ name: 'Os',
      entity: { name: 'O', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      pages: [],
      traits: [{ name: 'T', linkedEntity: 'O', stateMachine: {
        states: [{ name: 'idle', isInitial: true }, { name: 'asking' }],
        events: [{ key: 'ASK', name: 'Ask', listened: true }, { key: 'GOT', name: 'Got' }, { key: 'NOGO', name: 'Nogo' }],
        transitions: [
          { from: 'idle', to: 'asking', event: 'ASK', effects: [['os/getenv', 'HOME', { key: 'home', emit: { success: 'GOT', failure: 'NOGO' } }]] },
          { from: 'asking', to: 'idle', event: 'GOT' },
          { from: 'asking', to: 'idle', event: 'NOGO' },
        ] } }] }] };
    const out = await runProgramEffect('program/step', [arg(OS), [{ orbital: 'Os', trait: 'T', from: 'idle', event: 'ASK', payload: {} }]], { cwd: project(), orbBin: ORB });
    if (!out.ok || !Array.isArray(out.result)) throw new Error(`expected played steps, got ${JSON.stringify(out)}`);
    const [played] = out.result;
    if (played === undefined || !('result' in played)) throw new Error('expected one played step');
    expect(played.result.effects.find((e) => e.type === 'os/getenv')?.status).not.toBe('failed');
    expect(played.result.state.after).toBe('asking');
    expect(played.result.outcomes).toHaveLength(1);
  });

  it('program/step runs an os ask only when the call is live, and settleMs cuts a live wait off', async () => {
    const SLEEP = (seconds: string) => ({ name: 'SleepApp', osGrants: { fs: [], exec: ['sleep'], net: [], env: [], stdio: [], sys: [], desktop: [] }, orbitals: [{ name: 'Sleep',
      entity: { name: 'S', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }, { name: 'done', type: 'boolean', default: false }] },
      pages: [],
      traits: [{ name: 'T', linkedEntity: 'S', stateMachine: {
        states: [{ name: 'idle', isInitial: true }, { name: 'running' }, { name: 'done', isTerminal: true }],
        events: [{ key: 'RUN', name: 'Run', listened: true }, { key: 'SPAWNED', name: 'Spawned', payloadSchema: [{ name: 'value', type: 'object', required: true, properties: [{ name: 'pid', type: 'number', required: true }] }] }, { key: 'WAITED', name: 'Waited' }, { key: 'FAILED', name: 'Failed' }],
        transitions: [
          { from: 'idle', to: 'running', event: 'RUN', effects: [['os/spawn', 'sleep', [seconds], { cwd: null, env: null, stdin: 'null', stdout: 'null', stderr: 'null', detached: false }, { key: 'spawn', emit: { success: 'SPAWNED', failure: 'FAILED' } }]] },
          { from: 'running', to: 'running', event: 'SPAWNED', effects: [['os/wait', '@payload.value.pid', { key: 'wait', emit: { success: 'WAITED', failure: 'FAILED' } }]] },
          { from: 'running', to: 'done', event: 'WAITED', effects: [['set', '@entity.done', true]] },
          { from: 'running', to: 'idle', event: 'FAILED' },
        ] } }] }] });
    const run = (extra: object) => [{ orbital: 'Sleep', trait: 'T', from: 'idle', event: 'RUN', payload: {}, ...extra }];
    const opts = { cwd: project(), orbBin: ORB };
    const waited = await runProgramEffect('program/step', [arg(SLEEP('0.2')), arg(run({})), arg({ live: true })], opts);
    expect(waited).toMatchObject({ ok: true, result: [{ result: { entityAfter: { done: true } } }] });
    const replay = await runProgramEffect('program/step', [arg(SLEEP('0.2')), arg(run({}))], opts);
    expect(replay).toMatchObject({ ok: true, result: [{ result: { state: { after: 'running' } } }] });
    const started = Date.now();
    const cut = await runProgramEffect('program/step', [arg(SLEEP('60')), arg(run({ settleMs: 300 })), arg({ live: true })], opts);
    expect(Date.now() - started).toBeLessThan(30000);
    expect(cut).toMatchObject({ ok: true });
    if (cut.ok && Array.isArray(cut.result)) expect(cut.result[0]?.result.entityAfter?.['done']).not.toBe(true);
    expect(await runProgramEffect('program/step', [arg(SLEEP('0')), arg(run({})), arg({ live: 'yes' })], opts)).toMatchObject({ ok: false });
  }, 60000);

  it("program/step binds the request's identity row as @user", async () => {
    const SEE = { name: 'SeeApp', orbitals: [{ name: 'See',
      entity: { name: 'V', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      pages: [],
      traits: [{ name: 'T', linkedEntity: 'V', stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        events: [{ key: 'MINE', name: 'Mine', listened: true }],
        transitions: [{ from: 'idle', to: 'idle', event: 'MINE', guard: ['=', '@user.id', 'u1'] }] } }] }] };
    const mine = { orbital: 'See', trait: 'T', from: 'idle', event: 'MINE', payload: {} };
    const out = await runProgramEffect('program/step', [arg(SEE), arg([{ ...mine, identity: { id: 'u1' } }, mine])], { cwd: project(), orbBin: ORB });
    expect(out).toMatchObject({ ok: true, result: [{ result: { guard: 'pass' } }, { result: { guard: 'fail' } }] });
  });

  it('program/step reports the row the requested trait holds after it', async () => {
    const ROW = { name: 'RowApp', orbitals: [{ name: 'Row',
      entity: { name: 'R', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }, { name: 'n', type: 'number', default: 0 }] },
      pages: [],
      traits: [{ name: 'T', linkedEntity: 'R', stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        events: [{ key: 'BUMP', name: 'Bump', listened: true }, { key: 'NOPE', name: 'Nope', listened: true }],
        transitions: [
          { from: 'idle', to: 'idle', event: 'BUMP', effects: [['set', '@entity.n', ['+', '@entity.n', 5]]] },
          { from: 'idle', to: 'idle', event: 'NOPE', guard: ['=', 1, 2], effects: [['set', '@entity.n', 99]] },
        ] } }] }] };
    const req = (event: string) => ({ orbital: 'Row', trait: 'T', from: 'idle', event, payload: {}, entity: { n: 1 } });
    const out = await runProgramEffect('program/step', [arg(ROW), arg([req('BUMP'), req('NOPE')])], { cwd: project(), orbBin: ORB });
    expect(out).toMatchObject({ ok: true, result: [{ result: { entityAfter: { n: 6 } } }, { result: { entityAfter: { n: 1 } } }] });
  });

  it('control: a request entity that is not an object or a now that is not a number is refused', async () => {
    for (const bad of [{ entity: 'ann' }, { now: 'noon' }, { config: 'on' }]) {
      expect(await runProgramEffect('program/step', [arg(GATE), arg([gate({ event: 'OPEN', ...bad })])], { cwd: project(), orbBin: ORB })).toMatchObject({ ok: false });
    }
  });

  const RELAY = {
    name: 'RelayApp',
    orbitals: [{
      name: 'Auth',
      entity: { name: 'Key', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      pages: [],
      traits: [
        { name: 'ApiKeys', linkedEntity: 'Key', emits: [{ event: 'ISSUED' }], stateMachine: {
          states: [{ name: 'idle', isInitial: true }],
          events: [{ key: 'ISSUE', name: 'Issue' }],
          transitions: [{ from: 'idle', to: 'idle', event: 'ISSUE', effects: [['emit', 'ISSUED', {}]] }],
        } },
        { name: 'ServerBearer', linkedEntity: 'Key',
          listens: [{ event: 'ISSUED', triggers: 'ARM', source: { kind: 'trait', trait: 'ApiKeys' } }],
          stateMachine: {
            states: [{ name: 'idle', isInitial: true }, { name: 'armed', isTerminal: true }],
            events: [{ key: 'ARM', name: 'Arm' }],
            transitions: [{ from: 'idle', to: 'armed', event: 'ARM' }],
          } },
      ],
    }],
  };

  it('program/step lists every trait the dispatch cascade moved, in dispatch order', async () => {
    const out = await runProgramEffect('program/step', [arg(RELAY), [{ orbital: 'Auth', trait: 'ApiKeys', from: 'idle', event: 'ISSUE', payload: {} }]], { cwd: project(), orbBin: ORB });
    expect(out).toMatchObject({ ok: true, result: [{ result: { trait: 'ApiKeys', outcomes: [
      { orbital: 'Auth', trait: 'ApiKeys', event: 'ISSUE', from: 'idle', to: 'idle', arm: 0, fired: true, emitted: [{ type: 'ISSUED' }] },
      { orbital: 'Auth', trait: 'ServerBearer', event: 'ARM', from: 'idle', to: 'armed', arm: 0, fired: true, emitted: [] },
    ] } }] });
  });

  it('control: a single-trait step has one outcome equal to its top-level fields', async () => {
    const out = await runProgramEffect('program/step', [arg(MODES), [{ orbital: 'Editor', trait: 'Modes', from: 'NORMAL', event: 'KEY', payload: { key: 'i' } }]], { cwd: project(), orbBin: ORB });
    if (!out.ok || !Array.isArray(out.result)) throw new Error(`expected played steps, got ${JSON.stringify(out)}`);
    const [played] = out.result;
    if (played === undefined || !('result' in played)) throw new Error('expected one played step');
    const { result } = played;
    expect(result.outcomes).toEqual([{ orbital: 'Editor', trait: result.trait, event: result.event, from: result.state.before, to: result.state.after, arm: result.firedArm, fired: result.transitionFired, effects: result.effects, emitted: result.emitted }]);
  });

  it('control: program/step without requests is refused', async () => {
    expect(await runProgramEffect('program/step', [arg(MODES), 'nope'], { cwd: project(), orbBin: ORB })).toMatchObject({ ok: false });
  });

  it('control: resolving a behavior that is not installed is a failure as data', async () => {
    const outcome = await runProgramEffect('behavior/resolve', [{ behavior: 'almadar-std/std-no-such-behavior' }], { cwd: project(), orbBin: ORB });
    expect(outcome).toMatchObject({ ok: false, error: expect.stringMatching(/not installed/) });
  });

  it('control: behavior/resolve without a value is refused before orb runs', async () => {
    expect(await runProgramEffect('behavior/resolve', [], { cwd: project(), orbBin: ORB })).toMatchObject({ ok: false });
  });
});

describe.skipIf(!hasOrb)('orbital values + program/compose (real orb)', () => {
  const ACCORDION = { behavior: 'almadar-std/ui-accordion', orbital: 'AccordionOrbital' };

  it('program/eval accepts an orbital value where an orbital goes and writes its import', async () => {
    const cwd = project();
    const out = await runProgramEffect('program/eval', [{ name: 'Faq', orbitals: [{ ...ACCORDION, name: 'Faq', entity: 'Question' }] }], { cwd, orbBin: ORB });
    expect(out).toMatchObject({ ok: true, result: { behavior: './orbitals/Faq' } });
  });

  it('control: an orbital value naming an orbital its behavior lacks comes back as validator errors', async () => {
    const cwd = project();
    const out = await runProgramEffect('program/eval', [{ name: 'Bad', orbitals: [{ ...ACCORDION, orbital: 'NoSuchOrbital' }] }], { cwd, orbBin: ORB });
    expect(out.ok).toBe(false);
  });

  it('program/compose assembles programs in the order given', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    const faq = { name: 'FaqProgram', orbitals: [{ ...ACCORDION, name: 'Faq', entity: 'Question' }] };
    const help = { name: 'HelpProgram', orbitals: [{ ...ACCORDION, name: 'Help', entity: 'Topic', pages: { '/accordion': '/help' } }] };
    const composed = await runProgramEffect('program/compose', [[help, faq], { appName: 'Support' }], opts);
    if (!composed.ok) throw new Error(JSON.stringify(composed));
    expect(composed.result).toMatchObject({ name: 'Support', orbitals: [{ name: 'Help' }, { name: 'Faq' }] });
    expect(composed.result).toEqual(expect.objectContaining({ orbitals: expect.not.arrayContaining([expect.objectContaining({ pages: expect.arrayContaining([expect.anything()]) })]) }));
  });

  it('a composed app of an orbital value evaluates clean', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    const faq = { name: 'FaqProgram', orbitals: [{ ...ACCORDION, name: 'Faq', entity: 'Question' }] };
    const composed = await runProgramEffect('program/compose', [[faq], { appName: 'Support' }], opts);
    if (!composed.ok) throw new Error(JSON.stringify(composed));
    if (typeof composed.result !== 'object') throw new Error('program/compose returned a text result');
    const evaluated = await programEval({ ...readValidatedProgramValue(arg(composed.result)), name: 'Support' }, opts);
    expect(evaluated.ok, JSON.stringify(evaluated)).toBe(true);
  });

  it('control: compose refuses a missing appName, an unknown layout, and a non-list', async () => {
    const opts = { cwd: project(), orbBin: ORB };
    expect(await runProgramEffect('program/compose', [[], {}], opts)).toEqual({ ok: false, error: 'program/compose: options must name the app (appName)' });
    expect(await runProgramEffect('program/compose', [[], { appName: 'X', layout: 'grid' }], opts)).toMatchObject({ ok: false });
    expect(await runProgramEffect('program/compose', [{}, { appName: 'X' }], opts)).toEqual({ ok: false, error: 'program/compose: expected a list of programs' });
  });

  it('programCompose gives the app the hooks, egress and orbital os grants of the behaviors it imports, so the app validates', async () => {
    const cwd = project();
    const importer = `app account-probe [
  version: "1.0.0",
  description: "Imports the shared identity, whose dev persona hooks the app must declare."
]
uses Identity from "almadar-std/std-identity"
uses Fetch from "almadar-std/std-http-fetch"

orbital AccountPage = Identity.orbitals.IdentityOrbital {
}

orbital Fetcher = Fetch.orbitals.HttpFetchOrbital {
}
`;
    const program = await programRead(importer, { cwd, orbBin: ORB });
    const unanswered = (report: { errors: readonly { code?: string }[] }): string[] =>
      report.errors.map((e) => e.code ?? '').filter((code) => code === 'ORB_INBOUND_UNDECLARED' || code === 'ORB_HTTP_EGRESS_UNDECLARED' || code === 'ORB_OS_GRANT_MISSING');
    expect(unanswered(await programValidate(program, { cwd, orbBin: ORB })).length, 'control: the program as written lacks them').toBeGreaterThan(0);
    const schema = await programCompose([program], { appName: 'AccountProbe' }, { cwd, orbBin: ORB });
    expect(schema.inbound).toEqual(expect.arrayContaining(['personas', 'persona-sign-in']));
    expect(schema.egress).toEqual(expect.arrayContaining(['https://api.example.test']));
    expect(unanswered(await programValidate(schema, { cwd, orbBin: ORB }))).toEqual([]);
  }, 120_000);

  it('program/compose sets the app theme', async () => {
    const faq = { name: 'FaqProgram', orbitals: [{ ...ACCORDION, name: 'Faq', entity: 'Question' }] };
    const composed = await runProgramEffect('program/compose', [[faq], { appName: 'Themed', theme: 'ocean' }], { cwd: project(), orbBin: ORB });
    if (!composed.ok) throw new Error(JSON.stringify(composed));
    expect(composed.result).toMatchObject({ name: 'Themed', theme: 'ocean' });
  });
});

describe('runProgramEffect — argument validation (no orb needed)', () => {
  const opts = { cwd: import.meta.dirname, orbBin: '/nonexistent/orb' };

  it('refuses arguments of the wrong shape as data, never throwing', async () => {
    expect(await runProgramEffect('behavior/catalog', [{ paths: [] }], opts)).toMatchObject({ ok: false });
    expect(await runProgramEffect('behavior/describe', ['std/std-kanban.traits.KanbanBoard'], opts)).toMatchObject({ ok: false });
    expect(await runProgramEffect('behavior/source', [{ trait: 'KanbanBoard' }], opts)).toMatchObject({ ok: false });
    expect(await runProgramEffect('program/read', [42], opts)).toEqual({ ok: false, error: 'program/read: expected .lolo text' });
    expect(await runProgramEffect('program/print', [{ notAProgram: true }], opts)).toMatchObject({ ok: false });
  });

  it('refuses an unknown or malformed eval option', async () => {
    const program = { name: 'X', orbitals: [{ name: 'O', entity: { name: 'E', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] }, traits: [], pages: [] }] };
    expect(await runProgramEffect('program/eval', [arg(program), { into: '' }], opts)).toEqual({ ok: false, error: 'program/eval: unsupported option "into"' });
    expect(await runProgramEffect('program/eval', [arg(program), { publish: true }], opts)).toEqual({ ok: false, error: 'program/eval: unsupported option "publish"' });
    expect(await runProgramEffect('program/eval', [arg(program), []], opts)).toEqual({ ok: false, error: 'program/eval: options must be an object' });
    expect(await runProgramEffect('program/eval', [arg(program), { final: 'yes' }], opts)).toEqual({ ok: false, error: 'program/eval: unsupported option "final"' });
  });

  it('forwards traits: false as --no-traits and refuses the retired vectors, topics and knobVectors options', async () => {
    const dir = project();
    const argvFile = join(dir, 'argv');
    const stub = join(dir, 'orb');
    writeFileSync(stub, `#!/bin/sh\nprintf '%s\\n' "$@" > '${argvFile}'\nexit 1\n`, { mode: 0o755 });
    const stubbed = { cwd: dir, orbBin: stub };
    const argv = (): string[] => readFileSync(argvFile, 'utf8').trim().split('\n');
    const trait = { behavior: 'almadar-std/std-retry', trait: 'Retry' };

    await runProgramEffect('behavior/describe', [trait], stubbed);
    expect(argv().slice(0, 3)).toEqual(['behaviors', 'describe', '--json']);
    expect(argv()).toHaveLength(4);
    await runProgramEffect('behavior/catalog', [{ paths: ['almadar-std/ml'] }], stubbed);
    expect(argv()).toEqual(['behaviors', 'catalog', '--json', '--no-vectors', 'almadar-std/ml']);
    await runProgramEffect('behavior/catalog', [{ paths: ['almadar-std/ml'] }, { traits: false }], stubbed);
    expect(argv()).toEqual(['behaviors', 'catalog', '--json', '--no-vectors', '--no-traits', 'almadar-std/ml']);
    await runProgramEffect('behavior/catalog', [{ paths: ['almadar-std/ml'] }, { traits: true }], stubbed);
    expect(argv()).toEqual(['behaviors', 'catalog', '--json', '--no-vectors', 'almadar-std/ml']);

    expect(await runProgramEffect('behavior/describe', [trait, { knobVectors: true }], stubbed)).toEqual({ ok: false, error: 'behavior/describe: unsupported option "knobVectors"' });
    expect(await runProgramEffect('behavior/catalog', [{ paths: ['almadar-std/ml'] }, { vectors: false }], stubbed)).toEqual({ ok: false, error: 'behavior/catalog: unsupported option "vectors"' });
    expect(await runProgramEffect('behavior/catalog', [{ paths: ['almadar-std/ml'] }, { topics: true }], stubbed)).toEqual({ ok: false, error: 'behavior/catalog: unsupported option "topics"' });
    expect(await runProgramEffect('behavior/catalog', [{ paths: ['almadar-std/ml'] }, { vector: false }], stubbed)).toEqual({ ok: false, error: 'behavior/catalog: unsupported option "vector"' });
  });

  it('a host failure (no orb) comes back as data', async () => {
    const out = await runProgramEffect('behavior/catalog', [{ paths: ['almadar-std/ui/core'] }], opts);
    expect(out.ok).toBe(false);
  });

  it('a file ask carrying the judged path reaches orb as written; control: a path judged elsewhere is refused before orb runs', async () => {
    const dir = project();
    const argvFile = join(dir, 'argv');
    const stub = join(dir, 'orb');
    writeFileSync(stub, `#!/bin/sh\nprintf '%s\\n' "$@" > '${argvFile}'\nexit 1\n`, { mode: 0o755 });
    const stubbed = { cwd: dir, orbBin: stub };

    const elsewhere = await runProgramEffect('behavior/source', [{ behavior: './orbitals/app', judgedPath: join(dir, 'other', 'orbitals', 'app.orb') }], stubbed);
    expect(elsewhere).toMatchObject({ ok: false, error: expect.stringMatching(/was judged as/) });
    expect(existsSync(argvFile)).toBe(false);

    await runProgramEffect('behavior/source', [{ behavior: './orbitals/app', judgedPath: join(dir, 'orbitals', 'app.orb') }], stubbed);
    expect(readFileSync(argvFile, 'utf8').trim().split('\n')).toEqual(['behaviors', 'source', '--json', './orbitals/app']);
  });

  it('isProgramEffect names exactly the program effects', () => {
    expect(['behavior/catalog', 'behavior/describe', 'behavior/source', 'behavior/resolve', 'program/read', 'program/print', 'program/eval', 'program/compose'].every(isProgramEffect)).toBe(true);
    expect(isProgramEffect('behavior/apply')).toBe(false);
    expect(isProgramEffect('call-service')).toBe(false);
  });
});

describe.skipIf(!hasOrb)('runProgramEffect (real orb)', () => {
  it('program/read then program/eval with no workspace writes into the project', async () => {
    const cwd = project();
    const read = await runProgramEffect('program/read', [VALID], { cwd, orbBin: ORB });
    expect(read.ok).toBe(true);
    if (!read.ok || typeof read.result === 'string' || !('orbitals' in read.result)) return;
    const evald = await runProgramEffect('program/eval', [arg({ ...read.result, name: 'HelloApp' }), {}], { cwd, orbBin: ORB });
    expect(evald).toMatchObject({ ok: true, result: { behavior: './orbitals/HelloApp' } });
    expect(existsSync(join(cwd, 'orbitals', 'HelloApp.orb'))).toBe(true);
  });
});
