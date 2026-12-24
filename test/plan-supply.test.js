import test from 'node:test';
import assert from 'node:assert/strict';
import { Game,createState } from '../server/game.js';
import { previewPlan } from '../shared/planning.js';
import { quotePlanSupply } from '../server/planning.js';
import { payment } from '../shared/money.js';
import { shopCents } from '../server/shop.js';

const owner={id:'owner',role:'player',username:'江城'};
const guest={id:'guest',role:'player',username:'访客'};
function setup(){
  const g=new Game(createState(54));
  g.refreshShop();
  for(const tile of g.state.world.tiles)tile.terrain='plain';
  const c=g.city(owner,g.found(owner,{x:6,y:6,name:'新港'}));
  c.readyAt=null;
  const donor=g.city(owner,g.found(owner,{x:12,y:6,name:'旧港',sourceCityId:c.id}));
  donor.readyAt=null;delete donor.foundingSource;c.transportWorkers=0;
  c.autoSupply=donor.autoSupply=false;
  Object.assign(donor.stock,{money:1000,wood:180,stone:200,iron:50});
  Object.assign(c.stock,{wood:2.5,stone:0,iron:5});
  const items=[{kind:'build',type:'farm',x:5,y:5},{kind:'rail',x:5,y:5}];
  const plan={cityId:c.id,items,expectedCost:previewPlan(g.state,c,items).cost};
  const quote=()=>quotePlanSupply(g,owner,plan);
  const commit=(shortageMode,expectedSupply)=>g.action(owner,'plan',{...plan,shortageMode,expectedSupply});
  return {g,c,donor,plan,quote,commit};
}

test('plan quotes are read-only and reject invalid drafts, other owners and insufficient workers',()=>{
  const {g,c,plan,quote,commit}=setup();
  const before=structuredClone(g.state);
  const {market,supply,shortfall}=quote();
  assert.deepEqual(shortfall,{wood:12.5,stone:8});
  assert.deepEqual(market.items,{wood:13,stone:8});
  assert.equal(market.cost,payment(13,shopCents(g,'wood'))+payment(8,shopCents(g,'stone')));
  assert.ok(supply.seconds>0 && supply.fee>0);
  assert.deepEqual(g.state,before);
  assert.throws(()=>quotePlanSupply(g,guest,plan),/属于/);
  assert.throws(()=>quotePlanSupply(g,owner,{...plan,expectedCost:{}}),/造价/);
  assert.throws(()=>quotePlanSupply(g,owner,{...plan,items:[...plan.items,plan.items[0]]}),/重复/);
  assert.throws(()=>commit(),/物资/);
  assert.throws(()=>commit('market'),/确认/);
  assert.throws(()=>commit('supply'),/确认/);
  assert.deepEqual(g.state,before);
  c.population=5;
  assert.throws(quote,/工人/);
  c.population=80;g.state.paused=true;
  assert.throws(quote,/暂停/);
});

test('official purchases and all construction costs are paid together for a mixed plan',()=>{
  const {g,c,plan,quote,commit}=setup();
  const {market}=quote();
  const money=c.stock.money, shop={...g.state.shop.stock};
  const result=commit('market',market);
  assert.equal(result.count,2);
  assert.equal(c.stock.money,money-market.cost-plan.expectedCost.money);
  assert.equal(c.stock.wood,.5);
  assert.equal(c.stock.stone,0);
  assert.equal(g.state.shop.stock.wood,shop.wood-13);
  assert.equal(g.state.shop.stock.stone,shop.stone-8);
  assert.equal(c.buildings[0].type,'farm');
  assert.equal(g.state.rails['5,5'].owner,owner.id);
  assert.equal(g.state.pendingActions.length,0);
});

test('rising quotes, changed shortages and insufficient shop funds or stocks cannot partially purchase',()=>{
  const {g,c,plan,quote,commit}=setup();
  const {market}=quote();
  const reject=()=>{
    const before=structuredClone(g.state);
    assert.throws(()=>commit('market',market));
    assert.deepEqual(g.state,before);
  };
  const initial=g.state.shop.stock.wood;
  g.state.shop.stock.wood=20;
  assert.ok(quote().market.cost>market.cost);reject();
  g.state.shop.stock.wood=initial;
  c.stock.stone=1;reject();c.stock.stone=0;
  g.state.shop.stock.stone=7;
  assert.match(quote().market.error,/库存/);reject();
  g.state.shop.stock.stone=initial;
  c.stock.money=plan.expectedCost.money+market.cost-1;
  assert.match(quote().market.error,/资金/);reject();
  c.stock.money=0;
  assert.match(quote().market.error,/资金/);reject();
  assert.equal(quote().supply.loads[0].cargo.money,plan.expectedCost.money);
});

test('real dispatch batches and charges only the approved shortage after in-transit goods, then builds once after reload',()=>{
  const {g,c,donor,plan,quote,commit}=setup();
  const ship=(cargo)=>g.action(owner,'dispatchCargo',{cityId:donor.id,to:c.id,cargo});
  ship({wood:5,stone:2});
  const unrelated=ship({iron:1});unrelated.arriveAt+=120000;
  const money=donor.stock.money;
  const {supply}=quote();
  assert.equal(supply.loads.length,1);
  assert.deepEqual(supply.loads[0].cargo,{wood:8,stone:6});
  assert.equal(supply.loads[0].from,donor.name);
  assert.equal(supply.loads[0].fee,supply.fee);
  assert.equal(supply.loads[0].workers,1);
  assert.equal(supply.loads[0].mode,'road');
  assert.ok(supply.seconds<120);
  assert.equal(commit('supply',supply).pending,true);
  assert.equal(g.state.shipments.length,3);
  assert.equal(donor.stock.money,money-supply.fee);
  assert.equal(c.buildings.length,0);
  assert.deepEqual(g.state.rails,{});
  assert.equal(g.state.pendingActions.length,1);
  assert.throws(()=>commit('supply',supply));
  assert.equal(g.state.shipments.length,3);
  const h=new Game(JSON.parse(JSON.stringify(g.state)));
  const arrived=Math.max(g.state.shipments[0].arriveAt,g.state.shipments[2].arriveAt);
  h.tick(arrived+1);
  assert.equal(h.state.pendingActions.length,0);
  assert.equal(h.city(owner,c.id).buildings.length,1);
  assert.equal(h.state.rails['5,5'].owner,owner.id);
  assert.equal(h.state.shipments[1].status,'transit');
  h.tick(arrived+5000);
  assert.equal(h.state.shipments.length,3);
  assert.equal(h.city(owner,plan.cityId).buildings.length,1);
});

test('a plan covered by existing shipments waits without extra freight, and cancels if a tile becomes occupied',()=>{
  const {g,c,donor,quote,commit}=setup();
  const trip=g.action(owner,'dispatchCargo',{cityId:donor.id,to:c.id,cargo:{wood:13,stone:8}});
  const {supply}=quote();
  assert.equal(supply.fee,0);
  assert.deepEqual(supply.loads,[]);
  assert.ok(supply.seconds>0);
  assert.equal(commit('supply',supply).pending,true);
  g.state.rails['5,5']={owner:owner.id};
  g.tick(trip.arriveAt+1);
  assert.equal(g.state.shipments.length,1);
  assert.equal(g.state.pendingActions.length,0);
  assert.equal(c.buildings.length,0);
  assert.equal(g.city(owner,c.id).stock.wood,15.5);
  assert.ok(g.state.events.some(e=>e.message.includes('取消')));
});

test('shortages after dispatch cannot trigger a second unapproved delivery or an indefinite wait',()=>{
  const {g,c,quote,commit}=setup();
  commit('supply',quote().supply);
  c.stock.wood=0;
  g.tick(g.state.shipments[0].arriveAt+5000);
  assert.equal(g.state.pendingActions.length,0);
  assert.equal(g.state.shipments.length,1);
  assert.equal(g.city(owner,c.id).buildings.length,0);
  assert.deepEqual(g.state.rails,{});
});

test('a plan waits for the approved cargo even if production fills the gap early, and cancellation keeps the cargo',()=>{
  const {g,c,quote,commit}=setup();
  commit('supply',quote().supply);
  const [trip]=g.state.shipments;
  c.stock.wood=20;c.stock.stone=15;
  g.tick(trip.arriveAt-1000);
  assert.equal(g.state.pendingActions.length,1);
  assert.equal(c.buildings.length,0);
  g.action(owner,'cancelPending',{cityId:c.id});
  g.tick(trip.arriveAt+1);
  assert.equal(g.state.pendingActions.length,0);
  assert.equal(c.buildings.length,0);
  assert.equal(c.stock.wood,33);
  assert.equal(c.stock.stone,23);
});

test('outside, reserved or insufficient goods and more expensive freight never result in partial dispatch',()=>{
  const {g,c,donor,quote,commit}=setup();
  const {supply}=quote();
  const reject=()=>{
    const before=structuredClone(g.state);
    assert.throws(()=>commit('supply',supply));
    assert.deepEqual(g.state,before);
  };
  donor.owner=guest.id;assert.deepEqual(quote().supply.missing,{wood:13,stone:8});reject();donor.owner=owner.id;
  donor.supplyThresholds.wood=donor.stock.wood-12;
  assert.deepEqual(quote().supply.missing,{wood:1});reject();delete donor.supplyThresholds.wood;
  donor.supplyThresholds.money=donor.stock.money;
  assert.ok(quote().supply.error);reject();delete donor.supplyThresholds.money;
  g.config.economy.freightDistance+=4;
  assert.ok(quote().supply.fee>supply.fee);reject();
  g.config.economy.freightDistance-=4;
  donor.id='other-source';reject();
  g.config.rules.baseStorage=10;
  assert.match(quote().supply.error,/仓储/);
  assert.match(quote().market.error,/仓储/);reject();
  assert.equal(c.buildings.length,0);
});

test('two donors split a steel upgrade after their own minimum stock is protected',()=>{
  const {g,c,donor,plan,quote,commit}=setup();
  const second=g.city(owner,g.found(owner,{x:19,y:6,name:donor.name,sourceCityId:donor.id}));
  second.readyAt=null;delete second.foundingSource;second.autoSupply=false;donor.transportWorkers=0;
  plan.items=[5,6,7].map(x=>({kind:'railUpgrade',x,y:5,level:1,targetLevel:2}));
  for (const {x,y} of plan.items)g.state.rails[`${x},${y}`]={owner:owner.id};
  plan.expectedCost=previewPlan(g.state,c,plan.items).cost;
  donor.stock.steel=31;second.stock.steel=2;
  const blocked=quote().supply;
  assert.deepEqual(blocked.missing,{steel:2});
  assert.match(blocked.error,/预留|下限/);
  second.supplyThresholds.steel=0;
  const {supply}=quote();
  assert.equal(supply.loads.length,2);
  assert.deepEqual(supply.loads.map(load=>load.fromId),[donor.id,second.id]);
  assert.equal(supply.fee,supply.loads[0].fee+supply.loads[1].fee);
  assert.equal(commit('supply',supply).pending,true);
  assert.equal(donor.stock.steel,30);
  assert.equal(second.stock.steel,0);
  const [first,last]=g.state.shipments;
  g.tick(first.arriveAt+1);
  assert.ok(!g.state.rails['5,5'].level);
  g.tick(last.arriveAt+1);
  assert.deepEqual(Object.values(g.state.rails).map(r=>r.level),[2,2,2]);
  assert.equal(g.state.pendingActions.length,0);
});

test('a late build failure undoes official stock, purchases, all charges and the earlier jobs',()=>{
  const {g,quote,commit}=setup();
  const {market}=quote();
  const before=structuredClone(g.state),pay=g.pay;
  g.pay=function(city,cost,reason){
    if(reason==='construction' && city.buildings.length)throw new Error('late failure');
    return pay.call(this,city,cost,reason);
  };
  assert.throws(()=>commit('market',market),/late failure/);
  assert.deepEqual(g.state,before);
});
