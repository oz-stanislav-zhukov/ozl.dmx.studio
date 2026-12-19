import { shallowReactive, type InjectionKey } from 'vue'
import { manualTargetKey, type ManualTarget } from './manualControl'
import type { FixtureManualWireCommand } from './fixtureManualWire'

// One light look held on a fixture instead of the one the music would choose.
// The helper keeps it until it is let go or the output stops.
const FRESH_MS = 2500

export function useHeldLooks(send: (body: FixtureManualWireCommand) => Promise<unknown>) {
  const asked = shallowReactive(new Map<string, { look: string; at: number }>())

  async function set(target: ManualTarget, look: string | null): Promise<boolean> {
    const { patchRevision, universe, address, profile } = target
    try {
      const ack = await send({ action: 'fixture-manual', op: 'look', patchRevision, fixture: { universe, address, profile }, look })
      if (!ack || typeof ack !== 'object' || (ack as { applied?: unknown }).applied !== true) return false
      asked.set(manualTargetKey(target), { look: look ?? '', at: performance.now() })
      return true
    } catch { return false }
  }
  // What was just asked for is fresher than the status.
  function of(fixture: { target: ManualTarget; look?: string }): string {
    const last = asked.get(manualTargetKey(fixture.target))
    return last && performance.now() - last.at < FRESH_MS ? last.look : fixture.look ?? ''
  }
  return { set, of }
}
export type HeldLooks = ReturnType<typeof useHeldLooks>
export const heldLooksKey: InjectionKey<HeldLooks> = Symbol('studio.heldLooks')
