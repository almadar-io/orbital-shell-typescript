import type { EventRequest } from '@almadar/core';
import type { DispatchWire, MountLegWire, PlannedDispatch, ReseedLeg, ReseedPlan, SessionHeld } from '@almadar/core/kernel-wire';
import type { KernelInstance } from '../src/lib/kernel-wire';

type KernelPlans = Pick<KernelInstance, 'declareTopology' | 'planDispatch' | 'mountLegs' | 'planReseed' | 'resyncLeg'>;

/**
 * The kernel's client plans (`client/bridge.rs`: `HostTopology::plan_dispatch`, `mount_legs`, `plan_reseed`, `resync_leg`) for a
 * test that stands in for the kernel instance: the plan of a topology it was told, and the reseed legs of the `reseedLeg`
 * it is handed.
 */
export function kernelPlans(reseedLeg: (seedsJson: string, entityId?: string) => string): KernelPlans {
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
      const mounts = held.mounted.filter((m) => m.seeds.length > 0);
      const here = mounts.filter((m) => m.orbital === held.orbital);
      const revive = (m: SessionHeld['mounted'][number]): ReseedLeg => {
        const leg: EventRequest = {
          ...JSON.parse(reseedLeg(JSON.stringify(m.seeds), held.entityId)),
          ...(m.payload !== undefined ? { payload: m.payload } : {}),
          ...(m.route !== undefined ? { route: m.route } : {}),
          ...(m.crumb !== undefined ? { crumb: m.crumb } : {}),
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
                ...(held.opened !== undefined ? { route: held.opened.route } : {}),
                ...(held.opened?.crumb !== undefined ? { crumb: held.opened.crumb } : {}),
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
