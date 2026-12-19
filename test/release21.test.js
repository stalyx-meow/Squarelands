import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { tickFeatures } from '../server/features.js';
import { simulate } from '../scripts/simulate-economy.mjs';
import { closurePreview } from '../shared/abandon.js';
const owner={id:'first',username:'A',role:'player'}, buyer={id:'second',username:'B',role:'player'};
function setup(foreign=false){
  const g = new Game(createState(23));
  g.state.world.tiles.forEach(tile=>tile.terrain='plain');
  const a=g.city(owner,g.found(owner,{x:5,y:5})); a.readyAt=null;
  const start={...a.stock}, actor=foreign?buyer:owner;
  const b=g.city(actor,g.found(actor,{x:15,y:5,sourceCityId:a.id})); b.readyAt=null;
  a.transportWorkers=0;delete b.foundingSource;
  a.autoSupply=b.autoSupply=false;
  return {g,a,b,start};
}

test('60-minute idle, fully supplied and recovered cities diverge without a tax windfall',()=>{
  const idle=simulate('idle'), stable=simulate('stable'), recovered=simulate('restored');
  assert.equal(idle.at(-1).comfort,0);
  assert.ok(idle.at(-1).funds<idle[3].funds);
  assert.ok(idle.at(-1).population>=40);
  assert.ok(stable.at(-1).funds>idle.at(-1).funds);
  assert.ok(recovered.at(-1).population>recovered[3].population);
  assert.ok(recovered.at(-1).funds>recovered[3].funds);
});
test('a colony can take no more than the parent actually paid for it',()=>{
  const {g,a,b,start}=setup();
  for(const [key,n] of Object.entries(start)){
    assert.equal(a.stock[key],n-(g.config.rules.foundingCost[key]||0));
    assert.ok(a.stock[key]+b.stock[key]<=n);
  }
  assert.equal(b.stock.iron,0);assert.equal(b.stock.food,0);
});
function contract(fuel){
  const {g,a,b}=setup(true);
  for(const city of [a,b]){
    city.buildings=['airport','fuelTank','wind'].map((type,i)=>({id:`${type}-${city.id}`,x:city.x+i-1,y:4,level:1,type}));
    city.stock.fuel=10;
  }
  a.stock.fuel=fuel;
  g.action(owner,'offer',{cityId:a.id,kind:'capacity',resource:'fuel',price:10,amount:10,cycles:1});
  g.action(buyer,'buyOffer',{cityId:b.id,offerId:g.state.offers[0].id});
  const ct=g.state.contracts[0];ct.nextAt=g.state.lastTick+2000;
  return {g,a,b,ct};
}
test('fuel contracts reserve the payload and fall back to road or burn fuel at both airports',()=>{
  for(const supply of [10,12]){
    const {g,a,b,ct}=contract(supply);
    g.tick(ct.nextAt);
    const sh=g.state.shipments[0];
    assert.equal(sh.mode,supply===10?'road':'air');assert.equal(sh.contractId,ct.id);
    assert.equal(a.stock.fuel,0);assert.equal(b.stock.fuel,supply===10?10:8);
    assert.deepEqual([ct.delivered,ct.defaults,ct.escrow,ct.collateral],[1,0,0,0]);
    assert.equal(g.view(owner).economy.books[a.id].total['+trade'],10000);
    g.tick(sh.arriveAt+1);assert.equal(g.state.shipments.length,1);
    assert.equal(b.stock.fuel,supply===10?20:18);assert.equal(a.transportWorkers,0);
  }
});
test('failed fuel contract refunds once without partial charges, shipments or crew',()=>{
  for(const cause of ['road','room','workers','funds']){
    const {g,a,b,ct}=contract(10);
    if(cause==='road')g.route=()=>{throw new Error('closed')};
    if(cause==='room')b.buildings=b.buildings.filter(v=>v.type!=='fuelTank');
    if(cause==='workers')a.constructionReserve=100;
    if(cause==='funds'){a.stock.money=0;g.config.economy.taxRate=0;}
    g.tick(ct.nextAt);g.tick(g.state.lastTick+32000);
    assert.equal(g.state.shipments.length,0);assert.equal(a.transportWorkers,0);
    assert.equal(a.stock.fuel,10);assert.equal(b.stock.fuel,10);
    assert.deepEqual([ct.delivered,ct.defaults,ct.escrow,ct.collateral],[0,1,0,0]);
    assert.equal(g.view(buyer).economy.books[b.id].total['+escrow'],12000);
    assert.equal(g.view(owner).economy.books[a.id].total['-freight'],undefined);
  }
});
test('dispatch policy accumulates loads across periods, times out after restart and prioritizes urgent goods',()=>{
  for(const [minLoad,wait,priority,amount] of [[30,90,'',30],[100,10,'',15],[100,90,'wood',15]]){
    const {g,a,b}=setup();
    g.action(owner,'dispatchPolicy',{cityId:a.id,minLoad,maxWait:wait,priority});
    g.action(owner,'transferRule',{cityId:a.id,to:b.id,resource:'wood',amount:15});
    const first=a.transferRules[0].nextAt;
    tickFeatures(g,first,0);
    const saved=new Game(structuredClone(g.state));
    if(!priority){
      assert.equal(saved.state.shipments.length,0);assert.equal(a.transferRules[0].status,'waiting-load');
      tickFeatures(saved,first+Math.min(30,wait)*1000,0);
    }
    assert.equal(saved.state.shipments.length,1);assert.equal(saved.state.shipments[0].amount,amount);
  }
});
test('read-only quote, cold cargo and relocation share one capacity after reservations',()=>{
  const {g,a,b}=setup();g.config.rules.baseColdStorage=100;b.stock.vegetables=60;
  g.state.shipments.push({status:'transit',to:b.id,from:'third',resource:'meat',amount:25});
  const payload={cityId:a.id,to:b.id,cargo:{vegetables:10,meat:5}};
  const old=structuredClone(g.state);
  const quote=g.action(owner,'quoteCargo',payload).routes.find(route=>route.selected);
  assert.deepEqual(g.state,old);
  assert.throws(()=>g.action(owner,'dispatchCargo',{...payload,cargo:{vegetables:10,meat:6}}),/冷藏仓库/);
  const preview=closurePreview(g.state,a,b,false);
  assert.equal(preview.saved.vegetables,15);assert.equal(preview.saved.meat,undefined);
  const shipped=g.action(owner,'dispatchCargo',payload);
  assert.equal(shipped.fee,quote.fee);assert.equal(shipped.workers,quote.workers);
  assert.equal(shipped.arriveAt-shipped.departAt,quote.seconds*1000);
  assert.equal(g.room(b,'meatProducts'),0);
});
test('stock changes reconcile production, overflow, automatic sale and resident consumption',()=>{
  const {g,a}=setup();a.stock.food=g.capacity(a,'food');a.thresholds.food=250;
  a.buildings.push({id:'farm',type:'farm',x:4,y:4,level:1});
  const before={...a.stock};g.tick(g.state.lastTick+2000);
  const book=g.view(owner).economy.books[a.id];
  assert.ok(book.flows.food.output>0 && book.flows.food.consume<0 && book.flows.food.loss<0 && book.flows.food.autoSale<0);
  for(const key of ['food','water']) assert.ok(Math.abs(Object.values(book.flows[key]).reduce((a,b)=>a+b,0)-(a.stock[key]-before[key]))<.001);
});
