import * as THREE from 'three'
import { beam, box, darkInk, disc } from './stageScene'

const INKS = [0xff2a2a, 0x12e67a, 0x2f5bff, 0xeef4ff]

// One continuous moulding over both pivots. Shape coordinates are x and -z.
function endCap() {
  const s = new THREE.Shape()
  s.moveTo(-.74, .13)
  s.quadraticCurveTo(-.74, .23, -.62, .23)
  s.lineTo(.62, .23)
  s.quadraticCurveTo(.74, .23, .74, .13)
  s.lineTo(.74, -.595)
  s.bezierCurveTo(.74, -.91, .43, -1.06, .16, -.87)
  s.quadraticCurveTo(0, -.75, -.16, -.87)
  s.bezierCurveTo(-.43, -1.06, -.74, -.91, -.74, -.595)
  s.closePath()
  return new THREE.ExtrudeGeometry(s, { depth: .27, bevelThickness: .018, bevelSize: .018, bevelSegments: 3 })
    .rotateX(-Math.PI / 2).translate(0, -.135, 0)
}

function frame() {
  const s = new THREE.Shape()
  s.moveTo(-.28, -.983)
  s.lineTo(.28, -.983)
  s.lineTo(.28, .983)
  s.lineTo(-.28, .983)
  s.closePath()
  for (const y of [.72, .24, -.24, -.72]) {
    const hole = new THREE.Path()
    hole.moveTo(-.231, y - .231)
    hole.lineTo(-.231, y + .231)
    hole.lineTo(.231, y + .231)
    hole.lineTo(.231, y - .231)
    hole.closePath()
    s.holes.push(hole)
  }
  return new THREE.ExtrudeGeometry(s, { depth: .088, bevelThickness: .012, bevelSize: .012, bevelSegments: 2 })
    .translate(0, 0, .092)
}

// Circular Fresnel ridges flare into a square reflector at the rim.
function optics() {
  const points: number[] = [], colors: number[] = [], indices: number[] = []
  const rings = [[.001, 0, .2], [.048, .01, .38], [.07, .019, .86], [.09, .025, .35]]
  for (let i = 0; i < 9; i++) {
    rings.push([.093 + i * .012, .032 + i * .007, .95], [.099 + i * .012, .03 + i * .007, .52])
  }
  rings.push([.208, .09, .98], [.232, .095, .55])
  rings.forEach(([radius, z, gain], row) => {
    for (let i = 0; i < 64; i++) {
      const a = i * Math.PI / 32, x = Math.cos(a), y = Math.sin(a)
      const r = row === rings.length - 1 ? radius! / Math.max(Math.abs(x), Math.abs(y)) : radius!
      points.push(x * r, y * r, z!)
      const v = gain! * (.64 + .34 * Math.sin(4 * a + r * 9))
      colors.push(.93 * v, .96 * v, v)
      const p = row * 64 + i, q = row * 64 + (i + 1) % 64
      if (row) indices.push(p - 64, p, q, p - 64, q, q - 64)
    }
  })
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

export function spiderBody(scene: THREE.Object3D, spread: number, length: number) {
  const body = new THREE.Group()
  scene.add(body)
  const plastic = new THREE.MeshStandardMaterial({ color: 0x191a20, roughness: .47 })
  const steel = new THREE.MeshStandardMaterial({ color: 0x989aa1, metalness: .48 })
  const cap = endCap(), bezel = frame(), cup = optics()
  body.add(box(1.48, 2.22, .46, .086, plastic))
  for (const sign of [-1, 1]) {
    const cover = new THREE.Mesh(cap, plastic)
    cover.position.y = sign * 1.215
    body.add(cover)
  }
  const legs = [-.38, .38].map((x, leg) => {
    const turn = new THREE.Group()
    turn.position.set(x, 0, .595)
    body.add(turn)
    turn.add(disc(.102, 2.16), new THREE.Mesh(bezel, plastic))
    const back = box(.582, 1.99, .28, .029, darkInk)
    back.position.z = -.05
    turn.add(back)
    for (const sx of [-.25, .25]) for (const sy of [-.949, .949]) {
      const screw = disc(.024, .01, steel)
      screw.rotation.x = Math.PI / 2
      screw.position.set(sx, sy, .193)
      turn.add(screw)
      for (const angle of [.5, .5 + Math.PI / 2]) {
        const slot = new THREE.Mesh(new THREE.BoxGeometry(.032, .007, .003), darkInk)
        slot.position.set(sx, sy, .199)
        slot.rotation.z = angle
        turn.add(slot)
      }
    }
    const lenses = [0, 1, 2, 3].map(row => {
      const n = leg ? 7 - row : row
      const ink = new THREE.Color(INKS[n % 4]!)
      const glass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .22, metalness: .27 })
      const reflector = new THREE.Mesh(cup, glass)
      reflector.position.set(0, .72 - row * .48, .093)
      const emitter = new THREE.MeshStandardMaterial({ color: 0x626775 })
      const source = disc(.047, .02, emitter)
      source.rotation.x = Math.PI / 2
      const light = beam(spread, length)
      light.rotation.x = Math.PI / 2
      light.position.z = .1
      light.material.color.copy(ink)
      reflector.add(source, light)
      turn.add(reflector)
      return { glass, emitter, light, ink, n }
    })
    return { turn, lenses, angle: 0 }
  })
  return { body, legs }
}
