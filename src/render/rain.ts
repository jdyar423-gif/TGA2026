// Falling rain and ground splashes around the camera (M1-CLK-005). Two instanced meshes, no per-frame CPU work
// beyond a few uniforms: every drop/splash takes its random numbers from a sine-free hash of instanceIndex (custom
// instanced attributes in positionNode are unreliable on the WebGL2 backend — CLAUDE.md pitfalls), and positions wrap
// around the camera in a fixed world grid, so drops stay put in the world while the camera moves through them.
import * as THREE from 'three/webgpu';
import T from './tsl';
const { Fn, uniform, vec2, vec3, vec4, float, fract, floor, mix, smoothstep, abs, max, uv, instanceIndex, positionGeometry, normalize, cross } = T;

const BOX = 44;          // drops live in a BOX × BOX × HEIGHT volume centred on the camera
const HEIGHT = 22;
const FALL = 11.5;       // m/s
const SPLASH_BOX = 26;

/** Dave Hoskins' hash33 without sine, on an integer-valued float (exact for i < 2^24). */
const hash3 = (i: any, salt: number) => {
  // pure expression (no toVar/addAssign): this runs outside Fn() at material build time
  const p0 = fract(vec3(i.add(salt * 17.0), i.mul(1.37).add(salt * 3.1), i.mul(0.71).add(salt * 11.3)).mul(vec3(0.1031, 0.103, 0.0973)));
  const p3 = p0.add(p0.dot(p0.yxz.add(33.33)));
  return fract(p3.xxy.add(p3.yxx).mul(p3.zyx));
};

export class RainFX {
  readonly group = new THREE.Group();
  private readonly uCam = uniform(new THREE.Vector3());
  private readonly uTime = uniform(0);
  private readonly uWind = uniform(new THREE.Vector2(0.8, 0.3));
  private readonly uNight = uniform(1);
  private readonly uAmt = uniform(0);
  private readonly streaks: THREE.InstancedMesh;
  private readonly splashes: THREE.InstancedMesh;
  private readonly maxDrops: number;
  private readonly maxSplash: number;
  private t = 0;

  constructor(quality: 'low' | 'medium' | 'high') {
    this.maxDrops = quality === 'low' ? 2500 : quality === 'medium' ? 5000 : 8000;
    this.maxSplash = quality === 'low' ? 300 : 700;
    // ---------------------------------------------------------------- streaks
    {
      const g = new THREE.PlaneGeometry(1, 1); // x ∈ [-0.5, 0.5] across, y ∈ [-0.5, 0.5] along the fall
      const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: true });
      const id = float(instanceIndex);
      const r = hash3(id, 1);
      const pos = Fn(() => {
        const c = this.uCam;
        // world-stable grid wrapped around the camera
        const fallen = fract(r.z.sub(this.uTime.mul(FALL / HEIGHT)));
        const wx = c.x.add(fract(r.x.sub(c.x.div(BOX))).sub(0.5).mul(BOX));
        const wz = c.z.add(fract(r.y.sub(c.z.div(BOX))).sub(0.5).mul(BOX));
        const wy = c.y.add(fallen.sub(0.45).mul(HEIGHT)).max(0.0);
        const center = vec3(wx, wy, wz);
        // cylindrical billboard (face the camera around y), slanted with the wind; 0.55–0.8 m motion streak
        const toCam = vec3(c.x.sub(wx), 0, c.z.sub(wz));
        const right = normalize(cross(vec3(0, 1, 0), toCam.add(vec3(0.0001, 0, 0))));
        const len = r.x.mul(0.25).add(0.55);
        const along = vec3(this.uWind.x.mul(0.12), 1, this.uWind.y.mul(0.12));
        return center.add(right.mul(positionGeometry.x.mul(0.011))).add(along.mul(positionGeometry.y.mul(len)));
      });
      mat.positionNode = pos();
      const shade = Fn(() => {
        const across = abs(uv().x.sub(0.5)).mul(2);
        const along = uv().y;
        const a = smoothstep(1.0, 0.0, across).mul(smoothstep(0.0, 0.35, along)).mul(smoothstep(1.0, 0.7, along));
        // drops catch the street light: a touch brighter and warmer at night under the neon
        const col = mix(vec3(0.72, 0.76, 0.82), vec3(0.95, 0.88, 0.85), this.uNight);
        return vec4(col, a.mul(mix(float(0.16), float(0.3), this.uNight)).mul(this.uAmt.mul(0.6).add(0.4)));
      });
      mat.colorNode = shade();
      this.streaks = new THREE.InstancedMesh(g, mat, this.maxDrops);
      this.streaks.count = 0; this.streaks.frustumCulled = false; this.streaks.renderOrder = 6;
      this.group.add(this.streaks);
    }
    // ---------------------------------------------------------------- splashes (rings on the road)
    {
      const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: true });
      const id = float(instanceIndex);
      const r = hash3(id, 7);
      const cyc = this.uTime.mul(r.z.mul(0.8).add(1.6)).add(r.x.mul(13.0));
      const life = fract(cyc);
      const gen = floor(cyc);
      const pos = Fn(() => {
        const c = this.uCam;
        // every cycle the splash lands somewhere new inside its cell
        const jx = fract(r.x.add(gen.mul(0.618))), jz = fract(r.y.add(gen.mul(0.414)));
        const wx = c.x.add(fract(jx.sub(c.x.div(SPLASH_BOX))).sub(0.5).mul(SPLASH_BOX));
        const wz = c.z.add(fract(jz.sub(c.z.div(SPLASH_BOX))).sub(0.5).mul(SPLASH_BOX));
        const size = life.mul(0.22).add(0.04);
        return vec3(wx.add(positionGeometry.x.mul(size)), 0.035, wz.add(positionGeometry.z.mul(size)));
      });
      mat.positionNode = pos();
      const shade = Fn(() => {
        const d = vec2(uv().x.sub(0.5), uv().y.sub(0.5)).length().mul(2);
        const ring = smoothstep(0.62, 0.8, d).mul(smoothstep(1.0, 0.86, d));
        const dot = smoothstep(0.35, 0.0, d).mul(smoothstep(0.3, 0.0, life));
        const a = max(ring, dot).mul(smoothstep(1.0, 0.4, life)).mul(mix(float(0.22), float(0.38), this.uNight));
        return vec4(mix(vec3(0.75, 0.78, 0.82), vec3(1.0, 0.92, 0.86), this.uNight), a.mul(this.uAmt));
      });
      mat.colorNode = shade();
      this.splashes = new THREE.InstancedMesh(g, mat, this.maxSplash);
      this.splashes.count = 0; this.splashes.frustumCulled = false; this.splashes.renderOrder = 5;
      this.group.add(this.splashes);
    }
  }

  /** rain 0..1 (sim weather), wind 0..1, night 0..1. */
  update(cam: THREE.Camera, rain: number, wind: number, night: number, dt: number): void {
    this.t += dt;
    const amt = Math.max(0, Math.min(1, (rain - 0.05) / 0.95));
    this.uAmt.value = amt;
    this.uTime.value = this.t % 3600;
    this.uNight.value = night;
    this.uWind.value.set(0.4 + wind * 1.6, 0.15 + wind * 0.5);
    this.uCam.value.copy(cam.position);
    this.streaks.count = amt > 0 ? Math.round(this.maxDrops * (0.25 + 0.75 * amt)) : 0;
    this.splashes.count = amt > 0 ? Math.round(this.maxSplash * (0.2 + 0.8 * amt)) : 0;
    this.group.visible = amt > 0;
  }

  /** Debug/e2e: live instance counts. */
  stats(): { drops: number; splashes: number } { return { drops: this.streaks.count, splashes: this.splashes.count }; }
}
