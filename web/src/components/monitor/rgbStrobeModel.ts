import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { box, darkInk, shellInk } from './stageScene'

const tau = Math.PI * 2
const rows = [3, 6, 7, 8, 7, 8, 7, 6, 3]

// All axial parts face +Z, with the tilt spindle at the origin.
function round(parent: THREE.Object3D, material: THREE.Material, r: number, depth: number,
  z: number, x = 0, y = 0, back = r, segments = 64, open = false) {
  const geometry = new THREE.CylinderGeometry(r, back, depth, segments, 1, open).rotateX(Math.PI / 2)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.set(x, y, z)
  parent.add(mesh)
  return mesh
}

function bracket(width: number, angle: number) {
  const foot = new THREE.Group()
  foot.rotation.x = angle
  for (const side of [-1, 1]) {
    const leg = box(.024, 1.6, .195, .01)
    leg.position.set(width * side, -.773, 0)
    foot.add(leg)
  }
  const outline = new THREE.Shape()
  outline.moveTo(-width, -.097).lineTo(width, -.097).lineTo(width, .097).lineTo(-width, .097).closePath()
  const hole = new THREE.Path()
  hole.absarc(0, 0, .043, 0, tau, true)
  outline.holes.push(hole)
  const rail = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, {
    depth: .023, bevelEnabled: false,
  }).rotateX(-Math.PI / 2), shellInk)
  rail.position.y = -1.573
  foot.add(rail)
  return foot
}

function knob() {
  const shape = new THREE.Shape()
  for (let i = 0; i < 80; i++) {
    const a = tau * i / 80, r = .154 + .036 * Math.cos(4 * a)
    const x = Math.cos(a) * r, y = Math.sin(a) * r
    if (i) shape.lineTo(x, y)
    else shape.moveTo(x, y)
  }
  shape.closePath()
  return new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
    depth: .06, bevelSize: .013, bevelThickness: .012, bevelSegments: 3,
  }), shellInk)
}

// Three rows of actual openings reveal the darker inner barrel.
function barrel(head: THREE.Group) {
  round(head, darkInk, .99, .98, .391)
  round(head, shellInk, 1.04, .43, .137, 0, 0, 1.017, 80, true)
  round(head, shellInk, 1.066, .228, .765, 0, 0, 1.053, 80, true)
  const strips: THREE.BufferGeometry[] = []
  for (let i = 0; i < 3; i++) {
    const z = .352 + i * .1
    const r = 1.04 + i * .0043
    for (let q = 0; q < 4; q++) {
      const gap = i === 2 ? .43 : .72
      const arc = new THREE.CylinderGeometry(r + .003, r, .072, 16, 1, true,
        q * Math.PI / 2 + gap / 2, Math.PI / 2 - gap)
      strips.push(arc.rotateX(Math.PI / 2).translate(0, 0, z + .036))
    }
    strips.push(new THREE.CylinderGeometry(r + .0043, r + .003, .028, 80, 1, true)
      .rotateX(Math.PI / 2).translate(0, 0, z + .086))
  }
  // Place the openings between the four longitudinal ribs.
  const vents = new THREE.Mesh(mergeGeometries(strips), shellInk)
  vents.rotation.z = Math.PI / 4
  head.add(vents)
  round(head, shellInk, 1.016, .555, -.354, 0, 0, .817)
  round(head, darkInk, .824, .044, -.647)
  for (const side of [-1, 1]) {
    const rib = box(.58, .086, .975, .034)
    rib.position.set(0, side * 1.032, .405)
    head.add(rib)
    const block = box(.171, .82, 1.23, .071)
    block.position.set(side * 1.025, 0, .307)
    head.add(block)
    for (const z of [.22, .3, .38]) {
      const fin = box(.04, .61, .046, .018)
      fin.position.set(1.116 * side, 0, z)
      head.add(fin)
    }
    const spindle = new THREE.Group()
    spindle.rotation.y = side * Math.PI / 2
    spindle.position.x = side * 1.105
    round(spindle, darkInk, .21, .064, .028)
    round(spindle, shellInk, .09, .13, .111)
    const grip = knob()
    grip.position.z = .176
    spindle.add(grip)
    head.add(spindle)
  }
}

function optics(head: THREE.Group, silver: THREE.Material) {
  round(head, darkInk, 1.063, .089, .897)
  round(head, silver, .99, .012, .947)
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.016, .038, 10, 96), shellInk)
  rim.position.z = .942
  head.add(rim)
  // Concentric facets leave a recessed emitter at the bottom of each cup.
  const profile = [[.026, -.022], [.043, -.018], [.058, .003], [.078, .022], [.096, .03], [.104, .018], [.105, -.004]]
  const cup = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 32)
    .rotateX(Math.PI / 2).toNonIndexed()
  const glass = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: .24, metalness: .38,
    flatShading: true, side: THREE.DoubleSide, vertexColors: true })
  const shades = new Float32Array(cup.attributes.position!.count * 3)
  for (let i = 0; i < shades.length; i += 9) shades.fill(i % 18 ? .56 : 1, i, i + 9)
  cup.setAttribute('color', new THREE.BufferAttribute(shades, 3))
  const diode = new THREE.MeshStandardMaterial({ color: 0xc3bdb0 })
  const cups = new THREE.InstancedMesh(cup, glass, 54)
  const chips = new THREE.InstancedMesh(new THREE.SphereGeometry(.033, 12, 8), diode, 54)
  const m = new THREE.Matrix4()
  let index = 0
  rows.forEach((count, row) => {
    for (let i = 0; i < count; i++) {
      if (row === 4 && i === 3) continue
      const x = (i - (count - 1) / 2) * .226, y = (4 - row) * .2
      cups.setMatrixAt(index, m.makeTranslation(x, y, .961))
      chips.setMatrixAt(index++, m.makeTranslation(x, y, .951))
    }
  })
  head.add(cups, chips)
  for (const [x, y] of [[0, 0], [-.77, .54], [.77, .54], [-.77, -.54], [.77, -.54]] as const) {
    round(head, darkInk, .04, .025, .966, x, y, .04, 12)
    const slot = box(.048, .008, .005, .002, silver)
    slot.position.set(x, y, .98)
    slot.rotation.z = .65
    head.add(slot)
  }
  return { glass, diode }
}

// Seven-segment address, read from behind the fixture.
function rearPanel(head: THREE.Group, address: number, silver: THREE.Material) {
  const rear = new THREE.Group()
  rear.name = `A.${String(address).padStart(3, '0')}`
  rear.rotation.y = Math.PI
  rear.position.z = -.668
  head.add(rear)
  for (const x of [-.251, .251]) {
    round(rear, shellInk, .211, .041, .022, x, .279)
    round(rear, silver, .163, .036, .042, x, .279)
    round(rear, darkInk, .148, .041, .046, x, .279)
    for (const dx of [-1, 0, 1]) {
      round(rear, x < 0 ? darkInk : silver, .024, .042, .075, x + dx * .074, dx ? .31 : .214, .024, 12)
    }
  }
  const panel = box(.734, .242, .042, .018, new THREE.MeshStandardMaterial({ color: 0x2b0809 }))
  panel.position.set(0, -.119, .026)
  rear.add(panel)
  const red = new THREE.MeshBasicMaterial({ color: 0xff391a })
  const masks = [63, 6, 91, 79, 102, 109, 125, 7, 127, 111]
  const digits = 'A' + String(address).padStart(3, '0')
  const bars: THREE.BufferGeometry[] = []
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * .169
    const mask = i ? masks[Number(digits[i])]! : 119
    const segments = [[0, 2], [1, 1], [1, -1], [0, -2], [-1, -1], [-1, 1], [0, 0]] as const
    segments.forEach(([dx, dy], bit) => {
      if (!(mask & (1 << bit))) return
      bars.push(new THREE.BoxGeometry(dx ? .013 : .081, dx ? .068 : .013, .009)
        .translate(x + .049 * dx, -.119 + .042 * dy, .052))
    })
    round(rear, shellInk, .042, .042, .026, x, -.355, .042, 16)
  }
  rear.add(new THREE.Mesh(mergeGeometries(bars), red))
  round(rear, red, .012, .009, .052, -.175, -.201)
  round(rear, shellInk, .076, .114, .052, 0, -.61)
  round(rear, darkInk, .043, .099, .139, 0, -.61)
}

/** Standalone visual asset. Tilt is in radians above horizontal. */
export function createRgbStrobe(address = 49, tilt = .24) {
  if (!Number.isInteger(address) || address < 1 || address > 512) throw new RangeError('Invalid DMX address')
  const model = new THREE.Group()
  model.name = 'RGB Strobe 54'
  const head = new THREE.Group()
  head.name = 'Tilt'
  head.rotation.x = -tilt
  model.add(bracket(1.19, .47), bracket(1.235, -.47), head)
  const silver = new THREE.MeshStandardMaterial({ color: 0x919296, metalness: .42, roughness: .4 })
  barrel(head)
  rearPanel(head, address, silver)
  const { glass, diode } = optics(head, silver)
  // The caller supplies the effective RGB after master and shutter.
  function setLight(color: THREE.Color) {
    glass.emissive.copy(color).multiplyScalar(.65)
    diode.emissive.copy(color).multiplyScalar(2)
  }
  return { model, head, setLight }
}
