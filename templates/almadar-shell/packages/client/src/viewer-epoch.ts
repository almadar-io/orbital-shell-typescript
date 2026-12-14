/** Which authority states the auth provider has settled out of `pending`. */
export type ViewerAuthorityState = 'pending' | 'authenticated' | 'anonymous' | 'unavailable' | 'failed';

export interface ViewerEpoch {
  /** Names one mounted program: it changes only when the settled viewer changes. */
  readonly epoch: number;
  /** The viewer the epoch was settled for; `undefined` until the saved session is restored. */
  readonly uid: string | null | undefined;
}

export const INITIAL_VIEWER_EPOCH: ViewerEpoch = { epoch: 0, uid: undefined };

/**
 * The epoch after the auth provider reports `authority` and `uid`. Restoring the saved session settles the first
 * viewer into the epoch already mounted (the kernel holds its pages until the credential is told, EXEC-ENDPOINT-3),
 * so the program boots beside the session lookup; a later change of viewer starts a new epoch, a fresh mount.
 */
export function nextViewerEpoch(current: ViewerEpoch, authority: ViewerAuthorityState, uid: string | undefined): ViewerEpoch {
  if (authority === 'pending') return current;
  const viewer = uid ?? null;
  if (current.uid === undefined) return { epoch: current.epoch, uid: viewer };
  if (current.uid === viewer) return current;
  return { epoch: current.epoch + 1, uid: viewer };
}
