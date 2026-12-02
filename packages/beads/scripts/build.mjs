import { build } from 'esbuild';

await Promise.all([
  build({
    entryPoints: ['src/panel/main.ts'],
    outfile: 'panel/main.js',
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
  }),
  build({
    entryPoints: ['src/service/main.ts'],
    outfile: 'service/main.js',
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    legalComments: 'none',
  }),
]);
