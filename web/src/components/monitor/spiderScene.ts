import * as THREE from 'three'
import { beam, box, darkInk, stage } from './stageScene'

// LED Mini Spider in 3D: two legs of four square lenses, each leg turning on
// its long axis (pan and tilt channels), the second leg mounted the other way
// round, so its colours run backwards and it turns mirrored. Picture only.
export type SpiderMotion = { levels: readonly number[]; a: number; b: number; flipped: boolean }

const INKS = [0xff2a2a, 0x12e67a, 0x2f5bff, 0xeef4ff] // red, green, blue, white
const SWING = Math.PI // the leg turns about 180 degrees over 0..255 (not measured)

function lens(ink: number) {
  const group = new THREE.Group()
  const glass = new THREE.MeshStandardMaterial({ color: 0x15171d, roughness: .1, metalness: .5, flatShading: true, emissive: 0x000000 })
  const cube = new THREE.Mesh(new THREE.BoxGeometry(.44, .38, .12), glass)
  const light = beam(.2, 2.8)
  light.rotation.x = Math.PI / 2 // shine forwards (+Z)
  light.position.z = .06
  ;(light.material as THREE.MeshBasicMaterial).color.setHex(ink)
  group.add(cube, light)
  return { group, glass, light, ink: new THREE.Color(ink) }
}

export function spiderScene(canvas: HTMLCanvasElement) {
  return stage<SpiderMotion>(canvas, [1.7, 1.1, 7.4], [0, 0, 0], scene => {
    const body = new THREE.Group()
    scene.add(body)
    body.add(box(1.5, 2.3, .34, .1))
    // The two rounded humps on top.
    for (const x of [-.4, .4]) {
      const hump = new THREE.Mesh(new THREE.CylinderGeometry(.34, .34, .34, 20).rotateX(Math.PI / 2), darkInk)
      hump.position.set(x, 1.1, 0)
      body.add(hump)
    }
    const legs = [-.4, .4].map((x, leg) => {
      const turn = new THREE.Group()
      turn.position.set(x, -.05, .3)
      body.add(turn)
      turn.add(box(.56, 1.95, .28, .08, darkInk))
      const lenses = [0, 1, 2, 3].map(row => {
        const n = leg ? 7 - row : row // leg 2 runs white, blue, green, red from the top
        const l = lens(INKS[n % 4]!)
        l.group.position.set(0, .72 - row * .48, .15)
        turn.add(l.group)
        return { ...l, n }
      })
      return { turn, lenses, angle: 0 }
    })

    return (v, dt) => {
      const ease = 1 - Math.exp(-dt / .14)
      body.rotation.z = v?.flipped ? Math.PI : 0
      legs.forEach((leg, i) => {
        const value = i ? v?.b ?? 128 : v?.a ?? 128
        const goal = (value - 128) / 255 * SWING * (i ? -1 : 1)
        leg.angle += (goal - leg.angle) * ease
        leg.turn.rotation.y = leg.angle
        for (const l of leg.lenses) {
          const level = v?.levels[l.n] ?? 0
          l.glass.emissive.copy(l.ink).multiplyScalar(level * 1.3)
          ;(l.light.material as THREE.MeshBasicMaterial).opacity = level * .75
        }
      })
    }
  })
}
