import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { archiveName, checksum, output, webFiles } from './package.mjs';
import { VERSION } from '../shared/release.js';

const bytes = readFileSync(join(output, archiveName));
assert.equal(readFileSync(join(output, 'SHA256SUMS.txt'), 'utf8'), checksum(bytes));
const files = unzipSync(bytes), expected = webFiles();
assert.deepEqual(Object.keys(files).sort(), Object.keys(expected).sort());
const cwd = mkdtempSync(join(tmpdir(), 'squarelands-web-package-'));
try {
  for (const [path, source] of Object.entries(expected)) {
    assert.equal(Buffer.compare(files[path], source), 0, path);
    const file = join(cwd, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, files[path]);
  }
  const first = await run();
  await run(first);
  console.log(`Verified ${archiveName} · ${Object.keys(files).length} files · web, login, shutdown and restart`);
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}

async function run(previous) {
  const env = { ...process.env, HOST:'127.0.0.1', PORT:'0', TCP_HOST:'127.0.0.1', TCP_PORT:'0', COOKIE_SECURE:'0' };
  // Exercise the default data/ path in the extracted copy, including a fresh root account.
  delete env.DATA_DIR;
  delete env.ROOT_PASSWORD;
  const child = fork(join(cwd, 'server/index.js'), [], {cwd, env, stdio:['ignore','ignore','inherit','ipc']});
  const closed = once(child, 'close');
  const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
  let bootstrap;
  try {
    const url = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => reject(new Error(`Packaged server stopped before ready (${code})`)));
      child.on('message', msg => {
        if (msg.type === 'bootstrap') bootstrap = msg.password;
        if (msg.type === 'ready') resolve(msg.url);
      });
    });
    const signal = AbortSignal.timeout(10000);
    const health = await (await fetch(`${url}/api/health`, {signal})).json();
    assert.equal(health.service, 'squarelands');
    assert.equal(health.version, VERSION);
    assert.match(await (await fetch(url, {signal})).text(), /client\/app\.js/);
    for (const path of ['client/app.js', 'client/valley.png', 'shared/config.js']) {
      const response = await fetch(`${url}/${path}`, {signal});
      assert.equal(response.status, 200, path);
      assert.equal(Buffer.compare(Buffer.from(await response.arrayBuffer()), files[path]), 0, path);
    }
    if (previous) assert.equal(bootstrap, undefined);
    const password = previous?.password ?? bootstrap;
    assert.ok(password);
    const response = await fetch(`${url}/api/login`, {
      method:'POST', headers:{'Content-Type':'application/json'}, signal,
      body:JSON.stringify({ username:'root', password })
    });
    assert.equal(response.status, 200);
    const {user} = await response.json();
    if (previous) assert.equal(user.id, previous.id);
    child.send({ type:'shutdown' });
    assert.equal((await closed)[0], 0);
    return {id:user.id, password};
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
  }
}
