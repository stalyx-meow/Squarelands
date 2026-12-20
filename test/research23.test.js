import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { researchView, techIds, tickResearch } from '../server/research.js';
import { BRANCHES, TECHS, REQUIRED_TECH } from '../shared/research.js';

const [alice,bob,claire] = ['秋水','云山','明月'].map((username,i)=>({id:'scholar'+i,username,role:'player'}));

function campus(city) {
  city.buildings = ['wind','school','laboratory'].map((type,i)=>({
    id:city.id+type, type, x:city.x-1+i, y:city.y-1, level:1
  }));
}

function setup(users = [alice,bob]) {
  const s = createState(23);
  s.lastTick = 2_000_000_000_000;
  const g = new Game(s);
  for (const tile of s.world.tiles) tile.terrain = 'plain';
  for (const [index,user] of users.entries()) {
    const id = g.found(user,{ x:5+index*6, y:6, name:user.username });
    const city = g.city(user,id);
    city.autoSupply = false;
    city.readyAt = null;
    campus(city);
  }
  return { g, s, cities:s.cities };
}

function learn(g, user, city, techId) {
  g.action(user,'startResearch',{cityId:city.id,techId});
  tickResearch(g,city,TECHS[techId].seconds,1,1);
}

function list(g, user, city, techId, terms) {
  g.action(user,'offerLicense',{cityId:city.id,techId,...terms});
  const offer = researchView(g,user).offers.find(o=>o.owner===user.id && o.techId===techId);
  return { sellerId:user.id, offerId:offer.id };
}

test('research is private, uses one funded campus per player, and checks tech order, facilities and inputs',()=>{
  const { g,s,cities:[a,b] } = setup();
  const start = (techId,cityId=a.id) => g.action(alice,'startResearch',{cityId,techId});
  const old = structuredClone(s);
  assert.equal(researchView(g,alice).era,0);
  assert.deepEqual(techIds(g,alice.id),[]);
  for (const key of ['__proto__','constructor',['smelting'],42,'mechanics']) assert.throws(()=>start(key));
  assert.throws(()=>start('smelting',b.id));
  assert.deepEqual(s,old);
  a.buildings[2].readyAt = g.now()+6000;
  assert.throws(()=>start('smelting'),/实验室/);
  a.buildings[2].readyAt = null;
  const money = a.stock.money;
  start('smelting');
  assert.equal(a.stock.money,money-120);
  assert.equal(g.view(alice).economy.books[a.id].total['-research'],12000);
  assert.equal(g.view(bob).research.active,null);
  assert.throws(()=>start('education'),/搁置/);
  assert.throws(()=>g.build(alice,{cityId:a.id,type:'steelworks',x:a.x,y:a.y+1}),/冶炼/);
  g.tick(s.lastTick+60000);
  assert.deepEqual(techIds(g,alice.id),['smelting']);
  assert.equal(researchView(g,alice).era,1);
  assert.throws(()=>start('smelting'),/掌握/);
  g.build(alice,{cityId:a.id,type:'steelworks',x:a.x,y:a.y+1});
  const prior = structuredClone(s);
  assert.throws(()=>start('mechanics'),/钢材/);
  assert.deepEqual(s,prior);
  a.stock.steel = 3;
  learn(g,alice,a,'mechanics');
  assert.equal(a.stock.steel,0);
  assert.equal(researchView(g,alice).era,2);
  a.stock.machinery = 2;
  learn(g,alice,a,'automation');
  assert.equal(a.stock.machinery,0);
  assert.equal(researchView(g,alice).era,3);
  assert.deepEqual(techIds(g,alice.id),['steelworks','machineFactory','chipFab'].map(type=>REQUIRED_TECH[type]));
});

test('simulation pauses for outages and worker shortages, preserves paid progress on hold and after restart',()=>{
  const {g,s,cities:[a]}=setup();
  const params={cityId:a.id,techId:'irrigation'};
  g.action(alice,'startResearch',params);
  const wind=a.buildings.shift();
  g.tick(s.lastTick+6000);
  const active = ()=>researchView(g,alice).active;
  assert.equal(active().progress,0);
  a.buildings.unshift(wind);
  a.transportReserve=1000;
  g.tick(s.lastTick+6000);
  assert.equal(active().progress,0);
  a.transportReserve=4;
  g.tick(s.lastTick+10000);
  assert.equal(active().progress,10);
  g.action(alice,'pauseResearch',params);
  assert.equal(active(),null);
  g.tick(s.lastTick+40000);
  const h=new Game(JSON.parse(JSON.stringify(s)));
  const city=h.city(alice,a.id), before=city.stock.money;
  assert.equal(researchView(h,alice).held.irrigation,10);
  h.action(alice,'startResearch',params);
  assert.equal(city.stock.money,before);
  h.state.paused=true;
  h.tick(h.state.lastTick+60000);
  assert.throws(()=>h.action(alice,'pauseResearch',params),/暂停/);
  assert.equal(researchView(h,alice).active.progress,10);
  h.state.paused=false;
  h.state.clock.scale=2;
  h.tick(h.state.lastTick+25000);
  assert.deepEqual(techIds(h,alice.id),['irrigation']);
});

test('starting between ticks does not credit the time spent before the action',()=>{
  const { g,s,cities:[a] } = setup();
  g.tick(s.lastTick+1500,false);
  g.action(alice,'startResearch',{cityId:a.id,techId:'irrigation'});
  g.tick(s.lastTick+500);
  assert.equal(researchView(g,alice).active.progress,0.5);
});

test('all five branches advance, facility speed is capped, and popular tech discounts apply once per faction',()=>{
  const { g,cities:[a,b] } = setup();
  a.stock.money=10000;
  Object.assign(a.stock,{steel:30,machinery:20,chips:20});
  assert.equal(Object.keys(TECHS).length,15);
  for (const {ids} of BRANCHES) {
    for (const id of ids) {
      const {cost,seconds}=TECHS[id];
      const balance=a.stock.money;
      g.action(alice,'startResearch',{cityId:a.id,techId:id});
      tickResearch(g,a,1,5,5,1.3);
      assert.equal(+researchView(g,alice).active.progress.toFixed(1),3.9);
      tickResearch(g,a,seconds,1,1);
      assert.equal(a.stock.money,balance-cost.money);
      assert.deepEqual(researchView(g,bob).costs[id],{...cost,money:cost.money*.8});
    }
  }
  assert.equal(techIds(g,alice.id).length,15);
  assert.throws(()=>g.action(bob,'startResearch',{cityId:b.id,techId:'education',expectedMoney:120}),/费用/);
  const before=b.stock.money;
  learn(g,bob,b,'education');
  assert.equal(b.stock.money,before-96);
});

test('paid licenses settle funds once, respect embargoes and never allow sublicensing or skipped prerequisites',()=>{
  const {g,s,cities:[a,b]}=setup();
  learn(g,alice,a,'smelting');
  a.stock.steel=3;
  learn(g,alice,a,'mechanics');
  const post=(price)=>g.action(alice,'offerLicense',{cityId:a.id,techId:'smelting',price});
  for (const bad of [0,-1,'100',.5,Infinity,10001]) assert.throws(()=>post(bad));
  const high=list(g,alice,a,'mechanics',{price:150});
  const low=list(g,alice,a,'smelting',{price:100});
  const buy = data => g.action(bob,'acceptLicense',{cityId:b.id,...data});
  assert.throws(()=>post(110),/已有/);
  assert.throws(()=>buy(high),/前置/);
  assert.throws(()=>g.action(alice,'acceptLicense',{cityId:a.id,...low}),/自己/);
  b.stock.money=99;
  assert.throws(()=>buy(low),/资金/);
  b.stock.money=500;
  b.policy.players[alice.id]={embargo:true};
  const blocked=structuredClone(s);
  assert.throws(()=>buy(low),/禁运/);
  assert.deepEqual(s,blocked);
  b.policy.players={};
  const funds=a.stock.money;
  buy(low);
  assert.equal(b.stock.money,400);
  assert.equal(a.stock.money,funds+100);
  assert.equal(g.view(alice).economy.books[a.id].total['+license'],10000);
  assert.throws(()=>buy(low),/失效/);
  assert.throws(()=>g.action(bob,'offerLicense',{cityId:b.id,techId:'smelting',price:50}),/自研/);
  buy(high);
  assert.deepEqual(techIds(g,bob.id),['smelting','mechanics']);
  assert.deepEqual(researchView(g,bob).licensed,['smelting','mechanics']);
  assert.equal(b.stock.money,250);
  assert.equal(a.stock.money,funds+250);
});

test('swaps grant both licenses atomically, protect paid projects and invalidate competing listings',()=>{
  const {g,cities:[a,b,c]}=setup([alice,bob,claire]);
  learn(g,alice,a,'irrigation');
  learn(g,alice,a,'railway');
  learn(g,bob,b,'education');
  const swap=list(g,alice,a,'irrigation',{want:'education'});
  list(g,alice,a,'railway',{want:'education'});
  assert.throws(()=>g.action(claire,'acceptLicense',{cityId:c.id,...swap}),/互换/);
  const balance=[a.stock.money,b.stock.money];
  g.action(bob,'acceptLicense',{cityId:b.id,...swap});
  assert.deepEqual([a.stock.money,b.stock.money],balance);
  assert.deepEqual(researchView(g,alice).licensed,['education']);
  assert.deepEqual(researchView(g,bob).licensed,['irrigation']);
  assert.deepEqual(researchView(g,claire).offers,[]);
  const paid=list(g,alice,a,'railway',{price:25});
  const project={cityId:c.id,techId:'railway'};
  g.action(claire,'startResearch',project);
  g.action(claire,'pauseResearch',project);
  assert.throws(()=>g.action(claire,'acceptLicense',{cityId:c.id,...paid}),/已立项/);
  assert.throws(()=>g.action(claire,'cancelLicense',{cityId:c.id,...paid}),/撤回/);
  g.action(alice,'cancelLicense',{cityId:a.id,...paid});
  assert.deepEqual(researchView(g,alice).offers,[]);
});

test('selling a campus holds the seller’s project, withdraws listings and never transfers research to a buyer',()=>{
  const {g,cities:[a,b]}=setup();
  const colony=g.city(alice,g.found(alice,{sourceCityId:a.id,name:'海湾',x:17,y:6}));
  colony.autoSupply=false;
  g.tick(g.state.lastTick+30000);
  campus(colony);
  learn(g,alice,a,'irrigation');
  list(g,alice,a,'irrigation',{price:75});
  g.action(alice,'startResearch',{cityId:a.id,techId:'education'});
  g.tick(g.state.lastTick+10000);
  g.action(alice,'sellCity',{cityId:a.id,price:100});
  g.action(bob,'buyCity',{cityId:b.id,targetId:a.id});
  const view=researchView(g,alice);
  assert.equal(view.active,null);
  assert.equal(view.held.education,10);
  assert.deepEqual(view.offers,[]);
  assert.deepEqual(techIds(g,bob.id),[]);
  const money=colony.stock.money;
  g.action(alice,'startResearch',{cityId:colony.id,techId:'education'});
  assert.equal(colony.stock.money,money);
  assert.equal(researchView(g,alice).active.progress,10);
});
