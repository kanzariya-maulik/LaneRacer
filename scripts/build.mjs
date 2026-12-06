// The browser bundle: public/js/game3d.js and everything it imports (Babylon, Havok's loader, the shared sim) into
// public/dist/game3d.js, as Babylon recommends for @babylonjs/core. The workers and the audio worklet stay unbundled
// modules under public/js (they import no Babylon), loaded by URL from the page.
// node scripts/build.mjs [--watch]
import { build, context } from 'esbuild';

const options = {
    entryPoints: ['public/js/game3d.js'],
    outfile: 'public/dist/game3d.js',
    bundle: true,
    format: 'esm',
    splitting: false,
    sourcemap: true,
    minify: !process.env.NOMIN,
    target: 'es2022',
    external: ['node:*'], // sim/hk.js reads Havok's WASM with node:fs only under Node; the browser fetches it
    logLevel: 'info',
};

if (process.argv.includes('--watch')) await (await context(options)).watch();
else await build(options);
