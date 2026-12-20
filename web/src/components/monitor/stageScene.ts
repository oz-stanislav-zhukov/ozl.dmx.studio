import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

// Shared ground for the 3D fixtures on the stage plan: one small transparent
// WebGL view, drawn only while it is on screen. Pictures only, never output.

export const shellInk = new THREE.MeshStandardMaterial({ color: 0x30333d, roughness: .45, metalness: .35 })
export const darkInk = new THREE.MeshStandardMaterial({ color: 0x0c0d11, roughness: .8 })

export const glow = (color: number) => new THREE.MeshBasicMaterial({
  color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
})

export function box(w: number, h: number, d: number, r: number, ink: THREE.Material = shellInk) {
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), ink)
}

// A cone of light from the origin along +Y, bright at the source and fading
// out (additive blending: black is clear). Colour and strength via its material.
export function beam(radius: number, length: number) {
  const cone = new THREE.ConeGeometry(radius, length, 24, 6, true).translate(0, -length / 2, 0).rotateX(Math.PI)
  const along = cone.attributes.position!
  const fade = new Float32Array(along.count * 3)
  for (let i = 0; i < along.count; i++) fade.fill(Math.pow(1 - along.getY(i) / length, 2), i * 3, i * 3 + 3)
  cone.setAttribute('color', new THREE.BufferAttribute(fade, 3))
  const ink = glow(0xffffff)
  ink.vertexColors = true
  return new THREE.Mesh(cone, ink)
}

export type Stage<L> = { set(levels: L | null): void; play(on: boolean): void; dispose(): void }

// eye/look place the camera; step moves the model for each drawn frame.
export function stage<L>(
  canvas: HTMLCanvasElement, eye: [number, number, number], look: [number, number, number],
  build: (scene: THREE.Scene) => (levels: L | null, dt: number, t: number) => void,
): Stage<L> {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  renderer.setClearColor(0x000000, 0)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(32, 1, .1, 60)
  camera.position.set(...eye)
  camera.lookAt(...look)
  scene.add(new THREE.HemisphereLight(0xd4daff, 0x1a1c24, 2.2))
  const sun = new THREE.DirectionalLight(0xffffff, 2.6)
  sun.position.set(3, 6, 5)
  scene.add(sun)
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
        mesh.geometry?.dispose()
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined
        for (const m of Array.isArray(material) ? material : material ? [material] : [])
          if (m !== shellInk && m !== darkInk) m.dispose()
      })
      renderer.dispose()
    },
  }
}
