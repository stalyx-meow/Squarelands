import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { extractFile } from '@electron/asar';

const [selection, platform, arch] = process.argv.slice(2);
const hosts = { mac: 'darwin', win: 'win32', linux: 'linux' };
assert(['all', 'server', 'client'].includes(selection) && Object.hasOwn(hosts, platform) && ['arm64', 'x64'].includes(arch),
  'Usage: node scripts/check-portable.mjs <all|server|client> <mac|win|linux> <arm64|x64>');

for (const role of selection === 'all' ? ['server', 'client'] : [selection]) {
  const product = `Squarelands ${role === 'server' ? 'Server' : 'Client'}`;
  const dir = resolve('dist', role, platform + (arch === 'x64' ? '' : `-${arch}`));
  const root = platform === 'mac' ? join(dir, `${product}.app`, 'Contents') : `${dir}-unpacked`;
  const executable = join(root, { mac: `MacOS/${product}`, win: `${product}.exe`, linux: `squarelands-${role}` }[platform]);
  const archive = join(root, platform === 'mac' ? 'Resources' : 'resources', 'app.asar');
  const read = file => extractFile(archive, join(...file.split('/')));
  assert(statSync(executable).size > 0, executable);
  assert(statSync(join(root, 'QUICKSTART.txt')).size > 0);
  const metadata = JSON.parse(read('package.json'));
  assert.equal(metadata.squarelandsRole, role);
  assert.equal(metadata.main, role === 'server' ? 'electron/server-main.cjs' : 'electron/main.cjs');
  const required = [metadata.main, `electron/${role}-preload.cjs`, `electron/ui/${role}.html`, `electron/ui/${role}.js`,
    'electron/settings.cjs', 'electron/ui/desktop.css', 'electron/ui/i18n.js', 'shared/i18n.js'];
  if (role === 'server') required.push('electron/server-controller.cjs', 'electron/core-update.cjs', 'server/index.js',
    'server/industry.js', 'server/research.js', 'server/bot-industry.js', 'shared/industry.js', 'shared/research.js',
    'client/industry.js', 'client/industry.css', 'client/research.js', 'client/research.css', 'client/production-chain.js',
    'server/bot-growth.js', 'server/shop.js', 'server/market.js', 'server/contracts.js', 'client/market.js',
    'client/market-quotes.js', 'client/market-contracts.js', 'client/market.css',
    'shared/storage.js', 'server/storage.js', 'server/balance.js', 'server/bots.js', 'server/clock.js',
    'client/tutorial.js', 'client/bots.js', 'client/bots.css', 'client/clock.js', 'client/storage.css',
    'shared/config.js', 'client/index.html', 'client/app.js', 'client/style.css',
    'client/planning.js', 'client/economy.js', 'client/map-extras.js', 'client/flags.js', 'client/cargo.js',
    'client/planning.css', 'client/map-extras.css', 'client/economy.css', 'client/dispatch.css',
    'client/abandon.js', 'shared/abandon.js', 'server/abandon.js', 'shared/planning.js', 'shared/flags.js', 'server/planning.js', 'server/economy.js', 'server/cargo.js', 'server/expansion.js');
  for (const file of required) assert(read(file).length > 0, file);
  console.log(`${product} ${platform}-${arch}: packaged files verified`);
  if (role === 'server' && process.platform === hosts[platform] && process.arch === arch) {
    await checkServer(executable, join(archive, 'server/index.js'), metadata.version);
  }
}

async function checkServer(execPath, entry, version) {
  const cwd = mkdtempSync(join(tmpdir(), 'squarelands-portable-'));
  try {
    const child = fork(entry, [], {
      cwd, execPath, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DATA_DIR: cwd, HOST: '127.0.0.1', PORT: '0', TCP_HOST: '127.0.0.1', TCP_PORT: '0' }
    });
    const closed = new Promise(resolve => child.once('close', resolve));
    const timeout = setTimeout(() => child.kill('SIGKILL'), 30000);
    try {
      const url = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', code => reject(new Error(`Server exited before ready (${code})`)));
        child.on('message', msg => { if (msg.type === 'ready') resolve(msg.url); });
      });
      const signal = AbortSignal.timeout(10000);
      const health = await fetch(`${url}/api/health`, { signal });
      assert.equal(health.status, 200);
      const identity = await health.json();
      assert.equal(identity.service, 'squarelands');
      assert.equal(identity.version, version);
      const page = await fetch(url, { signal });
      assert.equal(page.status, 200);
      assert.match(await page.text(), /app\.js/);
      child.send({ type: 'shutdown' });
      assert.equal(await closed, 0);
      console.log('Bundled server passed HTTP and shutdown checks');
    } finally {
      clearTimeout(timeout);
      if (child.exitCode === null) child.kill('SIGKILL');
      await closed;
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}
