import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { tickBots } from '../server/bots.js';
import { purchaseNeeds, recallSale } from '../server/bot-orders.js';

const root={id:'root',role:'root',username:'root'};
function setup() {
  const g=new Game(createState(54));
  g.refreshShop();
  g.action(root,'botSettings',{enabled:true,stewardship:false});
  const id=g.action(root,'botAdd',{name:'orders',profile:'peaceful',difficulty:3,maxCities:1,trade:true,expand:false});
  const f=g.state.bots.factions[id];f.nextAt=g.state.lastTick;
  const c=g.city(f,g.found(f,{x:8,y:8}));c.readyAt=null;
  f.plans[c.id]={periodAt:g.now(),spent:0,reserve:250,limit:900,tradeAt:g.now()};
  return {g,f,c};
}

const human={id:'human',role:'player',username:'human'};
function humanCity(g) {
  g.tile(13,8).terrain='plain';
  const h=g.city(human,g.found(human,{x:13,y:8}));
  h.readyAt=null;
  return h;
}

test('a fresh sales cooldown never blocks an independent AI from recovering its own water',()=>{
  const {g,f,c}=setup();
  const id=g.action(f,'offer',{cityId:c.id,kind:'spot',resource:'water',amount:20,price:.5});
  const now=g.now(),task=f.plans[c.id];
  task.sold={water:now+300000};
  task.buildAt=now+60000;
  tickBots(g,now);
  assert.equal(g.state.offers.find(o=>o.id===id).status,'open');
  c.stock.water=0;
  const money=c.stock.money;
  tickBots(g,now+30000);
  assert.equal(g.state.offers.find(o=>o.id===id).status,'cancelled');
  assert.equal(c.stock.water,20);
  assert.equal(c.stock.money,money);
  assert.equal(task.sold.water,undefined);
  assert.ok(task.bought.water>now);
  assert.equal(f.history[0].reason,'recall');
  assert.equal(f.history[0].resource,'water');
});

test('full shared cold storage does not block a recall of escrowed vegetables',()=>{
  const {g,f,c}=setup();
  g.action(f,'offer',{cityId:c.id,kind:'spot',resource:'vegetables',amount:10,price:1});
  Object.assign(c.stock,{vegetables:0,meat:g.capacity(c,'meat')-c.stock.meatProducts});
  assert.equal(g.room(c,'vegetables'),0);
  tickBots(g,g.now());
  assert.equal(c.stock.vegetables,10);
  assert.equal(g.state.offers[0].status,'cancelled');
});

test('closing trade cancels open AI orders while paused, preserving fills, contracts and player listings',()=>{
  const {g,f,c}=setup(),h=humanCity(g);
  const aiOffer=g.action(f,'offer',{cityId:c.id,kind:'spot',resource:'water',amount:20,price:.5});
  const humanOffer=g.action(human,'offer',{cityId:h.id,kind:'spot',resource:'water',amount:20,price:.5});
  const supply=g.action(human,'offer',{cityId:h.id,kind:'capacity',resource:'water',amount:6,price:1,cycles:3});
  g.action(f,'buyOffer',{cityId:c.id,offerId:supply});
  const money=c.stock.money;
  const bid=g.action(f,'offer',{cityId:c.id,kind:'bid',resource:'food',amount:20,price:1.15});
  g.action(human,'buyOffer',{cityId:h.id,offerId:bid,amount:5});
  g.action(f,'offer',{cityId:c.id,kind:'capacity',resource:'water',amount:10,price:1,cycles:2});
  const before=c.stock.water,contracts=structuredClone(g.state.contracts),shipments=structuredClone(g.state.shipments);
  g.state.paused=true;
  g.action(root,'botEdit',{id:f.id,profile:f.profile,maxCities:1,difficulty:3,trade:false,expand:false});
  assert.equal(g.state.offers.find(o=>o.id===aiOffer).status,'cancelled');
  assert.equal(g.state.offers.find(o=>o.id===humanOffer).status,'open');
  assert.ok(g.state.offers.filter(o=>o.owner===f.id).every(o=>o.status==='cancelled'&&!o.escrow&&!o.collateral));
  assert.equal(c.stock.water,before+20);
  assert.equal(c.stock.money,money-5*1.15);
  assert.deepEqual(g.state.contracts,contracts);
  assert.deepEqual(g.state.shipments,shipments);
  g.state.paused=false;
  assert.throws(()=>g.action(human,'buyOffer',{cityId:h.id,offerId:aiOffer}),/撤回/);
});

test('legacy closed AI orders refund once on reload and never credit another owner',()=>{
  const {g,f,c}=setup(),h=humanCity(g);
  const before=c.stock.money,otherWater=h.stock.water;
  g.action(f,'offer',{cityId:c.id,kind:'bid',resource:'water',amount:7,price:1.15});
  g.action(f,'offer',{cityId:c.id,kind:'spot',resource:'water',amount:10,price:1});
  g.state.offers[1].cityId=h.id;
  f.trade=false;
  const restored=new Game(structuredClone(g.state));
  assert.equal(restored.city(f,c.id).stock.money,before);
  assert.equal(restored.state.offers[0].status,'cancelled');
  assert.equal(restored.city(human,h.id).stock.water,otherWater);
  const next=new Game(structuredClone(restored.state));
  assert.equal(next.city(f,c.id).stock.money,before);
  assert.deepEqual(next.state.cityBooks,restored.state.cityBooks);
});

test('forecast counts prepaid periods and incoming mixed cargo once while preserving a two-cycle buffer',()=>{
  const {g,f,c}=setup(),h=humanCity(g);
  const offerId=g.action(human,'offer',{cityId:h.id,kind:'capacity',resource:'water',amount:6,price:1,cycles:3});
  g.action(f,'buyOffer',{cityId:c.id,offerId});
  g.action(f,'offer',{cityId:c.id,kind:'spot',resource:'water',amount:20,price:.5});
  c.stock.water=8;
  g.state.shipments.push({status:'transit',to:c.id,cargo:{water:10,food:5}},{status:'arrived',to:c.id,resource:'water',amount:60});
  const water=()=>purchaseNeeds(g,c).find(v=>v.resource==='water');
  assert.equal(water().target,Math.ceil(8*water().rate-18-18));
  assert.equal(water().contract,true);
  assert.equal(recallSale(g,c),undefined);
  c.stock.water=0;
  assert.ok(water().cycles<2);
  assert.equal(recallSale(g,c)?.resource,'water');
  g.state.shipments[0].cargo.water=60;
  assert.equal(water().target,0);
  assert.equal(recallSale(g,c),undefined);
});

test('a late shipment covers future demand but leaves only the pre-arrival shortage to buy',()=>{
  const {g,c}=setup();
  g.state.paused=true;
  const now=g.now(),period=g.config.rules.cycleSeconds*1000;
  c.stock.water=5;
  g.state.shipments.push(
    {status:'transit',to:c.id,resource:'water',amount:100,arriveAt:now+2*period},
    {status:'transit',to:c.id,cargo:{water:4},arriveAt:now+period/2},
    {status:'transit',to:c.id,military:true,resource:'water',amount:20,arriveAt:now+period/2}
  );
  const need=()=>purchaseNeeds(g,c).find(v=>v.resource==='water');
  const gap=Math.ceil(2*need().rate-5-4);
  assert.equal(need().target,gap);
  assert.ok(need().cycles<2);
  c.stock.water+=gap;
  assert.equal(need().target,0);
});

test('a real shipment and remaining contract periods jointly cover the forecast without double counting',()=>{
  const {g,f,c}=setup(),h=humanCity(g);
  const offerId=g.action(human,'offer',{cityId:h.id,kind:'capacity',resource:'water',amount:5,price:1,cycles:3});
  g.action(f,'buyOffer',{cityId:c.id,offerId});
  g.action(root,'botPause',{id:f.id,paused:true});
  g.tick(g.state.lastTick+g.config.rules.cycleSeconds*1000+2000);
  const [contract]=g.state.contracts;
  assert.equal(contract.remaining,2);
  assert.equal(g.state.shipments[0].status,'transit');
  c.stock.water=10;
  const need=purchaseNeeds(g,c).find(v=>v.resource==='water');
  assert.equal(need.target,Math.ceil(8*need.rate-10-5-2*5));
});
