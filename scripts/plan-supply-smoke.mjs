import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

// Save a real turbine layout and reuse it in a colony without iron. Exercise
// both payment paths using ordinary player actions on the disposable server.
export async function checkPlanSupply(browser,url,password){
  const root=await browser.newContext();
  async function post(page,path,data){
    const res=await page.request.post(`${url}/api/${path}`,{data});
    assert.ok(res.ok(),await res.text());return (await res.json()).result;
  }
  const admin=p=>post(root,'admin',p);
  try{
    await post(root,'login',{username:'root',password});
    const original=await (await root.request.get(url+'/api/state')).json();
    await admin({op:'settings',values:{'rules.foundingSeconds':1}});
    await admin({op:'timeScale',value:4});
    for(const mobile of [false,true]){
      const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:900},locale:mobile?'en-US':'zh-CN',hasTouch:mobile});
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
      const click=selector=>page.locator(selector).click();
      const state=async()=> (await page.request.get(url+'/api/state')).json();
      const action=(action,p)=>post(page,'action',{action,...p});
      async function until(cond){
        const end=Date.now()+15000;
        while(Date.now()<end){const s=await state();if(cond(s))return s;await wait(200);}
        assert.fail('Timed out waiting for blueprint construction');
      }
      try{
        await post(page,'register',{username:mobile?'BlueprintBay':'图纸联测',password:'temporary-blueprint-only'});
        const {world,claims,cities}=await state();
        const {x,y}=world.tiles.find(({x,y})=>x>=world.minX+4&&x+10<world.minX+world.width&&y>=world.minY+4&&y+5<world.minY+world.height&&
          [0,5].every(dx=>!claims[`${x+dx},${y}`]&&!claims[`${x+dx+1},${y}`]&&cities.every(c=>Math.max(Math.abs(c.x-x-dx),Math.abs(c.y-y))>=3)));
        for(const dx of [0,1,5,6])await admin({op:'tile',x:x+dx,y,terrain:'plain'});
        const found=async(name,x,sourceCityId)=>{
          const cityId=await action('found',{name,x,y,sourceCityId});
          await until(s=>s.cities.some(c=>c.id===cityId&&!c.readyAt));
          await action('autoSupply',{cityId,value:false});return cityId;
        };
        const from=await found(mobile?'North Port':'北港',x);
        // A new city restocks at the very tick it completes, before the
        // owner can turn off auto supply. Hold back the iron until then.
        await action('shop',{cityId:from,resource:'iron',amount:15,side:'sell'});
        const to=await found(mobile?'East Bay':'东湾',x+5,from);
        await admin({op:'grant',cityId:from,resource:'iron',amount:15});
        await admin({op:'tile',x:x+1,y,buildingType:'wind'});
        await admin({op:'grant',cityId:to,resource:'money',amount:700});
        await page.goto(url);
        await click('#open-planning');await click('[data-tool=layout]');await click('#plan-save button');
        await page.locator('#plan-layout').waitFor();await click('#planning-panel [data-cmd=close]');
        await click('#choose-city');await click(`#city-list [data-city="${to}"]`);
        await click('#open-planning');await click('[data-tool=layout]');await click('[data-cmd=load]');
        assert.equal(await page.locator('#plan-confirm').innerText(),mobile?'Restock':'补齐物资');
        await click('#plan-confirm');await click('#plan-source-cancel');
        await click('#plan-confirm');await page.locator('#plan-supply-review').waitFor();
        for(const selector of ['#plan-source-market','#plan-source-supply'])assert.ok(await page.locator(selector).isEnabled());
        assert.ok(await page.locator('#dialog-content').evaluate(n=>n.scrollWidth<=n.clientWidth+2));
        const dir=process.env.SQUARELANDS_SCREENSHOTS;
        if(dir){await mkdir(dir,{recursive:true});await page.screenshot({path:join(dir,`blueprint-${mobile?'mobile':'desktop'}.png`),animations:'disabled',style:'#toasts { visibility:hidden }'});}
        const [res]=await Promise.all([page.waitForResponse(r=>r.url()===url+'/api/action'&&r.request().postDataJSON()?.action==='plan'),click(mobile?'#plan-source-market':'#plan-source-supply')]);
        assert.ok(res.ok(),await res.text());
        const {result}=await res.json();
        if(mobile)assert.equal(result.count,1);else assert.equal(result.pending,true);
        await page.locator('#planning-panel').waitFor({state:'hidden'});
        const ready=await until(s=>s.cities.find(c=>c.id===to).buildings.some(b=>b.type==='wind'));
        assert.equal(ready.pendingActions.length,0);
        assert.equal(ready.cities.find(c=>c.id===from).stock.iron,mobile?45:37);
        assert.deepEqual(errors,[]);
      }finally{await page.close();}
    }
    await admin({op:'settings',values:{'rules.foundingSeconds':original.settings.rules.foundingSeconds}});
    await admin({op:'timeScale',value:original.resumeTimeScale});
  }finally{await root.close();}
  console.log('蓝图补货联测通过（缺口、取消、跨城调拨、到货复核与商城购买）');
}
