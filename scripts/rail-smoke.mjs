import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

// A disposable three-city corridor. The two middle platforms share a warehouse
// but have no connecting track, so crossing the border requires a transfer.
export async function checkRail(browser,url,password) {
  const host=await browser.newContext();
  const a=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});
  const b=await browser.newPage({viewport:{width:390,height:844},locale:'en-US',hasTouch:true});
  const errors=[];
  for(const page of [a,b]) {
    page.on('pageerror',err=>errors.push(err.message));
    page.setDefaultTimeout(12000);
  }
  const state=async page=>(await page.request.get(url+'/api/state')).json();
  const click=(page,selector)=>page.locator(selector).click();
  const show=(page,selector)=>page.locator(selector).waitFor({state:'visible'});
  const closed=page=>page.locator('#dialog').waitFor({state:'hidden'});
  const panel='#nav [data-tab=logistics]';
  async function post(page,path,data) {
    const res=await page.request.post(url+'/api/'+path,{data});
    assert.ok(res.ok(),await res.text());
    return (await res.json()).result;
  }
  async function send(page,selector,action) {
    const [res]=await Promise.all([
      page.waitForResponse(r=>r.url()===url+'/api/action' && r.request().postDataJSON()?.action===action),
      click(page,selector)
    ]);
    assert.ok(res.ok(),await res.text());
    return (await res.json()).result;
  }
  async function until(page,description,test) {
    const end=Date.now()+14000;
    while(Date.now()<end) {
      const s=await state(page);
      if(test(s)) return s;
      await wait(250);
    }
    assert.fail('Timed out waiting for '+description);
  }
  async function inspect(page,name,selector='#dialog-content') {
    assert.deepEqual(errors,[]);
    const overflow=await page.locator(selector).evaluate(el=>el.scrollWidth-el.clientWidth);
    assert.ok(overflow<=2,`${name} overflow: ${overflow}px`);
    const dir=process.env.SQUARELANDS_SCREENSHOTS;
    if (dir) {
      await mkdir(dir,{recursive:true});
      await page.screenshot({path:join(dir,name+'.png'),animations:'disabled',style:'#toasts { visibility:hidden }'});
    }
  }
  // Use the row through the wind turbine so the removal test covers both
  // layers. Each pass must keep the tool active and clear the previous draft.
  async function checkRailTools(page,cityId,mobile) {
    await post(host,'admin',{op:'grant',cityId,resource:'steel',amount:3});
    await page.goto(url);
    await click(page,'#open-planning');
    await click(page,'[data-tool=rail]');
    const initial=await state(page);
    const city=initial.cities.find(c=>c.id===cityId);
    const turbine=city.buildings.find(b=>b.type==='wind');
    const row=[-1,0,1].map(dx=>`${city.x+dx},${city.y+1}`);
    const grades=s=>row.map(key=>s.rails[key] ? s.rails[key].level||1 : 0);
    assert.deepEqual(grades(initial),[0,0,0]);
    // Playwright exposes single taps directly. Use Chrome touch events for drags.
    const touch=mobile && await page.context().newCDPSession(page);
    async function commit(button,removal=false) {
      const result=await send(page,removal?'#plan-remove-confirm':'#plan-confirm','plan');
      await page.locator('#plan-estimate :is(.plan-total,.plan-removal)').waitFor({state:'hidden'});
      await show(page,'#planning-panel [data-cmd=undo]:disabled');
      await show(page,'#plan-confirm:disabled');
      await show(page,`${button}[aria-pressed=true]`);
      return result;
    }
    for (const [mode,level] of [['rail',1],['railUpgrade',2],['removeRail',0]]) {
      const button=`[data-rail-mode=${mode}]`;
      await click(page,button);
      await click(page,'#center-map');
      // Center map uses the area between the HUD, planning sheet and nav.
      const sheet=await page.locator('#planning-panel').boundingBox();
      const hud=await page.locator('.hud').boundingBox();
      const nav=await page.locator('#nav').boundingBox();
      const x=(mobile?page.viewportSize().width:sheet.x)/2;
      const y=(hud.y+hud.height+(mobile?sheet.y:nav.y))/2+50;
      if(level===1) {
        // First lay one tile, then draw across it without paying twice or upgrading it.
        if(mobile)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
        await show(page,'#plan-confirm:enabled');
        await click(page,'#planning-panel [data-cmd=undo]');
        await show(page,'#plan-confirm:disabled');
        await click(page,'#planning-panel [data-cmd=redo]');
        assert.equal((await commit(button)).count,1);
        assert.deepEqual(grades(await state(page)),[0,1,0]);
      }
      if(touch) {
        await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x-50,y}]});
        await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+50,y}]});
        await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      } else {
        await page.mouse.move(x-50,y);
        await page.mouse.down();
        await page.mouse.move(x+50,y,{steps:5});
        await page.mouse.up();
      }
      await show(page,'#plan-confirm:enabled');
      await inspect(page,`rail-${mode}-${mobile?'mobile':'desktop'}`,'#planning-panel');
      if (!level) {
        await click(page,'#plan-confirm');
        await show(page,'#plan-remove-confirm');
        assert.deepEqual(grades(await state(page)),[2,2,2]);
        await click(page,'#plan-remove-cancel');
        await closed(page);
        await click(page,'#plan-confirm');
      }
      const result=await commit(button,!level);
      assert.equal(result.count,level===1?2:3);
      if (level===1) assert.deepEqual(result.cost,{money:40,iron:4,stone:6});
      if (level===2) assert.deepEqual(result.cost,{money:54,steel:3});
      if (!level) assert.equal(result.removal.buildings,0);
      const after=await state(page);
      assert.deepEqual(grades(after),[level,level,level]);
      assert.ok(after.cities.find(c=>c.id===cityId).buildings.some(b=>b.id===turbine.id));
      // Tile details should open the right city and mode without selecting
      // or modifying a tile. A fresh draft cannot accidentally repeat work.
      if(level===1 || level===0){
        await click(page,'#planning-panel [data-cmd=close]');
        await click(page,'#center-map');
        const centerX=page.viewportSize().width/2;
        const rowY=(hud.y+hud.height+nav.y)/2+50;
        if(mobile)await page.touchscreen.tap(centerX,rowY);else await page.mouse.click(centerX,rowY);
        await click(page,'#tile-rail-plan');
        await show(page,`[data-rail-mode=${level?'railUpgrade':'rail'}][aria-pressed=true]`);
        await show(page,'#plan-confirm:disabled');
        assert.equal(await page.locator('#planning-panel header strong').innerText(),city.name);
      }
    }
    if(touch)await touch.detach();
    await click(page,'#planning-panel [data-cmd=close]');
  }
  try {
    await post(host,'login',{username:'root',password});
    await post(host,'admin',{op:'settings',values:{'rules.foundingSeconds':1,'rules.tickSeconds':1,'rules.cycleSeconds':30}});
    await post(host,'admin',{op:'timeScale',value:4});
    await post(a,'register',{username:'江海货运',password:'temporary-rail-test'});
    await post(b,'register',{username:'WestRail',password:'temporary-rail-test'});
    const {world,claims,cities}=await state(a);
    // Allow room to center all three cities at either screen width.
    const point=world.tiles.find(({x,y})=>x>=world.minX+11 && x+11<world.minX+world.width && y>=world.minY+8 && y+8<world.minY+world.height &&
      cities.every(c=>Math.abs(c.y-y)>2 || c.x<x-2 || c.x>x+8) &&
      [0,3,6].every(dx=>[-1,0,1].every(i=>!claims[`${x+dx+i},${y}`] && !claims[`${x+dx+i},${y+1}`])));
    assert.ok(point,'No free three-city corridor');
    const {x,y}=point;
    for (const dx of [0,3,6]) await post(host,'admin',{op:'tile',terrain:'plain',x:x+dx,y});
    const found=(page,name,dx,sourceCityId)=>post(page,'action',{action:'found',x:x+dx,y,name,sourceCityId});
    const ready=(page,id)=>until(page,'city completion',s=>s.cities.some(c=>c.id===id&&!c.readyAt));
    const origin=await found(a,'云岚矿区',0);
    const hub=await found(b,'West Junction',3);
    await ready(a,origin);
    const destination=await found(a,'青川港',6,origin);
    await ready(a,destination);
    await a.goto(url);
    await click(a,panel);
    await click(a,'#rail-schedule');
    await click(a,`[data-rail-plan="${destination}"]`);
    await show(a,'#plan-building[data-building=station]');
    assert.equal(await a.locator('#current-city strong').innerText(),'青川港');
    await click(a,'#planning-panel [data-cmd=close]');
    for(const [page,cityId,dx,stops] of [[a,origin,0,[1]],[b,hub,3,[2,4]],[a,destination,6,[5]]]) {
      await post(page,'action',{action:'autoSupply',cityId,value:false});
      await post(host,'admin',{op:'tile',terrain:'plain',x:x+dx,y:y+1,buildingType:'wind'});
      for (const offset of stops) {
        await post(host,'admin',{op:'tile',terrain:'plain',x:x+offset,y,buildingType:'station',rail:true});
      }
    }
    await post(host,'admin',{op:'grant',cityId:hub,resource:'steel',amount:2});
    await b.goto(url);
    await click(b,panel);
    await click(b,'#rail-manage');
    await inspect(b,'rail-manage-en-mobile');
    await click(b,'[data-rail-upgrade="2"]');
    await send(b,'#rail-confirm-upgrade','railUpgrade');
    await show(b,'[data-rail-upgrade="3"]:disabled');
    assert.deepEqual((await state(b)).railway.policies[hub].tracks,[0,2,0,0]);
    for(const access of ['public','permit']) {
      if(access==='permit') await click(b,'#rail-manage');
      await b.locator('#rail-policy-form [name=access]').selectOption(access);
      await b.locator('#rail-policy-form [name=fee]').fill('7');
      await send(b,'#rail-policy-form button','railPolicy');
      await closed(b);
      assert.equal((await state(a)).railway.policies[hub].access,access);
    }
    await a.goto(url);
    await click(a,panel);
    await click(a,'#rail-network');
    await click(a,`[data-rail-request="${hub}"]`);
    await a.locator('#rail-request-form [name=fee]').fill('3');
    await send(a,'#rail-request-form button','railRequest');
    await show(a,'[data-rail-revoke]');
    await click(a,'#close-dialog');
    await show(b,'#rail-network:has-text("(1)")');
    await click(b,'#rail-network');
    await inspect(b,'rail-permit-en-mobile');
    await send(b,'[data-rail-approve]','railResponse');
    await show(b,'[data-rail-revoke]');
    await click(a,'#rail-schedule');
    const form=a.locator('#rail-schedule-form');
    const field=name=>form.locator(`[name=${name}]`);
    assert.equal(await field('to').inputValue(),destination);
    await field('interval').fill('10');
    await field('capacity').fill('15');
    await field('minLoad').fill('12');
    assert.equal(await field('minLoad').evaluate(el=>el.validity.customError),true);
    await a.locator('#rail-items select').first().selectOption('wood');
    await click(a,'#rail-add');
    await a.locator('#rail-items select').last().selectOption('stone');
    await a.locator('#rail-items [data-raise]').last().click();
    await show(a,'#rail-estimate:has-text("服务费 3")');
    assert.match(await a.locator('#rail-estimate').innerText(),/West Junction/);
    await inspect(a,'rail-timetable');
    await send(a,'#rail-schedule-form [type=submit]','railSchedule');
    await closed(a);
    const first=await until(a,'a scheduled rail shipment',s=>s.shipments.some(v=>v.lineId&&v.mode==='rail'));
    const train=first.shipments.find(v=>v.lineId);
    assert.deepEqual(train.cargo,{stone:10,wood:5});
    assert.equal(train.serviceFee,3);
    assert.deepEqual(train.hubs.map(h=>h.cityId),[hub,hub]);
    await show(a,'.rail-line:has-text("铁路发车")');
    assert.match(await a.locator('.rail-line').innerText(),/下一班.*上一班/s);
    await inspect(a,'rail-network','#logistics-panel');
    await send(a,'[data-rail-toggle]','railToggle');
    await show(a,'.rail-line:has-text("已暂停")');
    await send(b,'[data-rail-revoke]','railRevoke');
    await b.locator('[data-rail-revoke]').waitFor({state:'hidden'});
    const operator=await state(b);
    assert.equal(operator.shipments.length,0,'Transit cities must not see cargo');
    assert.ok(operator.economy.books[hub].total['+railService']>=300);
    await a.setViewportSize({width:390,height:844});
    await click(a,'[data-rail-edit]');
    await show(a,'#rail-estimate:has-text("公路回退")');
    await inspect(a,'rail-timetable-mobile');
    await field('feeCap').fill('90');
    await send(a,'#rail-schedule-form [type=submit]','railSchedule');
    await closed(a);
    await send(a,'[data-rail-toggle]','railToggle');
    await show(a,'.rail-line:has-text("已转公路")');
    await inspect(a,'rail-network-mobile','#logistics-panel');
    await click(a,'[data-rail-delete]');
    await send(a,'#rail-confirm-delete','railDelete');
    await closed(a);
    const final=await until(a,'all dispatched cargo',s=>s.shipments.every(v=>!v.lineId||v.status==='arrived'));
    assert.equal(final.railway.schedules.length,0);
    assert.ok(final.shipments.some(v=>v.lineId&&v.mode==='road'&&v.serviceFee===0));
    assert.ok(final.shipments.every(v=>!v.lineId||v.received===v.amount));
    await a.setViewportSize({width:1440,height:900});
    await checkRailTools(a,origin,false);
    await checkRailTools(b,hub,true);
    console.log('铁路规划联测通过（连续铺轨、升级、拆除复核与同格建筑保留）');
    assert.deepEqual(errors,[]);
    console.log('2.4 铁路双账号联测通过（双轨、跨境许可、收费换乘、按优先级装载、暂停恢复、撤权回退与到货）');
  } finally {
    await Promise.all([a.close(),b.close(),host.close()]);
  }
}
