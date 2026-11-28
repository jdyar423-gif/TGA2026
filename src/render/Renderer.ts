// Renderer root: WebGPURenderer (forceWebGL via ?renderer=webgl), RenderPipeline with emissive bloom,
// environment, world, vehicles, crowd, camera rig. Reads the sim; never mutates it.
import { RainFX } from './rain';
import { SmokeFX } from './smoke';
import * as THREE from 'three/webgpu';
import { pass, mrt, output, emissive, renderOutput } from 'three/tsl';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { Sim } from '../sim/Sim';
import { Environment } from './env';
import { WorldRenderer } from './world/WorldRenderer';
import { VehicleRenderer } from './vehicles';
import { CameraRig } from './cameras';
import { bakeLightmap } from './lightmap';
import { CrowdRenderer } from './crowd';
import { TrafficRenderer } from './traffic';
import { updatePixK } from './materials/aa';

export type Quality = 'low' | 'medium' | 'high';

export class GameRenderer {
  renderer!: THREE.WebGPURenderer;
  readonly scene = new THREE.Scene();
  pipeline!: THREE.RenderPipeline;
  env!: Environment;
  world!: WorldRenderer;
  vehicles!: VehicleRenderer;
  crowd!: CrowdRenderer;
  traffic!: TrafficRenderer;
  rig: CameraRig;
  backend: 'webgpu' | 'webgl' = 'webgl';
  private bloomNode!: ReturnType<typeof bloom>;
  rain!: RainFX;
  smoke!: SmokeFX;
  private graded: any = null; private aa: any = null;
  private lastFocus = new THREE.Vector3();
  info = { drawCalls: 0, triangles: 0, frameMs: 0 };

  constructor(private canvas: HTMLCanvasElement, private quality: Quality, private forceWebGL: boolean) {
    this.rig = new CameraRig(canvas.clientWidth / Math.max(1, canvas.clientHeight));
  }

  async init(sim: Sim): Promise<void> {
    // MSAA + MRT (emissive for bloom) resolves badly on the WebGL2 backend (speckled emissive): use FXAA in post instead (ADR-014)
    this.renderer = new THREE.WebGPURenderer({ canvas: this.canvas, antialias: false, forceWebGL: this.forceWebGL, powerPreference: 'high-performance' });
    const dpr = Math.min(window.devicePixelRatio || 1, this.quality === 'high' ? 2 : 1);
    this.renderer.setPixelRatio(this.quality === 'low' ? Math.min(dpr, 0.85) : dpr);
    this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = this.quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    await this.renderer.init();
    this.renderer.info.autoReset = false;
    this.backend = (this.renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl';
    this.env = new Environment(this.scene, this.renderer);
    const lm = bakeLightmap(sim.world);
    this.world = new WorldRenderer(sim.world, lm.texture, lm.rect, this.quality);
    this.scene.add(this.world.root);
    this.vehicles = new VehicleRenderer(this.world.modelMat);
    this.scene.add(this.vehicles.root);
    this.crowd = new CrowdRenderer(this.world.uNight, lm.texture, lm.rect);
    this.scene.add(this.crowd.root);
    this.traffic = new TrafficRenderer(this.world.modelMat);
    this.scene.add(this.traffic.root);
    this.rain = new RainFX(this.quality);
    this.scene.add(this.rain.group);
    this.smoke = new SmokeFX();
    this.scene.add(this.smoke.mesh);
    const sun = this.env.sun;
    sun.castShadow = this.quality !== 'low';
    sun.shadow.mapSize.set(this.quality === 'high' ? 4096 : 2048, this.quality === 'high' ? 4096 : 2048);
    const sc = sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -110; sc.right = 110; sc.top = 110; sc.bottom = -110; sc.near = 10; sc.far = 900;
    sun.shadow.bias = -0.0008; sun.shadow.normalBias = 0.6;
    this.pipeline = new THREE.RenderPipeline(this.renderer);
    const scenePass = pass(this.scene, this.rig.camera);
    scenePass.setMRT(mrt({ output, emissive }));
    const out = scenePass.getTextureNode('output');
    const em = scenePass.getTextureNode('emissive');
    this.bloomNode = bloom(em, 0.85, 0.45, 0.0);
    const graded = renderOutput(out.add(this.bloomNode));
    this.graded = graded; this.aa = fxaa(graded);
    this.pipeline.outputColorTransform = false;
    this.pipeline.outputNode = this.quality === 'low' ? graded : this.aa;
    window.addEventListener('resize', () => this.resize());
  }

  resize(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.rig.camera.aspect = w / Math.max(1, h);
    this.rig.camera.updateProjectionMatrix();
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const dpr = Math.min(window.devicePixelRatio || 1, q === 'high' ? 2 : 1);
    this.renderer.setPixelRatio(q === 'low' ? Math.min(dpr, 0.85) : dpr);
    this.renderer.shadowMap.enabled = q !== 'low';
    this.env.sun.castShadow = q !== 'low';
    (this.world as unknown as { quality: Quality }).quality = q;
    // post-processing follows the preset too: low drops the FXAA pass
    this.pipeline.outputNode = q === 'low' ? this.graded : this.aa;
    this.pipeline.needsUpdate = true;
    this.resize();
  }

  /** What the camera follows: the player (interpolated by alpha) or the vehicle they ride. */
  private subject(sim: Sim, alpha: number): { x: number; y: number; z: number; heading: number; speed: number; vehicle: boolean; big: boolean } {
    const p = sim.player;
    const pos = p.pos, pr = p.prev;
    const x = pr.x + (pos.x - pr.x) * alpha, y = pr.y + (pos.y - pr.y) * alpha, z = pr.z + (pos.z - pr.z) * alpha;
    const veh = p.mode === 'vehicle' && p.vehicle ? p.vehicle : null;
    return { x, y: veh ? y - 0.6 : y - 0.85, z, heading: veh ? veh.heading() : p.heading, speed: veh ? veh.speed : p.speed, vehicle: !!veh, big: !!veh && !veh.def.twoWheel };
  }

  /** Advance only the camera rig by dt (no render): __game.step() keeps the camera in time with the ticks it simulates. */
  advanceCamera(sim: Sim, dt: number, rayWall: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, m: number) => number): void {
    this.rig.update(dt, this.subject(sim, 1), rayWall);
  }

  frame(sim: Sim, alpha: number, dt: number, rayWall: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, m: number) => number, render = true): void {
    const t0 = performance.now();
    const subj = this.subject(sim, alpha);
    const { x, z } = subj;
    this.rig.update(dt, subj, rayWall);
    updatePixK(this.rig.camera, this.renderer.domElement.height);
    const clock = sim.clock;
    const night = clock.night;
    const w = clock.weather;
    const focus = this.rig.mode === 'follow' ? new THREE.Vector3(x, 0, z) : new THREE.Vector3(this.rig.camera.position.x, 0, this.rig.camera.position.z);
    this.lastFocus.copy(focus);
    const exposure = 1.0 - night * 0.12;
    this.renderer.toneMappingExposure = exposure;
    this.env.update(clock.state.hours, night, w.cloud, w.rain, w.lightning, focus, exposure);
    this.world.update(this.rig.camera, focus, night, Math.max(w.wetness, w.rain), clock.state.hours);
    this.vehicles.update(sim, alpha, night);
    this.crowd.update(sim, alpha, this.rig.camera);
    this.traffic.update(sim, alpha, this.rig.camera);
    this.rain.update(this.rig.camera, w.rain, w.wind, night, dt);
    this.smoke.update(sim, this.rig.camera, dt);
    this.bloomNode.strength.value = 0.2 + night * 0.22;
    // moonlight/streetlight-dominated nights: soft, faint directional shadows (no hard black wedges under arcades)
    (this.env.sun.shadow as unknown as { intensity: number }).intensity = 1 - night * 0.7;
    if (render) {
      this.renderer.info.reset();
      this.pipeline.render();
      // drawCalls = draws in this frame (all pipeline passes); render.calls is a lifetime counter of render() calls
      this.info.drawCalls = this.renderer.info.render.drawCalls;
      this.info.triangles = this.renderer.info.render.triangles;
    }
    this.info.frameMs = performance.now() - t0;
  }
}
