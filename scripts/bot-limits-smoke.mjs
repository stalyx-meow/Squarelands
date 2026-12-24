import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

// Exercise both layouts with the old roster size already reached. Freeze the
// disposable world until the test factions have been suspended for removal.
export async function checkBotLimits(browser,url,password) {
  const host=await browser.newContext();
  const state=async()=>(await host.request.get(url+'/api/state')).json();
  const errors=[],created=new Set();
  async function post(page,path,data) {
    const response=await page.request.post(`${url}/api/${path}`,{data});
    assert.ok(response.ok(),await response.text());
    return (await response.json()).result;
  }
  const action=(action,params)=>post(host,'action',{action,...params});
  const pause=value=>post(host,'admin',{op:'pause',value});
  const login=page=>post(page,'login',{username:'root',password});
  async function checkScreen(locale,width,height,name) {
    const page=await browser.newPage({locale,viewport:{width,height},hasTouch:width<720});
    page.setDefaultTimeout(10000);
    page.on('pageerror',error=>errors.push(error.message));
    const click=selector=>page.locator(selector).click();
    const limit=page.locator('#bot-form [name=maxCities]');
    const unlimited=locale==='zh-CN'?'不限':'Unlimited';
    async function submit(action) {
      const promise=page.waitForResponse(r=>r.url()===url+'/api/action' && r.request().postDataJSON()?.action===action);
      await click('#bot-form [type=submit]');
      const response=await promise;
      assert.ok(response.ok(),await response.text());
      const {result}=await response.json();
      if(action==='botAdd')created.add(result);
      await page.locator('#bot-form').waitFor({state:'hidden'});
      return result;
    }
    try {
      await login(page);
      await page.goto(url);
      await click('#profile');
      await click('#admin-nav');
      await click('#bot-add');
      assert.equal(await limit.inputValue(),'');
      assert.equal(await limit.getAttribute('placeholder'),unlimited);
      assert.equal(await limit.getAttribute('max'),null);
      await page.fill('#bot-form [name=name]',name);
      await page.check('#bot-form [name=expand]');
      for(const selector of ['#dialog-content','#bot-form','#bot-panel']) {
        assert.ok(await page.locator(selector).evaluate(el=>el.scrollWidth<=el.clientWidth+2),`${selector} overflows at ${width}px`);
      }
      const dir=process.env.SQUARELANDS_SCREENSHOTS;
      if(dir){
        await mkdir(dir,{recursive:true});
        await page.screenshot({path:join(dir,`ai-unlimited-${width}.png`),animations:'disabled'});
      }
      const id=await submit('botAdd');
      const row=page.locator('.bot-row').filter({hasText:name});
      const read=async()=>(await state()).bots.factions.find(f=>f.id===id);
      assert.ok((await row.innerText()).includes(unlimited));
      assert.equal((await read()).maxCities,null);
      await click(`[data-edit="${id}"]`);
      await limit.fill('10000');
      await submit('botEdit');
      assert.equal((await read()).maxCities,10000);
      await click(`[data-edit="${id}"]`);
      assert.equal(await limit.inputValue(),'10000');
      await limit.fill('');
      await submit('botEdit');
      assert.equal((await read()).maxCities,null);
      assert.ok((await row.innerText()).includes(unlimited));
      assert.deepEqual(errors,[]);
    } finally { await page.close(); }
  }
  let initial;
  try {
    await login(host);
    initial=await state();
    await pause(true);
    await action('botSettings',{enabled:true,stewardship:initial.bots.stewardship});
    for(let i=0;i<8;i++)created.add(await action('botAdd',{
      name:`联测${i}`,profile:'farming',difficulty:3,maxCities:2,expand:true,trade:false
    }));
    await checkScreen('zh-CN',1440,900,'青禾商会');
    await checkScreen('en-US',390,844,'Alderbrook');
    assert.equal((await state()).bots.factions.length,initial.bots.factions.length+10);
  } finally {
    try {
      if(initial){
        const bots=(await state()).bots.factions.filter(f=>created.has(f.id));
        for(const {id} of bots)await action('botPause',{id,paused:true});
        await pause(false);
        for(const {id,username} of bots)await action('botRemove',{id,confirm:username});
        await action('botSettings',{enabled:initial.bots.enabled,stewardship:initial.bots.stewardship});
        if(initial.paused)await pause(true);
        assert.equal((await state()).bots.factions.length,initial.bots.factions.length);
      }
    } finally { await host.close(); }
  }
  console.log('AI 上限联测通过（超过八个势力、城池不限、自定义上限和清空恢复）');
}
