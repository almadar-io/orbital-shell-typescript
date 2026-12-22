import { describe, expect, it } from 'vitest';
import { viewerReader } from '../src/lib/identity-cache';

const signedIn = (user: Record<string, string | boolean>) => JSON.stringify({ user, signedIn: true });
const signedOut = (user: Record<string, string | boolean>) => JSON.stringify({ user, signedIn: false });
const ana = signedIn({ id: 'u1', name: 'Ana', email: 'a@x.si', role: 'owner', roster: true });

describe('session viewer (G-CROSS-999)', () => {
  it('the @user the kernel answers is the viewer row actions read, the anonymous one included', () => {
    expect(viewerReader(() => ana)()).toMatchObject({ user: { id: 'u1', name: 'Ana', email: 'a@x.si', role: 'owner' } });
    expect(viewerReader(() => signedOut({ id: 'anonymous', role: 'anonymous' }))()).toMatchObject({ user: { id: 'anonymous' } });
  });

  it('a signed-out viewer is what the kernel says, never read off its id', () => {
    expect(viewerReader(() => signedOut({ id: 'anonymous', role: 'anonymous' }))()?.signedIn).toBe(false);
  });

  it('control: a bound subject is signed in whatever its id', () => {
    expect(viewerReader(() => signedIn({ id: 'anonymous', role: 'anonymous' }))()?.signedIn).toBe(true);
  });

  it('a viewer that cannot be read throws, never reads as signed out', () => {
    expect(() => viewerReader(() => signedOut({ name: 'Nobody' }))()).toThrow('no id');
    expect(() => viewerReader(() => JSON.stringify({ user: { id: 'u1' } }))()).toThrow();
    expect(() => viewerReader(() => 'not json')()).toThrow();
    expect(() => viewerReader(() => { throw new Error('unbound'); })()).toThrow('unbound');
  });

  it('control: the reader answers the same viewer while the text is unchanged, a new one when it changes, none while pending', () => {
    let held: string | undefined = ana;
    const read = viewerReader(() => held);
    const first = read();
    expect(read()).toBe(first);
    held = signedIn({ id: 'u2', name: 'Bor' });
    expect(read()).toMatchObject({ user: { id: 'u2' } });
    held = undefined;
    expect(read()).toBeUndefined();
  });
});
