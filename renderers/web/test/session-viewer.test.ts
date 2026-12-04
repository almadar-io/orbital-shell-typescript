import { describe, expect, it } from 'vitest';
import { viewerOfIdentity, viewerReader } from '../src/lib/identity-cache';

const ana = JSON.stringify({ user: { id: 'u1', name: 'Ana', email: 'a@x.si', role: 'owner', roster: true } });

describe('session viewer (G-CROSS-999)', () => {
  it('the identity frame the kernel holds is the viewer row actions read as @user', () => {
    expect(viewerOfIdentity(ana)).toMatchObject({ id: 'u1', name: 'Ana', email: 'a@x.si', role: 'owner' });
  });

  it('control: a signed-out frame, no frame, and a user with no id give no viewer', () => {
    expect(viewerOfIdentity(JSON.stringify({ user: null }))).toBeUndefined();
    expect(viewerOfIdentity(JSON.stringify({}))).toBeUndefined();
    expect(viewerOfIdentity(undefined)).toBeUndefined();
    expect(viewerOfIdentity(JSON.stringify({ user: { name: 'Nobody' } }))).toBeUndefined();
  });

  it('the reader answers the same viewer while the identity is unchanged and a new one when it changes', () => {
    let held: string | undefined = ana;
    const read = viewerReader(() => held);
    const first = read();
    expect(read()).toBe(first);
    held = JSON.stringify({ user: { id: 'u2', name: 'Bor' } });
    expect(read()).toMatchObject({ id: 'u2' });
    held = undefined;
    expect(read()).toBeUndefined();
  });
});
