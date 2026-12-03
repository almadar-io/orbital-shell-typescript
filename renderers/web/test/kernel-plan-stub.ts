import type { EventRequest } from '@almadar/core';
import type { DispatchWire, MountLegWire, MountSeed, PlannedDispatch, ReseedLeg, ReseedPlan, SessionHeld } from '@almadar/core/kernel-wire';
import type { KernelInstance } from '../src/lib/kernel-wire';

type KernelPlans = Pick<KernelInstance, 'declareTopology' | 'planDispatch' | 'mountLegs' | 'planReseed' | 'resyncLeg'>;

/** The orbitals and seeds a stand-in kernel says it mounted: what its reseed plan mounts again (the kernel keeps this record). */
export type StubMounted = readonly { orbital: string; seeds: readonly MountSeed[] }[];

/**
 * The kernel's client plans (`client/bridge.rs`: `HostTopology::plan_dispatch`, `mount_legs`, `plan_reseed`, `resync_leg`) for a
 * test that stands in for the kernel instance: the plan of a topology it was told, and a reseed plan that mounts again
 * what `mounted` names on the refused orbital, else everything it names, else one empty `$MOUNT` there.
 */
export function kernelPlans(reseedLeg: (seedsJson: string, entityId?: string) => string, mounted: () => StubMounted = () => []): KernelPlans {
  let holds = false;
  return {
    declareTopology: (registerAnswerJson: string) => {
      const answer: { topology?: string } = JSON.parse(registerAnswerJson);
      holds = answer.topology === 'stateful';
    },
    planDispatch: (dispatchWireJson: string) => {
      const wire: DispatchWire = JSON.parse(dispatchWireJson);
      if (wire.serverLegs.length > 0) {
        const plan: PlannedDispatch = {
          legs: wire.serverLegs.map(({ orbital, leg }) => ({ orbital, leg, keepsState: !holds || wire.mode === 'hybridClientOnly', alreadyDelivered: wire.alreadyDelivered })),
          awaiting: wire.awaiting,
          ...(wire.flight !== null && wire.flight !== undefined ? { layer: wire.flight } : {}),
        };
        return JSON.stringify(plan);
      }
      const stateful = wire.statefulLeg;
      const plan: PlannedDispatch = holds && stateful !== null
        ? {
            legs: [{ orbital: stateful.orbital, leg: stateful.leg, keepsState: true, alreadyDelivered: wire.alreadyDelivered }],
            awaiting: stateful.awaiting,
            ...(wire.flight !== null && wire.flight !== undefined ? { layer: wire.flight } : {}),
          }
        : { legs: [], awaiting: [] };
      return JSON.stringify(plan);
    },
    mountLegs: (legsJson: string, statefulLegsJson: string) => {
      const legs: MountLegWire[] = JSON.parse(legsJson);
      const stateful: MountLegWire[] = JSON.parse(statefulLegsJson);
      return JSON.stringify(holds ? stateful : legs);
    },
    planReseed: (sessionHeldJson: string) => {
      const held: SessionHeld = JSON.parse(sessionHeldJson);
      const mounts = mounted().filter((m) => m.seeds.length > 0);
      const here = mounts.filter((m) => m.orbital === held.orbital);
      const revive = (m: StubMounted[number]): ReseedLeg => {
        const leg: EventRequest = {
          ...JSON.parse(reseedLeg(JSON.stringify(m.seeds), held.entityId)),
          ...(held.locale !== undefined ? { locale: held.locale } : {}),
        };
        return { orbital: m.orbital, leg, foldOnlyOnSuccess: false };
      };
      const legs: ReseedLeg[] = here.length > 0
        ? here.map(revive)
        : mounts.length > 0
          ? mounts.map(revive)
          : [{
              orbital: held.orbital,
              leg: {
                ...JSON.parse(reseedLeg('[]')),
                event: '$MOUNT',
                ...(held.locale !== undefined ? { locale: held.locale } : {}),
              },
              foldOnlyOnSuccess: true,
            }];
      const plan: ReseedPlan = { legs, retries: 1 };
      return JSON.stringify(plan);
    },
    resyncLeg: (session: string, since: number) => JSON.stringify({ event: '$FRAMES', clientId: session, framesSince: since, framesProtocol: 2 }),
  };
}
