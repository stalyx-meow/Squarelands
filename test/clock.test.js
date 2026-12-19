import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { clockDue, controlClock, restartClock } from '../server/clock.js';
import { displayedTime } from '../client/clock.js';

const root = { id:'1', username:'root', role:'root' };
const alice = { id:'2', username:'甲', role:'player' };
const bob = { id:'3', username:'乙', role:'player' };
const start = 2_000_000_000_000;

function world() {
  const state = createState(123);
  state.lastTick = start;
  const game = new Game(state);
  for (const tile of state.world.tiles) tile.terrain = 'plain';
  game.refreshShop();
  for (const [player,x] of [[alice,5],[bob,10]]) {
    const id = game.found(player,{ name:player.username, x, y:5 });
    const c = game.city(player,id);
    c.readyAt = null;
    c.autoSupply = false;
  }
  const [a,b] = state.cities;
  game.build(alice,{ cityId:a.id, type:'farm', x:4, y:4 });
  a.buildings[0].readyAt = start + 20000;
  game.action(alice,'offer',{cityId:a.id,kind:'capacity',resource:'wood',amount:5,price:5,cycles:4});
  game.action(bob,'buyOffer',{cityId:b.id,offerId:state.offers[0].id});
  game.action(alice,'offer',{cityId:a.id,kind:'spot',resource:'wood',amount:5,price:5});
  game.action(bob,'buyOffer',{cityId:b.id,offerId:state.offers.find(o=>o.status==='open').id});
  return game;
}

function change(game, op, value, elapsed) {
  controlClock(game,root,{op,value},start+elapsed);
}

test('10s at 1×, 60s paused, 10s at 2× settle one cycle, preserving work and cargo', () => {
  const g=world(), s=g.state;
  change(g,'pause',true,10000);
  const frozen = structuredClone(s.cities);
  const cargo = structuredClone(s.shipments);
  assert.equal(cargo[0].status,'transit');
  assert.equal(frozen[0].buildings[0].readyAt-g.now(),10000);
  change(g,'timeScale',2,20000);
  change(g,'pause',true,25000);
  g.tick(start+70000);
  assert.deepEqual(s.cities,frozen);
  assert.deepEqual(s.shipments,cargo);
  assert.equal(g.view(alice).timeScale,0);
  assert.equal(g.view(root).resumeTimeScale,2);
  assert.equal(g.now(),start+10000);
  assert.throws(()=>g.action(root,'found',{x:15,y:5}),/暂停/);
  g.action(alice,'message',{text:'hello'});
  assert.throws(()=>g.action(alice,'message',{text:'hello again'}),/间隔/);
  change(g,'pause',false,70000);
  g.tick(start+80000);
  assert.equal(g.now(),start+30000);
  assert.equal(s.cities[0].buildings[0].readyAt,null);
  assert.equal(s.shipments[0].status,'arrived');
  assert.equal(s.contracts[0].delivered,1);
  assert.equal(g.view(alice).economy.books[s.cities[0].id].recent.length,1);
  assert.equal(g.view(alice).timeScale,2);
  assert.match(s.events.find(e=>e.message.includes('→ 2×')).message,/root/);
});

test('120s at 1× equals 30s at 4× across state polls, contracts, shipments and balances', () => {
  const regular=world(), fast=new Game(structuredClone(regular.state));
  change(fast,'timeScale',4,0);
  for (let ms=0;ms<120000;ms+=251) {
    if(clockDue(regular,start+ms)) regular.tick(start+ms,false);
  }
  regular.tick(start+120000);
  fast.tick(start+30000);
  assert.equal(fast.now(),regular.now());
  assert.equal(fast.state.contracts[0].delivered,4);
  for (const key of ['cities','cityBooks','contracts','shop']) assert.deepEqual(fast.state[key],regular.state[key],key);
  const withoutIds = g => g.state.shipments.map(({id,...shipment})=>shipment);
  assert.deepEqual(withoutIds(fast),withoutIds(regular));
});

test('legacy clocks, fractional time, paused restarts and normal speed reset preserve deadlines', () => {
  const old=world().state;
  old.paused=true;
  delete old.clock;
  const legacy=new Game(old);
  restartClock(legacy.state,start+1000000);
  assert.equal(legacy.now(),start);
  assert.equal(legacy.view(bob).resumeTimeScale,1);
  change(legacy,'timeScale',0.5,1000001);
  change(legacy,'pause',false,1000002);
  change(legacy,'pause',true,1001003);
  const g=new Game(JSON.parse(JSON.stringify(legacy.state)));
  restartClock(g.state,start+9999999);
  assert.equal(g.now(),start+500.5);
  assert.equal(g.state.cities[0].buildings[0].readyAt-g.now(),19499.5);
  assert.equal(g.state.shipments[0].arriveAt-g.now(),old.shipments[0].arriveAt-start-500.5);
  assert.equal(g.view(alice).resumeTimeScale,0.5);
  change(g,'timeScale',1,10000000);
  assert.equal(g.view(alice).timeScale,0);
  assert.equal(g.view(alice).resumeTimeScale,1);
  change(g,'pause',false,10000001);
  assert.equal(g.view(bob).timeScale,1);
  g.tick(start+10001001,false);
  const running=new Game(structuredClone(g.state));
  restartClock(running.state,start+12000000);
  assert.equal(running.now(),start+1500.5);
  running.tick(start+12001000,false);
  assert.equal(running.now(),start+2500.5);
});

test('clock changes reject non-root users, invalid speeds and malformed pause values', () => {
  const game=world();
  assert.throws(()=>controlClock(game,alice,{op:'timeScale',value:4}),/root/);
  for (const rate of [0,-1,3,8,NaN,Infinity,'2',null,true]) assert.throws(()=>change(game,'timeScale',rate,0),/流速/);
  assert.throws(()=>change(game,'pause','false',0),/暂停/);
  assert.equal(game.view(alice).timeScale,1);
});

test('bounded catch-up retains unsettled steps, warns only root and never repeats a delivery', () => {
  const g=world();
  change(g,'timeScale',4,0);
  const wall=start+90000;
  g.tick(wall,false);
  assert.equal(g.view(root).clockLagSeconds,120);
  assert.equal(g.view(alice).clockLagSeconds,undefined);
  assert.ok(clockDue(g,wall));
  g.tick(wall,false);
  assert.equal(g.view(root).clockLagSeconds,0);
  assert.equal(g.now(),start+360000);
  assert.equal(g.state.contracts[0].delivered,4);
  assert.equal(g.state.shipments.length,5);
  assert.ok(g.state.shipments.every(s=>s.status==='arrived'));
  assert.equal(g.state.shop.refreshAt,start+600000);
});

test('client interpolates simulated countdowns without advancing paused worlds', () => {
  assert.equal(displayedTime({serverTime:start,timeScale:4},300,500),start+800);
  assert.equal(displayedTime({serverTime:start,timeScale:0.5},300,500),start+100);
  assert.equal(displayedTime({serverTime:start,timeScale:0,paused:true},300,500),start);
});

test('independent AI takes the same decisions at 4× and at 1×, and stops during a world pause', () => {
  const regular=world();
  regular.action(root,'botSettings',{enabled:true,stewardship:false});
  const id=regular.action(root,'botAdd',{name:'山谷',profile:'farming',difficulty:3,maxCities:1,trade:false,expand:false});
  const fast=new Game(structuredClone(regular.state));
  change(fast,'timeScale',4,0);
  change(fast,'pause',true,5000);
  const frozen=structuredClone(fast.state.bots);
  change(fast,'pause',false,65000);
  assert.deepEqual(fast.state.bots,frozen);
  fast.tick(start+90000);
  regular.tick(start+120000);
  const decisions=game=>game.state.bots.factions[id].history.map(({at,action,reason,type,cost})=>({at,action,reason,type,cost}));
  assert.ok(decisions(fast).length>0);
  assert.deepEqual(decisions(fast),decisions(regular));
  const colony=game=>game.state.cities.find(c=>c.owner===id);
  assert.deepEqual(colony(fast).stock,colony(regular).stock);
});
