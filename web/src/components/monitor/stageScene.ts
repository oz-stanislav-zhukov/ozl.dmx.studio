import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

// Shared ground for the 3D fixtures on the stage plan: one small transparent
// WebGL view, drawn only while it is on screen. Pictures only, never output.

export const shellInk = new THREE.MeshStandardMaterial({ color: 0x23252a, roughness: .49, metalness: .21 })
export const darkInk = new THREE.MeshStandardMaterial({ color: 0x0c0d11, roughness: .8 })

export const glow = (color: number) => new THREE.MeshBasicMaterial({
  color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
})

export function box(w: number, h: number, d: number, r: number, ink: THREE.Material = shellInk) {
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), ink)
}

// Rounded plan with a small bevel independent of the housing height.
export function housing(w: number, h: number, d: number, r: number) {
  const s = new THREE.Shape(), x = w / 2, y = d / 2
  s.moveTo(x - r, y)
  s.lineTo(r - x, y).absarc(r - x, y - r, r, Math.PI / 2, Math.PI, false)
  s.lineTo(-x, r - y).absarc(r - x, r - y, r, Math.PI, Math.PI * 1.5, false)
  s.lineTo(x - r, -y).absarc(x - r, r - y, r, Math.PI * 1.5, Math.PI * 2, false)
  s.lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2, false)
  const geo = new THREE.ExtrudeGeometry(s, { depth: h - .06, bevelThickness: .03, bevelSize: .018, bevelSegments: 3, curveSegments: 6 })
  geo.center().rotateX(-Math.PI / 2)
  return new THREE.Mesh(geo, shellInk)
}

export function disc(radius: number, height: number, ink: THREE.Material = darkInk) {
  return new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 24), ink)
}

// A cone of light from the origin along +Y, bright at the source and fading
// out (additive blending: black is clear). Colour and strength via its material.
export function beam(radius: number, length: number) {
  const cone = new THREE.CylinderGeometry(radius, .045, length, 28, 12, true).translate(0, length / 2, 0)
  const along = cone.attributes.position!
  const fade = new Float32Array(along.count * 4)
  for (let i = 0; i < along.count; i++) {
    const distance = along.getY(i) / length
    fade.set([1, 1, 1, .62 * (1 - distance) ** 3], i * 4)
  }
  cone.setAttribute('color', new THREE.BufferAttribute(fade, 4))
  const ink = glow(0xffffff)
  ink.vertexColors = true
  return new THREE.Mesh(cone, ink)
}

// Display approximation. Zero leaves an RGB shutter open. Start each
// burst on a bright frame and keep at least two samples per cycle.
export function strobeClock() {
  let phase = 0
  return (value: number, dt: number) => {
    if (!value) { phase = 0; return true }
    const lit = phase < .42
    phase = (phase + Math.min(.42, dt * (1.5 + value / 255 * 14))) % 1
    return lit
  }
}

export type Stage<L> = { set(levels: L | null): void; play(on: boolean): void; dispose(): void }

// eye/look place the camera; step moves the model for each drawn frame.
export function stage<L>(
  canvas: HTMLCanvasElement, eye: [number, number, number], look: [number, number, number],
  build: (scene: THREE.Scene) => (levels: L | null, dt: number, t: number) => void,
): Stage<L> {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(1.25, window.devicePixelRatio || 1))
  renderer.setClearColor(0x000000, 0)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(32, 1, .1, 60)
  camera.position.set(...eye)
  camera.lookAt(...look)
  scene.add(new THREE.HemisphereLight(0xd4daff, 0x1a1c24, 2.2))
  const sun = new THREE.DirectionalLight(0xffffff, 2.6)
  sun.position.set(3, 6, 5)
  scene.add(sun)
  const rim = new THREE.DirectionalLight(0xc4d7ff, 3.1)
  rim.position.set(-4, 2, -2)
  scene.add(rim)
  const step = build(scene)

  let levels: L | null = null
  let last = performance.now(), frame = 0, running = false, size = 0
  function draw(now: number) {
    const dt = Math.min(.1, (now - last) / 1000)
    last = now
    step(levels, dt, now / 1000)
    const width = canvas.clientWidth
    if (width && width !== size) {
      size = width
      renderer.setSize(width, canvas.clientHeight, false)
      // Expand the light field without scaling the fixture itself.
      camera.zoom = 300 / canvas.clientHeight
      camera.aspect = width / canvas.clientHeight
      camera.updateProjectionMatrix()
    }
    renderer.render(scene, camera)
    if (running) frame = requestAnimationFrame(draw)
  }

  return {
    set(next) { levels = next },
    play(on) {
      if (on === running) return
      running = on
      cancelAnimationFrame(frame)
      if (on) { last = performance.now(); frame = requestAnimationFrame(draw) }
    },
    dispose() {
      running = false
      cancelAnimationFrame(frame)
      scene.traverse(item => {
        const mesh = item as THREE.Mesh
        if (item instanceof THREE.InstancedMesh) item.dispose()
        mesh.geometry?.dispose()
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined
        for (const m of Array.isArray(material) ? material : material ? [material] : [])
          if (m !== shellInk && m !== darkInk) m.dispose()
      })
      renderer.dispose()
    },
  }
}
