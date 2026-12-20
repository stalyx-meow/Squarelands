import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { checksum, createArchive, webFiles } from '../scripts/package.mjs';
import { VERSION } from '../shared/release.js';

const launchers = ['start.command', 'start.sh', 'start.bat'];
const metadata = {
  name: 'squarelands', version: VERSION, private: true, type: 'module', engines: { node: '>=24' }, license: 'MIT',
  scripts: { start: 'node server/index.js', server: 'node server/index.js' }
};

test('web ZIP includes the game, browser icons, launchers and standalone Node metadata', () => {
  const files = unzipSync(createArchive(webFiles()));
  for (const path of [
    ...launchers, 'LICENSE', 'client/index.html', 'client/app.js', 'client/style.css', 'client/valley.png',
    'client/icon-16.png', 'client/icon-32.png', 'client/icon.png', 'client/apple-touch-icon.png', 'client/crest.png',
    'server/index.js', 'server/web-start.js', 'server/tcp.js', 'shared/config.js', 'shared/release.js'
  ]) {
    assert.ok(files[path]?.length, path);
    assert.equal(Buffer.compare(files[path], readFileSync(new URL(`../${path}`, import.meta.url))), 0, path);
  }
  assert.equal(Buffer.compare(files['QUICKSTART.txt'], readFileSync(new URL('../docs/QUICKSTART.txt', import.meta.url))), 0);
  assert.deepEqual(JSON.parse(Buffer.from(files['package.json'])), metadata);
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'squarelands-zip-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(path, value = path) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, value);
  }
  for (const path of [...launchers, 'LICENSE', 'docs/QUICKSTART.txt', 'client/index.html', 'server/index.js', 'shared/config.js']) write(path);
  write('package.json', JSON.stringify({
    ...metadata, main: 'electron/main.cjs', devDependencies: { fflate: '*' },
    scripts: { ...metadata.scripts, pack: 'node scripts/package.mjs' }
  }));
  return { root, write };
}

test('local saves, credentials, development files and previous builds never enter the ZIP', t => {
  const { root, write } = fixture(t);
  const original = createArchive(webFiles(root));
  for (const path of [
    'data/game.sqlite', 'data/game.sqlite-wal', '.env', '.git/config', 'dist/web/Squarelands-Web.zip',
    'electron/main.cjs', 'scripts/demo.js', 'test/game.test.js', 'node_modules/demo/index.js',
    'server/private.key', 'server/.env', 'client/.hidden.js', 'client/nested/local.js', 'shared/settings.json'
  ]) write(path, 'local-only');
  const files = webFiles(root);
  assert.deepEqual(Object.keys(files).sort(), [
    ...launchers, 'LICENSE', 'QUICKSTART.txt', 'client/index.html', 'server/index.js', 'shared/config.js', 'package.json'
  ].sort());
  assert.deepEqual(JSON.parse(files['package.json']), metadata);
  const bytes = createArchive(files);
  assert.equal(Buffer.compare(bytes, original), 0);
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(checksum(bytes), `${digest}  Squarelands-Web.zip\n`);
  write('client/index.html', 'updated');
  assert.notEqual(checksum(createArchive(webFiles(root))), checksum(bytes));
});

test('ZIP central directory preserves executable launchers and a fixed timestamp', t => {
  const bytes = Buffer.from(createArchive(webFiles(fixture(t).root)));
  // fflate's unzipSync returns file contents only. Read the Unix modes from the ZIP headers.
  const end = bytes.lastIndexOf(Buffer.from('PK\x05\x06'));
  let offset = bytes.readUInt32LE(end + 16);
  const executable = [];
  while (offset < end) {
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
    assert.equal(bytes[offset + 5], 3);
    assert.equal(bytes.readUInt16LE(offset + 12), 0);
    assert.equal(bytes.readUInt16LE(offset + 14), ((2000 - 1980) << 9) | (1 << 5) | 1);
    const length = bytes.readUInt16LE(offset + 28);
    const path = bytes.toString('utf8', offset + 46, offset + 46 + length);
    const mode = bytes.readUInt16LE(offset + 40);
    if (mode === 0o100755) executable.push(path);
    else assert.equal(mode, 0o100644, path);
    offset += 46 + length + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  assert.deepEqual(executable.sort(), ['start.command', 'start.sh']);
});

for (const path of ['client', 'docs', 'server/index.js', 'start.sh']) {
  test(`webFiles rejects a symbolic link at ${path}`, t => {
    const { root } = fixture(t);
    const original = join(root, path), target = join(root, 'linked');
    renameSync(original, target);
    const directory = path === 'client' || path === 'docs';
    try {
      symlinkSync(target, original, directory ? 'junction' : 'file');
    } catch (error) {
      if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('Creating file symlinks requires Developer Mode');
      throw error;
    }
    assert.throws(() => webFiles(root), /Expected a (directory|regular file)/);
  });
}
