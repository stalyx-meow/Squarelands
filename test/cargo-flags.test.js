import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { requestSupply, tickFeatures } from '../server/features.js';
import { inboundAmount, cargoToll } from '../server/cargo.js';
const user = {id:'owner',username:'Owner',role:'player'};
const guest = {id:'guest',username:'Guest',role:'player'};
function setup() {
  const g=new Game(createState(123));
  for(const t of g.state.world.tiles) { t.terrain='plain'; t.deposit=null; }
  g.tick();
  const a=g.city(user,g.found(user,{x:5,y:5,name:'Origin'}));
  a.readyAt=null;
  const b=g.city(user,g.found(user,{x:10,y:5,name:'Destination',sourceCityId:a.id}));
  b.readyAt=null; delete b.foundingSource; a.transportWorkers=0;
  for (const c of [a,b]) { c.autoSupply=false; c.stock.wood=150; c.stock.stone=150; c.stock.money=10000; }
  return {g,a,b};
}
test('mixed cargo pays once, shares workers and survives a save with per-resource receipts',()=>{
  const {g,a,b}=setup();
  const cargo={wood:10,stone:10,money:10};
  const sh=g.action(user,'dispatchCargo',{cityId:a.id,to:b.id,cargo});
  assert.equal(sh.workers,1);assert.equal(a.transportWorkers,1);assert.equal(sh.amount,30);
  assert.equal(g.state.shipments.length,1);assert.equal(g.view(guest).shipments.length,0);
  assert.equal(a.stock.money,9990-sh.fee);assert.equal(a.stock.wood,140);
  assert.equal(inboundAmount(g,b,'wood'),10);assert.equal(inboundAmount(g,b,'stone'),10);
  // Keep the forced overflow in place across the intermediate simulation steps.
  b.thresholds.wood=null;
  b.stock.wood=g.capacity(b)-4;
  const loaded=new Game(JSON.parse(JSON.stringify(g.state)));
  loaded.tick(sh.arriveAt+1);
  const result=loaded.state.shipments[0];
  assert.deepEqual(result.receipts,{wood:4,stone:10,money:10});
  assert.equal(loaded.city(user,a.id).transportWorkers,0);
  assert.equal(loaded.city(user,b.id).stock.stone,160);
  loaded.tick(sh.arriveAt+5000);
  assert.equal(loaded.city(user,b.id).stock.stone,160);
});
test('automatic requests and periodic rules each consolidate loads and respect in-transit stock',()=>{
  const {g,a,b}=setup();
  assert.equal(requestSupply(g,b,{wood:160,stone:160},Date.now(),true),true);
  assert.deepEqual(g.state.shipments[0].cargo,{wood:10,stone:10});
  assert.equal(requestSupply(g,b,{wood:160,stone:160},Date.now(),true),false);
  for(const resource of ['stone','wood']) g.action(user,'transferRule',{cityId:a.id,to:b.id,resource,amount:12});
  tickFeatures(g,Math.max(...a.transferRules.map(r=>r.nextAt)),0);
  assert.equal(g.state.shipments.length,2);assert.deepEqual(g.state.shipments[1].cargo,{wood:12,stone:12});
  assert.ok(a.transferRules.every(rule=>rule.lastAmount===12 && rule.status==='sent'));
  assert.equal(a.transportWorkers,2);
});
test('cargo rejects invalid, unavailable or foreign loads before charging anything',()=>{
  const {g,a,b}=setup();
  for (const cargo of [null,{},[],{wood:1,stone:9999},{wood:0},{constructor:1},{wood:1.1},{money:10000,wood:1}]) {
    const before=structuredClone(g.state);
    assert.throws(()=>g.action(user,'dispatchCargo',{cityId:a.id,to:b.id,cargo}));
    assert.deepEqual(g.state,before);
  }
  assert.throws(()=>g.action(guest,'dispatchCargo',{cityId:a.id,to:b.id,cargo:{wood:1}}));
  b.stock.stone=g.capacity(b);
  assert.throws(()=>g.action(user,'dispatchCargo',{cityId:a.id,to:b.id,cargo:{wood:1,stone:1}}),/仓储/);
  assert.equal(g.state.shipments.length,0);
});
test('combined freight includes a single distance fee and individually rounded tariffs',()=>{
  const {g,a,b}=setup();
  const transit={...structuredClone(b),id:'transit',owner:'guest'};g.state.cities.push(transit);
  const route=g.route(a,b);g.route=()=>({...route,tolls:{transit:12}});
  const cargo={stone:11,wood:13};
  const toll=cargoToll(g,cargo,12);
  const base=Math.ceil(route.distance*g.config.economy.freightDistance+24*g.config.economy.freightAmount);
  const sh=g.action(user,'dispatchCargo',{cityId:a.id,to:b.id,cargo});
  assert.equal(sh.fee,base+toll);assert.equal(transit.stock.money,10000+toll);assert.equal(a.stock.money,10000-base-toll);
});
test('player and alliance flags have independent permissions, validation and persistence',()=>{
  const {g}=setup();const flag={pattern:'diamond',base:'#2a6650',accent:'#fdd161'};
  g.action(user,'flag',{scope:'player',flag});
  g.action(user,'allianceCreate',{name:'River Valley'});
  const allianceId=g.state.alliances[0].id;
  const change={scope:'alliance',allianceId,flag:{...flag,pattern:'sun'}};
  assert.throws(()=>g.action(guest,'flag',change));
  g.action(user,'flag',change);
  assert.throws(()=>g.action(user,'flag',{scope:'player',flag:{...flag,base:'not a color'}}));
  const loaded=new Game(JSON.parse(JSON.stringify(g.state)));
  assert.deepEqual(loaded.view(guest).profiles.owner.flag,flag);
  assert.equal(loaded.view(guest).alliances[0].flag.pattern,'sun');
  loaded.action(user,'flag',{scope:'player',flag:null});
  assert.equal(loaded.view(user).profiles.owner.flag,undefined);
});
