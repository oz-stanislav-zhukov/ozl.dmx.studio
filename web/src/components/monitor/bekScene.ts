import * as THREE from 'three'
import { beam, box, darkInk, glow, stage } from './stageScene'

// BEKBOES DW-8BLL drawn from the values the Studio sends, nothing more:
// base turns with pan (A016), the head spins with A018, the half-heads with
// A020/A021, the balls glow in RGBW, the lasers fan out, the yellow strobes
// flash. A picture only: it never talks to the fixture.
export type BekLevels = {
  pan: number; spin: number; panel1: number; panel2: number; dim: number
  r: number; g: number; b: number; w: number
  red1: number; red2: number; green1: number; green2: number; strobe: number
}

const TURN = Math.PI * 2
const PAN_RANGE = Math.PI * 3 // 540 degrees
const HEAD_TOP = TURN * .7 // turns per second at the fastest head speed
const PANEL_TOP = TURN * 1.2
// The pan motor: about half a turn per second at most, easing in and out.
const PAN_TOP = Math.PI, PAN_PUSH = Math.PI * 2
function motor(at: number, speed: number, goal: number, dt: number) {
  const left = goal - at
  const want = Math.sign(left) * Math.min(PAN_TOP, Math.sqrt(2 * PAN_PUSH * Math.abs(left)))
  speed += Math.max(-PAN_PUSH * dt, Math.min(PAN_PUSH * dt, want - speed))
  at += speed * dt
  return Math.abs(goal - at) < .002 && Math.abs(speed) < .05 ? [goal, 0] : [at, speed]
}

// A018 as the helper sends it: 0 and 255 stand, nearer the middle is faster,
// the lower half turns one way and the upper half the other.
const headSpeed = (v: number) => v < 128 ? v / 127 : -(255 - v) / 127
// A020/A021: 0..127 a fixed angle, 128..190 and 192..255 turn both ways.
function panelMove(v: number): { angle: number | null; speed: number } {
  if (v <= 127) return { angle: v / 127 * TURN, speed: 0 }
  if (v <= 190) return { angle: null, speed: (v - 128) / 62 }
  if (v === 191) return { angle: null, speed: 0 }
  return { angle: null, speed: -(255 - v) / 63 }
}


// A faceted crystal ball with its soft cone of light pointing outwards (+Y).
function ball() {
  const group = new THREE.Group()
  const glass = new THREE.MeshStandardMaterial({ color: 0x20232b, roughness: .15, metalness: .6, flatShading: true, emissive: 0x000000 })
  group.add(new THREE.Mesh(new THREE.IcosahedronGeometry(.15, 1), glass))
  const light = beam(.42, 1.9)
  group.add(light)
  return { group, glass, beam: light }
}

// Laser aperture: a ringed dark disc on the +Y face of its parent.
function aperture() {
  const group = new THREE.Group()
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(.17, .17, .03, 24), darkInk)
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, .04, 16), new THREE.MeshStandardMaterial({ color: 0x9aa3b5, roughness: .2 }))
  lens.position.y = .01
  group.add(ring, lens)
  return group
}

// A fan of thin beams; each laser colour draws BEAMS lines from the aperture.
const BEAMS = 7
function laserFan(color: number) {
  const points = new Float32Array(BEAMS * 6)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(points, 3))
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  }))
  lines.frustumCulled = false
  return { lines, points, geometry }
}

export function bekScene(canvas: HTMLCanvasElement) {
  return stage<BekLevels>(canvas, [4.4, 3.6, 8.2], [0, 1.35, 0], scene => {

  // Base with its little red display.
  const base = box(1.9, .55, 1.3, .1)
  base.position.y = .275
  const display = new THREE.Mesh(new THREE.PlaneGeometry(.42, .12), new THREE.MeshBasicMaterial({ color: 0xff2a2a }))
  display.position.set(0, .3, .655)
  scene.add(base, display)

  // Yoke turns with pan.
  const yoke = new THREE.Group()
  yoke.position.y = .55
  const bridge = box(1.9, .32, 1, .12)
  bridge.position.y = .16
  const armL = box(.32, 1.5, .78, .14), armR = armL.clone()
  armL.position.set(-.8, 1.02, 0)
  armR.position.set(.8, 1.02, 0)
  yoke.add(bridge, armL, armR)
  scene.add(yoke)

  // Head spins between the arms on the X axis.
  const head = new THREE.Group()
  head.position.y = 1.5
  yoke.add(head)
  head.add(box(1.22, .72, .72, .08))
  const laserA = aperture()
  laserA.position.y = .37
  head.add(laserA)
  const strobes = [-.38, .38].map(x => {
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(.11, .11, .04, 20), new THREE.MeshStandardMaterial({ color: 0x5a4a12, emissive: 0x000000 }))
    lamp.position.set(x, .37, 0)
    const flare = new THREE.Mesh(new THREE.CircleGeometry(.36, 24).rotateX(-Math.PI / 2), glow(0xffcf3a))
    flare.position.set(x, .4, 0)
    head.add(lamp, flare)
    return { lamp, flare }
  })

  // Two half-heads in front of and behind the head box (owner's photos):
  // rounded square blocks turning around the axis that points out of the
  // head (Z), two balls on opposite edges, the front one has the green
  // laser in the middle of its outer face. The back one is its mirror.
  const halves = [1, -1].map(side => {
    const turn = new THREE.Group()
    turn.position.z = side * .64
    head.add(turn)
    turn.add(box(1.04, 1.04, .56, .2))
    // Two balls on opposite sides of each drum, as on the fixture.
    const balls = [0, Math.PI].map(angle => {
      const b = ball()
      const holder = new THREE.Group()
      holder.rotation.z = angle
      b.group.position.y = .5
      holder.add(b.group)
      turn.add(holder)
      return b
    })
    return { turn, balls, angle: 0 }
  })
  // The green laser looks out of the front half-head's end face.
  const laserB = aperture()
  laserB.rotation.x = Math.PI / 2
  laserB.position.z = .29
  halves[0]!.turn.add(laserB)

  // As the owner marked them: the red laser looks out of the head top,
  // the green one out of the front half-head's end face. Two patterns each.
  const red = [laserFan(0xff2030), laserFan(0xff2030)], green = [laserFan(0x20ff60), laserFan(0x20ff60)]
  laserA.add(...red.map(fan => fan.lines))
  laserB.add(...green.map(fan => fan.lines))

  let pan = 0, panSpeed = 0, spin = 0

  function sweep(fan: ReturnType<typeof laserFan>, value: number, t: number, offset: number) {
    const on = value > 0
    ;(fan.lines.material as THREE.LineBasicMaterial).opacity = on ? .85 : 0
    if (!on) return
    const speed = .6 + value / 255 * 2.2
    for (let i = 0; i < BEAMS; i++) {
      const a = (i / BEAMS) * TURN + t * speed + offset
      const open = .45 + .3 * Math.sin(t * speed * .7 + i)
      const x = Math.sin(open) * Math.cos(a), z = Math.sin(open) * Math.sin(a), y = Math.cos(open)
      fan.points.set([0, .03, 0, x * 4, y * 4, z * 4], i * 6)
    }
    fan.geometry.attributes.position!.needsUpdate = true
  }

  return (v, dt, t) => {
    const ease = 1 - Math.exp(-dt / .14)
    ;[pan, panSpeed] = motor(pan, panSpeed, ((v?.pan ?? 128) - 128) / 255 * PAN_RANGE, dt)
    yoke.rotation.y = pan
    spin += headSpeed(v?.spin ?? 0) * HEAD_TOP * dt
    head.rotation.x = spin
    halves.forEach((half, i) => {
      const move = panelMove(i ? v?.panel2 ?? 0 : v?.panel1 ?? 0)
      if (move.angle === null) half.angle += move.speed * PANEL_TOP * dt
      else half.angle += (move.angle - half.angle) * ease
      // The two half-heads are mirror images: the back one turns the other way.
      half.turn.rotation.z = i ? -half.angle : half.angle
    })

    const dim = (v?.dim ?? 0) / 255
    const white = (v?.w ?? 0) / 255
    const colour = new THREE.Color(
      Math.min(1, (v?.r ?? 0) / 255 + white), Math.min(1, (v?.g ?? 0) / 255 + white), Math.min(1, (v?.b ?? 0) / 255 + white))
    const level = Math.max(colour.r, colour.g, colour.b) * dim
    for (const half of halves) for (const b of half.balls) {
      b.glass.emissive.copy(colour).multiplyScalar(dim * 1.4)
      const ink = b.beam.material as THREE.MeshBasicMaterial
      ink.color.copy(colour)
      ink.opacity = level * .7
    }

    sweep(red[0]!, v?.red1 ?? 0, t, 0)
    sweep(red[1]!, v?.red2 ?? 0, t * .91, .6)
    sweep(green[0]!, v?.green1 ?? 0, t * 1.13, 1.7)
    sweep(green[1]!, v?.green2 ?? 0, t * 1.27, 2.4)

    const rate = v?.strobe ? 1.5 + v.strobe / 255 * 14 : 0
    const flash = rate > 0 && (t * rate) % 1 < .3
    for (const s of strobes) {
      ;(s.lamp.material as THREE.MeshStandardMaterial).emissive.setHex(flash ? 0xffd040 : 0x000000)
      ;(s.flare.material as THREE.MeshBasicMaterial).opacity = flash ? .55 : 0
    }

  }
  })
}
