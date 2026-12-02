import type { RefusalReader } from '@almadar/shell-runtime/client/EventTransport';

/** A classifier for tests of no session end: every answer is another failure. */
export const noSessionEnd: RefusalReader = () => ({ sessionEnded: false });
