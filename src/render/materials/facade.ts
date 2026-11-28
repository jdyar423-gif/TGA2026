// TSL procedural facade material for every building surface (one material, branch on wall kind).
// Geometry attributes (see render/world/buildingMesh.ts):
//   uv     = (u meters along wall, v meters above ground)   [roofs/floors: world x,z]
//   fdata  = (style, seed01, kind, floors)
//   fcolor = tile colour (linear)
import * as THREE from 'three/webgpu';
import T from '../tsl';
import { pixelWorld } from './aa';
const { Fn, uv, attribute, uniform, vec2, vec3, float, mix, step, smoothstep, fract, floor, sin, max, abs, mx_noise_float, clamp, select, texture, positionWorld, If, struct } = T;

const FacadeOut = struct({ col: 'vec3', rough: 'float', metal: 'float', emis: 'vec3' });

export const WallKind = {
  front: 0, side: 1, shopfront: 2, arcadeShop: 3, arcadeCeil: 4, roof: 5, addonWall: 6, addonRoof: 7, parapet: 8,
  temple: 9, redbrick: 10, glass: 11, column: 12, arcadeFloor: 13, templeRoof: 14, ridge: 15,
} as const;
export const StyleId: Record<string, number> = { apartment70: 0, apartment90: 1, tower: 2, shophouse: 3, redbrick: 4, temple: 5, octagon: 6, glass: 7, market: 8, shed: 9, school: 10 };

export interface FacadeUniforms {
  night: { value: number };
  wet: { value: number };
  litFrac: { value: number };
  lightmapRect: { value: THREE.Vector4 };
}

// Sine-free hash (Hoskins). Inputs must be exact per cell (floor()ed / quantised) — interpolated attributes jitter ~1e-7
// and a sin-based hash amplifies that into per-pixel noise (see CLAUDE.md pitfalls).
const h21 = (p: any) => { const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar(); p3.addAssign(p3.dot(p3.yzx.add(33.33))); return fract(p3.x.add(p3.y).mul(p3.z)); };

export function createFacadeMaterial(lightmap: THREE.Texture): { material: THREE.MeshStandardNodeMaterial; uniforms: FacadeUniforms } {
  const uNight = uniform(1);
  const uWet = uniform(0.8);
  const uLit = uniform(0.5);
  const uLm = uniform(new THREE.Vector4(-900, -900, 1800, 1800)); // minX, minZ, sizeX, sizeZ
  const uShopOpen = uniform(0.78);
  const uDbg = uniform(Number(new URLSearchParams(location.search).get('fdbg') ?? 0));

  const fdata = attribute('fdata', 'vec4');
  const fcol = attribute('fcolor', 'vec3');
  const style = fdata.x, seed = fdata.y, kind = fdata.z;
  const seedI = floor(seed.mul(997.0).add(0.5));
  const U = uv().x, V = uv().y;

  const isKind = (k: number) => step(abs(kind.sub(k)), float(0.5));

  const graph = Fn(() => {
    const col = vec3(0.5).toVar();
    const rough = float(0.85).toVar();
    const metal = float(0).toVar();
    const emis = vec3(0).toVar();

    // ---------- shared facade grid
    const groundH = float(3.8), floorH = float(3.1);
    const fy = V.sub(groundH).div(floorH);
    const floorIdx = floor(fy), fv = fract(fy);
    const bayW = mix(float(2.3), float(3.4), fract(seed.mul(7.13)));
    const bx = U.div(bayW);
    const bayIdx = floor(bx), fu = fract(bx);
    const cellHash = h21(vec2(bayIdx.add(seedI.mul(0.731)), floorIdx.add(seedI.mul(1.37))));
    const cellHash2 = h21(vec2(floorIdx.mul(3.1).add(seedI.mul(0.41)), bayIdx.mul(1.7).add(seedI)));
    const big = mx_noise_float(vec2(U.mul(0.35), V.mul(0.25)).add(seed.mul(50.0)));
    const streaks = mx_noise_float(vec2(U.mul(2.2), V.mul(0.09)).add(seed.mul(20.0))).mul(0.5).add(0.5);

    // tile pattern (anti-aliased fade with distance)
    const tileW = select(style.lessThan(0.5), float(0.095), float(0.3));
    const tileH = select(style.lessThan(0.5), float(0.095), float(0.15));
    const tuv = vec2(U.div(tileW), V.div(tileH));
    const pix = pixelWorld().toVar();
    const fw = pix.div(tileW).add(pix.div(tileH));
    const grout = max(step(0.88, fract(tuv.x)), step(0.86, fract(tuv.y))).mul(float(1).sub(smoothstep(0.15, 0.6, fw)));
    const tileJit = h21(floor(tuv)).sub(0.5).mul(0.07).mul(float(1).sub(smoothstep(0.3, 0.8, fw)));
    const wallBase = fcol.mul(big.mul(0.12).add(0.95)).mul(tileJit.add(1)).mul(grout.mul(-0.22).add(1));
    // weathering: dark streaks under windows, grime near street
    const grime = smoothstep(2.5, 0.0, V).mul(0.25).add(float(1).sub(streaks).mul(0.28));
    const weathered = wallBase.mul(float(1).sub(grime));
    // floor slab bands
    const slab = step(fv, 0.06).mul(step(groundH, V));

    // windows
    const inWinX = step(0.13, fu).mul(step(fu, 0.87));
    const inWinY = step(0.3, fv).mul(step(fv, 0.86));
    const upper = step(groundH, V);
    const winMask = inWinX.mul(inWinY).mul(upper);
    const lit = step(cellHash, uLit);
    const warm = step(0.55, cellHash2);
    const litCol = mix(vec3(0.75, 0.92, 1.0), vec3(1.0, 0.72, 0.42), warm);
    const curtain = step(0.6, cellHash2).mul(smoothstep(0.4, 0.42, fract(fu.mul(1.0).add(cellHash))).mul(0.6));
    const glass = vec3(0.05, 0.06, 0.07);
    // iron grilles (鐵窗) on old apartments — anti-aliased: fade bars to average coverage when sub-pixel
    const hasGrille = step(style, 1.5).mul(step(cellHash2, select(style.lessThan(0.5), float(0.82), float(0.45))));
    const gu = U.div(0.11), gv = fv.mul(6.0);
    const aaG = smoothstep(0.18, 0.55, pix.div(0.11).add(pix.mul(6.0).div(floorH)));
    const barsSharp = max(step(0.8, fract(gu)), step(0.88, fract(gv)));
    const bars = mix(barsSharp, float(0.3), aaG);
    const gRegion = hasGrille.mul(step(0.08, fu)).mul(step(fu, 0.92)).mul(step(0.22, fv)).mul(step(fv, 0.92)).mul(upper);
    const grilleAmt = bars.mul(gRegion).mul(isKind(0));
    const grilleCol = mix(vec3(0.16, 0.14, 0.12), vec3(0.32, 0.18, 0.1), cellHash);
    // AC units below some windows (louvres AA-faded)
    const acMask = step(cellHash2, 0.38).mul(step(0.56, fu)).mul(step(fu, 0.9)).mul(step(0.05, fv)).mul(step(fv, 0.27)).mul(upper).mul(isKind(0));
    const louv = mix(step(0.5, fract(V.mul(28.0))), float(0.5), smoothstep(0.2, 0.6, pix.mul(28.0)));
    const acCol = vec3(0.72, 0.72, 0.68).mul(louv.mul(0.12).add(0.88));

    // ---------- kind: front / side / parapet (tiled walls) — continuous blends, no hard branches
    const isWall = isKind(0).add(isKind(1)).add(isKind(8)).add(isKind(12));
    const sideWin = step(0.72, cellHash).mul(isKind(1)); // sparse windows on side walls
    const wm = winMask.mul(isKind(0).add(sideWin));
    If(isWall.greaterThan(0.5), () => {
      const wallCol = weathered.mul(slab.mul(0.12).add(1));
      const winCol = mix(glass, glass.add(litCol.mul(0.06)), lit).mul(float(1).sub(curtain.mul(0.3)));
      const c1 = mix(wallCol, winCol, wm);
      const c2 = mix(c1, grilleCol, grilleAmt);
      col.assign(mix(c2, acCol, acMask));
      rough.assign(mix(float(0.75).sub(uWet.mul(0.25)), float(0.16), wm.mul(float(1).sub(grilleAmt))));
      metal.assign(mix(float(0), float(0.2), wm).add(grilleAmt.mul(0.3)));
      emis.assign(litCol.mul(lit).mul(wm).mul(uNight).mul(float(1.0).sub(curtain.mul(0.5))).mul(float(1).sub(grilleAmt.mul(0.7))).mul(float(1).sub(acMask)).mul(0.42));
    });

    // ---------- shopfronts (ground floor, kinds 2 = street-facing wall, 3 = inside the 騎樓 arcade)
    const isShop = isKind(2).add(isKind(3));
    If(isShop.greaterThan(0.5), () => {
      const shopW = mix(float(3.4), float(4.6), fract(seed.mul(5.31)));
      const sx = U.div(shopW);
      const shopBay = floor(sx), su = fract(sx);
      const sh = h21(vec2(shopBay.add(isKind(3).mul(17.0)), seedI.mul(0.77)));
      const sh2 = h21(vec2(shopBay.mul(1.7).add(5.0), seedI.mul(0.29)));
      const open = step(sh, mix(float(0.35), uShopOpen, uNight));
      // interior: back wall tint + product shelves (random coloured cells, AA-averaged at distance)
      const wallTints = [vec3(0.78, 0.78, 0.74), vec3(0.6, 0.72, 0.82), vec3(0.85, 0.68, 0.52), vec3(0.78, 0.6, 0.66), vec3(0.6, 0.8, 0.7), vec3(0.86, 0.78, 0.5)];
      let tint = wallTints[0];
      for (let i = 1; i < wallTints.length; i++) tint = select(sh2.greaterThan(i / wallTints.length), wallTints[i], tint);
      // shelves: horizontal boards every 0.42 m with narrow product facings (vertical stripes), AA-faded at distance
      const rowV = V.sub(0.3).div(0.42);
      const rowI = floor(rowV), rowF = fract(rowV);
      const facing = floor(U.div(0.085));
      const ch = h21(vec2(facing.add(shopBay.mul(53.0)), rowI.add(seedI.mul(0.13))));
      const prodRaw = vec3(fract(ch.mul(3.1)), fract(ch.mul(7.3)), fract(ch.mul(13.7)));
      const prod = mix(vec3(0.55), prodRaw, 0.5).mul(ch.mul(0.4).add(0.75));
      const prodAA = smoothstep(0.2, 0.6, pix.div(0.085));
      const board = step(0.78, rowF);
      const shelfBand = step(0.3, V).mul(step(V, 2.4)).mul(step(0.06, su)).mul(step(su, 0.94));
      const goods = mix(mix(prod, tint.mul(0.55), prodAA), vec3(0.32, 0.32, 0.33), board);
      // restaurants / eateries: warm interior, menu board band, dark table silhouettes
      const eatery = step(0.62, sh2);
      const menu = step(2.0, V).mul(step(V, 2.6)).mul(step(0.15, su)).mul(step(su, 0.85));
      const tables = step(0.55, V).mul(step(V, 1.0)).mul(step(0.5, fract(su.mul(3.0))));
      const warmIn = mix(vec3(0.95, 0.72, 0.45), vec3(0.98, 0.9, 0.7), menu).mul(float(1).sub(tables.mul(0.75)));
      // aluminium door frames / glass mullions break the opening into panes (typical 鋁門窗)
      const mull = step(0.965, fract(su.mul(3.0))).add(step(abs(V.sub(2.55)), 0.04)).min(1).mul(float(1).sub(prodAA.mul(0.6)));
      const shopIn = mix(tint, goods, shelfBand);
      const interior = mix(mix(shopIn, warmIn, eatery), vec3(0.55, 0.57, 0.58), mull);
      // structure: pilasters between shops, lintel/sign band above the opening
      const pil = step(su, 0.05).add(step(0.95, su)).min(1);
      const lintel = step(3.0, V);
      const openArea = float(1).sub(pil).mul(float(1).sub(lintel)).mul(step(0.12, V));
      // closed shops: painted roll-up shutters
      const shutTints = [vec3(0.45, 0.47, 0.46), vec3(0.32, 0.42, 0.38), vec3(0.3, 0.38, 0.5), vec3(0.55, 0.5, 0.42), vec3(0.42, 0.42, 0.44)];
      let shutC = shutTints[0];
      for (let i = 1; i < shutTints.length; i++) shutC = select(sh2.greaterThan(i / shutTints.length), shutTints[i], shutC);
      const ribs = mix(step(0.5, fract(V.div(0.085))), float(0.5), smoothstep(0.2, 0.6, pix.div(0.085)));
      const shutter = shutC.mul(ribs.mul(0.14).add(0.86)).mul(float(1).sub(grime.mul(0.6)));
      const frameCol = fcol.mul(0.55).mul(float(1).sub(grime.mul(0.4)));
      const inside = mix(shutter, interior.mul(0.22), open);
      col.assign(mix(frameCol, inside, openArea));
      const bright = mix(float(0.12), float(0.36), uNight).mul(sh.mul(0.5).add(0.75));
      emis.assign(interior.mul(open).mul(openArea).mul(bright));
      rough.assign(mix(float(0.6), float(0.35), open));
      metal.assign(float(0.3).mul(float(1).sub(open)).mul(openArea));
    });

    // ---------- arcade ceiling with fluorescent tubes
    If(isKind(4).greaterThan(0.5), () => {
      const tube = step(0.93, fract(U.div(2.4))).mul(step(0.3, fract(V.div(3.0))));
      col.assign(vec3(0.32, 0.31, 0.29).mul(mx_noise_float(vec2(U, V).mul(0.8)).mul(0.1).add(0.9)));
      emis.assign(vec3(0.85, 0.95, 1.0).mul(tube).mul(mix(float(0.1), float(1.1), uNight)));
      rough.assign(0.9);
    });

    // ---------- roofs: green/grey waterproof coating, stains
    If(isKind(5).greaterThan(0.5), () => {
      const n = mx_noise_float(vec2(U, V).mul(0.3).add(seed.mul(9.0))).mul(0.5).add(0.5);
      const coat = mix(vec3(0.32, 0.36, 0.33), vec3(0.42, 0.44, 0.43), step(0.5, fract(seed.mul(3.7))));
      col.assign(coat.mul(n.mul(0.35).add(0.75)));
      rough.assign(float(0.8).sub(uWet.mul(0.5)));
    });

    // ---------- rooftop addon (鐵皮加蓋): corrugated sheet
    If(isKind(6).add(isKind(7)).greaterThan(0.5), () => {
      const corr = sin(U.mul(31.4)).mul(0.5).add(0.5);
      const pick = fract(seed.mul(11.3));
      const sheet = select(pick.lessThan(0.4), vec3(0.24, 0.4, 0.58), select(pick.lessThan(0.65), vec3(0.78, 0.78, 0.74), select(pick.lessThan(0.85), vec3(0.45, 0.25, 0.16), vec3(0.62, 0.62, 0.6))));
      const rust = smoothstep(0.55, 0.9, mx_noise_float(vec2(U.mul(0.8), V.mul(0.8)).add(seed.mul(5.0))).mul(0.5).add(0.5));
      col.assign(mix(sheet, vec3(0.38, 0.2, 0.1), rust.mul(0.6)).mul(corr.mul(0.25).add(0.8)));
      metal.assign(0.5); rough.assign(float(0.5).sub(uWet.mul(0.25)));
      // small lit window in some addons at night
      const w = step(0.35, fract(U.div(5.0))).mul(step(fract(U.div(5.0)), 0.55)).mul(step(1.0, V.sub(floor(V.div(100.0)).mul(100.0)))).mul(isKind(6));
      emis.assign(vec3(0.9, 0.95, 1.0).mul(w).mul(step(fract(seed.mul(17.0)), 0.5)).mul(uNight).mul(0.0));
    });

    // ---------- temples: red walls, stone base, coloured band
    If(isKind(9).greaterThan(0.5), () => {
      const band = step(V, 1.1);
      col.assign(mix(vec3(0.55, 0.12, 0.08), vec3(0.45, 0.43, 0.4), band));
      const deco = step(0.85, fract(V.div(4.0))).mul(step(1.5, V));
      col.assign(mix(col, vec3(0.75, 0.55, 0.15), deco));
      emis.assign(vec3(1.0, 0.35, 0.12).mul(deco).mul(uNight).mul(0.6));
      rough.assign(0.7);
    });
    If(isKind(14).add(isKind(15)).greaterThan(0.5), () => {
      const tiles = mix(step(0.5, fract(U.div(0.25))), float(0.5), smoothstep(0.2, 0.6, pix.div(0.25)));
      const roofCol = mix(vec3(0.75, 0.42, 0.12), vec3(0.18, 0.45, 0.32), step(0.5, fract(seed.mul(5.0))));
      col.assign(roofCol.mul(tiles.mul(0.15).add(0.85)));
      col.assign(mix(col, vec3(0.85, 0.65, 0.2), isKind(15)));
      emis.assign(vec3(1.0, 0.5, 0.2).mul(isKind(15)).mul(uNight).mul(0.5));
      rough.assign(0.35); metal.assign(0.2);
    });

    // ---------- red brick (heritage, Octagon)
    If(isKind(10).greaterThan(0.5), () => {
      const row = floor(V.div(0.075));
      const bu = U.div(0.23).add(fract(row.mul(0.5)));
      const bgrout = max(step(0.9, fract(bu)), step(0.82, fract(V.div(0.075)))).mul(float(1).sub(smoothstep(0.2, 0.7, pix.div(0.23))));
      const bj = h21(vec2(floor(bu), row)).mul(0.18);
      const brick = vec3(0.55, 0.22, 0.14).mul(bj.add(0.9));
      col.assign(mix(brick, vec3(0.6, 0.58, 0.54), bgrout.mul(0.7)));
      // arched windows on upper level, white band
      const arch = step(0.25, fract(U.div(3.2))).mul(step(fract(U.div(3.2)), 0.75)).mul(step(4.6, V)).mul(step(V, 7.6));
      const bandW = step(abs(V.sub(4.1)), float(0.18));
      col.assign(mix(col, vec3(0.82, 0.8, 0.74), bandW));
      col.assign(mix(col, vec3(0.06, 0.05, 0.05), arch));
      emis.assign(vec3(1.0, 0.75, 0.45).mul(arch).mul(uNight).mul(0.9));
      rough.assign(0.8);
    });

    // ---------- glass curtain wall
    If(isKind(11).greaterThan(0.5), () => {
      const mull = max(step(0.95, fract(U.div(1.5))), step(0.96, fract(V.div(3.6))));
      col.assign(mix(vec3(0.08, 0.12, 0.16), vec3(0.5, 0.52, 0.55), mull));
      rough.assign(mix(float(0.06), float(0.5), mull)); metal.assign(0.8);
      emis.assign(litCol.mul(lit).mul(uNight).mul(0.3).mul(float(1).sub(mull)));
    });

    // ---------- arcade floor: ceramic tiles, lit by the lightmap
    If(isKind(13).greaterThan(0.5), () => {
      const t = vec2(U.div(0.3), V.div(0.3));
      const g = max(step(0.93, fract(t.x)), step(0.93, fract(t.y)));
      const tc = select(fract(seed.mul(9.1)).lessThan(0.33), vec3(0.62, 0.55, 0.45), select(fract(seed.mul(9.1)).lessThan(0.66), vec3(0.55, 0.32, 0.25), vec3(0.5, 0.5, 0.48)));
      col.assign(tc.mul(g.mul(-0.3).add(1)).mul(mx_noise_float(t.mul(0.2)).mul(0.15).add(0.9)));
      rough.assign(float(0.35).sub(uWet.mul(0.15)));
    });

    // ground-level lightmap bounce (shop spill, lamps) for surfaces near street level
    const lmUV = vec2(positionWorld.x.sub(uLm.x).div(uLm.z), positionWorld.z.sub(uLm.y).div(uLm.w));
    const lm = texture(lightmap, lmUV).rgb;
    const nearGround = smoothstep(5.0, 0.3, positionWorld.y);
    emis.addAssign(lm.mul(col).mul(nearGround).mul(uNight).mul(0.55));
    // debug views (?fdbg=N): 1 albedo, 2 emissive, 3 uv, 4 kind
    const dbg = uDbg;
    const dAlb = step(abs(dbg.sub(1)), 0.5), dEm = step(abs(dbg.sub(2)), 0.5), dUv = step(abs(dbg.sub(3)), 0.5), dK = step(abs(dbg.sub(4)), 0.5);
    const anyDbg = step(0.5, dbg);
    const dbgCol = col.mul(dAlb).add(emis.mul(dEm)).add(vec3(fract(U), fract(V), 0).mul(dUv)).add(vec3(fract(kind.mul(0.37)), fract(kind.mul(0.71)), fract(seed.mul(9.0))).mul(dK));
    return FacadeOut(mix(col, vec3(0), anyDbg), rough, metal, mix(emis, dbgCol, anyDbg));
  });

  const out = graph();
  const material = new THREE.MeshStandardNodeMaterial();
  material.colorNode = out.get('col');
  material.roughnessNode = clamp(out.get('rough'), 0.03, 1);
  material.metalnessNode = out.get('metal');
  material.emissiveNode = out.get('emis');
  material.side = THREE.FrontSide;
  return { material, uniforms: { night: uNight, wet: uWet, litFrac: uLit, lightmapRect: uLm as unknown as { value: THREE.Vector4 } } };
}
