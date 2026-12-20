import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localUrl } from '../server/web-start.js';

test('local URLs use loopback for wildcard bindings and bracket IPv6', () => {
  for (const [address, host] of [['0.0.0.0','127.0.0.1'], ['::','[::1]'], ['::1','[::1]'], ['2001:db8::2','[2001:db8::2]']]) {
    assert.equal(localUrl('http', { address, port: 4567 }), `http://${host}:4567`);
  }
});

// Intercept the OS opener even on machines with a desktop session.
const preload = `
  import childProcess from 'node:child_process';
  import { syncBuiltinESMExports } from 'node:module';
  childProcess.spawn = (command, args, options) => {
    console.log('opener', JSON.stringify({command,args,shell:!!options.shell}));
    throw new Error('simulated missing browser');
  };
  syncBuiltinESMExports();
`;
async function start(t, args, env = {}, ipc = false) {
  const directory = await mkdtemp(join(tmpdir(), 'squarelands-start-'));
  const child = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, 'server/index.js', ...args], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, DATA_DIR: directory, HOST: '127.0.0.1', TCP_HOST: '127.0.0.1', PORT: '0', TCP_PORT: '0',
      ROOT_PASSWORD: 'test-web-start-password', DISPLAY: ':0', ...env },
    stdio: ipc ? ['ignore','pipe','pipe','ipc'] : ['ignore','pipe','pipe'], timeout: 15000
  });
  const closed = once(child, 'close');
  t.after(async () => {
    if (child.exitCode === null) child.kill();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', data => { stdout += data; });
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
  return { child, closed, directory, stdout: () => stdout, stderr: () => stderr };
}

test('--open tries the browser after both listeners start and survives opener failure', async t => {
  const { child, closed, stdout, stderr } = await start(t, ['--open']);
  await t.waitFor(() => {
    assert.match(stderr(), /手动访问/);
    assert.match(stdout(), /opener/);
  });
  const url = stdout().match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)[0];
  assert.match(stdout(), /test-web-start-password/);
  assert.match(stdout(), /TCP tcp:\/\/127\.0\.0\.1:\d+[\s\S]*opener/);
  const opener = JSON.parse(stdout().match(/opener (.+)/)[1]);
  assert.equal(opener.shell, false);
  assert.equal(opener.args.at(-1), url);
  assert.equal((await fetch(`${url}/api/health`)).status, 200);
  if (process.platform !== 'win32') {
    child.kill('SIGINT');
    assert.equal((await closed)[0], 0);
    assert.match(stdout(), /正在安全关闭/);
  }
});

test('ordinary server startup leaves the browser alone', async t => {
  const { stdout } = await start(t, []);
  await t.waitFor(() => assert.ok(stdout().includes('TCP tcp://')));
  assert.doesNotMatch(stdout(), /opener/);
});

for (const [service, setting] of [['HTTP', 'PORT'], ['TCP', 'TCP_PORT']]) {
  test(`${service} bind failure leaves data untouched and the browser closed`, async t => {
    const occupied = createServer().listen(0, '127.0.0.1');
    await once(occupied, 'listening');
    t.after(() => occupied.close());
    const { closed, directory, stdout, stderr } = await start(t, ['--open'], { [setting]: String(occupied.address().port) });
    assert.equal((await closed)[0], 1);
    assert.match(stderr(), new RegExp(`${service} 启动失败.*EADDRINUSE`));
    assert.deepEqual(await readdir(directory), []);
    assert.doesNotMatch(stdout(), /opener|服务端已启动|首次创建|保存存档/);
  });
}

test('IPC still delivers bootstrap and ready messages and accepts shutdown', async t => {
  const { child, closed, stdout } = await start(t, [], {}, true);
  const messages = [];
  child.on('message', message => messages.push(message));
  await t.waitFor(() => assert.equal(messages.length, 2));
  const [bootstrap, ready] = messages;
  assert.deepEqual(bootstrap, { type: 'bootstrap', password: 'test-web-start-password' });
  assert.doesNotMatch(stdout(), /test-web-start-password/);
  assert.equal(ready.type, 'ready');
  assert.equal(ready.tcpUrl, `tcp://127.0.0.1:${ready.tcpPort}`);
  assert.equal((await fetch(`${ready.url}/api/health`)).status, 200);
  child.send({ type: 'shutdown' });
  assert.equal((await closed)[0], 0);
});

test('unknown flags report usage and exit before launching', async t => {
  const { closed, stdout, stderr } = await start(t, ['--opne']);
  assert.equal((await closed)[0], 1);
  assert.match(stderr(), /node server\/index.js \[--open\]/);
  assert.equal(stdout(), '');
});
