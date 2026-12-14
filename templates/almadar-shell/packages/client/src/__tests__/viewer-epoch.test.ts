import { describe, expect, it } from 'vitest';
import { INITIAL_VIEWER_EPOCH, nextViewerEpoch } from '../viewer-epoch';

describe('nextViewerEpoch', () => {
  it('stays in the first epoch while the session is restoring', () => {
    expect(nextViewerEpoch(INITIAL_VIEWER_EPOCH, 'pending', undefined)).toBe(INITIAL_VIEWER_EPOCH);
  });

  it('settles the restored viewer into the epoch already mounted', () => {
    const signedIn = nextViewerEpoch(INITIAL_VIEWER_EPOCH, 'authenticated', 'u1');
    expect(signedIn).toEqual({ epoch: 0, uid: 'u1' });
    const anonymous = nextViewerEpoch(INITIAL_VIEWER_EPOCH, 'anonymous', undefined);
    expect(anonymous).toEqual({ epoch: 0, uid: null });
  });

  it('keeps the epoch while the same viewer is reported again', () => {
    const settled = nextViewerEpoch(INITIAL_VIEWER_EPOCH, 'authenticated', 'u1');
    expect(nextViewerEpoch(settled, 'authenticated', 'u1')).toBe(settled);
  });

  it('starts a new epoch when the viewer changes after settling', () => {
    const settled = nextViewerEpoch(INITIAL_VIEWER_EPOCH, 'authenticated', 'u1');
    expect(nextViewerEpoch(settled, 'anonymous', undefined)).toEqual({ epoch: 1, uid: null });
    expect(nextViewerEpoch(settled, 'authenticated', 'u2')).toEqual({ epoch: 1, uid: 'u2' });
  });
});
