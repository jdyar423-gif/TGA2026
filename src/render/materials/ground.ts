// TSL ground material: asphalt (patched, cracked, wet puddles), markings, sidewalks, paving, curbs.
import * as THREE from 'three/webgpu';
import T from '../tsl';
import { pixelWorld } from './aa';
const { Fn, attribute, uniform, vec2, vec3, float, mix, step, smoothstep, fract, floor, max, abs, mx_noise_float, mx_worley_noise_float, clamp, texture, positionWorld, If, struct } = T;
import { GroundMat } from '../../sim/world/types';

const GOut = struct({ col: 'vec3', rough: 'float', emis: 'vec3', metal: 'float' });
const h21 = (p: any) => { const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar(); p3.addAssign(p3.dot(p3.yzx.add(33.33))); return fract(p3.x.add(p3.y).mul(p3.z)); };

export interface GroundUniforms { night: { value: number }; wet: { value: number }; lightmapRect: { value: THREE.Vector4 } }

export function createGroundMaterial(lightmap: THREE.Texture): { material: THREE.MeshStandardNodeMaterial; uniforms: GroundUniforms } {
  const uNight = uniform(1), uWet = uniform(0.8);
  const uLm = uniform(new THREE.Vector4(-900, -900, 1800, 1800));
  const gm = attribute('gmat', 'float');
  const W = vec2(positionWorld.x, positionWorld.z);
  const is = (k: number) => step(abs(gm.sub(k)), float(0.5));

  const graph = Fn(() => {
    const col = vec3(0.1).toVar(), rough = float(0.8).toVar(), emis = vec3(0).toVar(), metal = float(0).toVar();
    const pix = pixelWorld().toVar();
    // asphalt base: aggregate speckle, patches, cracks, tyre polish
    const n1 = mx_noise_float(W.mul(0.08)).mul(0.5).add(0.5);
    const n2 = mx_noise_float(W.mul(0.9)).mul(0.5).add(0.5);
    const speck = h21(floor(W.mul(22.0))).mul(0.06).mul(float(1).sub(smoothstep(0.02, 0.06, pix)));
    const patch = smoothstep(0.58, 0.6, mx_noise_float(W.mul(0.035).add(vec2(13.1, 7.7))).mul(0.5).add(0.5));
    const patch2 = step(0.8, h21(floor(W.div(vec2(3.0, 5.0))))).mul(step(0.7, mx_noise_float(W.mul(0.05)).mul(0.5).add(0.5)));
    const crack = float(1).sub(smoothstep(0.0, 0.035, mx_worley_noise_float(W.mul(0.35)).sub(mx_worley_noise_float(W.mul(0.35).add(0.002))).abs())).mul(0.0);
    const asphalt = vec3(0.078, 0.08, 0.088).mul(n1.mul(0.35).add(0.8)).add(speck)
      .mul(mix(float(1), float(1.55), patch)).mul(mix(float(1), float(0.8), patch2)).mul(float(1).sub(crack.mul(0.3)));
    // puddles where noise is low; wetness darkens and smooths
    const pud = smoothstep(0.52, 0.62, mx_noise_float(W.mul(0.09).add(vec2(3.3, 9.1))).mul(0.5).add(0.5)).mul(smoothstep(0.3, 0.8, uWet));
    const wetDark = mix(float(1), float(0.42), uWet);
    col.assign(asphalt.mul(wetDark).mul(mix(float(1), float(0.45), pud)));
    // manholes / utility covers: one per 22 m cell at a hashed spot, cast-iron disc with rim
    const mcell = floor(W.div(22.0));
    const mh = h21(mcell.add(vec2(17.0, 3.0)));
    const mcen = mcell.add(vec2(fract(mh.mul(7.1)).mul(0.6).add(0.2), fract(mh.mul(13.3)).mul(0.6).add(0.2))).mul(22.0);
    const md = W.sub(mcen).length();
    const isAsph = step(gm, 0.5);
    const man = float(1).sub(step(0.36, md)).mul(step(0.35, mh)).mul(isAsph);
    const rim = step(0.3, md).mul(float(1).sub(step(0.36, md))).mul(man);
    const grid = step(0.5, fract(W.x.mul(9.0))).mul(0.12).add(0.88);
    col.assign(mix(col, vec3(0.06, 0.06, 0.06).mul(grid).add(rim.mul(0.08)), man));
    rough.assign(mix(rough, float(0.35), man));
    // wet asphalt goes glossy (Taipei after rain: every street a mirror), puddles near-perfect mirrors
    rough.assign(mix(mix(float(0.88), float(0.16), uWet), float(0.02), pud).add(n2.mul(0.06)));

    // alleys: concrete, older
    If(is(GroundMat.alley).greaterThan(0.5), () => {
      col.assign(vec3(0.2, 0.2, 0.19).mul(n1.mul(0.4).add(0.75)).mul(wetDark).mul(mix(float(1), float(0.5), pud)));
    });
    // sidewalks: interlocking pavers
    If(is(GroundMat.sidewalk).greaterThan(0.5), () => {
      const t = W.div(vec2(0.2, 0.1));
      const row = floor(t.y);
      const tt = vec2(t.x.add(fract(row.mul(0.5))), t.y);
      const fw = pix.div(0.2);
      const gr = max(step(0.9, fract(tt.x)), step(0.86, fract(tt.y))).mul(float(1).sub(smoothstep(0.2, 0.7, fw)));
      const pick = h21(floor(tt));
      const base = mix(vec3(0.3, 0.29, 0.28), vec3(0.34, 0.23, 0.2), step(0.62, pick));
      col.assign(base.mul(gr.mul(-0.3).add(1)).mul(n1.mul(0.3).add(0.8)).mul(mix(float(1), float(0.62), uWet)));
      rough.assign(mix(float(0.85), float(0.35), uWet));
    });
    // ped-street paving (西門町徒步區): large grey/rose tiles
    If(is(GroundMat.brickPaving).greaterThan(0.5), () => {
      const t = W.div(0.5);
      const gr = max(step(0.94, fract(t.x)), step(0.94, fract(t.y))).mul(float(1).sub(smoothstep(0.2, 0.7, pix.div(0.5))));
      const pick = h21(floor(t.div(2.0)));
      const base = mix(vec3(0.2, 0.19, 0.2), vec3(0.25, 0.18, 0.18), step(0.55, pick));
      col.assign(base.mul(gr.mul(-0.35).add(1)).mul(n1.mul(0.25).add(0.85)).mul(mix(float(1), float(0.6), uWet)).mul(mix(float(1), float(0.6), pud)));
      rough.assign(mix(mix(float(0.8), float(0.25), uWet), float(0.05), pud));
    });
    If(is(GroundMat.curb).greaterThan(0.5), () => { col.assign(vec3(0.5, 0.5, 0.48).mul(wetDark)); rough.assign(0.7); });
    // paint: worn white / yellow / red; slight retroreflective glow at night
    const wear = smoothstep(0.25, 0.75, mx_noise_float(W.mul(1.7)).mul(0.5).add(0.5)).mul(0.55).add(0.45);
    const isWhite = max(max(is(GroundMat.markWhite), is(GroundMat.markWhiteDash)), max(max(is(GroundMat.zebra), is(GroundMat.boxScooter)), is(GroundMat.boxTwoStage)));
    If(isWhite.greaterThan(0.5), () => {
      col.assign(mix(col, vec3(0.78, 0.78, 0.74).mul(wetDark.mul(0.5).add(0.5)), wear));
      rough.assign(mix(float(0.6), float(0.25), uWet));
      emis.assign(vec3(0.02).mul(uNight).mul(wear));
    });
    If(is(GroundMat.markYellow).greaterThan(0.5), () => { col.assign(mix(col, vec3(0.8, 0.58, 0.08).mul(wetDark.mul(0.5).add(0.5)), wear)); rough.assign(0.5); });
    If(is(GroundMat.markRed).greaterThan(0.5), () => { col.assign(mix(col, vec3(0.62, 0.08, 0.06), wear)); rough.assign(0.5); });

    // baked light pools (lamps, shop spill, neon) — lit surface + wet specular boost
    const lmUV = vec2(positionWorld.x.sub(uLm.x).div(uLm.z), positionWorld.z.sub(uLm.y).div(uLm.w));
    // soft-compress stacked light pools (night-market stalls, crowded neon) so the ground never blows out to white
    const lmRaw = texture(lightmap, lmUV).rgb;
    const lm = lmRaw.div(lmRaw.mul(0.9).add(1.0));
    emis.addAssign(lm.mul(col.mul(0.9).add(vec3(0.004).add(float(0.04).mul(uWet).mul(pud.mul(1.5).add(0.5))))).mul(uNight));
    return GOut(col, rough, emis, metal);
  });
  const out = graph();
  const material = new THREE.MeshStandardNodeMaterial();
  material.colorNode = out.get('col');
  material.roughnessNode = clamp(out.get('rough'), 0.03, 1);
  material.emissiveNode = out.get('emis');
  material.metalnessNode = out.get('metal');
  return { material, uniforms: { night: uNight, wet: uWet, lightmapRect: uLm as unknown as { value: THREE.Vector4 } } };
}
