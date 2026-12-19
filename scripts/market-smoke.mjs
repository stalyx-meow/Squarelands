import assert from 'node:assert/strict';

// Use separate sessions for both parties. All order and contract actions go through the UI.
export async function checkMarket(browser,url) {
  const errors = [];
  const pages = [];
  const state = async page => (await page.request.get(url+'/api/state')).json();
  const click = (page,selector) => page.locator(selector).click();
  const tab = (page,key) => click(page,`[data-market-tab="${key}"]`);
  async function submit(page,selector,action) {
    const response = page.waitForResponse(r=>r.url()===url+'/api/action' && r.request().postDataJSON()?.action===action);
    await click(page,selector);
    const result=await response;
    assert.ok(result.ok(),await result.text());
    await page.locator('#dialog').waitFor({state:'hidden'});
    return (await result.json()).result;
  }
  async function checkWidth(page, selector) {
    const excess=await page.locator(selector).evaluate(el=>el.scrollWidth-el.clientWidth);
    assert.ok(excess<=2,`${selector} overflows by ${excess}px at ${page.viewportSize().width}px`);
  }
  async function checkSelectedHover(page,selector) {
    const selected=page.locator(selector+'[aria-pressed="true"]');
    const colors=()=>selected.evaluate(async button=>{
      await Promise.all(button.getAnimations().map(animation=>animation.finished));
      const style=getComputedStyle(button);
      return [style.backgroundColor,style.color];
    });
    await page.mouse.move(0,0);
    const before=await colors();
    await selected.hover();
    assert.deepEqual(await colors(),before,selector+' lost its selected colors on hover');
  }
  async function setup(username,width,locale) {
    const page=await browser.newPage({viewport:{width,height:860},locale});
    pages.push(page);
    page.setDefaultTimeout(12000);
    page.on('pageerror',e=>errors.push(e.message));
    const account=await page.request.post(url+'/api/register',{data:{username,password:'trade-smoke-22'}});
    assert.ok(account.ok());
    const {world,cities,claims}=await state(page);
    const site=world.tiles.find(t=>['plain','hill','plateau'].includes(t.terrain) && !claims[t.x+','+t.y]
      && cities.every(c=>Math.max(Math.abs(c.x-t.x),Math.abs(c.y-t.y))>=4));
    assert.ok(site);
    const city=await page.request.post(url+'/api/action',{data:{action:'found',name:username,x:site.x,y:site.y}});
    assert.ok(city.ok(),await city.text());
    await page.goto(url);
    await click(page,'#nav [data-tab=market]');
    await page.locator('#publish-offer:enabled').waitFor();
    await checkWidth(page,'#market-panel');
    await checkSelectedHover(page,'#market-panel [data-group]');
    return page;
  }
  async function post(page,kind,amount,price) {
    await tab(page,kind);
    await click(page,'#publish-offer');
    await click(page,'[data-goods-group="1"]');
    await click(page,'[data-goods=wood]');
    await page.locator('#offer-form [name=amount]').fill(String(amount));
    await page.locator('#offer-form [name=price]').fill(String(price));
    if (kind==='capacity') {
      await page.locator('#offer-form [name=cycles]').fill('1');
      await page.locator('#offer-form [name=allowPartial]').check();
    }
    await checkWidth(page,'#dialog-content');
    return submit(page,'#offer-form [type=submit]','offer');
  }
  try {
    const buyer=await setup('Harbor',390,'en-US'), seller=await setup('榆林',1440,'zh-CN');
    assert.equal(await buyer.locator('[data-market-tab=bid]').textContent(),'Bids');
    const bid=await post(buyer,'bid',19,4.55);
    await tab(seller,'bid');
    await click(seller,`[data-offer="${bid}"]`);
    await seller.locator('#market-order [name=amount]').fill('7');
    await seller.locator('.history-chart svg').waitFor();
    await checkSelectedHover(seller,'[data-range]');
    await submit(seller,'#buy-offer','buyOffer');
    await buyer.locator('.trade-offer').filter({hasText:'54.6'}).waitFor();
    await click(buyer,`[data-offer="${bid}"]`);
    await submit(buyer,'#cancel-offer','cancelOffer');
    await tab(buyer,'trades');
    await buyer.locator('.trade-fill').filter({hasText:'31.85'}).waitFor();
    await checkWidth(buyer,'#market-panel');
    const spot=await post(seller,'spot',30,1);
    await tab(buyer,'spot');
    await buyer.locator(`[data-offer="${spot}"]`).waitFor();
    await tab(buyer,'shop');
    await click(buyer,'[data-compare=wood]');
    await buyer.locator('#market-order [name=amount]').fill('15');
    await buyer.locator('.trade-quote').filter({hasText:'Goods 15 '}).waitFor();
    await checkSelectedHover(buyer,'[data-sort]');
    for(const range of ['1d','1w','1h']) {
      await click(buyer,`[data-range="${range}"]`);
      await buyer.locator('.history-chart .history-player circle').first().waitFor();
    }
    await click(buyer,'[data-sort=seconds]');
    await checkSelectedHover(buyer,'[data-sort]');
    assert.match(await buyer.locator('.trade-quote').first().innerText(),/Official shop/);
    await click(buyer,'[data-sort=total]');
    await click(buyer,'[data-quote="0"]');
    await checkWidth(buyer,'#dialog-content');
    await submit(buyer,'#buy-offer','buyOffer');
    assert.equal((await state(buyer)).offers.find(o=>o.id===spot).amount,15);
    const offer=await post(seller,'capacity',240,1);
    await tab(buyer,'capacity');
    await click(buyer,`[data-offer="${offer}"]`);
    await submit(buyer,'#buy-offer','buyOffer');
    await tab(buyer,'contracts');
    await tab(seller,'contracts');
    await click(buyer,'[data-renew=propose]');
    await submit(buyer,'#renew-form [type=submit]','renewContract');
    await click(seller,'[data-renew=accept]');
    await submit(seller,'#renew-form [type=submit]','renewContract');
    await buyer.locator('.trade-contract').last().locator('summary').click();
    await buyer.locator('.trade-contract').last().locator('.trade-cycle').filter({hasText:'Partial'}).waitFor();
    const {contracts,trades} = await state(buyer);
    assert.equal(contracts.length,2);
    assert.equal(contracts[0].history[0].amount,183);
    assert.equal(contracts[0].renewedId,contracts[1].id);
    assert.equal(trades.length,2);
    await checkWidth(buyer,'#market-panel');
    assert.deepEqual(errors,[]);
    console.log('2.2 双账号网页联测通过（求购、撤单、比价、行情、部分履约及续约）');
  } catch (error) {
    for (const page of pages) console.error(await page.locator('body').innerText().then(s=>s.slice(-900)));
    console.error(errors);
    throw error;
  } finally {
    await Promise.all(pages.map(page=>page.close()));
  }
}
