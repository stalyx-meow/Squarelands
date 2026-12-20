import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

// Run only in web-smoke's disposable world. The owner changes settings and grants
// steel and machinery. Both participants place orders as normal players.
export async function checkMilitary(browser,url,password) {
  const host=await browser.newContext({locale:'zh-CN'}), pages=[], errors=[];
  const state=async page=>(await page.request.get(url+'/api/state')).json();
  const click=(page,selector)=>page.locator(selector).click();
  const visible=(page,selector)=>page.locator(selector).waitFor({state:'visible'});
  const nav='#nav [data-tab=military]';
  const menu=key=>`#military-panel .tabs [data-mil-tab=${key}]`;
  async function post(page,path,data) {
    const response=await page.request.post(url+'/api/'+path,{data});
    assert.ok(response.ok(),await response.text());
    return (await response.json()).result;
  }
  async function send(page,selector,action) {
    const promise=page.waitForResponse(r=>r.url()===url+'/api/action' && r.request().postDataJSON().action===action);
    await click(page,selector);
    const response=await promise;
    assert.ok(response.ok(),await response.text());
    return (await response.json()).result;
  }
  async function until(page,description,test) {
    const until=Date.now()+18000;
    while(Date.now()<until) {
      const s=await state(page);
      if(test(s)) return s;
      await wait(300);
    }
    assert.fail('Timed out waiting for '+description);
  }
  async function inspect(page,name,selector='#military-panel') {
    assert.deepEqual(errors,[]);
    const width=await page.locator(selector).evaluate(el=>el.scrollWidth-el.clientWidth);
    assert.ok(width<=2,`${name} overflow: ${width}px`);
    const dir=process.env.SQUARELANDS_SCREENSHOTS;
    if(dir){
      await mkdir(dir,{recursive:true});
      await page.screenshot({path:join(dir,name+'.png'),animations:'disabled',style:'#toasts { visibility:hidden }'});
    }
  }
  async function changeMode(enabled) {
    const page=await host.newPage();
    page.setDefaultTimeout(14000);
    page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.goto(url);
      await click(page,'#profile');
      await click(page,'#admin-nav');
      await visible(page,'#military-mode');
      assert.equal(await page.locator(nav).isVisible(),!enabled);
      await click(page,'#military-mode');
      await send(page,'#confirm-military-mode','militaryMode');
      await page.locator(nav).waitFor({state:enabled?'visible':'hidden'});
      assert.equal((await state(page)).military.enabled,enabled);
    } finally { await page.close(); }
  }
  async function player(username,locale,width,base=false) {
    const page=await browser.newPage({viewport:{width,height:900},locale});
    pages.push(page);
    page.setDefaultTimeout(14000);
    page.on('pageerror',error=>errors.push(error.message));
    await post(page,'register',{username,password:'corps-smoke-test'});
    const {world,cities,claims,military}=await state(page);
    const near=(a,b)=>Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
    const camp=military.targets[0];
    const free=world.tiles.filter(t=>!['lake','ocean','river'].includes(t.terrain) && !claims[t.x+','+t.y]);
    const around=p=>free.filter(t=>near(p,t)===1);
    const site=free.sort((a,b)=>near(a,camp)-near(b,camp)).find(t=>
      t.terrain!=='mountain' && cities.every(c=>near(c,t)>=3) && military.targets.every(c=>near(c,t)>=2) && around(t).length>=3);
    assert.ok(site,'No free test site');
    const cityId=await post(page,'action',{action:'found',x:site.x,y:site.y,name:username});
    const city=s=>s.cities.find(c=>c.id===cityId);
    await until(page,'a completed city',s=>!city(s).readyAt);
    if(base){
      for(const resource of ['steel','machinery']) await post(host,'admin',{op:'grant',cityId,resource,amount:40});
      const tiles=around(site);
      for(const [i,type] of ['wind','barracks','armory'].entries()){
        const {x,y}=tiles[i];
        await post(page,'action',{action:'build',cityId,type,x,y});
      }
      await until(page,'armory production',s=>city(s).stock.equipment>=6);
    }
    await page.goto(url);
    await click(page,nav);
    await visible(page,menu('corps'));
    return page;
  }
  try {
    await post(host,'login',{username:'root',password});
    await changeMode(true);
    await post(host,'admin',{op:'settings',values:{
      'rules.foundingSeconds':1,'rules.cycleSeconds':4,'rules.tickSeconds':1,
      'buildings.barracks.time':1,'buildings.armory.time':1,'buildings.wind.time':1
    }});
    await post(host,'admin',{op:'timeScale',value:4});
    const a=await player('城防工坊','zh-CN',1440,true);
    const b=await player('Outfitters','en-US',390);
    await click(a,menu('supply'));
    await inspect(a,'military-supply');
    await click(a,menu('corps'));
    await click(a,'#mil-recruit');
    await a.locator('#mil-recruit-form [name=name]').fill('青松卫队');
    await click(a,'[data-mil-size="12"]');
    await visible(a,'#mil-confirm-recruit:enabled');
    assert.match(await a.locator('[data-mil-quote]').innerText(),/岗位缺口/);
    await inspect(a,'military-recruit','#dialog-content');
    await send(a,'#mil-confirm-recruit','militaryRecruit');
    await visible(a,'[data-mil-order]');
    assert.ok(await a.locator('[data-mil-restock]').isDisabled());
    await inspect(a,'military-roster');
    await click(a,'[data-mil-policy]');
    await a.locator('#mil-policy-form [name=budget]').fill('35');
    await a.locator('#mil-policy-form [name=templateName]').fill('巡防');
    await send(a,'#mil-save-template','militaryTemplate');
    await visible(a,'[data-mil-template="1"]');
    await click(a,'[data-mil-template="1"]');
    await send(a,'#mil-save-policy','militaryPolicy');
    assert.equal((await state(a)).military.corps[0].policy.budget,35);
    await click(a,'[data-mil-order]');
    await visible(a,'#mil-confirm-order:enabled');
    await inspect(a,'military-order','#military-plan');
    await click(a,'#mil-cancel-order');
    await visible(a,'#open-planning');
    assert.equal((await state(a)).military.corps[0].mission,null);
    await click(a,nav);
    await a.setViewportSize({width:390,height:844});
    await click(a,'[data-mil-order]');
    await click(a,'[data-mil-kind=guard]');
    await visible(a,'#mil-confirm-order:enabled');
    await inspect(a,'military-guard-mobile','#military-plan');
    await send(a,'#mil-confirm-order','militaryOrder');
    await click(a,'[data-mil-recall]');
    await send(a,'#mil-confirm-manage','militaryRecall');
    await click(a,'[data-mil-order]');
    await visible(a,'#mil-confirm-order:enabled');
    await inspect(a,'military-order-mobile','#military-plan');
    await send(a,'#mil-confirm-order','militaryOrder');
    await until(a,'outpost battle and return',s=>s.military.reports.some(r=>r.kind==='attack'&&r.success));
    await click(a,menu('reports'));
    await visible(a,'#military-panel .mil-unit:nth-child(2)');
    await inspect(a,'military-reports-mobile');
    await a.locator('[data-mil-report]').first().click();
    await visible(a,'#world-panel:not([inert]) #map');
    await click(a,nav);
    await click(a,menu('corps'));
    await click(a,'[data-mil-restock]');
    const expected=await a.locator('[data-mil-cost] b').allTextContents();
    const replenished=await send(a,'#mil-confirm-manage','militaryResupply');
    assert.deepEqual(expected.map(Number),Object.values(replenished.cost));
    await click(a,'[data-mil-order]');
    await click(a,'[data-mil-kind=escort]');
    await visible(a,'#mil-confirm-order:enabled');
    await inspect(a,'military-escort-mobile','#military-plan');
    assert.ok(await a.locator('.mil-plan-body').evaluate(el=>el.scrollHeight<=el.clientHeight+1),
      'The mobile invitation should show both the cargo and the full quote');
    await send(a,'#mil-confirm-order','militaryOrder');
    await click(b,menu('escorts'));
    await visible(b,'[data-mil-supply]');
    await inspect(b,'military-requests-en');
    await click(b,'[data-mil-supply]');
    await visible(b,'#mil-confirm-delivery:enabled');
    await inspect(b,'military-delivery-en','#dialog-content');
    const trip=await send(b,'#mil-confirm-delivery','militarySupply');
    const completed=await until(a,'joint escort reward',s=>s.military.reports[0]?.kind==='escort');
    const delivered=(await state(b)).military;
    const report=completed.military.reports[0];
    assert.equal(report.success,true);
    assert.equal(delivered.reports[0].id,report.id);
    assert.equal(delivered.reports[0].role,'supplier');
    assert.deepEqual(delivered.reports[0].cargo,trip.cargo);
    assert.equal(delivered.reports[0].fee,trip.fee);
    assert.equal(delivered.corps.length,0);
    assert.ok(delivered.reports[0].reward>0 && report.reward>0);
    await click(b,menu('reports'));
    await visible(b,'[data-mil-report]');
    await inspect(b,'military-reports-en');
    await a.setViewportSize({width:1440,height:900});
    await click(a,menu('reports'));
    await visible(a,'#military-panel .mil-unit:nth-child(3)');
    await inspect(a,'military-reports');
    await a.locator('[data-mil-report]').first().click();
    await visible(a,'#world-panel:not([inert]) #map');
    await click(a,'#profile');
    await click(a,'#user-menu .language');
    await visible(a,'html[lang=en] #profile');
    await click(a,nav);
    await click(a,menu('corps'));
    await click(a,'[data-mil-order]');
    await click(a,'[data-mil-kind=guard]');
    await visible(a,'#mil-confirm-order:enabled');
    assert.equal(await a.locator('#mil-confirm-order').innerText(),'Post guard');
    await inspect(a,'military-guard-en','#military-plan');
    await send(a,'#mil-confirm-order','militaryOrder');
    await click(a,'[data-mil-recall]');
    await send(a,'#mil-confirm-manage','militaryRecall');
    await click(a,'[data-mil-disband]');
    await send(a,'#mil-confirm-manage','militaryDisband');
    assert.equal((await state(a)).military.corps.length,0);
    await changeMode(false);
    await a.locator(nav).waitFor({state:'hidden'});
    assert.deepEqual(errors,[]);
    console.log('2.4 军团双账号联测通过（军械生产、征兵、方针、地图预览与取消、驻防撤回、中立战斗、护送补给及战报）');
  } finally {
    for(const page of pages) await page.close();
    await host.close();
  }
}
