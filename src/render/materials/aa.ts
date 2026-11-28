// Branch-safe anti-aliasing helpers. Derivatives (fwidth/dFdx) and mip-mapped texture fetches inside TSL If()
// blocks are undefined behaviour (per-pixel garbage on SwiftShader and some GPUs). We estimate the pixel
// footprint from view distance instead: pixelWorld ≈ distance * uPixK (uPixK = 2*tan(fov/2)/viewportHeight).
import T from '../tsl';
import type * as THREE from 'three/webgpu';
const { uniform, length, cameraPosition, positionWorld } = T;

export const uPixK = uniform(0.0011);
/** World-space size of one pixel at the current fragment. */
export const pixelWorld = () => length(cameraPosition.sub(positionWorld)).mul(uPixK).max(1e-4);

export function updatePixK(cam: THREE.PerspectiveCamera, viewportHeight: number): void {
  uPixK.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(1, viewportHeight);
}
