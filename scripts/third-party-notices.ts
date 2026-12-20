import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Metafile } from 'esbuild';

const LICENSE_FILE = /^(licen[cs]e|copying|notice|thirdpartynotice)/i;

/** Builds a notices file with the full license text of every package that ended up in the bundle. */
export async function thirdPartyNotices(metafile: Metafile): Promise<string> {
  const roots = new Set<string>();
  for (const input of Object.keys(metafile.inputs)) {
    const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
    if (match?.[1]) roots.add(match[1]);
  }
  const sections: string[] = [];
  for (const root of [...roots].sort()) {
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as {
      name: string;
      version: string;
      license?: string;
    };
    const files = (await readdir(root)).filter((file) => LICENSE_FILE.test(file)).sort();
    if (files.length === 0) throw new Error(`${manifest.name} has no license file; check its terms before bundling it`);
    const texts = await Promise.all(files.map(async (file) => (await readFile(path.join(root, file), 'utf8')).trim()));
    sections.push(
      [`${manifest.name}@${manifest.version} (${manifest.license ?? 'see license text'})`, ...texts].join('\n\n'),
    );
  }
  const unique = [...new Set(sections)];
  return `This file lists the third-party packages bundled into dist/action.js and their license terms.\n\n${unique.join(`\n\n${'-'.repeat(72)}\n\n`)}\n`;
}
