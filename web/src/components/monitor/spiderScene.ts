import * as THREE from 'three'
import { beam, box, darkInk, disc, stage, strobeClock } from './stageScene'

// LED Mini Spider in 3D: two legs of four square lenses, each leg turning on
// its long axis (pan and tilt channels), the second leg mounted the other way
// round, so its colours run backwards and it turns mirrored. Picture only.
export type SpiderMotion = { levels: readonly number[]; a: number; b: number; shutter: number; flipped: boolean }

const INKS = [0xff2a2a, 0x12e67a, 0x2f5bff, 0xeef4ff] // red, green, blue, white
const MAX_ANGLE = 38 * Math.PI / 180 // Estimated travel to either side of centre.

function lens(ink: number) {
  const group = new THREE.Group()
  // A square reflector with four sloped mirrors around a small emitter.
  const glass = new THREE.MeshStandardMaterial({ color: 0x606773, roughness: .2, metalness: .45, flatShading: true })
  const cup = new THREE.CylinderGeometry(.32, .088, .123, 4, 1, true)
  cup.rotateY(Math.PI / 4).rotateX(Math.PI / 2).scale(1, .94, 1)
  cup.setIndex(Array.from(cup.index!.array).reverse())
  cup.computeVertexNormals()
  const reflector = new THREE.Mesh(cup, glass)
  const emitter = new THREE.MeshStandardMaterial({ color: 0xacb3bb })
  const source = disc(.065, .04, emitter)
  source.rotation.x = Math.PI / 2
  const optic = new THREE.Mesh(new THREE.OctahedronGeometry(.17, 1), glass)
  optic.scale.z = .36
  optic.position.z = -.015
  source.position.z = .034
  group.add(optic)
  const light = beam(.52, 4.8)
  light.rotation.x = Math.PI / 2
  light.position.z = .056
  light.material.color.setHex(ink)
  group.add(reflector, source, light)
  return { group, glass, emitter, light, ink: new THREE.Color(ink) }
}

export function spiderScene(canvas: HTMLCanvasElement) {
  return stage<SpiderMotion>(canvas, [0, .7, 7.65], [0, 0, 0], scene => {
    const body = new THREE.Group()
    scene.add(body)
    body.add(box(1.5, 2.32, .48, .135))
    // Match the pitch of both rows and keep the spindles clear of the shell.
    for (const x of [-.38, .38]) {
      const hump = disc(.37, .48, new THREE.MeshStandardMaterial({color: 0x282b31, roughness: .52}))
      hump.rotation.x = Math.PI / 2
      hump.position.set(x, 1.02, 0)
      const hub = disc(.115, .055)
      hub.rotation.x = Math.PI / 2
      hub.position.set(x, 1.21, .24)
      const axle = disc(.102, 2.16, darkInk)
      axle.position.set(x, 0, .595)
      body.add(hub, axle)
      for (const sign of [-1, 1]) {
        const bracket = box(.52, .16, .63, .074)
        bracket.position.set(x, sign * 1.084, .417)
        body.add(bracket)
      }
      body.add(hump)
    }
    const legs = [-.38, .38].map((x, leg) => {
      const turn = new THREE.Group()
      turn.position.set(x, 0, .595)
      body.add(turn)
      turn.add(box(.54, 1.98, .29, .06, darkInk))
      const lenses = [0, 1, 2, 3].map(row => {
        const n = leg ? 7 - row : row // leg 2 runs white, blue, green, red from the top
        const l = lens(INKS[n % 4]!)
        l.group.position.set(0, .72 - row * .48, .208)
        turn.add(l.group)
        return { ...l, n }
      })
      return { turn, lenses, angle: 0 }
    })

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
