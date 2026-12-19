import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

function waitForServer(server) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server startup timed out')), 15_000);
    server.on('message', message => {
      if (message.type === 'ready') {
        clearTimeout(timeout);
        resolve(message.url);
      }
    });
    server.once('exit', code => {
      clearTimeout(timeout);
      reject(new Error(`Server exited before startup (${code})`));
    });
  });
}

async function checkGame(page, url) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10_000);
  const click = selector => page.locator(selector).click();
  const visible = selector => page.locator(selector).waitFor({ state: 'visible' });
  async function authenticate() {
    await page.locator('#user').fill('网页测试');
    await page.locator('#pass').fill('test-player-password');
    await click('#auth-submit');
    await visible('#map');
  }

  await page.goto(url);
  await click('#auth .language');
  await visible('html[lang="en"] #auth-submit');
  await click('#auth .language');
  await visible('html[lang="zh-CN"] #auth-submit');
  await click('#auth-toggle');
  await authenticate();
  await click('#map');
  await visible('#inspector .tile-coord');
  await click('#close-tile');
  await click('#objective button');
  await click('#cancel-found');

  // Set up the same player's city without assuming any particular terrain at screen center.
  const { world } = await (await page.request.get(`${url}/api/state`)).json();
  const site = world.tiles.find(tile => ['plain', 'hill', 'plateau'].includes(tile.terrain));
  assert.ok(site, 'No buildable terrain in the new world');
  const result = await page.request.post(`${url}/api/action`, {
    data: { action: 'found', name: '青川', x: site.x, y: site.y }
  });
  assert.ok(result.ok(), await result.text());
  await page.reload();
  await visible('#current-city strong');
  assert.equal(await page.locator('#current-city strong').textContent(), '青川');

  await click('#map-layers');
  for (const key of await page.locator('#layer-menu [data-layer]').evaluateAll(nodes => nodes.map(node => node.dataset.layer))) {
    await click(`#layer-menu [data-layer="${key}"]`);
    await visible(`#layer-menu [data-layer="${key}"][aria-pressed="true"]`);
  }
  await click('#layer-menu [data-layer=normal]');
  await click('#layer-menu [data-toggle=night]');
  await click('#layer-menu [data-toggle=mini]');
  await click('#minimap canvas');
  await page.keyboard.press('ArrowRight');
  await click('#minimap button');
  await click('#profile');
  await click('#offline-report');
  await visible('.eco-dialog');
  await click('#close-dialog');
  await click('#nav [data-tab=alliance]');
  await click('[data-edit-flag=player]');
  await click('#flag-editor [data-pattern=diamond]');
  await click('#flag-editor [type=submit]');
  await page.locator('#dialog').waitFor({ state:'hidden' });
  const updated = await (await page.request.get(`${url}/api/state`)).json();
  assert.equal(updated.profiles[updated.user.id].flag.pattern, 'diamond');
  await click('#nav [data-tab=world]');

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const tab of ['cities', 'inventory', 'market', 'logistics', 'alliance', 'messages']) {
      await click(`#nav [data-tab="${tab}"]`);
      const panel = page.locator(`#${tab}-panel`);
      await panel.waitFor({ state: 'visible' });
      assert.ok((await panel.innerText()).trim(), `${tab} is empty at ${width}px`);
      if (tab === 'inventory') {
        await visible('[data-resource=water] .eco-eta');
        await click('[data-eco-book]');
        await click('[data-period=total]');
        await visible('.eco-summary');
        await click('#close-dialog');
      }
      const overflow = await panel.evaluate(el => el.scrollWidth - el.clientWidth);
      assert.ok(overflow <= 2, `${tab} overflows by ${overflow}px at ${width}px`);
    }
    await click('#nav [data-tab="world"]');
    await visible('#world-panel:not([inert]) #map');
  }
  await click('#profile');
  await click('#logout');
  await authenticate();
  await visible('#current-city strong');
  assert.deepEqual(errors, []);
}

const directory = await mkdtemp(join(tmpdir(), 'squarelands-web-'));
const server = fork(new URL('../server/index.js', import.meta.url), {
  env: { ...process.env, HOST: '127.0.0.1', TCP_HOST: '127.0.0.1', PORT: '0', TCP_PORT: '0', DATA_DIR: directory }
});
let browser;
try {
  const url = await waitForServer(server);
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  await checkGame(page, url);
  console.log('网页冒烟测试通过（桌面和手机尺寸）');
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'exit');
    server.kill();
    await closed;
  }
  await rm(directory, { recursive: true, force: true });
}
