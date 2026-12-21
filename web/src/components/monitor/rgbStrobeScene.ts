import * as THREE from 'three'
import { createRgbStrobe } from './rgbStrobeModel'
import { stage } from './stageScene'
import type { StrobeValues } from './monitorData'

export function rgbStrobeScene(canvas: HTMLCanvasElement, address: number) {
  return stage<StrobeValues & { flipped: boolean }>(canvas, [4.8, 1.9, 8.1], [0, -.13, 0], scene => {
    const { model, head, setLight } = createRgbStrobe(address, .44)
    scene.add(model)
    const color = new THREE.Color()
    // Soft cross sections of the wash, travelling along the lens axis.
    const haze = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { ink: { value: color } },
      vertexShader: `
        varying vec2 radial;
        varying float strength;
        void main() {
          float d = float(gl_InstanceID) / 19.;
          vec4 c = modelViewMatrix * vec4(0., 0., 1.02 + d * 4.4, 1.);
          c.xy += position.xy * (1.05 + d * 1.5);
          radial = position.xy;
          strength = .15 * (1. - d) * (1. - d);
          gl_Position = projectionMatrix * c;
        }`,
      fragmentShader: `
        uniform vec3 ink;
        varying vec2 radial;
        varying float strength;
        void main() {
          float edge = max(0., 1. - dot(radial, radial));
          gl_FragColor = vec4(ink, edge * edge * strength);
        }`,
    }), 20)
    haze.frustumCulled = false
    head.add(haze)
    let phase = 0
    return (v, dt) => {
      model.rotation.z = v?.flipped ? Math.PI : 0
      const speed = v?.speed ?? 0
      // Approximate the owner's measured 194 ≈ 128 BPM, zero is steady.
      const open = !speed || phase < .42
      phase = speed ? (phase + dt * speed / 194 * 128 / 60) % 1 : 0
      const gain = open && v ? v.master / (255 * 255) : 0
      color.setRGB((v?.red ?? 0) * gain, (v?.green ?? 0) * gain, (v?.blue ?? 0) * gain)
      setLight(color)
      haze.visible = color.r + color.g + color.b > 0
    }
  })
}
