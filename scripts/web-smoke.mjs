import { checkLicenses } from './license-smoke.mjs';
import { checkSaves } from './saves-smoke.mjs';
import { checkBotLimits } from './bot-limits-smoke.mjs';
import { checkPlanSupply } from './plan-supply-smoke.mjs';
import { checkFoundingSupply } from './founding-supply-smoke.mjs';
import { checkRail } from './rail-smoke.mjs';
import { checkMilitary } from './military-smoke.mjs';
import { checkIndustry } from './industry-smoke.mjs';
import { checkMarket } from './market-smoke.mjs';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  await page.locator('#auth .crest').evaluate(image => image.decode());
  const icons = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll(links =>
    Promise.all(links.map(async link => {
      const image = new Image();
      image.src = link.href;
      await image.decode();
      return [link.rel, link.sizes.value, `${image.naturalWidth}x${image.naturalHeight}`];
    })));
  for (const [rel, size] of [['icon', 16], ['icon', 32], ['icon', 512], ['apple-touch-icon', 180]]) {
    const dimensions = `${size}x${size}`;
    assert.ok(icons.some(([type, declared, actual]) => type === rel && declared === dimensions && actual === dimensions),
      `Missing or incorrectly sized ${rel} (${dimensions})`);
  }
  await click('#auth .language');
  await visible('html[lang="en"] #auth-submit');
  await click('#auth .language');
  await visible('html[lang="zh-CN"] #auth-submit');
  await click('#auth-toggle');
  await authenticate();
  await click('#map');
  await visible('#inspector .tile-coord');
  await click('#close-tile');
  await click('[data-trail-stop]');
  await page.locator('#objective').waitFor({state:'hidden'});
  await click('#profile');
  await click('#restart-tutorial');
  await click('#objective [data-trail-next]');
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
        await click('[data-eco-flows]');
        await click('[data-flow-period=last]');
        await click('#close-dialog');
        await visible('[data-inventory-build=battery]');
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
  // Planning reuses the construction cards, but picking a tool never starts construction.
  await visible('#open-planning');
  await click('#open-planning');
  const picker=page.locator('#plan-building');
  for(const [width,category,building] of [[390,'采矿','iron'],[1440,'设施','waterworks']]){
    await page.setViewportSize({width,height:width===390?844:900});
    await click('#plan-building');
    await visible('#build-tabs');
    await click(`#build-tabs [data-category="${category}"]`);
    const card=page.locator(`.build-catalog [data-build="${building}"]`);
    assert.ok(await card.isEnabled());
    assert.ok((await card.locator('.cost').innerText()).length);
    assert.ok(await page.locator('#dialog-content').evaluate(el=>el.scrollWidth-el.clientWidth<=2));
    await card.click();
    await page.locator('#dialog').waitFor({state:'hidden'});
    assert.equal(await picker.getAttribute('data-building'),building);
    await click('#plan-building');
    await visible(`.build-catalog [data-build="${building}"][aria-pressed=true]`);
    await page.keyboard.press('Escape');
    await visible('#planning-panel');
    assert.equal(await picker.getAttribute('data-building'),building);
  }
  await click('#planning-panel [data-cmd=close]');
  await page.setViewportSize({width:390,height:844});
  // The isolated smoke server uses short construction times to exercise real freight.
  const to = world.tiles.find(tile=>['plain','hill','plateau'].includes(tile.terrain) && Math.max(Math.abs(tile.x-site.x),Math.abs(tile.y-site.y))>=5);
  assert.ok(to);
  const cityId = (await result.json()).result;
  async function waitUntilBuilt(id) {
    const deadline=Date.now()+15000;
    while(Date.now()<deadline){
      const data=await (await page.request.get(`${url}/api/state`)).json();
      if(data.cities.some(c=>c.id===id && c.readyAt==null))return;
      await new Promise(resolve=>setTimeout(resolve,300));
    }
    assert.fail('Construction not settled in the temporary world');
  }
  await waitUntilBuilt(cityId);
  const supplyOff=await page.request.post(`${url}/api/action`,{data:{action:'autoSupply',cityId,value:false}});
  assert.ok(supplyOff.ok());
  const found = await page.request.post(`${url}/api/action`,{data:{action:'found',sourceCityId:cityId,name:'云港',x:to.x,y:to.y}});
  assert.ok(found.ok(),await found.text());
  const destination=(await found.json()).result;
  await waitUntilBuilt(destination);
  const off=await page.request.post(`${url}/api/action`,{data:{action:'autoSupply',cityId:destination,value:false}});
  assert.ok(off.ok());
  const ready=await (await page.request.get(`${url}/api/state`)).json();
  assert.equal(ready.cities.filter(c=>!c.readyAt && c.owner===ready.user.id).length,2);
  await page.reload();
  await click('#nav [data-tab=cities]');
  await click('#cities-panel [data-section=automation]');
  await page.locator('#dispatch-policy-form [name=minLoad]').fill('55');
  await page.locator('#dispatch-policy-form [name=maxWait]').fill('35');
  await page.locator('#dispatch-policy-form [name=priority]').selectOption('water');
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/action')&&r.request().postDataJSON()?.action==='dispatchPolicy');
  const refreshed=page.waitForResponse(async r=>r.url().includes('/api/state') && (await r.json()).cities.some(c=>c.dispatchPolicy?.minLoad===55));
  await click('#dispatch-policy-form button');
  assert.ok((await saved).ok());
  await refreshed;
  await click('#nav [data-tab=logistics]');
  await visible('#logistics-panel #transfer');
  await click('#logistics-panel #transfer');
  await visible('#transfer-form');
  await page.locator('#cargo-rows select').first().selectOption('wood');
  await page.locator('#cargo-rows input').first().fill('10');
  await click('#add-cargo');
  await page.locator('#cargo-rows input').last().fill('10');
  const comparison=page.waitForResponse(r=>r.url().endsWith('/api/action')&&r.request().postDataJSON()?.action==='quoteCargo'&&r.request().postDataJSON().cargo.stone);
  await page.locator('#cargo-rows select').last().selectOption('stone');
  const estimate=(await (await comparison).json()).result.routes.find(r=>r.selected);
  await visible('#cargo-preview .chosen');
  const shipment=page.waitForResponse(r=>r.url().endsWith('/api/action')&&r.request().postDataJSON()?.action==='dispatchCargo');
  await click('#transfer-form [type=submit]');
  const sent=(await (await shipment).json()).result;
  assert.equal(sent.fee,estimate.fee);
  assert.equal(sent.workers,estimate.workers);
  assert.equal(sent.to,destination);
  assert.deepEqual(sent.cargo,{wood:10,stone:10});
  const after=(await (await page.request.get(`${url}/api/state`)).json());
  const source=after.cities.find(c=>c.id===cityId);
  assert.deepEqual(source.dispatchPolicy,{minLoad:55,maxWait:35,priority:'water'});
  assert.equal(after.economy.books[cityId].total['-freight']-(ready.economy.books[cityId].total['-freight']||0),sent.fee*100);
  await click('#profile');
  await click('#logout');
  await authenticate();
  await visible('#current-city strong');
  assert.deepEqual(errors, []);
}

const directory = await mkdtemp(join(tmpdir(), 'squarelands-web-'));
const root = resolve(process.env.SQUARELANDS_WEB_ROOT || fileURLToPath(new URL('..', import.meta.url)));
const server = fork(join(root, 'server/index.js'), {
  cwd: root,
  env: { ...process.env, HOST: '127.0.0.1', TCP_HOST: '127.0.0.1', PORT: '0', TCP_PORT: '0', DATA_DIR: directory, ROOT_PASSWORD:'temporary-web-test-password' }
});
let browser;
try {
  const url = await waitForServer(server);
  browser = await chromium.launch({ channel: 'chrome' });
  const host=await browser.newContext();
  try {
    const login=await host.request.post(`${url}/api/login`,{data:{username:'root',password:'temporary-web-test-password'}});
    assert.ok(login.ok());
    const settings=await host.request.post(`${url}/api/admin`,{data:{op:'settings',values:{'rules.foundingSeconds':1}}});
    assert.ok(settings.ok(),await settings.text());
  } finally {await host.close();}
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  await checkGame(page, url);
  await page.close();
  const settings=await browser.newContext();
  try {
    const login=await settings.request.post(url+'/api/login',{data:{username:'root',password:'temporary-web-test-password'}});
    assert.ok(login.ok());
    const update=await settings.request.post(url+'/api/admin',{data:{op:'settings',values:{'rules.cycleSeconds':4}}});
    assert.ok(update.ok());
  } finally { await settings.close(); }
  await checkMarket(browser,url);
  await checkIndustry(browser,url,'temporary-web-test-password');
  await checkLicenses(browser,url,'temporary-web-test-password');
  await checkRail(browser,url,'temporary-web-test-password');
  await checkMilitary(browser,url,'temporary-web-test-password');
  await checkPlanSupply(browser,url,'temporary-web-test-password');
  await checkBotLimits(browser,url,'temporary-web-test-password');
  await checkFoundingSupply(browser,url,'temporary-web-test-password');
  await checkSaves(browser,url,'temporary-web-test-password');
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
