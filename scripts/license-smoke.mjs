import assert from 'node:assert/strict';

// Run last in the disposable web-test world. Build two fully staffed campuses
// and exercise both directions of trade in independent browser sessions.
export async function checkLicenses(browser,url,rootPassword) {
  const pages = [], errors = [];
  const host = await browser.newContext();
  const state = async page => (await page.request.get(url+'/api/state')).json();
  async function post(context,path,data) {
    const response = await context.request.post(url+'/api/'+path,{data});
    assert.ok(response.ok(),await response.text());
    return (await response.json()).result;
  }
  async function width(page, selector) {
    const excess = await page.locator(selector).evaluate(node=>node.scrollWidth-node.clientWidth);
    assert.ok(excess<=2,`${selector} overflows by ${excess}px`);
  }
  async function setup(username,locale,widthPx) {
    const page = await browser.newPage({viewport:{width:widthPx,height:860},locale});
    pages.push(page);
    page.setDefaultTimeout(20000);
    page.on('pageerror',e=>errors.push(e.message));
    await post(page,'register',{username,password:'license-smoke-23'});
    const {world,cities,claims} = await state(page);
    const types = ['wind','school','laboratory','school','laboratory'];
    const sites = world.tiles.filter(t=>!['river','lake','ocean'].includes(t.terrain) && !claims[t.x+','+t.y]);
    const around = c => sites.filter(t=>Math.max(Math.abs(t.x-c.x),Math.abs(t.y-c.y))===1);
    const site = sites.find(t=>['plain','hill','plateau'].includes(t.terrain)
      && cities.every(c=>Math.max(Math.abs(c.x-t.x),Math.abs(c.y-t.y))>=4)
      && around(t).length>=types.length);
    assert.ok(site);
    const cityId = await post(page,'action',{action:'found',x:site.x,y:site.y,name:username});
    async function ready(count) {
      const until=Date.now()+10000;
      while (Date.now()<until) {
        const city=(await state(page)).cities.find(c=>c.id===cityId);
        if (!city.readyAt && city.buildings.filter(b=>!b.readyAt).length===count) return;
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      assert.fail('Test campus not completed');
    }
    await ready(0);
    const tiles=around(site);
    for (const [i,type] of types.entries()) {
      const {x,y}=tiles[i];
      await post(page,'action',{action:'build',cityId,type,x,y});
    }
    await ready(types.length);
    await page.goto(url);
    await page.locator('#nav [data-tab=cities]').click();
    await page.locator('[data-section=research]').click();
    await width(page,'#cities-panel');
    return page;
  }
  async function submit(page,selector,action) {
    const task=page.waitForResponse(r=>r.url()===url+'/api/action' && r.request().postDataJSON()?.action===action);
    await page.locator(selector).click();
    const result=await task;
    assert.ok(result.ok(),await result.text());
  }
  async function research(page,id) {
    await page.locator(`[data-research="${id}"]`).click();
    await submit(page,'#start-research','startResearch');
    await page.locator(`[data-research="${id}"].known`).waitFor();
  }
  async function list(page,id,want) {
    await page.locator(`[data-research="${id}"]`).click();
    await page.locator('#offer-license').click();
    if (want) {
      await page.locator('[name=mode][value=swap] + span').click();
      await page.locator(`[name=want][value="${want}"] + span`).click();
    } else await page.locator('#license-price input').fill('73');
    await width(page,'#dialog-content');
    await submit(page,'#license-form [type=submit]','offerLicense');
    await page.locator('.research-licenses').waitFor();
    await page.locator('#close-dialog').click();
  }
  async function accept(page,id) {
    await page.locator('#open-licenses').filter({hasText:/· 1$/}).click();
    await page.locator('[data-license]').click();
    await width(page,'#dialog-content');
    await submit(page,'#accept-license','acceptLicense');
    await page.locator(`[data-research="${id}"].known`).waitFor();
  }
  try {
    await post(host,'login',{username:'root',password:rootPassword});
    await post(host,'admin',{op:'settings',values:{'rules.foundingSeconds':1,'rules.cycleSeconds':30,'rules.tickSeconds':1,
      'buildings.wind.time':1,'buildings.school.time':1,'buildings.laboratory.time':1}});
    await post(host,'admin',{op:'timeScale',value:4});
    const a=await setup('青岚学社','zh-CN',1440), b=await setup('Institute','en-US',390);
    await Promise.all([research(a,'irrigation'),research(b,'smelting')]);
    await list(a,'irrigation');
    await accept(b,'irrigation');
    await research(a,'education');
    await list(b,'smelting','education');
    await accept(a,'smelting');
    const first=await state(a), second=await state(b);
    assert.deepEqual(first.research.licensed,['smelting']);
    assert.deepEqual(second.research.licensed,['irrigation','education']);
    assert.equal(first.research.offers.length,0);
    assert.equal(Object.values(first.economy.books)[0].total['+license'],7300);
    assert.equal(Object.values(second.economy.books)[0].total['-license'],7300);
    assert.deepEqual(errors,[]);
    console.log('2.3 双账号技术授权联测通过（付费购买、双向互换与收支核对）');
  } finally {
    for (const page of pages) await page.close();
    await host.close();
  }
}
