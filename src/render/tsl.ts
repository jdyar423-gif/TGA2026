// Loosely-typed TSL re-export for shader modules (ADR-013): @types/three TSL generics are too strict for
// procedural shader code. Only shader-building modules import from here; everything else stays strictly typed.
import * as TSL from 'three/tsl';
const T: any = TSL;
export default T;
