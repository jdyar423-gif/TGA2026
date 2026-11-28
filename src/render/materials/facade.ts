// TSL procedural facade material for every building surface (one material, branch on wall kind).
// Geometry attributes (see render/world/buildingMesh.ts):
//   uv     = (u meters along wall, v meters above ground)   [roofs/floors: world x,z]
//   fdata  = (style, seed01, kind, floors)
//   fcolor = tile colour (linear)
import * as THREE from 'three/webgpu';
import T from '../tsl';
import { pixelWorld } from './aa';
const { Fn, uv, attribute, uniform, vec2, vec3, float, mix, step, smoothstep, fract, floor, mod, dot, sin, max, abs, mx_noise_float, clamp, select, texture, positionWorld, If, struct } = T;

const FacadeOut = struct({ col: 'vec3', rough: 'float', metal: 'float', emis: 'vec3' });

export const WallKind = {
  front: 0, side: 1, shopfront: 2, arcadeShop: 3, arcadeCeil: 4, roof: 5, addonWall: 6, addonRoof: 7, parapet: 8,
  temple: 9, redbrick: 10, glass: 11, column: 12, arcadeFloor: 13, templeRoof: 14, ridge: 15, templeFront: 16, templeDoor: 17,
} as const;
export const StyleId: Record<string, number> = { apartment70: 0, apartment90: 1, tower: 2, shophouse: 3, redbrick: 4, temple: 5, octagon: 6, glass: 7, market: 8, shed: 9, school: 10 };

export interface FacadeUniforms {
  openA: { value: THREE.Vector4 }; openB: { value: THREE.Vector4 }; openC: { value: THREE.Vector4 }; openX: { value: number };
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
  const uOpenA = uniform(new THREE.Vector4(1, 1, 1, 1)), uOpenB = uniform(new THREE.Vector4(1, 1, 1, 1)), uOpenC = uniform(new THREE.Vector4(1, 1, 1, 1)), uOpenX = uniform(1);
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
      // floor lines: a pale concrete ledge (雨遮 / slab edge) with a dark drip shadow under it — reads at distance
      const dripShadow = step(0.06, fv).mul(step(fv, 0.1)).mul(step(groundH, V));
      const wallCol = mix(weathered, vec3(0.6, 0.6, 0.57).mul(weathered.add(0.35)), slab.mul(0.75)).mul(float(1).sub(dripShadow.mul(0.38)));
      // window anatomy: aluminium frame, sliding mullion, curtain halves, furniture silhouette (lower third)
      const wu = fu.sub(0.13).div(0.74), wv = fv.sub(0.3).div(0.56);
      const frameW = mix(float(0.05), float(0.5), smoothstep(0.04, 0.12, pix.div(bayW)));
      const fr = float(1).sub(step(frameW.mul(0.4), wu).mul(step(wu, float(1).sub(frameW.mul(0.4)))).mul(step(frameW.mul(0.6), wv)).mul(step(wv, float(1).sub(frameW.mul(0.6)))));
      const mullion = step(abs(wu.sub(0.5)), 0.018).mul(float(1).sub(smoothstep(0.03, 0.08, pix.div(bayW))));
      const curtainSide = step(0.5, cellHash2.mul(7.0).fract());
      const curtainCov = step(0.35, cellHash2).mul(select(curtainSide.greaterThan(0.5), step(wu, 0.45), step(0.55, wu)));
      const curtainCol = select(fract(cellHash.mul(5.0)).lessThan(0.33), vec3(0.85, 0.75, 0.55), select(fract(cellHash.mul(5.0)).lessThan(0.66), vec3(0.8, 0.62, 0.62), vec3(0.62, 0.72, 0.78)));
      const furniture = step(wv, 0.32).mul(step(0.3, fract(wu.mul(2.3).add(cellHash))));
      const winFrame = vec3(0.55, 0.56, 0.56);
      const winCol0 = mix(glass, glass.add(litCol.mul(0.04)), lit);
      const winCol = mix(mix(winCol0, curtainCol.mul(0.35), curtainCov), winFrame, fr.max(mullion));
      const litAmt = lit.mul(float(1).sub(fr.max(mullion))).mul(float(1).sub(furniture.mul(0.7))).mul(mix(float(1), float(0.55), curtainCov)).mul(cellHash.mul(0.4).add(0.6));
      const litTint = mix(litCol, curtainCol.mul(1.1), curtainCov.mul(0.7));
      const c1 = mix(wallCol, winCol, wm);
      const c2 = mix(c1, grilleCol, grilleAmt);
      col.assign(mix(c2, acCol, acMask));
      rough.assign(mix(float(0.75).sub(uWet.mul(0.25)), float(0.16), wm.mul(float(1).sub(grilleAmt))));
      metal.assign(mix(float(0), float(0.2), wm).add(grilleAmt.mul(0.3)));
      emis.assign(litTint.mul(litAmt).mul(wm).mul(uNight).mul(float(1).sub(grilleAmt.mul(0.7))).mul(float(1).sub(acMask)).mul(0.3));
    });

    // ---------- shopfronts (ground floor, kinds 2 = street-facing wall, 3 = inside the 騎樓 arcade)
    const isShop = isKind(2).add(isKind(3));
    If(isShop.greaterThan(0.5), () => {
      const shopW = mix(float(3.4), float(4.6), fract(seed.mul(5.31)));
      const sx = U.div(shopW);
      const shopBay = floor(sx), su = fract(sx);
      const sh = h21(vec2(shopBay.add(isKind(3).mul(17.0)), seedI.mul(0.77)));
      const sh2 = h21(vec2(shopBay.mul(1.7).add(5.0), seedI.mul(0.29)));
      const wallTints = [vec3(0.78, 0.78, 0.74), vec3(0.6, 0.72, 0.82), vec3(0.85, 0.68, 0.52), vec3(0.78, 0.6, 0.66), vec3(0.6, 0.8, 0.7), vec3(0.86, 0.78, 0.5)];
      let tint = wallTints[0];
      for (let i = 1; i < wallTints.length; i++) tint = select(sh2.greaterThan(i / wallTints.length), wallTints[i], tint);
      // business type (per building, from its sign) and opening hours (uniforms updated from the clock)
      const bizRaw = floor(fdata.w.add(0.5));
      const ximen = step(15.5, bizRaw);
      const biz = bizRaw.sub(ximen.mul(16.0));
      const isB = (k: number) => step(abs(biz.sub(k)), 0.5);
      const hourOpen = isB(0).mul(uOpenA.x).add(isB(1).mul(uOpenA.y)).add(isB(2).mul(uOpenA.z)).add(isB(3).mul(uOpenA.w))
        .add(isB(4).mul(uOpenB.x)).add(isB(5).mul(uOpenB.y)).add(isB(6).mul(uOpenB.z)).add(isB(7).mul(uOpenB.w))
        .add(isB(8).mul(uOpenC.x)).add(isB(9).mul(uOpenC.y)).add(isB(10).mul(uOpenC.z)).add(isB(11).mul(uOpenC.w));
      const openH = mix(hourOpen, uOpenX.max(isB(5)).max(isB(10).mul(hourOpen)), ximen);
      const open = openH.mul(step(sh, mix(float(0.9), float(0.97), ximen))).max(step(sh, 0.06).mul(isB(5)));
      // interior cards
      const cellAA = (w: number) => smoothstep(0.2, 0.6, pix.div(w));
      // shelves (books / generic)
      const rowV = V.sub(0.3).div(0.42);
      const rowI = floor(rowV), rowF = fract(rowV);
      const facing = floor(U.div(0.085));
      const ch = h21(vec2(facing.add(shopBay.mul(53.0)), rowI.add(seedI.mul(0.13))));
      const prodRaw = vec3(fract(ch.mul(3.1)), fract(ch.mul(7.3)), fract(ch.mul(13.7)));
      const prod = mix(vec3(0.55), prodRaw, 0.5).mul(ch.mul(0.4).add(0.75));
      const prodAA = cellAA(0.085);
      const board = step(0.78, rowF);
      const shelfBand = step(0.3, V).mul(step(V, 2.4)).mul(step(0.06, su)).mul(step(su, 0.94));
      const goods = mix(mix(prod, tint.mul(0.55), prodAA), vec3(0.32, 0.32, 0.33), board);
      // back wall in a muted shop tint (not paper white: rows of bright cards read as walls of sticky notes)
      const cardShelves = mix(tint.mul(0.5), goods, shelfBand);
      // 1 shoes: wall of shoe boxes / pairs on lit shelves
      // sneaker wall: pairs on dark wood shelves under spot lights (larger, fewer, saturated — reads as product, not confetti)
      const shoeCell = vec2(U.div(0.46), V.sub(0.4).div(0.34));
      const shoeH = h21(floor(shoeCell).add(vec2(shopBay.mul(7.0), seedI)));
      const shoe = step(0.14, fract(shoeCell.x)).mul(step(fract(shoeCell.x), 0.88)).mul(step(0.3, fract(shoeCell.y))).mul(step(fract(shoeCell.y), 0.72)).mul(step(0.4, V)).mul(step(V, 2.6));
      const shelfLine = step(0.18, fract(shoeCell.y)).mul(step(fract(shoeCell.y), 0.26)).mul(step(0.4, V)).mul(step(V, 2.6));
      const shoeCol = mix(vec3(0.85, 0.84, 0.8), vec3(fract(shoeH.mul(3.3)), fract(shoeH.mul(5.1)), fract(shoeH.mul(7.9))).mul(0.75).add(0.12), step(0.35, shoeH));
      const wood = mix(vec3(0.34, 0.26, 0.2), vec3(0.52, 0.42, 0.32), shelfLine);
      const cardShoes = mix(wood, mix(shoeCol, wood, cellAA(0.46)), shoe.mul(float(1).sub(cellAA(0.46).mul(0.6))));
      // 2 clothes: two hanging rails of garments
      const railTop = step(1.1, V).mul(step(V, 1.75)).add(step(1.95, V).mul(step(V, 2.6)));
      const garm = h21(vec2(floor(U.div(0.07)), floor(V.div(0.85)).add(shopBay)));
      const garmCol = vec3(fract(garm.mul(2.3)), fract(garm.mul(4.7)), fract(garm.mul(8.9))).mul(0.65).add(0.18);
      const cardClothes = mix(vec3(0.82, 0.8, 0.78), mix(garmCol, vec3(0.5), cellAA(0.07)), railTop);
      // 3 drinks bar: counter, machines, bright menu board
      const counter = step(V, 1.1);
      const menuB = step(1.95, V).mul(step(V, 2.65)).mul(step(0.08, su)).mul(step(su, 0.92));
      const menuLines = step(0.55, fract(V.mul(9.0))).mul(step(0.12, fract(U.mul(1.7)))).mul(float(1).sub(cellAA(0.11)).mul(0.6).add(0.4));
      const cardDrinks = mix(mix(vec3(0.95, 0.88, 0.72), select(sh2.lessThan(0.5), vec3(0.85, 0.35, 0.2), vec3(0.25, 0.5, 0.35)), counter), vec3(1.0, 0.98, 0.9).mul(menuLines.mul(0.3).add(0.75)), menuB);
      // 4 fried chicken / snack counter: steel counter, warm fryer glow, red/yellow menu
      const cardFried = mix(mix(vec3(1.0, 0.78, 0.45), vec3(0.72, 0.74, 0.76), counter), mix(vec3(0.95, 0.75, 0.15), vec3(0.85, 0.15, 0.1), step(0.5, fract(U.mul(0.6)))), menuB);
      // 5 convenience store: bright white, gondolas, cooler doors glowing blue-white on one side
      const cooler = step(0.62, su).mul(step(0.35, V)).mul(step(V, 2.4));
      const cardConv = mix(mix(vec3(1.0), goods.mul(1.15), shelfBand.mul(0.85)), vec3(0.82, 0.92, 1.0).mul(step(0.08, fract(su.mul(9.0))).mul(0.25).add(0.75)), cooler);
      // 6 fabric: bolts standing in rows
      const bolt = h21(vec2(floor(U.div(0.16)), shopBay.add(seedI)));
      const cardFabric = mix(vec3(0.7, 0.66, 0.6), mix(vec3(fract(bolt.mul(3.7)), fract(bolt.mul(6.1)), fract(bolt.mul(9.3))).mul(0.6).add(0.25), vec3(0.55), cellAA(0.16)), step(0.3, V).mul(step(V, 2.0)));
      // 7 eatery: warm, tables, menu board
      const tables = step(0.55, V).mul(step(V, 1.0)).mul(step(0.5, fract(su.mul(3.0))));
      const cardEat = mix(vec3(0.95, 0.72, 0.45), vec3(0.98, 0.9, 0.7), menuB).mul(float(1).sub(tables.mul(0.75)));
      // 8 hardware: dim cluttered greys
      const cardHard = mix(vec3(0.45, 0.45, 0.42), goods.mul(0.55), shelfBand);
      // 9 clinic / pharmacy: clean white, light-blue counter
      const cardClinic = mix(vec3(0.97, 0.99, 1.0), vec3(0.6, 0.8, 0.95), counter.mul(step(0.2, su)).mul(step(su, 0.8)));
      // 10 KTV / hotel lobby: dark gold
      const cardLobby = mix(vec3(0.5, 0.38, 0.2), vec3(0.95, 0.75, 0.4), step(2.2, V));
      // 11 claw machines: rows of glowing cabinets
      const cab = step(0.12, fract(U.div(0.9))).mul(step(fract(U.div(0.9)), 0.92)).mul(step(0.2, V)).mul(step(V, 2.3));
      const cabCol = mix(vec3(1.0, 0.45, 0.75), vec3(0.4, 0.85, 1.0), step(0.5, fract(floor(U.div(0.9)).mul(0.37))));
      const cardClaw = mix(vec3(0.3, 0.25, 0.35), cabCol, cab);
      // generic shops (no trade from the sign) get one of six trades per bay; consecutive bays always differ
      // (step 5 mod 6), so a row of small shops never shows the same card twice in a row
      const gv = floor(mod(shopBay.mul(5.0).add(floor(fract(seedI.mul(0.618)).mul(6.0))).add(0.5), 6.0));
      // one shop per bay: the building's trade (from its sign) keeps about half the bays and its neighbours are other
      // trades (art M1: one interior card ran six bays); the 全日便利, clinic, lobby and claw arcade stay whole
      const whole = isB(5).add(isB(9)).add(isB(10)).add(isB(11)).min(1);
      const bizC = biz.mul(step(fract(sh.mul(7.31)), 0.45).max(whole));
      const isC = (k: number) => step(abs(bizC.sub(k)), 0.5);
      const isG = (k: number) => isC(0).mul(step(abs(gv.sub(k)), 0.5));
      const interior0 = cardShelves.mul(isG(0)).add(cardClothes.mul(isG(1))).add(cardShoes.mul(isG(2))).add(cardDrinks.mul(isG(3)))
        .add(cardEat.mul(isG(4))).add(cardFabric.mul(isG(5)))
        .add(cardShoes.mul(isC(1))).add(cardClothes.mul(isC(2))).add(cardDrinks.mul(isC(3)))
        .add(cardFried.mul(isC(4))).add(cardConv.mul(isC(5))).add(cardFabric.mul(isC(6))).add(cardEat.mul(isC(7)))
        .add(cardHard.mul(isC(8))).add(cardClinic.mul(isC(9))).add(cardLobby.mul(isC(10))).add(cardClaw.mul(isC(11)));
      const brightBiz = float(1).add(isC(5).mul(0.6)).add(isC(9).mul(0.3)).add(isC(11).mul(0.4)).sub(isC(8).mul(0.45)).sub(isC(10).mul(0.3));
      // aluminium door frames / glass mullions break the opening into panes (typical 鋁門窗)
      const mull = step(0.965, fract(su.mul(3.0))).add(step(abs(V.sub(2.55)), 0.04)).min(1).mul(float(1).sub(prodAA.mul(0.6)));
      // fake interior depth: dark floor band, ceiling shadow, corner shading near pilasters; back walls darker than goods
      const floorBand = step(V, 0.32);
      const ceilShade = smoothstep(2.0, 2.95, V).mul(0.45);
      const cornerShade = float(1).sub(smoothstep(0.0, 0.16, su).mul(smoothstep(1.0, 0.84, su))).mul(0.5);
      const depthShade = float(1).sub(ceilShade).sub(cornerShade).max(0.25);
      const interiorD = mix(interior0.mul(depthShade).mul(0.82), vec3(0.16, 0.15, 0.14), floorBand);
      const interior = mix(interiorD, vec3(0.55, 0.57, 0.58), mull);
      // structure: pilasters between shops, lintel/sign band above the opening
      const pil = step(su, 0.05).add(step(0.95, su)).min(1);
      const lintel = step(3.0, V);
      const openArea = float(1).sub(pil).mul(float(1).sub(lintel)).mul(step(0.12, V));
      // closed shops: painted roll-up shutters
      const shutTints = [vec3(0.45, 0.47, 0.46), vec3(0.32, 0.42, 0.38), vec3(0.3, 0.38, 0.5), vec3(0.55, 0.5, 0.42), vec3(0.42, 0.42, 0.44)];
      let shutC = shutTints[0];
      for (let i = 1; i < shutTints.length; i++) shutC = select(sh2.greaterThan(i / shutTints.length), shutTints[i], shutC);
      const ribs = mix(step(0.5, fract(V.div(0.085))), float(0.5), smoothstep(0.2, 0.6, pix.div(0.085)));
      // roll-up shutter detail: deeper ribs, darker grimy bottom, a centre seam on wide bays, a padlock,
      // and the odd faded poster / 「出租」 sticker so closed rows don't read as flat pastel panels
      const sh3 = h21(vec2(shopBay.mul(3.1).add(2.0), seedI.mul(0.53)));
      const bottomDirt = smoothstep(0.7, 0.0, V).mul(0.35);
      const seam = step(abs(su.sub(0.5)), 0.006).mul(step(0.5, sh3));
      const lock = step(abs(su.sub(0.5)), 0.03).mul(step(V, 0.32)).mul(step(0.2, V));
      const px0 = sh3.mul(0.5).add(0.15), py0 = fract(sh3.mul(7.3)).mul(0.9).add(0.9);
      const poster = step(px0, su).mul(step(su, px0.add(0.18))).mul(step(py0, V)).mul(step(V, py0.add(0.55))).mul(step(0.45, fract(sh3.mul(13.7))));
      const posterCol = mix(vec3(0.85, 0.82, 0.7), vec3(0.75, 0.2, 0.15), step(0.5, fract(sh3.mul(29.0))));
      const shutterBase = shutC.mul(ribs.mul(0.3).add(0.7)).mul(float(1).sub(grime.mul(0.6))).mul(float(1).sub(bottomDirt)).mul(float(1).sub(seam.mul(0.6))).mul(float(1).sub(lock.mul(0.8)));
      const shutter = mix(shutterBase, posterCol.mul(0.8), poster.mul(0.85));
      const frameCol = fcol.mul(0.55).mul(float(1).sub(grime.mul(0.4)));
      const inside = mix(shutter, interior.mul(0.22), open);
      col.assign(mix(frameCol, inside, openArea));
      const bright = mix(float(0.12), float(0.26), uNight).mul(sh.mul(0.4).add(0.8)).mul(brightBiz);
      // pale interiors (white shelves, clinics) glow less so a row of open shops doesn't blow out at night
      const lum = dot(interior, vec3(0.3, 0.55, 0.15));
      emis.assign(interior.mul(open).mul(openArea).mul(bright).mul(float(1).sub(smoothstep(0.55, 0.95, lum).mul(0.4))));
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
    // 三川門 front: carved granite dado, red panels, painted beams (blue / green / gold bands) under the eaves
    If(isKind(16).greaterThan(0.5), () => {
      const dado = step(V, 1.25);
      const carve = step(0.86, fract(U.div(0.9))).add(step(0.86, fract(V.div(0.42)))).min(1).mul(dado).mul(float(1).sub(smoothstep(0.1, 0.4, pix.div(0.42))));
      const beams = step(3.6, V);
      const stripe = fract(V.sub(3.6).div(0.55));
      const beamCol = select(stripe.lessThan(0.33), vec3(0.12, 0.3, 0.6), select(stripe.lessThan(0.66), vec3(0.1, 0.45, 0.3), vec3(0.82, 0.62, 0.16)));
      const motif = step(0.7, fract(U.div(1.3).add(floor(V.div(0.55)).mul(0.5)))).mul(beams);
      const wallR = vec3(0.6, 0.12, 0.08);
      col.assign(mix(mix(mix(wallR, vec3(0.52, 0.5, 0.47).mul(float(1).sub(carve.mul(0.35))), dado), beamCol.mul(float(1).sub(motif.mul(0.35))), beams), vec3(0.85, 0.66, 0.2), motif.mul(0.5)));
      emis.assign(vec3(1.0, 0.5, 0.18).mul(beams).mul(uNight).mul(0.18));
      rough.assign(mix(float(0.7), float(0.5), beams));
    });
    // door leaves (UV 0..1 across the doorway): two leaves, gold stud grid, a painted 門神 on each, dark frame
    If(isKind(17).greaterThan(0.5), () => {
      const lu = fract(U.mul(2.0));                                    // 0..1 within each leaf
      const frame = max(step(U, 0.035), step(0.965, U)).max(step(0.97, V)).max(step(abs(U.sub(0.5)), 0.012));
      const figD = vec2(lu.sub(0.5).div(0.3), V.sub(0.52).div(0.36)).length();
      const fig = step(figD, 1.0);
      const head = step(vec2(lu.sub(0.5).div(0.11), V.sub(0.83).div(0.07)).length(), 1.0);
      const armour = select(U.lessThan(0.5), vec3(0.15, 0.4, 0.55), vec3(0.2, 0.45, 0.25));
      const studs = step(vec2(fract(lu.mul(5.0)).sub(0.5), fract(V.mul(9.0)).sub(0.5)).length(), 0.16).mul(float(1).sub(fig)).mul(float(1).sub(smoothstep(0.02, 0.06, pix.mul(5.0))));
      const leaf = mix(vec3(0.42, 0.07, 0.05), armour, fig);
      col.assign(mix(mix(mix(leaf, vec3(0.92, 0.72, 0.55), head), vec3(0.9, 0.7, 0.25), studs), vec3(0.08, 0.05, 0.04), frame));
      metal.assign(studs.mul(0.6)); rough.assign(mix(float(0.55), float(0.3), studs));
      emis.assign(vec3(1.0, 0.62, 0.3).mul(frame).mul(uNight).mul(0.35));
    });
    If(isKind(14).add(isKind(15)).greaterThan(0.5), () => {
      const tiles = mix(step(0.5, fract(U.div(0.25))), float(0.5), smoothstep(0.2, 0.6, pix.div(0.25)));
      const roofCol = mix(vec3(0.75, 0.42, 0.12), vec3(0.18, 0.45, 0.32), step(0.5, fract(seed.mul(5.0))));
      col.assign(roofCol.mul(tiles.mul(0.15).add(0.85)));
      // 剪黏 on the ridges: shards of green / gold / blue / red porcelain (world-space bands, they read from the street)
      const mos = fract(positionWorld.x.add(positionWorld.z).mul(0.85).add(positionWorld.y.mul(0.6)));
      const mosaic = select(mos.lessThan(0.25), vec3(0.12, 0.55, 0.35), select(mos.lessThan(0.5), vec3(0.88, 0.7, 0.18), select(mos.lessThan(0.75), vec3(0.18, 0.42, 0.78), vec3(0.78, 0.18, 0.12))));
      col.assign(mix(col, mosaic, isKind(15)));
      emis.assign(mosaic.mul(isKind(15)).mul(uNight).mul(0.12));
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
      // upper floor: round-arched windows (Japanese-era 洋樓) with a pale stone surround, timber shutters and a cross
      // mullion; a white string course at the floor line
      const wx = fract(U.div(3.2)).sub(0.5).mul(3.2);                 // metres from the window axis
      const archR = float(0.72), springY = float(6.6);
      const inWin = step(abs(wx), archR).mul(step(4.7, V)).mul(step(V, springY))
        .add(step(vec2(wx, V.sub(springY)).length(), archR).mul(step(springY, V))).min(1);
      const inFrame = step(abs(wx), archR.add(0.16)).mul(step(4.55, V)).mul(step(V, springY))
        .add(step(vec2(wx, V.sub(springY)).length(), archR.add(0.16)).mul(step(springY, V))).min(1);
      const keystone = step(abs(wx), 0.13).mul(step(abs(V.sub(springY.add(archR).add(0.08))), 0.13));
      const mull = step(abs(wx), 0.035).add(step(abs(V.sub(6.0)), 0.035)).min(1).mul(inWin);
      const shut = h21(vec2(floor(U.div(3.2)), seedI));
      const winC = mix(vec3(0.27, 0.15, 0.08).mul(step(0.5, fract(V.mul(9.0))).mul(0.15).add(0.85)), vec3(0.06, 0.05, 0.05), step(0.45, shut));
      const bandW = step(abs(V.sub(4.1)), float(0.18));
      col.assign(mix(col, vec3(0.82, 0.8, 0.74), bandW.max(inFrame.sub(inWin).max(keystone))));
      col.assign(mix(col, mix(winC, vec3(0.75, 0.7, 0.6), mull), inWin.mul(float(1).sub(keystone))));
      emis.assign(vec3(1.0, 0.72, 0.4).mul(inWin).mul(float(1).sub(mull)).mul(step(0.45, shut)).mul(uNight).mul(0.7));
      rough.assign(0.8);
    });

    // ---------- glass curtain wall
    If(isKind(11).greaterThan(0.5), () => {
      // panes on the shared window grid: mullions at bay edges and mid-bay, an opaque spandrel band at every floor slab,
      // so lit offices read one pane at a time (art M1: whole floors glowed as merged blocks)
      const aaM = smoothstep(0.08, 0.35, pix.div(bayW));
      const mullV = max(max(step(0.955, fu), step(fu, 0.045)), step(abs(fu.sub(0.5)), 0.018));
      const spandrel = step(fv, 0.22);
      const mullH = step(abs(fv.sub(0.22)), 0.02).add(step(0.975, fv)).min(1);
      const frameM = mix(max(mullV, mullH), float(0.18), aaM);
      const pane = float(1).sub(frameM).mul(float(1).sub(spandrel));
      const blind = step(0.5, fract(fv.mul(16.0))).mul(step(cellHash2, 0.45)).mul(float(1).sub(aaM));
      col.assign(mix(mix(vec3(0.08, 0.12, 0.16), vec3(0.5, 0.52, 0.55), frameM), vec3(0.14, 0.15, 0.17), spandrel));
      rough.assign(mix(float(0.06), float(0.5), max(frameM, spandrel))); metal.assign(mix(float(0.8), float(0.2), spandrel));
      emis.assign(litCol.mul(lit).mul(pane).mul(uNight).mul(0.3).mul(cellHash.mul(0.45).add(0.55)).mul(float(1).sub(blind.mul(0.55))));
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
  return { material, uniforms: { night: uNight, wet: uWet, litFrac: uLit, lightmapRect: uLm as unknown as { value: THREE.Vector4 }, openA: uOpenA, openB: uOpenB, openC: uOpenC, openX: uOpenX } };
}
