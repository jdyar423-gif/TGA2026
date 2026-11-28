// Camera rigs: follow (vehicle / on foot), free fly (debug), fixed (bookmarks). The camera never fights the player:
// it avoids walls by pulling in, recentres behind the vehicle after idle, and widens FOV with speed (comfort-scalable).
import * as THREE from 'three/webgpu';
import { damp, clamp, wrapAngle } from '../core/math';

export type CamMode = 'follow' | 'free' | 'fixed';

export interface Bookmark { name: string; pos: [number, number, number]; target: [number, number, number]; fov: number; hours: number; weather: string; place?: string }

export interface CameraComfort { fovBase: number; speedFov: boolean; shake: boolean }

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CamMode = 'follow';
  yaw = 0;            // orbit yaw (heading convention)
  pitch = 0.22;
  dist = 5.2;
  private curDist = 5.2;
  private idle = 0;
  private shakeT = 0;
  private shakeAmp = 0;
  readonly free = { pos: new THREE.Vector3(), yaw: 0, pitch: -0.1, speed: 18 };
  readonly fixed = { pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: 60 };
  comfort: CameraComfort = { fovBase: 62, speedFov: true, shake: true };
  private target = new THREE.Vector3();
  private smoothTarget = new THREE.Vector3();
  private initialized = false;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.15, 2200);
  }

  addShake(a: number): void { if (this.comfort.shake) { this.shakeAmp = Math.min(0.6, this.shakeAmp + a); this.shakeT = 0.4; } }

  /** look input in radians (mouse/stick deltas) */
  look(dYaw: number, dPitch: number): void {
    if (this.mode === 'free') { this.free.yaw = wrapAngle(this.free.yaw + dYaw); this.free.pitch = clamp(this.free.pitch + dPitch, -1.4, 1.4); return; }
    this.yaw = wrapAngle(this.yaw + dYaw); this.pitch = clamp(this.pitch + dPitch, -0.25, 1.2);
    if (Math.abs(dYaw) + Math.abs(dPitch) > 0.0005) this.idle = 0;
  }

  update(dt: number, subject: { x: number; y: number; z: number; heading: number; speed: number; vehicle: boolean; big: boolean }, rayWall: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number) => number): void {
    const cam = this.camera;
    if (this.mode === 'free') {
      const f = this.free;
      cam.position.copy(f.pos);
      const dir = new THREE.Vector3(Math.sin(f.yaw) * Math.cos(f.pitch), Math.sin(f.pitch), Math.cos(f.yaw) * Math.cos(f.pitch));
      cam.lookAt(f.pos.clone().add(dir));
      cam.fov = this.comfort.fovBase; cam.updateProjectionMatrix();
      return;
    }
    if (this.mode === 'fixed') {
      cam.position.copy(this.fixed.pos); cam.lookAt(this.fixed.target); cam.fov = this.fixed.fov; cam.updateProjectionMatrix();
      return;
    }
    const sp = Math.abs(subject.speed);
    this.idle += dt;
    const h = subject.heading;
    // auto-recentre behind the subject when driving / after 2 s idle
    if (subject.vehicle && (this.idle > 1.2 || sp > 6)) {
      const rate = sp > 6 ? 2.6 + sp * 0.06 : 1.6;
      this.yaw = wrapAngle(this.yaw + wrapAngle(h - this.yaw) * Math.min(1, dt * rate));
      this.pitch = damp(this.pitch, subject.big ? 0.24 : 0.26, 1.5, dt);
    } else if (!subject.vehicle && this.idle > 2.5 && sp > 1) {
      this.yaw = wrapAngle(this.yaw + wrapAngle(h - this.yaw) * Math.min(1, dt * 1.2));
    }
    // framing: the player's head and shoulders sit in the lower third, never cut by the frame (art review M0 #3)
    const baseDist = subject.vehicle ? (subject.big ? 7.4 : 4.7) + Math.min(2.2, sp * 0.06) : 4.6;
    this.dist = baseDist;
    const height = subject.vehicle ? (subject.big ? 2.0 : 2.05) : 1.7;
    this.target.set(subject.x, subject.y + height, subject.z);
    if (!this.initialized) { this.smoothTarget.copy(this.target); this.initialized = true; }
    this.smoothTarget.x = damp(this.smoothTarget.x, this.target.x, 18, dt);
    this.smoothTarget.y = damp(this.smoothTarget.y, this.target.y, 8, dt);
    this.smoothTarget.z = damp(this.smoothTarget.z, this.target.z, 18, dt);
    const back = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    // wall avoidance: pull in if a building blocks the boom
    const hit = rayWall(this.smoothTarget.x, this.smoothTarget.y, this.smoothTarget.z, back.x, back.y, back.z, this.dist + 0.3);
    const want = Math.max(1.2, Math.min(this.dist, hit - 0.35));
    this.curDist = want < this.curDist ? want : damp(this.curDist, want, 3, dt);
    cam.position.copy(this.smoothTarget).addScaledVector(back, this.curDist);
    if (cam.position.y < 0.35) cam.position.y = 0.35;
    const look = this.smoothTarget.clone().add(new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)).multiplyScalar(subject.vehicle ? 3.0 : 1.6));
    look.y += subject.vehicle ? 0.35 : 0.6;
    cam.lookAt(look);
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const a = this.shakeAmp * Math.max(0, this.shakeT / 0.4) * 0.08;
      cam.position.x += (Math.random() - 0.5) * a; cam.position.y += (Math.random() - 0.5) * a;
      if (this.shakeT <= 0) this.shakeAmp = 0;
    }
    const fov = this.comfort.fovBase + (this.comfort.speedFov && subject.vehicle ? Math.min(14, sp * 0.45) : 0);
    cam.fov = damp(cam.fov, fov, 4, dt);
    cam.updateProjectionMatrix();
  }

  setFixed(pos: THREE.Vector3, target: THREE.Vector3, fov: number): void { this.mode = 'fixed'; this.fixed.pos.copy(pos); this.fixed.target.copy(target); this.fixed.fov = fov; }
  snapBehind(heading: number): void { this.yaw = heading; this.initialized = false; this.curDist = this.dist; }
}
