declare module 'shapefile' {
  export interface Source { read(): Promise<{ done: boolean; value: { type: string; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } | null } }> }
  export function open(shp: string | ArrayBuffer, dbf?: string | ArrayBuffer, options?: { encoding?: string }): Promise<Source>;
}
declare module 'subset-font' {
  export default function subsetFont(buf: Buffer, text: string, options?: { targetFormat?: 'woff2' | 'woff' | 'truetype' | 'sfnt'; variationAxes?: Record<string, number | { min: number; max: number; default?: number }>; preserveNameIds?: number[] }): Promise<Buffer>;
}
