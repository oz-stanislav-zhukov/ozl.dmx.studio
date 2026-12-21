import * as THREE from 'three'
import { beam, box, darkInk, disc, housing, stage, strobeClock } from './stageScene'

// BEKBOES DW-8BLL drawn from the values the Studio sends, nothing more:
// base turns with pan (A016), the head spins with A018, the half-heads with
// A020/A021, the balls glow in RGBW, the lasers fan out, the yellow strobes
// flash. A picture only: it never talks to the fixture.
export type BekLevels = {
  pan: number; tilt: number; spin: number; panel1: number; panel2: number; dim: number; shutter: number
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
  const glass = new THREE.MeshStandardMaterial({ color: 0x78818b, roughness: .12, metalness: .53, flatShading: true, emissive: 0x000000 })
  const dome = new THREE.Mesh(new THREE.IcosahedronGeometry(.18, 1), glass)
  dome.scale.y = .78
  // Reflector facets under the clear dome catch different amounts of light.
  const facets = dome.geometry.attributes.position!
  const tint = new Float32Array(facets.count * 3)
  for (let i = 0; i < facets.count; i += 3) {
    tint.fill(.12 + .86 * Math.cos(i * 1.13) ** 2, i * 3, (i + 3) * 3)
  }
  dome.geometry.setAttribute('color', new THREE.BufferAttribute(tint, 3))
  glass.vertexColors = true
  group.add(disc(.195, .035), dome)
  const light = beam(.78, 4.9)
  light.position.y = .11
  group.add(light)
  return { group, glass, beam: light }
}

// Laser aperture: a ringed dark disc on the +Y face of its parent.
function aperture() {
  const group = new THREE.Group()
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(.17, .17, .03, 24), darkInk)
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, .04, 16), new THREE.MeshStandardMaterial({ color: 0x9aa3b5, roughness: .2 }))
  const collar = disc(.105, .039, new THREE.MeshStandardMaterial({color: 0x464850, metalness: .42}))
  group.add(collar)
  lens.position.y = .013
  group.add(ring, lens)
  return group
}

// A fan of thin beams; each laser colour draws BEAMS lines from the aperture.
const BEAMS = 7
function laserFan(color: number) {
  const points = new Float32Array(BEAMS * 6)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(points, 3))
  const fade = new Float32Array(BEAMS * 8)
  for (let i = 0; i < BEAMS; i++) fade.set([1, 1, 1, 1, 1, 1, 1, 0], i * 8)
  geometry.setAttribute('color', new THREE.BufferAttribute(fade, 4))
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color, vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  }))
  lines.frustumCulled = false
  return { lines, points, geometry }
}

// A stack of camera-facing slices along each lamp's local +Y axis.
// The lit air widens away from the emitter and fades towards its edges.
function amberHaze() {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 radial;
      varying float density;
      void main() {
        float d = float(gl_InstanceID) / 23.;
        float distanceAlong = .04 + 3.6 * d * d;
        vec4 center = modelViewMatrix * vec4(0., distanceAlong, 0., 1.);
        center.xy += position.xy * (.32 + distanceAlong * .48);
        radial = position.xy;
        density = .31 * pow(1. - d, 1.65);
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `
      varying vec2 radial;
      varying float density;
      void main() {
        float falloff = max(0., 1. - dot(radial, radial));
        gl_FragColor = vec4(1., .78, .16, density * falloff * falloff * falloff);
      }`,
  })
  const haze = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), material, 24)
  haze.frustumCulled = false
  return haze
}

export function bekScene(canvas: HTMLCanvasElement) {
  return stage<BekLevels>(canvas, [4.3, 4.75, 7.2], [0, 1.4, 0], scene => {

  const metal = new THREE.MeshStandardMaterial({ color: 0x77797d, roughness: .32, metalness: .55 })
  const base = housing(2.12, .52, 1.43, .53)
  base.position.y = .26
  const panel = box(.99, .32, .05, .025, darkInk)
  panel.position.set(0, .26, .736)
  const display = box(.38, .09, .016, .005, new THREE.MeshBasicMaterial({ color: 0xe52a22 }))
  display.position.set(0, .315, .765)
  const bearing = disc(.64, .09)
  bearing.position.y = .55
  scene.add(base, panel, display, bearing)
  for (const x of [-.17, -.057, .057, .17]) {
    const key = disc(.031, .024, metal)
    key.rotation.x = Math.PI / 2
    key.position.set(x, .19, .77)
    scene.add(key)
  }

  const yoke = new THREE.Group()
  yoke.position.y = .59
  const bridge = housing(2.01, .33, .85, .37)
  bridge.position.y = .165
  yoke.add(bridge)
  for (const side of [-1, 1]) {
    const arm = box(.37, 1.78, .71, .18)
    arm.position.set(side * .835, .975, 0)
    const axle = disc(.22, .15)
    axle.rotation.z = Math.PI / 2
    axle.position.set(side * .638, 1.49, 0)
    yoke.add(arm, axle)
  }
  scene.add(yoke)

  const head = new THREE.Group()
  head.position.y = 1.49
  head.add(box(1.21, 1.04, .68, .085))
  yoke.add(head)
  const strobes: { lamp: THREE.Mesh; flare: ReturnType<typeof amberHaze> }[] = []
  const halves = [1, -1].map(side => {
    // Fixed relative to the tilt shaft: one red aperture between two amber LEDs.
    const face = new THREE.Group()
    face.position.y = side * .525
    face.rotation.x = side === 1 ? 0 : Math.PI
    const red = laserFan(0xff2030)
    const port = aperture()
    port.add(red.lines)
    face.add(port)
    for (const x of [-.35, .35]) {
      const lamp = disc(.105, .035, new THREE.MeshStandardMaterial({color: 0xb8830b, roughness: .24}))
      lamp.position.x = x
      const flare = amberHaze()
      flare.position.set(x, .024, 0)
      face.add(lamp, flare)
      strobes.push({ lamp, flare })
    }
    head.add(face)

    // Both drums use the same local +Z spindle, mounted back to back.
    const mount = new THREE.Group()
    mount.rotation.y = side === 1 ? 0 : Math.PI
    head.add(mount)
    const shaft = disc(.39, .075)
    shaft.position.z = .363
    shaft.rotation.x = Math.PI / 2
    const turn = new THREE.Group()
    turn.position.z = .627
    mount.add(shaft, turn)
    const drum = housing(1.04, .492, 1.04, .292)
    drum.rotation.x = Math.PI / 2
    turn.add(drum)
    const balls = Array.from({ length: 4 }, (_, i) => {
      const holder = new THREE.Group()
      holder.rotation.z = i * Math.PI / 2
      const optic = ball()
      optic.group.position.y = .53
      holder.add(optic.group)
      turn.add(holder)
      return optic
    })
    const green = laserFan(0x20ff60)
    const end = aperture()
    end.rotation.x = Math.PI / 2
    end.position.z = .254
    end.add(green.lines)
    turn.add(end)
    return { turn, balls, red, green, angle: 0 }
  })
  const red = halves.map(h => h.red), green = halves.map(h => h.green)

  // A motor returning to position mode must not unwind earlier revolutions.
  const delta = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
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
      fan.points.set([0, .03, 0, x * 6, y * 6, z * 6], i * 6)
    }
    fan.geometry.attributes.position!.needsUpdate = true
  }

  const shutter = strobeClock(), yellow = strobeClock()
  return (v, dt, t) => {
    const ease = 1 - Math.exp(-dt / .14)
    ;[pan, panSpeed] = motor(pan, panSpeed, ((v?.pan ?? 128) - 128) / 255 * PAN_RANGE, dt)
    yoke.rotation.y = pan
    const speed = headSpeed(v?.spin ?? 0)
    spin += speed ? speed * HEAD_TOP * dt : delta((v?.tilt ?? 0) / 255 * TURN - spin) * ease
    head.rotation.x = spin
    halves.forEach((half, i) => {
      const move = panelMove(i ? v?.panel2 ?? 0 : v?.panel1 ?? 0)
      if (move.angle === null) half.angle += move.speed * PANEL_TOP * dt
      else half.angle += delta(move.angle - half.angle) * ease
      // The two half-heads are mirror images: the back one turns the other way.
      half.turn.rotation.z = half.angle
    })

    const dim = shutter(v?.shutter ?? 0, dt) ? (v?.dim ?? 0) / 255 : 0
    const white = (v?.w ?? 0) / 255
    const colour = new THREE.Color(
      Math.min(1, (v?.r ?? 0) / 255 + white), Math.min(1, (v?.g ?? 0) / 255 + white), Math.min(1, (v?.b ?? 0) / 255 + white))
    const level = Math.max(colour.r, colour.g, colour.b) * dim
    for (const half of halves) for (const b of half.balls) {
      b.glass.emissive.copy(colour).multiplyScalar(dim * 1.4)
      const ink = b.beam.material as THREE.MeshBasicMaterial
      ink.color.copy(colour)
      ink.opacity = level * .55
    }

    sweep(red[0]!, v?.red1 ?? 0, t, 0)
    sweep(red[1]!, v?.red2 ?? 0, t * .91, .6)
    sweep(green[0]!, v?.green1 ?? 0, t * 1.13, 1.7)
    sweep(green[1]!, v?.green2 ?? 0, t * 1.27, 2.4)

    const flash = yellow(v?.strobe ?? 0, dt) && !!v?.strobe
    for (const s of strobes) {
      ;(s.lamp.material as THREE.MeshStandardMaterial).emissive.setHex(flash ? 0xffd040 : 0x000000)
      s.flare.visible = flash
    }

  }
  })
}
