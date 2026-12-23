import { describe, expect, it } from 'vitest';
import { BlobTable, isBlobMarker, readBlob, type BlobMarker } from '../src/kernel/blobs.js';
import { HELD_TEXT_MIN, HeldTextWriter, HeldValues, KEPT_KERNEL, type KeptDrawables } from '../src/kernel/held-values.js';

const program0 = { name: 'crm' };
const program = { name: 'crm', traits: [{ name: 'Deals' }] };
const render = (leaf: object) => JSON.stringify({ clientEffectsByTrait: [{ traitName: 'Viewer', effect: ['render-ui', 'main', { type: 'guest-view', program: leaf }] }] });
const programOf = (answer: { clientEffectsByTrait: Array<{ effect: [string, string, { program: object }] }> }) => answer.clientEffectsByTrait[0].effect[2].program;

describe('blob markers an answer names (EXEC-DIST-16b)', () => {
  const tableWith = (text: string): { table: BlobTable; id: number } => {
    const parts = ['{"program":{"$blob":0}}', text].map((part) => new TextEncoder().encode(part));
    const body = new Uint8Array(parts.reduce((n, part) => n + 4 + part.length, 0));
    let at = 0;
    for (const part of parts) {
      new DataView(body.buffer).setUint32(at, part.length, true);
      body.set(part, at + 4);
      at += 4 + part.length;
    }
    const table = new BlobTable();
    const { handed: [id] } = table.readFramed(body);
    return { table, id };
  };

  it('is read after the kernel let go of the blob, alone and inside a held value', () => {
    const { table, id } = tableWith('{"name":"crm"}');
    const held = new HeldValues(undefined, table);
    const direct = held.read<{ program: BlobMarker }>(JSON.stringify({ program: { $blob: id } })).program;
    const inside = held.read<{ view: { program: BlobMarker } }>(JSON.stringify({ view: { $held: 1, value: { program: { $blob: id } } } })).view.program;
    const whole = held.read<{ program: BlobMarker }>(JSON.stringify({ program: { $held: 2, value: { $blob: id } } })).program;
    table.release(JSON.stringify([id]));
    expect([direct, inside, whole].map((marker) => readBlob(marker))).toEqual([program0, program0, program0]);
    expect(table.size).toBe(0);
  });

  it('control: its bytes are never written as JSON', () => {
    const { table, id } = tableWith('{"name":"crm"}');
    const marker = new HeldValues(undefined, table).read<{ program: BlobMarker }>(JSON.stringify({ program: { $blob: id } })).program;
    expect(JSON.stringify(marker)).toBe(JSON.stringify({ $blob: id }));
    expect(isBlobMarker(marker)).toBe(true);
  });

  it('refuses a blob let go of before the answer, and a marker no answer handed out', () => {
    const { table, id } = tableWith('{}');
    table.release(JSON.stringify([id]));
    expect(() => new HeldValues(undefined, table).read(JSON.stringify({ program: { $blob: id } }))).toThrow(/released/);
    expect(() => readBlob({ $blob: id })).toThrow(/no kernel answer/);
  });
});

describe('HeldValues (EXEC-DIST-16)', () => {
  it('reads a first send as its value and a later reference as the same object', () => {
    const held = new HeldValues();
    const first = programOf(held.read(render({ $held: 4, value: program })));
    expect(first).toEqual(program);
    const again = programOf(held.read(render({ $held: 4 })));
    expect(again).toBe(first);
    expect(held.size).toBe(1);
  });

  it('resolves a reference nested inside a first send', () => {
    const held = new HeldValues();
    held.read(render({ $held: 1, value: { list: [1, 2] } }));
    const outer = programOf(held.read(render({ $held: 2, value: { inner: { $held: 1 }, own: { $held: 3, value: ['x'] } } })));
    expect(outer).toEqual({ inner: { list: [1, 2] }, own: ['x'] });
    expect(programOf(held.read(render({ $held: 3 })))).toBe((outer as { own: object }).own);
  });

  // P-086 twin of base held_values::tests::p_086_an_identified_node_is_held_on_first_paint_and_named_by_reference_in_a_changed_list.
  it('reads an identified node named in a changed list as the object of its first paint', () => {
    const held = new HeldValues();
    const node = (id: string) => ({ type: 'draw-group', id });
    const first = programOf(held.read(render({ $held: 0, value: [{ $held: 1, value: node('rasm:in:top') }, { $held: 2, value: node('a') }] }))) as object[];
    const changed = programOf(held.read(render([{ $held: 1 }, { $held: 3, value: node('b') }]))) as object[];
    expect(changed).toEqual([node('rasm:in:top'), node('b')]);
    expect(changed[0]).toBe(first[0]);
  });

  const keptOf = (held: HeldValues, text: string) => held.read<{ drawables: KeptDrawables }>(text).drawables;

  it("a kept marker reads its own kernel's list when two kernels share a number", () => {
    const [a, b] = [{ keepScenes: () => undefined }, { keepScenes: () => undefined }];
    const wire = JSON.stringify({ drawables: { $kept: 0 } });
    expect(keptOf(new HeldValues(a), wire)[KEPT_KERNEL]).toBe(a);
    expect(keptOf(new HeldValues(b), wire)[KEPT_KERNEL]).toBe(b);
  });

  it('control: the kernel on a kept marker is never written as JSON', () => {
    const marker = keptOf(new HeldValues({ keepScenes: () => undefined }), JSON.stringify({ drawables: { $kept: 4 } }));
    expect(JSON.stringify(marker)).toBe('{"$kept":4}');
    expect(Object.keys(marker)).toEqual(['$kept']);
  });

  it('drops the ids the kernel released', () => {
    const held = new HeldValues();
    held.read(render({ $held: 0, value: program }));
    held.release('[0]');
    expect(held.size).toBe(0);
    expect(() => held.read(render({ $held: 0 }))).toThrow('held value 0');
  });

  it('refuses a reference it was never handed, by id', () => {
    expect(() => new HeldValues().read(render({ $held: 9 }))).toThrow('held value 9');
  });

  it('control: an answer with no held leaf is read as plain JSON', () => {
    const held = new HeldValues();
    const text = render(program);
    expect(held.read(text)).toEqual(JSON.parse(text));
    expect(held.size).toBe(0);
  });

  it('control: a string that only spells the key is data, not a reference', () => {
    const held = new HeldValues();
    const answer = held.read(JSON.stringify({ note: '$held', list: ['"$held"'] }));
    expect(answer).toEqual({ note: '$held', list: ['"$held"'] });
  });

  it('keeps a held value from being changed through one of its readers', () => {
    const held = new HeldValues();
    const first = programOf(held.read(render({ $held: 0, value: program }))) as { name: string };
    expect(() => { first.name = 'changed'; }).toThrow();
  });
});

describe('HeldTextWriter (EXEC-DIST-16, page to scene canvas)', () => {
  const shader = 'x'.repeat(HELD_TEXT_MIN);
  const scene = (wgsl: string) => ({ type: 'canvas', drawables: [{ id: 'a', wgsl }, { id: 'b', wgsl }], skipped: undefined });

  it('hands a long string over once, then names it, and writes what JSON.stringify writes otherwise', () => {
    const writer = new HeldTextWriter();
    const first = writer.write(scene(shader));
    expect(JSON.parse(first.text)).toEqual({ type: 'canvas', drawables: [{ id: 'a', wgsl: { $held: 0, value: shader } }, { id: 'b', wgsl: { $held: 0 } }] });
    expect(first.commit()).toEqual([]);
    expect(JSON.parse(writer.write(scene(shader)).text).drawables[0].wgsl).toEqual({ $held: 0 });
  });

  it('writes a short string inline', () => {
    const short = 'y'.repeat(HELD_TEXT_MIN - 1);
    expect(new HeldTextWriter().write(scene(short)).text).toBe(JSON.stringify(scene(short)));
  });

  it('hands over again until a write is committed', () => {
    const writer = new HeldTextWriter();
    writer.write(scene(shader));
    expect(JSON.parse(writer.write(scene(shader)).text).drawables[0].wgsl).toEqual({ $held: 0, value: shader });
  });

  it('lets go of a string the latest committed write did not name', () => {
    const writer = new HeldTextWriter();
    writer.write(scene(shader)).commit();
    const other = 'z'.repeat(HELD_TEXT_MIN);
    const next = writer.write(scene(other));
    expect(JSON.parse(next.text).drawables[0].wgsl).toEqual({ $held: 1, value: other });
    expect(next.commit()).toEqual([0]);
  });
});
