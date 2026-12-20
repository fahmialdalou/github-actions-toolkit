import { build } from 'esbuild';

// GitHub runs actions straight from the repository without installing dependencies, so the action is one bundled file.
await build({
  entryPoints: ['src/action.ts'],
  outfile: 'dist/action.js',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  minify: true,
  legalComments: 'external',
  // The bundled yaml package is CommonJS and calls require for Node built-ins.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
