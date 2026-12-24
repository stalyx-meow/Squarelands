import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Run last in web-smoke's disposable server. The final load restores the
// original world and verifies that a browser download can be imported again.
export async function checkSaves(browser,url,password) {
  const desktop=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});
  const mobile=await browser.newPage({viewport:{width:390,height:844},locale:'en-US',hasTouch:true});
  const errors=[];
  const click=(page,selector)=>page.locator(selector).click();
  const show=(page,selector)=>page.locator(selector).waitFor({state:'visible'});
  const catalog=async()=> (await desktop.request.get(url+'/api/saves')).json();
  const slot=kind=>`[data-save-kind="${kind}"]`;
  async function open(page) {
    await click(page,'#profile');
    await click(page,'#admin-nav');
    await show(page,'#admin-saves');
    const inView=await page.locator('#admin-saves').evaluate(button=>{
      const bounds=button.getBoundingClientRect(),panel=button.closest('#admin-panel').getBoundingClientRect();
      return bounds.top>=panel.top && bounds.bottom<=panel.bottom;
    });
    assert.ok(inView,'Save management should be visible before scrolling');
    await inspect(page,`entry-${page===desktop?'desktop':'mobile'}`,['#admin-panel']);
    await click(page,'#admin-saves');
    await show(page,'#save-manual');
  }
  async function inspect(page,name,selectors=['#dialog-content','#saves-panel']) {
    assert.deepEqual(errors,[]);
    for(const selector of selectors){
      const extra=await page.locator(selector).evaluate(el=>el.scrollWidth-el.clientWidth);
      assert.ok(extra<=2,`${name} overflows ${selector} by ${extra}px`);
    }
    if(process.env.SQUARELANDS_SCREENSHOTS){
      const directory=process.env.SQUARELANDS_SCREENSHOTS;
      await mkdir(directory,{recursive:true});
      await page.screenshot({path:join(directory,`saves-${name}.png`),animations:'disabled',style:'#toasts { visibility:hidden }'});
    }
  }
  try {
    for(const page of [desktop,mobile]){
      page.setDefaultTimeout(10000);
      page.on('pageerror',e=>errors.push(e.message));
      const login=await page.request.post(url+'/api/login',{data:{username:'root',password}});
      assert.ok(login.ok(),await login.text());
      await page.goto(url);
    }
    // Keep a second browser on the old world, with an unfinished draft open.
    // A world switch should close it without needing a manual page reload.
    await open(mobile);
    await click(mobile,'#save-manual');
    await mobile.fill('#save-form [name=name]','Stale draft');
    await open(desktop);
    await click(desktop,'#save-manual');
    const name='雪岭平原',note='通车前的冬季 · 第一条铁路';
    await desktop.fill('#save-form [name=name]',name);
    await desktop.fill('#save-form [name=note]',note);
    await click(desktop,'#save-confirm');
    const manual=desktop.locator(slot('manual')).filter({hasText:name}).first();
    await manual.waitFor();
    assert.ok((await manual.innerText()).includes(note));
    const before=await catalog();
    await click(desktop,'#save-settings');
    await desktop.check('#save-form [name=enabled]');
    await desktop.fill('#save-form [name=intervalMinutes]','17');
    await desktop.fill('#save-form [name=keep]','7');
    await inspect(desktop,'settings');
    await click(desktop,'#save-confirm');
    await show(desktop,'#save-manual');
    const {settings}=await catalog();
    assert.ok(settings.enabled && settings.intervalMinutes===17 && settings.keep===7);
    const [download]=await Promise.all([desktop.waitForEvent('download'),manual.locator('[data-save-action=export]').click()]);
    const buffer=await readFile(await download.path());
    assert.equal(JSON.parse(buffer).state.world.seed,before.current.seed);
    await click(desktop,'#save-import');
    await desktop.setInputFiles('#save-file',{name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{}')});
    await click(desktop,'#save-confirm');
    await show(desktop,'#save-error');
    assert.equal((await catalog()).slots.length,before.slots.length);
    await desktop.setInputFiles('#save-file',{name:'squarelands.json',mimeType:'application/json',buffer});
    await click(desktop,'#save-confirm');
    await show(desktop,slot('import'));
    assert.equal((await catalog()).current.seed,before.current.seed);
    await inspect(desktop,'desktop');
    await click(desktop,'#save-new');
    await desktop.fill('#save-form [name=name]','雪岭以北');
    const seedInput=desktop.locator('#save-form [name=seed]');
    assert.match(await seedInput.inputValue(),/^\d+$/);
    await desktop.fill('#save-form [name=seed]','41');
    await desktop.fill('#save-form [name=seed]','42');
    await desktop.locator('.preview-status').filter({hasText:'种子 42'}).waitFor();
    assert.equal(await desktop.locator('.preview-ores span').count(),7);
    assert.match(await desktop.locator('.preview-ores').innerText(),/铁矿\s*33/);
    assert.ok(await desktop.locator('#seed-map').evaluate(canvas=>canvas.width>0&&canvas.height>0));
    assert.equal(await desktop.locator('#seed-map').getAttribute('data-seed'),'42');
    assert.equal(await desktop.locator('.preview-facts span').count(),4);
    await click(desktop,'#seed-reroll');
    const rerolled=Number(await seedInput.inputValue());
    assert.ok(Number.isInteger(rerolled)&&rerolled>=0&&rerolled<=0xffffffff&&rerolled!==42);
    await desktop.locator('.preview-status').filter({hasText:`种子 ${rerolled}`}).waitFor();
    await desktop.fill('#save-form [name=seed]','4294967296');
    await show(desktop,'.preview-status.danger');
    assert.match(await desktop.locator('.preview-status').innerText(),/4294967295/);
    assert.ok(await desktop.locator('#save-confirm').isDisabled());
    assert.equal(await desktop.locator('#seed-map').getAttribute('data-seed'),null);
    await desktop.fill('#save-form [name=seed]','42');
    await desktop.locator('.preview-status').filter({hasText:'种子 42'}).waitFor();
    await inspect(desktop,'new');
    await click(desktop,'#save-confirm');
    await desktop.locator('#dialog').waitFor({state:'hidden'});
    const fresh=await catalog();
    assert.equal(fresh.current.worldName,'雪岭以北');
    assert.equal(fresh.current.seed,42);
    assert.equal(fresh.current.generatorVersion,2);
    assert.equal(fresh.current.cities,0);
    assert.ok(fresh.slots.some(row=>row.kind==='safety'&&row.seed===before.current.seed));
    await show(desktop,'#map');
    if(await desktop.locator('[data-trail-stop]').isVisible())await click(desktop,'[data-trail-stop]');
    await inspect(desktop,'map-detail',['#world-panel']);
    await click(desktop,'#fit-map');
    await inspect(desktop,'map',['#world-panel']);
    await click(desktop,'#map');
    await show(desktop,'#inspector .tile-coord');
    const info=await desktop.locator('#inspector').innerText();
    assert.match(info,/海拔/);assert.match(info,/降水/);
    await inspect(desktop,'tile',['#inspector']);
    await click(desktop,'#close-tile');

    await mobile.locator('#dialog').waitFor({state:'hidden'});
    assert.equal(await mobile.locator('#save-form').count(),0);
    await open(mobile);
    assert.equal(await mobile.locator('#saves-panel h2').innerText(),'World saves');
    assert.ok((await mobile.locator('.save-world').innerText()).includes('Seed 42'));
    await inspect(mobile,'mobile');
    await click(mobile,'#save-new');
    await mobile.fill('#save-form [name=seed]','42');
    await mobile.locator('.preview-status').filter({hasText:'Seed 42'}).waitFor();
    assert.ok(await mobile.locator('#save-confirm').evaluate(btn=>btn.getBoundingClientRect().bottom<=window.innerHeight));
    await inspect(mobile,'new-mobile');
    await click(mobile,'.preview-ores summary');
    await show(mobile,'.preview-ores span:first-child');
    await click(mobile,'#save-cancel');
    await click(mobile,`${slot('manual')} [data-save-action=delete]`);
    await click(mobile,'#save-cancel');
    await show(mobile,slot('manual'));
    assert.equal((await catalog()).slots.length,fresh.slots.length);
    await click(mobile,`${slot('manual')} [data-save-action=delete]`);
    await click(mobile,'#save-confirm');
    await show(mobile,'#save-manual');
    assert.equal((await catalog()).slots.length,fresh.slots.length-1);
    await click(mobile,`${slot('import')} [data-save-action=load]`);
    await inspect(mobile,'load-mobile');
    await click(mobile,'#save-confirm');
    await mobile.locator('#dialog').waitFor({state:'hidden'});
    const restored=await catalog();
    assert.equal(restored.current.seed,before.current.seed);
    assert.equal(restored.current.cities,before.current.cities);
    assert.ok(restored.slots.some(row=>row.kind==='safety' && row.worldName==='雪岭以北'));
    assert.deepEqual(errors,[]);
    console.log('存档管理网页联测通过（手动存档、自动备份设置、导入导出、新建、删除复核与载入保护）');
  } finally {
    await desktop.close();
    await mobile.close();
  }
}
