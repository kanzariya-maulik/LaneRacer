// Loaded before every test file (npm test: node --import): Havok's WASM, which every physics world needs
import { initHavok } from '../public/js/sim/hk.js';
await initHavok();
