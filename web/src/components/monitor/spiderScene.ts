import * as THREE from 'three'
import { stage, strobeClock } from './stageScene'

import { spiderBody } from './spiderBody'

// LED Mini Spider in 3D: two legs of four square lenses, each leg turning on
// its long axis (pan and tilt channels), the second leg mounted the other way
// round, so its colours run backwards and it turns mirrored. Picture only.
export type SpiderMotion = { levels: readonly number[]; a: number; b: number; shutter: number; flipped: boolean }

const MAX_ANGLE = 38 * Math.PI / 180 // Estimated travel to either side of centre.

export function spiderScene(canvas: HTMLCanvasElement) {
  return stage<SpiderMotion>(canvas, [0, .7, 7.65], [0, 0, 0], scene => {
    const { body, legs } = spiderBody(scene, .52, 4.8)
    const shutter = strobeClock()
    return (v, dt) => {
      const open = shutter(v?.shutter ?? 0, dt)
      const ease = 1 - Math.exp(-dt / .14)
      body.rotation.z = v?.flipped ? Math.PI : 0
      legs.forEach((leg, i) => {
        const value = i ? v?.b ?? 128 : v?.a ?? 128
        const goal = (value - 128) / (value < 128 ? 128 : 127) * MAX_ANGLE * (i ? -1 : 1)
        leg.angle += (goal - leg.angle) * ease
        leg.turn.rotation.y = leg.angle
        for (const l of leg.lenses) {
          const level = open ? v?.levels[l.n] ?? 0 : 0
          l.glass.emissive.copy(l.ink).multiplyScalar(level * .82)
          l.emitter.emissive.copy(l.ink).addScalar(.38).multiplyScalar(level * 2.2)
          ;(l.light.material as THREE.MeshBasicMaterial).opacity = level * .75
        }
      })
    }
  })
}
