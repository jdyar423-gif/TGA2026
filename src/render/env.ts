// Sky dome, fog, lights and environment map driven by the clock + weather. Night sky is orange-grey, never black.
import * as THREE from 'three/webgpu';
import T from './tsl';
const { Fn, uniform, vec3, float, mix, smoothstep, max, pow, positionLocal, normalize, mx_noise_float, vec2 } = T;

interface SkyKey { h: number; zen: number; hor: number; sun: number; sunI: number; hemiI: number; amb: number }
const KEYS: SkyKey[] = [
  { h: 0, zen: 0x473b42, hor: 0x5f4c49, sun: 0x8090b0, sunI: 0.14, hemiI: 0.62, amb: 0x7a6a6a },
  { h: 4.8, zen: 0x473b42, hor: 0x5f4c49, sun: 0x8090b0, sunI: 0.14, hemiI: 0.62, amb: 0x7a6a6a },
  { h: 5.8, zen: 0x5f6c86, hor: 0xd99c7e, sun: 0xffb27a, sunI: 0.9, hemiI: 0.7, amb: 0x9a8a88 },
  { h: 7.5, zen: 0x86a4c0, hor: 0xd8d6cc, sun: 0xfff0dc, sunI: 2.2, hemiI: 1.0, amb: 0xb8c0c4 },
  { h: 12, zen: 0x8db0cc, hor: 0xdde0da, sun: 0xfffaf0, sunI: 2.8, hemiI: 1.15, amb: 0xc4ccd0 },
  { h: 16.5, zen: 0x88a2bc, hor: 0xe0d6c4, sun: 0xffe4c0, sunI: 2.2, hemiI: 1.0, amb: 0xbcb8b0 },
  { h: 18.0, zen: 0x5a6888, hor: 0xeea06c, sun: 0xff9a5a, sunI: 1.2, hemiI: 0.75, amb: 0xa08880 },
  { h: 18.9, zen: 0x4e4250, hor: 0x7a5c56, sun: 0x9a7aa0, sunI: 0.3, hemiI: 0.62, amb: 0x7a6a72 },
  { h: 19.2, zen: 0x473b42, hor: 0x5f4c49, sun: 0x8090b0, sunI: 0.14, hemiI: 0.62, amb: 0x7a6a6a },
  { h: 24, zen: 0x473b42, hor: 0x5f4c49, sun: 0x8090b0, sunI: 0.14, hemiI: 0.62, amb: 0x7a6a6a },
];

const ca = new THREE.Color(), cb = new THREE.Color();
/** Lerp two sRGB hex colours; result is in the linear working space (setHex converts). */
function lerpHex(a: number, b: number, t: number, out: THREE.Color): THREE.Color { ca.setHex(a); cb.setHex(b); return out.copy(ca).lerp(cb, t); }

// Inverse of three's ACESFilmicToneMapping, so the sky shows exactly the VISION palette on screen whatever the
// exposure (the sky is a display-referred backdrop; the lit world keeps going through the tone curve).
const ACES_IN = new THREE.Matrix3().set(0.59719, 0.35458, 0.04823, 0.07600, 0.90834, 0.01566, 0.02840, 0.13383, 0.83777);
const ACES_OUT = new THREE.Matrix3().set(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602);
const ACES_IN_INV = ACES_IN.clone().invert(), ACES_OUT_INV = ACES_OUT.clone().invert();
function invRRT(y: number): number {
  // y = (v² + 0.0245786v − 0.000090537) / (0.983729v² + 0.432951v + 0.238081), solved for v ≥ 0
  y = Math.min(0.985, Math.max(0, y));
  const a = 0.983729 * y - 1, b = 0.432951 * y - 0.0245786, c = 0.238081 * y + 0.000090537;
  const disc = Math.max(0, b * b - 4 * a * c);
  return Math.max(0, (-b - Math.sqrt(disc)) / (2 * a));
}
const _v = new THREE.Vector3();
/** Linear scene colour that displays as `display` (linear working-space colour of the wanted sRGB) after ACES + exposure. */
export function inverseACES(display: THREE.Color, exposure: number, out = new THREE.Color()): THREE.Color {
  _v.set(display.r, display.g, display.b).applyMatrix3(ACES_OUT_INV);
  _v.set(invRRT(_v.x), invRRT(_v.y), invRRT(_v.z)).applyMatrix3(ACES_IN_INV);
  const k = 0.6 / Math.max(0.05, exposure);
  return out.setRGB(Math.max(0, _v.x * k), Math.max(0, _v.y * k), Math.max(0, _v.z * k));
}

export class Environment {
  readonly sky: THREE.Mesh;
  readonly hemi: THREE.HemisphereLight;
  readonly sun: THREE.DirectionalLight;
  readonly fog: THREE.FogExp2;
  readonly uZen = uniform(new THREE.Color(0x2b2329));
  readonly uHor = uniform(new THREE.Color(0x5e4a48));
  readonly uGlow = uniform(1);
  readonly uCloud = uniform(0.6);
  readonly uFlash = uniform(0);
  private pmrem: THREE.PMREMGenerator;
  private envScene = new THREE.Scene();
  private envRT: THREE.RenderTarget | null = null;
  private lastEnvKey = '';
  readonly current = { zen: new THREE.Color(), hor: new THREE.Color(), night: 1 };

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGPURenderer) {
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    const sky = Fn(() => {
      const d = normalize(positionLocal);
      const up = max(d.y, 0);
      const base = mix(this.uHor, this.uZen, pow(smoothstep(0.0, 0.9, up), float(0.55)));
      // soft cloud banks: small brightness variation only (the night palette stays inside #4a3d44–#6b5550)
      const n = mx_noise_float(vec2(d.x.div(up.add(0.3)).mul(1.6), d.z.div(up.add(0.3)).mul(1.6))).mul(0.5).add(0.5);
      const clouds = smoothstep(0.45, 0.8, n).mul(this.uCloud).mul(smoothstep(0.05, 0.3, up));
      const cloudCol = mix(base.mul(1.12), base.mul(0.93), this.uGlow);
      return mix(base, cloudCol, clouds.mul(0.6)).add(vec3(0.6, 0.62, 0.75).mul(this.uFlash));
    });
    mat.colorNode = sky();
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 16), mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky);
    this.hemi = new THREE.HemisphereLight(0x8a7a78, 0x2a2624, 0.5);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.position.set(200, 400, 100);
    scene.add(this.sun); scene.add(this.sun.target);
    this.fog = new THREE.FogExp2(0x5e4a48, 0.004);
    scene.fog = this.fog;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.buildEnvScene();
  }

  private envSky!: THREE.Mesh;
  private envLights: THREE.Mesh[] = [];
  private buildEnvScene(): void {
    const m = new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true });
    const g = new THREE.SphereGeometry(10, 24, 12);
    const col = new Float32Array(g.attributes.position.count * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.envSky = new THREE.Mesh(g, m);
    this.envScene.add(this.envSky);
    // fake city: warm and neon rectangles around the horizon for reflections in glass and wet roads
    const rng = (i: number) => (Math.sin(i * 91.7) * 43758.5453) % 1;
    for (let i = 0; i < 90; i++) {
      const a = (i / 90) * Math.PI * 2 + Math.abs(rng(i)) * 0.1;
      const h = 0.3 + Math.abs(rng(i + 7)) * 2.2;
      const hue = Math.abs(rng(i + 3));
      const c = hue < 0.6 ? new THREE.Color(1, 0.78, 0.5) : hue < 0.75 ? new THREE.Color(0.4, 0.9, 1) : hue < 0.9 ? new THREE.Color(1, 0.3, 0.55) : new THREE.Color(0.9, 0.9, 0.85);
      const mm = new THREE.MeshBasicMaterial({ color: c.multiplyScalar(1.1), side: THREE.DoubleSide });
      const q = new THREE.Mesh(new THREE.PlaneGeometry(0.35 + Math.abs(rng(i + 11)) * 0.6, h), mm);
      q.position.set(Math.cos(a) * 8, -0.6 + h / 2 + Math.abs(rng(i + 5)) * 1.2, Math.sin(a) * 8);
      q.lookAt(0, q.position.y, 0);
      this.envLights.push(q);
      this.envScene.add(q);
    }
  }

  private updateEnvMap(night: number, zen: THREE.Color, hor: THREE.Color): void {
    const key = `${night.toFixed(1)}_${zen.getHexString()}_${hor.getHexString()}`;
    if (key === this.lastEnvKey) return;
    this.lastEnvKey = key;
    const g = this.envSky.geometry as THREE.BufferGeometry;
    const pos = g.attributes.position, col = g.attributes.color as THREE.BufferAttribute;
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 10;
      c.copy(hor).lerp(zen, Math.max(0, y) ** 0.6);
      if (y < 0) c.copy(hor).multiplyScalar(0.25 + 0.3 * (1 - night));
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    for (const l of this.envLights) l.visible = night > 0.3;
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(this.envScene, 0.02);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.35 + 0.45 * (1 - night);
  }

  update(hours: number, night: number, cloud: number, rain: number, lightning: number, focus: THREE.Vector3, exposure = 1): void {
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1].h <= hours) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const t = Math.min(1, Math.max(0, (hours - a.h) / (b.h - a.h)));
    const zen = lerpHex(a.zen, b.zen, t, new THREE.Color());
    const hor = lerpHex(a.hor, b.hor, t, new THREE.Color());
    // overcast / rain: greyer, lower contrast
    // overcast greys the day sky; the night sky stays locked to the VISION palette (#4a3d44–#6b5550)
    const grey = Math.min(1, cloud * 0.45 + rain * 0.5) * (1 - night);
    const lum = (c: THREE.Color) => c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
    zen.lerp(new THREE.Color(lum(zen), lum(zen), lum(zen)).multiplyScalar(0.85), grey);
    hor.lerp(new THREE.Color(lum(hor), lum(hor) * 0.97, lum(hor) * 0.95), grey * 0.7);
    // zen/hor are linear already (setHex converts from sRGB); pre-compensate the tone curve so they display as authored
    inverseACES(zen, exposure, this.uZen.value as THREE.Color);
    inverseACES(hor, exposure, this.uHor.value as THREE.Color);
    this.uGlow.value = night;
    this.uCloud.value = Math.min(1, 0.25 + cloud * 0.8);
    this.uFlash.value = lightning;
    this.current.zen.copy(zen); this.current.hor.copy(hor); this.current.night = night;
    // fully fogged geometry melts into the horizon colour
    this.fog.color.copy(this.uHor.value as THREE.Color);
    // clear days see further (art M1: noon was a white haze); nights, rain and cloud close in
    this.fog.density = 0.0017 + night * 0.0015 + rain * 0.004 + cloud * 0.0006;
    const sunCol = lerpHex(a.sun, b.sun, t, new THREE.Color());
    this.sun.color.copy(sunCol);
    this.sun.intensity = (a.sunI + (b.sunI - a.sunI) * t) * (1 - grey * 0.6) + lightning * 3;
    const ang = ((hours - 6) / 12) * Math.PI;
    const elev = Math.max(0.15, Math.sin(ang));
    this.sun.position.set(focus.x + Math.cos(ang) * 300, focus.y + elev * 400, focus.z + 120);
    this.sun.target.position.copy(focus);
    this.hemi.color.copy(lerpHex(a.amb, b.amb, t, new THREE.Color()));
    this.hemi.groundColor.setHex(0x2a2624);
    this.hemi.intensity = (a.hemiI + (b.hemiI - a.hemiI) * t) * (1 - grey * 0.25);
    this.sky.position.copy(focus);
    this.updateEnvMap(night, zen, hor);
  }
}
