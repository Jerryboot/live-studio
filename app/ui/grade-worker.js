// Calculates the ready-made LUTs in the background, so picking one never interrupts the show.
import { LUTS, build } from './grade.js';
for (const name in LUTS) { const T = build(name); postMessage({ name, T }, [T.data.buffer]); }
close();
