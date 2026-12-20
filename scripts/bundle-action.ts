import { writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { thirdPartyNotices } from './third-party-notices.js';

// GitHub runs actions straight from the repository without installing dependencies, so the action is one bundled file.
const result = await build({
  entryPoints: ['src/action.ts'],
  outfile: 'dist/action.js',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  minify: true,
  legalComments: 'none',
  metafile: true,
  // The bundled yaml package is CommonJS and calls require for Node built-ins.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});

await writeFile('dist/THIRD_PARTY_NOTICES.txt', await thirdPartyNotices(result.metafile));
