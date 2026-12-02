import { build } from 'esbuild';

await build({
  entryPoints: ['src/service/main.ts'],
  outfile: 'service/main.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  legalComments: 'none',
});
