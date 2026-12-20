import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { VERSION } from '../shared/release.js';

const root = fileURLToPath(new URL('..', import.meta.url));
export const archiveName = 'Squarelands-Web.zip';
export const output = join(root, 'dist', 'web');
export const checksum = bytes => `${createHash('sha256').update(bytes).digest('hex')}  ${archiveName}\n`;

// Ship just the game and its entry points. Do not follow links or include local saves and settings.
export function webFiles(directory = root) {
  const files = {};
  function read(path) {
    const file = join(directory, path);
    if (!lstatSync(file).isFile()) throw new Error(`Expected a regular file: ${path}`);
    return readFileSync(file);
  }
  for (const folder of ['client', 'server', 'shared']) {
    const source = join(directory, folder);
    if (!lstatSync(source).isDirectory()) throw new Error(`Expected a directory: ${folder}`);
    for (const name of readdirSync(source).sort()) {
      if (!/^[a-zA-Z0-9_-]+\.(js|css|svg|png|html)$/.test(name)) continue;
      const path = `${folder}/${name}`;
      files[path] = read(path);
    }
  }
  for (const file of ['start.command', 'start.sh', 'start.bat', 'LICENSE']) files[file] = read(file);
  if (!lstatSync(join(directory, 'docs')).isDirectory()) throw new Error('Expected a directory: docs');
  files['QUICKSTART.txt'] = read('docs/QUICKSTART.txt');
  const { name, version, type, engines, scripts, license } = JSON.parse(read('package.json'));
  if (version !== VERSION) throw new Error('package.json and shared/release.js versions differ');
  const metadata = { name, version, private: true, type, engines, license, scripts: { start: scripts.start, server: scripts.server } };
  files['package.json'] = Buffer.from(JSON.stringify(metadata, null, 2) + '\n');
  return files;
}

export function createArchive(files) {
  const entries = {};
  for (const [path, bytes] of Object.entries(files)) {
    const executable = path === 'start.command' || path === 'start.sh';
    const attrs = (executable ? 0o100755 : 0o100644) << 16;
    entries[path] = [bytes, { os: 3, attrs, level: path.endsWith('.png') ? 0 : 6 }];
  }
  // A fixed local date gives identical downloads for the same input files.
  return zipSync(entries, { mtime: new Date(2000, 0, 1) });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bytes = createArchive(webFiles());
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, archiveName), bytes);
  writeFileSync(join(output, 'SHA256SUMS.txt'), checksum(bytes));
  console.log(`${archiveName} · ${VERSION} · ${(bytes.length / 1024 / 1024).toFixed(2)} MiB`);
}
