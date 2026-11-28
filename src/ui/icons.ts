// Pictograms: flat MRT-pictogram style on a 48-unit grid, single colour (currentColor). Same path data feeds the SVG
// <symbol> sprite (DOM) and Path2D (map canvases). No emoji, no icon fonts.
const SVGNS = 'http://www.w3.org/2000/svg';

interface IconDef { d: string; eo?: boolean; s?: string; sw?: number }

const DEFS = {
  scooter: { d: 'M4 33c0-7.5 5.2-12 12.6-12H25l3.2 8h3.6l2.6-15H31v-4h11v4h-2.2L37.6 33zM8 17.3a2.3 2.3 0 0 1 2.3-2.3h10.4a2.3 2.3 0 0 1 0 4.6H10.3A2.3 2.3 0 0 1 8 17.3zM6.4 37a5.6 5.6 0 1 0 11.2 0a5.6 5.6 0 1 0-11.2 0zM32 37a5.6 5.6 0 1 0 11.2 0a5.6 5.6 0 1 0-11.2 0z' },
  car: { d: 'M10 18l3.5-7.5C14.5 8.5 16 7.5 18.5 7.5h11c2.5 0 4 1 5 3L38 18h3a4 4 0 0 1 4 4v9H3v-9a4 4 0 0 1 4-4zm5-1h18l-2.6-5.4c-.4-.8-1-1.1-1.9-1.1H19.5c-.9 0-1.5.3-1.9 1.1zM7.5 36a5 5 0 1 0 10 0a5 5 0 1 0-10 0zM30.5 36a5 5 0 1 0 10 0a5 5 0 1 0-10 0z', eo: true },
  bus: { d: 'M6 5h36a3 3 0 0 1 3 3v29H3V8a3 3 0 0 1 3-3zm2 5v12h32V10zM8 41a4 4 0 1 0 8 0a4 4 0 1 0-8 0zM32 41a4 4 0 1 0 8 0a4 4 0 1 0-8 0z', eo: true },
  beacon: { d: 'M13 37V27a11 11 0 0 1 22 0v10zM9 39h30v5H9z', s: 'M24 4v7M8.5 10.5l4.6 4.6M39.5 10.5l-4.6 4.6M2.5 24H9M39 24h6.5', sw: 4.2 },
  rain: { d: 'M13 28a7.6 7.6 0 0 1-.8-15.2A11.6 11.6 0 0 1 34.6 14 7 7 0 0 1 35 28z', s: 'M16 33.5l-2.6 6.5M24.5 33.5l-2.6 6.5M33 33.5l-2.6 6.5', sw: 3.8 },
  storm: { d: 'M13 28a7.6 7.6 0 0 1-.8-15.2A11.6 11.6 0 0 1 34.6 14 7 7 0 0 1 35 28zM23 30h8l-4 6h5L20 46l3-8h-4z' },
  cloud: { d: 'M13 36a8.6 8.6 0 0 1-.9-17.2A13 13 0 0 1 37 20a8 8 0 0 1 .5 16z' },
  sun: { d: 'M24 15a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', s: 'M24 3v6M24 39v6M3 24h6M39 24h6M9.2 9.2l4.2 4.2M34.6 34.6l4.2 4.2M38.8 9.2l-4.2 4.2M13.4 34.6l-4.2 4.2', sw: 4 },
  moon: { d: 'M30 5a19 19 0 1 0 13 31.5A16 16 0 0 1 30 5z' },
  turnR: { d: 'M9 45V25.5A9.5 9.5 0 0 1 18.5 16H30V6l14 14-14 14V24H19a2 2 0 0 0-2 2v19z' },
  turnL: { d: 'M39 45V25.5A9.5 9.5 0 0 0 29.5 16H18V6L4 20l14 14V24h11a2 2 0 0 1 2 2v19z' },
  straight: { d: 'M24 3l15 15h-10v27h-10V18H9z' },
  north: { d: 'M24 2l15 40-15-9.5L9 42z' },
  check: { d: 'M5 25.5l5.6-5.6 8.4 8.4L37.4 9.9 43 15.5 19 39.5z' },
  play: { d: 'M14 8l22 16-22 16z' },
  temple: { d: 'M2 21c7 0 12-3.5 15-9h14c3 5.5 8 9 15 9v4H2zM17 6h14l2 4H15zM8 27h32v3.5H8zM10 31h5.5v10H10zM32.5 31h5.5v10h-5.5zM20 32h8v9h-8zM5 41h38v4H5z' },
  octagon: { d: 'M16.5 4h15L42 14.5V44H6V14.5zM19 44V31a5 5 0 0 1 10 0v13zM12 18h6v6h-6zm9 0h6v6h-6zm9 0h6v6h-6z', eo: true },
  timer: { d: 'M18 2h12v5h-4v3.3A17.5 17.5 0 1 1 22 10.3V7h-4zm6 12.5a13 13 0 1 0 0 26 13 13 0 0 0 0-26zM21.8 17h4.4v10.7l7.2 4.2-2.2 3.8-9.4-5.5z', eo: true },
  allday: { d: 'M24 14.5a9.5 9.5 0 1 0 0 19a9.5 9.5 0 1 0 0-19z', s: 'M24 3v7M24 38v7M3 24h7M38 24h7M9.2 9.2l5 5M33.8 33.8l5 5M38.8 9.2l-5 5M14.2 33.8l-5 5', sw: 4 },
  map: { d: 'M3 11l12-5v32L3 43zM18 6l12 5v32l-12-5zM33 11l12-5v32l-12 5z' },
  chat: { d: 'M7 6h34a4 4 0 0 1 4 4v22a4 4 0 0 1-4 4H21l-11 9v-9H7a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4z' },
  board: { d: 'M5 4h38v40H5zm7 8v5h24v-5zm0 10v5h24v-5zm0 10v5h15v-5z', eo: true },
  bowl: { d: 'M4 22h40c0 10.5-7.2 17.6-16 18.7V44h-8v-3.3C11.2 39.6 4 32.5 4 22z', s: 'M15 17c-3-3 3-6 0-10M24 17c-3-3 3-6 0-10M33 17c-3-3 3-6 0-10', sw: 3.6 },
  phone: { d: 'M14 4c2 0 3 1 4 3l3 7c1 2 0 4-1 5l-3 3c2 4 6 8 10 10l3-3c1-1 3-2 5-1l7 3c2 1 3 2 3 4v6c0 3-2 5-5 5C21 46 2 27 2 9c0-3 2-5 5-5z' },
  nav: { d: 'M44 4L4 21l17 6 6 17z' },
  guava: { d: 'M24 12c9 0 18 7 18 17s-8 15-18 15S6 39 6 29s9-17 18-17zM25 12c1-5 5-9 11-9-1 6-5 9-11 9z' },
  brick: { d: 'M4 8h18v8H4zm22 0h18v8H26zM4 20h8v8H4zm12 0h16v8H16zm20 0h8v8h-8zM4 32h18v8H4zm22 0h18v8H26z' },
  flag: { d: 'M8 4h4v40H8zM14 6h26l-5 9 5 9H14z' },
  claw: { d: 'M20 4h8v10h-8zM14 14h20v5H14zM15 19l-5 10 4 2 5-9zM33 19l5 10-4 2-5-9zM22 19h4v14h-4zM10 38h28v6H10z' },
  radio: { d: 'M8 18h32a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V22a4 4 0 0 1 4-4zm24 6a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM9 24v4h14v-4zm0 7v4h14v-4z', eo: true, s: 'M12 15L36 5', sw: 3 },
  store: { d: 'M6 6h36l4 12H2zM5 21h38v23H5zm6 6v17h10V27zm16 0v9h10v-9z', eo: true },
  police: { d: 'M24 3l17 6v13c0 11-7.5 18.5-17 23C14.5 40.5 7 33 7 22V9z' },
  pin: { d: 'M24 3a14 14 0 0 1 14 14c0 10.5-14 28-14 28S10 27.5 10 17A14 14 0 0 1 24 3zm0 8a6 6 0 1 0 0 12a6 6 0 1 0 0-12z', eo: true },
} satisfies Record<string, IconDef>;

export type IconId = keyof typeof DEFS;
const ICONS: Record<IconId, IconDef> = DEFS;

let injected = false;
/** Insert the <symbol> sprite once (idempotent). */
export function injectIconSprite(): void {
  if (injected || typeof document === 'undefined') return;
  injected = true;
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'absolute';
  for (const [id, def] of Object.entries(ICONS) as [IconId, IconDef][]) {
    const sym = document.createElementNS(SVGNS, 'symbol');
    sym.id = `tr-i-${id}`;
    sym.setAttribute('viewBox', '0 0 48 48');
    const p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', def.d);
    if (def.eo) p.setAttribute('fill-rule', 'evenodd');
    sym.append(p);
    if (def.s) {
      const s = document.createElementNS(SVGNS, 'path');
      s.setAttribute('d', def.s); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
      s.setAttribute('stroke-width', String(def.sw ?? 4)); s.setAttribute('stroke-linecap', 'round');
      sym.append(s);
    }
    svg.append(sym);
  }
  document.body.prepend(svg);
}

/** <svg class="ic"><use href="#tr-i-id"/></svg> */
export function icon(id: IconId, cls = 'ic'): SVGSVGElement {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVGNS, 'use');
  use.setAttribute('href', `#tr-i-${id}`);
  svg.append(use);
  return svg;
}

/** Swap the symbol an icon() element points at (no-op if unchanged). */
export function setIcon(svg: SVGSVGElement, id: IconId): void {
  const use = svg.firstElementChild as SVGUseElement | null;
  const href = `#tr-i-${id}`;
  if (use && use.getAttribute('href') !== href) use.setAttribute('href', href);
}

const PATHS = new Map<IconId, { fill: Path2D; stroke: Path2D | null; sw: number; eo: boolean }>();
/** Draw an icon on a canvas centred at (x, y) with size px (48-unit grid scaled). */
export function drawIcon(ctx: CanvasRenderingContext2D, id: IconId, x: number, y: number, size: number, color: string): void {
  let p = PATHS.get(id);
  if (!p) {
    const def = ICONS[id];
    p = { fill: new Path2D(def.d), stroke: def.s ? new Path2D(def.s) : null, sw: def.sw ?? 4, eo: !!def.eo };
    PATHS.set(id, p);
  }
  const k = size / 48;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(k, k);
  ctx.fillStyle = color;
  ctx.fill(p.fill, p.eo ? 'evenodd' : 'nonzero');
  if (p.stroke) { ctx.strokeStyle = color; ctx.lineWidth = p.sw; ctx.lineCap = 'round'; ctx.stroke(p.stroke); }
  ctx.restore();
}
