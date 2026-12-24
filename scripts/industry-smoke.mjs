import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Run only inside web-smoke's disposable world. Keep real upgrade and research
// durations, run the simulation at 4× and overlap construction with research.
export async function checkIndustry(browser,url,password){
  const page=await browser.newPage({viewport:{width:1440,height:960},locale:'zh-CN'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(15000);
  const post=async(endpoint,data)=>{
    const res=await page.request.post(url+'/api/'+endpoint,{data});
    assert.ok(res.ok(),await res.text());
    return (await res.json()).result;
  };
  const state=async()=> (await page.request.get(url+'/api/state')).json();
  const click=selector=>page.locator(selector).click();
  const show=selector=>page.locator(selector).waitFor({state:'visible'});
  async function inspect(name,selector='#cities-panel'){
    assert.deepEqual(errors,[]);
    const excess=await page.locator(selector).evaluate(el=>el.scrollWidth-el.clientWidth);
    assert.ok(excess<=2,`${name} overflows by ${excess}px`);
    const directory=process.env.SQUARELANDS_SCREENSHOTS;
    if(directory){
      await mkdir(directory,{recursive:true});
      await page.screenshot({path:join(directory,name+'.png')});
    }
  }
  try{
    await post('login',{username:'root',password});
    await post('admin',{op:'timeScale',value:4});
    const types=['wind','school','laboratory','farm'];
    await post('admin',{op:'settings',values:{
      'rules.foundingSeconds':1,'rules.cycleSeconds':30,'rules.tickSeconds':1,
      ...Object.fromEntries(types.map(type=>['buildings.'+type+'.time',1]))
    }});
    const {world,cities,claims}=await state();
    const clear=t=>!claims[t.x+','+t.y] && !['ocean','river','lake'].includes(t.terrain);
    const near=(a,b)=>Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
    const site=world.tiles.find(t=>clear(t)&&t.terrain!=='mountain'&&cities.every(c=>near(t,c)>4)
      &&world.tiles.filter(n=>near(t,n)<=1&&clear(n)).length===9);
    assert.ok(site,'A free research site is required');
    const cityId=await post('action',{action:'found',x:site.x,y:site.y,name:'云岚工业港'});
    const city=async()=>(await state()).cities.find(c=>c.id===cityId);
    async function until(check){
      for(let i=0;i<75;i++){if(check(await city()))return;await delay(350);}
      assert.fail('Timed out waiting for the industrial city');
    }
    await until(c=>!c.readyAt);
    for(const resource of ['iron','stone','wood','money'])await post('admin',{op:'grant',cityId,resource,amount:resource==='money'?3200:260});
    const tiles=world.tiles.filter(n=>near(site,n)===1);
    for(const [i,type] of types.entries())await post('action',{action:'build',cityId,type,x:tiles[i].x,y:tiles[i].y});
    await post('action',{action:'upgrade',cityId});
    await until(c=>c.buildings.every(b=>!b.readyAt));
    await page.goto(url);
    await click('#nav [data-tab=cities]');
    await click('[data-section=industry]');
    assert.equal(await page.locator('[data-specialize]:disabled').count(),7);
    await click('[data-section=research]');
    assert.equal(await page.locator('[data-research]').count(),15);
    await click('[data-research=mechanics]');
    await show('#dialog .notice');
    await click('#close-dialog');
    await click('[data-research=smelting]');
    await click('#start-research');
    await show('[data-research=smelting].studying');
    await page.mouse.move(0,0);
    await page.locator('#toasts .toast').waitFor({state:'hidden'});
    await inspect('research');
    await until(c=>c.level===2);
    await post('action',{action:'upgrade',cityId});
    await click('#nav [data-tab=inventory]');
    await click('#inventory-panel .eco-forecast [data-eco-chain]');
    await show('[data-recipe=steelworks]');
    await click('[data-chain-resource=chips]');
    await show('[data-recipe=chipFab]');
    await inspect('chains','#dialog-content');
    await click('[data-chain-link=rare]');
    await show('[data-recipe=rareRefinery]');
    await click('#close-dialog');
    await click('[data-eco-chain=machinery]');
    await show('[data-recipe=machineFactory]');
    await click('#close-dialog');
    await click('#nav [data-tab=cities]');
    await click('[data-section=research]');
    await show('[data-research=smelting].known');
    await page.setViewportSize({width:390,height:844});
    await inspect('research-mobile');
    await click('[data-section=industry]');
    await until(c=>c.level===3);
    await show('[data-specialize=industry]:enabled');
    await inspect('specialization-mobile');
    await click('[data-specialize=industry]');
    await click('#confirm-specialize');
    await show('[data-specialize=industry].active');
    await page.setViewportSize({width:1440,height:960});
    await page.mouse.move(0,0);
    await page.locator('#cities-panel').evaluate(panel=>panel.scrollTop=0);
    await page.locator('#toasts .toast').waitFor({state:'hidden'});
    await inspect('specialization');
    await click('[data-specialize=transport]');
    await show('#confirm-specialize');
    assert.match(await page.locator('.industry-dialog').innerText(),/300.*90/);
    await click('#confirm-specialize');
    await page.locator('#dialog').waitFor({state:'hidden'});
    const changed=await city();
    assert.equal(changed.transition.direction,'transport');
    assert.equal(changed.specialization,'industry');
    assert.equal(await page.locator('[data-specialize]:disabled').count(),7);
    assert.equal(await page.locator('[data-specialize=transport] .industry-review').innerText(),'转型中');
    assert.equal(await page.locator('[data-specialize=mining] .industry-review').innerText(),'暂不可选');
    await click('#nav [data-tab=world]');
    await click('#open-planning');
    await click('#plan-building');
    await click('#build-tabs [data-category="工业"]');
    await show('[data-build=steelworks]:enabled');
    await show('[data-build=machineFactory]:disabled');
    assert.equal(await page.locator('[data-build=foodworks]').count(),0);
    const mill=await page.locator('[data-build=stapleMill]:enabled').innerText();
    const meat=await page.locator('[data-build=meatPlant]:enabled').innerText();
    assert.match(mill,/主食 16/);assert.match(mill,/粮食 8/);assert.doesNotMatch(mill,/生肉|肉制品/);
    assert.match(meat,/肉制品 6/);assert.match(meat,/生肉 4/);assert.doesNotMatch(meat,/粮食|主食/);
    await inspect('buildings','#dialog-content');
    await click('#close-dialog');
    // A blueprint stored before the split needs a one-tile replacement.
    const key='squarelands.layouts.1.'+(await state()).user.id;
    const layout=[{name:'旧版蓝图',pieces:[{kind:'build',type:'foodworks',x:tiles[5].x-site.x,y:tiles[5].y-site.y}]}];
    await page.evaluate(([key,value])=>localStorage.setItem(key,JSON.stringify(value)),[key,layout]);
    await click('[data-tool=layout]');
    await click('[data-cmd=load]');
    await click('[data-replace-plant=meatPlant]');
    await show('#plan-confirm:enabled');
    assert.match(await page.locator('#plan-estimate').innerText(),/肉制品 \d+/);
    assert.deepEqual(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key),layout);
    assert.deepEqual(errors,[]);
    console.log('2.3 产业网页联测通过（专业化、转型、科研、生产关系图与建造解锁）');
  } finally {await page.close();}
}
