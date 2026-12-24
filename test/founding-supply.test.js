import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { shopCents } from '../server/shop.js';
import { payment } from '../shared/money.js';
import { quoteFoundingSupply } from '../server/planning.js';

const owner={id:'owner',role:'player',username:'林'};
function setup(){
  const g=new Game(createState(54));
  g.refreshShop();
  for(const tile of g.state.world.tiles)tile.terrain='plain';
  const source=g.city(owner,g.action(owner,'found',{x:6,y:6,name:'西安'}));
  source.readyAt=null;
  const donor=g.city(owner,g.action(owner,'found',{x:12,y:6,name:'兰州',sourceCityId:source.id}));
  donor.readyAt=null;delete donor.foundingSource;source.transportWorkers=0;
  source.autoSupply=donor.autoSupply=false;
  Object.assign(donor.stock,{money:1000,wood:180,stone:200,iron:50});
  Object.assign(source.stock,{wood:66.5,stone:50});
  const site={x:19,y:6,name:'成都',sourceCityId:source.id};
  const found=(shortageMode,expectedSupply)=>g.action(owner,'found',{...site,shortageMode,expectedSupply});
  const quote=()=>quoteFoundingSupply(g,owner,site);
  return {g,source,donor,site,found,quote};
}

test('founding quotes are read-only, use server costs and require a completed city owned by the player',()=>{
  const {g,source,site,quote}=setup();
  const before=structuredClone(g.state);
  const {shortfall,market,supply}=quoteFoundingSupply(g,owner,{...site,cost:{},shortfall:{}});
  assert.deepEqual(shortfall,{wood:3.5,stone:10});
  assert.deepEqual(market.items,{wood:4,stone:10});
  assert.deepEqual(supply.loads[0].cargo,market.items);
  assert.ok(supply.fee>0 && supply.seconds>0);
  assert.deepEqual(g.state,before);
  assert.throws(()=>quoteFoundingSupply(g,{id:'guest'},site),/属于/);
  source.readyAt=g.now()+1000;
  assert.throws(quote,/建设/);
  source.readyAt=null;
  Object.assign(source.stock,g.config.rules.foundingCost);
  assert.deepEqual(quote(),{shortfall:{}});
});

test('founding reports the selected source and can buy only its missing materials before starting the new city',()=>{
  const {g,source,site,found}=setup();
  const {foundingCost,foundingWorkers}=g.config.rules;
  const before=structuredClone(g.state);
  assert.throws(()=>found(),error=>{
    assert.deepEqual(error.supply,{cityId:source.id,cost:foundingCost});
    return true;
  });
  assert.deepEqual(g.state,before);
  const price=payment(4,shopCents(g,'wood'))+payment(10,shopCents(g,'stone'));
  const money=source.stock.money;
  const city=g.city(owner,found('market'));
  assert.equal(city.name,site.name);
  assert.equal(city.foundingSource,source.id);
  assert.equal(g.state.claims[`${site.x},${site.y}`],city.id);
  assert.ok(city.readyAt);
  assert.equal(source.stock.money,money-foundingCost.money-price);
  assert.equal(source.stock.wood,.5);
  assert.equal(source.stock.stone,0);
  assert.equal(source.transportWorkers,foundingWorkers);
  assert.equal(g.state.shop.stock.wood,before.shop.stock.wood-4);
  assert.equal(g.state.shop.stock.stone,before.shop.stock.stone-10);
  assert.equal(g.state.pendingActions.length,0);
});

test('failed founding purchases roll back every shop order and keep all construction funds',()=>{
  const {g,source,found}=setup();
  const reject=pattern=>{
    const before=structuredClone(g.state);
    assert.throws(()=>found('market'),pattern);
    assert.deepEqual(g.state,before);
  };
  g.state.shop.stock.stone=9;reject(/库存/);
  g.state.shop.stock.stone=100;
  source.stock.money=g.config.rules.foundingCost.money;reject(/资金/);
  source.stock.money=0;reject(/不能购买资金/);
});

test('reviewed founding quotes reject price increases or changed loads, then accept a fresh quote',()=>{
  for(const mode of ['market','supply']){
    const {g,source,found,quote}=setup();
    const expected=quote()[mode];
    if(mode==='market')g.state.shop.stock.wood=30;
    else g.config.economy.freightDistance+=4;
    const reject=()=>{
      const before=structuredClone(g.state);
      assert.throws(()=>found(mode,expected),/重新确认/);
      assert.deepEqual(g.state,before);
    };
    reject();
    if(mode==='market')g.state.shop.stock.wood=g.config.rules.shopStock;
    else g.config.economy.freightDistance-=4;
    source.stock.stone=51;reject();
    source.stock.wood=70;source.stock.stone=60;reject();
    source.stock.wood=66.5;source.stock.stone=50;
    const result=found(mode,quote()[mode]);
    if(mode==='market')assert.equal(g.city(owner,result).foundingSource,source.id);
    else {
      assert.equal(result.pending,true);
      g.tick(g.state.shipments[0].arriveAt+1);
      assert.equal(g.state.cities.length,3);
    }
  }
});

test('a changed base founding cost rejects stale confirmations before paying or dispatching',()=>{
  const {g,site,quote}=setup();
  const reviewed=quote(),expectedCost={...g.config.rules.foundingCost};
  g.config.rules.foundingCost.money++;
  const before=structuredClone(g.state);
  for(const shortageMode of ['market','supply']){
    const params={...site,shortageMode,expectedSupply:reviewed[shortageMode]};
    for(const stale of [expectedCost,null,{...g.config.rules.foundingCost,iron:2}]){
      assert.throws(()=>g.action(owner,'found',{...params,expectedCost:stale}),/建城费用已变化/);
      assert.deepEqual(g.state,before);
    }
  }
  const id=g.action(owner,'found',{...site,shortageMode:'market',expectedCost:{...g.config.rules.foundingCost},expectedSupply:quote().market});
  assert.equal(g.city(owner,id).name,site.name);
});

test('founding dispatches only the missing cargo and starts once after delivery and reload',()=>{
  const {g,source,donor,site,found}=setup();
  const first=g.action(owner,'dispatchCargo',{cityId:donor.id,to:source.id,cargo:{stone:4}});
  const money=donor.stock.money;
  assert.equal(found('supply').pending,true);
  const trip=g.state.shipments[1];
  assert.deepEqual(trip.cargo,{wood:4,stone:6});
  assert.equal(trip.from,donor.id);
  assert.equal(trip.to,source.id);
  assert.equal(donor.stock.money,money-trip.fee);
  assert.equal(source.transportWorkers,0);
  assert.equal(g.state.claims[`${site.x},${site.y}`],undefined);
  assert.equal(g.state.pendingActions[0].cityId,source.id);
  assert.throws(()=>found('supply'),/等待/);
  assert.throws(()=>found('market'),/等待/);
  assert.equal(g.state.cities.length,2);
  assert.equal(g.state.shipments.length,2);
  const restored=new Game(JSON.parse(JSON.stringify(g.state)));
  const arrival=Math.max(first.arriveAt,trip.arriveAt);
  restored.tick(arrival+1);
  assert.equal(restored.state.pendingActions.length,0);
  const city=restored.city(owner,restored.state.claims[`${site.x},${site.y}`]);
  assert.equal(city.name,site.name);
  assert.equal(city.foundingSource,source.id);
  assert.equal(restored.city(owner,source.id).stock.stone,0);
  assert.equal(restored.city(owner,source.id).transportWorkers,g.config.rules.foundingWorkers);
  restored.tick(arrival+5000);
  assert.equal(restored.state.cities.length,3);
  assert.equal(restored.state.shipments.length,2);
});

test('existing cargo can cover founding without another charge or waiting for unrelated freight',()=>{
  const {g,source,donor,found}=setup();
  const ship=cargo=>g.action(owner,'dispatchCargo',{cityId:donor.id,to:source.id,cargo});
  const goods=ship({wood:4,stone:10});
  const unrelated=ship({iron:1});unrelated.arriveAt+=120000;
  const money=donor.stock.money;
  assert.equal(found('supply').pending,true);
  assert.equal(g.state.shipments.length,2);
  assert.equal(donor.stock.money,money);
  g.tick(goods.arriveAt+1);
  assert.equal(g.state.pendingActions.length,0);
  assert.equal(g.state.cities.length,3);
  assert.equal(unrelated.status,'transit');
});

test('incomplete or foreign founding supplies cannot incur freight or leave a partial job',()=>{
  const {g,donor,found}=setup();
  const reject=()=>{
    const before=structuredClone(g.state);
    assert.throws(()=>found('supply'),/无法补齐/);
    assert.deepEqual(g.state,before);
  };
  donor.supplyThresholds.stone=donor.stock.stone-9;reject();
  delete donor.supplyThresholds.stone;donor.owner='guest';reject();
});

test('canceling or failing the founding recheck keeps delivered goods without retrying or founding',()=>{
  for(const reason of ['cancel','claimed','spent','workers','cost']){
    const {g,source,site,found}=setup();
    found('supply');
    if(reason==='cancel')g.action(owner,'cancelPending',{cityId:source.id});
    if(reason==='claimed')g.state.claims[`${site.x},${site.y}`]='other';
    if(reason==='spent')source.stock.wood=0;
    if(reason==='workers')source.transportReserve=100;
    if(reason==='cost')g.config.rules.foundingCost.money++;
    g.tick(g.state.shipments[0].arriveAt+1);
    assert.equal(g.state.cities.length,2,reason);
    assert.equal(g.state.shipments.length,1,reason);
    assert.equal(g.state.pendingActions.length,0,reason);
    assert.equal(g.city(owner,source.id).stock.stone,60,reason);
    if(reason!=='cancel')assert.ok(g.state.events.some(e=>e.message.includes('取消')),reason);
  }
});
