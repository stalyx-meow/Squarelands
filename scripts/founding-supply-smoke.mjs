import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

// Exercise the player-facing founding dialog against the disposable smoke server.
export async function checkFoundingSupply(browser,url,password){
  const host=await browser.newContext();
  const state=async page=>(await page.request.get(url+'/api/state')).json();
  async function post(page,path,data){
    const res=await page.request.post(`${url}/api/${path}`,{data});
    assert.ok(res.ok(),await res.text());return (await res.json()).result;
  }
  const admin=p=>post(host,'admin',p);
  async function check(mobile){
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:900},locale:mobile?'en-US':'zh-CN',hasTouch:mobile});
    const errors=[],requests=[];
    const click=selector=>page.locator(selector).click();
    const action=(action,p)=>post(page,'action',{action,...p});
    const founding=req=>req.url()===url+'/api/action'&&req.postDataJSON()?.action==='found';
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',req=>{if(founding(req))requests.push(req.postDataJSON());});
    async function until(condition){
      const end=Date.now()+15000;
      while(Date.now()<end){const s=await state(page);if(condition(s))return s;await wait(200);}
      assert.fail('Timed out waiting for city founding');
    }
    try{
      await post(page,'register',{username:mobile?'FoundingBay':'建城联测',password:'temporary-founding-only'});
      const {world,claims,cities}=await state(page);
      const {minX,minY,width,height}=world;
      const distance=t=>Math.abs(t.x-minX-width/2)+Math.abs(t.y-minY-height/2);
      const {x,y}=world.tiles.sort((a,b)=>distance(a)-distance(b)).find(({x,y})=>
        x>=minX+13&&x<minX+width-5&&y>=minY+5&&y<minY+height-5&&[0,4,8].every(dx=>
          !claims[`${x-dx},${y}`]&&cities.every(c=>Math.max(Math.abs(c.x-x+dx),Math.abs(c.y-y))>=3)));
      for(const dx of [0,4,8])await admin({op:'tile',x:x-dx,y,terrain:'plain'});
      async function found(name,x,sourceCityId){
        const cityId=await action('found',{name,x,y,sourceCityId});
        await until(s=>s.cities.some(c=>c.id===cityId&&!c.readyAt));
        await action('autoSupply',{cityId,value:false});return cityId;
      }
      const donor=await found(mobile?'North Port':'北港',x-8);
      const sourceName=mobile?'East Bay':'东湾',source=await found(sourceName,x-4,donor);
      await admin({op:'grant',cityId:source,resource:'money',amount:900});
      await action('shop',{cityId:source,resource:'stone',side:'sell',amount:10});
      const before=await state(page);
      const stone=(s,id)=>s.cities.find(c=>c.id===id).stock.stone;
      assert.equal(stone(before,source),before.settings.rules.foundingCost.stone-10);

      await page.goto(url);await click('[data-trail-stop]');
      await click('#choose-city');await click(`#city-list [data-city="${source}"]`);
      await click('#fit-map');
      const point=await page.evaluate(({x,y,minX,minY,width,height})=>{
        const top=document.querySelector('.hud').getBoundingClientRect().bottom+10;
        const bottom=document.querySelector('#nav').getBoundingClientRect().top-10;
        const scale=Math.min((bottom-top)/height,(innerWidth-24)/width);
        return [innerWidth/2+(x-minX+.5-width/2)*scale,(top+bottom)/2+(y-minY+.5-height/2)*scale];
      },{x,y,minX,minY,width,height});
      if(mobile)await page.touchscreen.tap(...point);else await page.mouse.click(...point);
      await click('#inspect-found');
      const name=mobile?'Silver Falls':'云溪',input=page.locator('#found-form [name=name]');
      const select=page.locator('#found-form [name=sourceCityId]');
      await input.fill(name);assert.equal(await select.inputValue(),source);
      await page.locator('#found-supply:enabled').waitFor();
      await select.selectOption(donor);
      await page.locator('#found-options').waitFor({state:'hidden'});
      await page.locator('#found-confirm:enabled').waitFor();
      await select.selectOption(source);
      for(const id of ['#found-supply','#found-market'])await page.locator(id+':enabled').waitFor();
      assert.match(await page.locator('#found-options').innerText(),mobile?/Stone 10\b/:/石料 10\b/);
      await input.press('Enter');
      assert.equal(await input.inputValue(),name);assert.equal(await select.inputValue(),source);
      assert.ok(await page.locator('#dialog-content').evaluate(n=>n.scrollWidth<=n.clientWidth+2));
      const dir=process.env.SQUARELANDS_SCREENSHOTS;
      if(dir){await mkdir(dir,{recursive:true});await page.screenshot({path:join(dir,`founding-${mobile?'mobile':'desktop'}.png`),animations:'disabled',style:'#toasts { visibility:hidden }'});}
      assert.equal(requests.length,0,'Enter must not commit a purchase or transfer');
      const [res]=await Promise.all([page.waitForResponse(r=>founding(r.request())),click(mobile?'#found-market':'#found-supply')]);
      assert.ok(res.ok(),await res.text());
      const {result}=await res.json();
      assert.equal(requests.length,1);
      assert.equal(requests[0].shortageMode,mobile?'market':'supply');
      assert.deepEqual(mobile?requests[0].expectedSupply.items:requests[0].expectedSupply.loads[0].cargo,{stone:10});
      if(mobile)assert.equal(typeof result,'string');else assert.equal(result.pending,true);
      await page.locator('#dialog').waitFor({state:'hidden'});
      await page.locator('#current-city strong').filter({hasText:mobile?name:sourceName}).waitFor();
      const after=await until(s=>s.cities.some(c=>c.x===x&&c.y===y&&c.name===name&&c.owner===s.user.id));
      assert.equal(after.pendingActions.length,0);
      assert.equal(stone(after,donor),stone(before,donor)-(mobile?0:10));
      assert.equal(stone(after,source),0);
      assert.equal(after.economy.books[source].total['-shop']||0,mobile?requests[0].expectedSupply.cost*100:0);
      assert.deepEqual(errors,[]);
    }finally{await page.close();}
  }
  try{
    await post(host,'login',{username:'root',password});
    const original=await state(host);
    try{
      await admin({op:'settings',values:{'rules.foundingSeconds':1}});
      await admin({op:'timeScale',value:4});
      await admin({op:'refreshShop'});
      await check(false);await check(true);
    }finally{
      await admin({op:'settings',values:{'rules.foundingSeconds':original.settings.rules.foundingSeconds}});
      await admin({op:'timeScale',value:original.resumeTimeScale});
    }
  }finally{await host.close();}
  console.log('建城补货联测通过（切换物资城、保留名称与选址、跨城调拨和商城购买）');
}
