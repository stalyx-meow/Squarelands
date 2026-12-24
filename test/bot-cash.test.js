import test from 'node:test';
import assert from 'node:assert/strict';
import {Game,createState} from '../server/game.js';
import {tickBots} from '../server/bots.js';
import {tickFeatures} from '../server/features.js';
import {shopCents} from '../server/shop.js';

const root={id:'host',username:'host',role:'root'};
function setup(trade=true,seed=54) {
  const g=new Game(createState(seed));
  g.refreshShop();
  g.action(root,'botSettings',{enabled:true,stewardship:false});
  const id=g.action(root,'botAdd',{name:'1',profile:'peaceful',difficulty:3,maxCities:5,trade,expand:true});
  const f=g.state.bots.factions[id];
  f.nextAt=g.state.lastTick;
  return {g,f};
}
function fixture(trade=true) {
  const {g,f}=setup(trade);
  for(const t of g.state.world.tiles)t.terrain='plain';
  const c=g.city(f,g.found(f,{x:5,y:8,name:'Lake'}));
  c.readyAt=null;
  const now=g.now();
  const task=f.plans[c.id]={periodAt:now,spent:0,reserve:250,limit:900};
  return {g,f,c,task,now};
}
test('a normal peaceful faction with trading enabled can fund a third city without starving its capital',()=>{
  const {g,f}=setup();
  for(let minute=0;minute<75;minute++){
    g.tick(g.state.lastTick+60000);
    assert.deepEqual(f.history.filter(item=>item.error),[]);
  }
  const [home]=g.state.cities;
  assert.ok(home.level>=3,'domestic purchases must leave cash for upgrades');
  assert.ok(g.state.cities.filter(c=>!c.readyAt).length>=3);
  assert.ok(home.stock.money>250);
});
test('a closed economy produces food and clothing before expansion drains its upgrade fund',()=>{
  const {g,f}=setup(false,123);
  for(let minute=0;minute<60;minute++)g.tick(g.state.lastTick+60000);
  const [home]=g.state.cities;
  for(const type of ['stapleMill','ranch','meatPlant','textile'])assert.ok(home.buildings.some(b=>b.type===type&&!b.readyAt),type);
  assert.ok(!g.state.cities.some(c=>c.buildings.some(b=>b.type==='foodworks')));
  assert.ok(home.population>=80);
  assert.ok(home.stock.money>250);
  assert.ok(home.level>=3);
  assert.equal(g.state.offers.length,0);
  assert.ok(!f.history.some(item=>item.action==='shop'));
  for(const book of Object.values(g.state.cityBooks)){
    assert.equal(book.total['+shop'],undefined);
    assert.equal(book.total['-shop'],undefined);
  }
});
test('recovering a cash-poor city sells real surplus at the shop without an advance or a repurchase',()=>{
  const {g,c,f,task,now}=fixture();
  c.buildings.push({type:'lumber',level:1,id:'mill',x:4,y:8});
  Object.assign(c.stock,{money:0,wood:440});
  const quote=shopCents(g,'wood','sell');
  tickBots(g,now);
  const sold=440-c.stock.wood;
  assert.ok(sold>0&&c.stock.wood>=140);
  assert.equal(c.stock.money,Math.floor(sold*quote/100));
  assert.equal(g.state.shop.stock.wood,700+sold);
  assert.equal(f.history[0].income,c.stock.money);
  assert.equal(task.spent,0);
  assert.ok(task.sold.wood>now);
});
test('AI restocking batches shortages and never spends protected cash or the same budget twice',()=>{
  const {g,c,f,task,now}=fixture(false);
  const to=g.city(f,g.found(f,{x:12,y:8,sourceCityId:c.id}));
  c.transportWorkers=0;to.readyAt=null;delete to.foundingSource;
  Object.assign(to.stock,c.stock,{food:1,water:1});
  c.stock.money=250;
  tickFeatures(g,now,0);
  assert.equal(g.state.shipments.length,0);
  c.stock.money=520;
  task.spent=900;
  tickFeatures(g,now+1000,0);
  assert.equal(g.state.shipments.length,0);
  tickFeatures(g,now+31000,0);
  const [load]=g.state.shipments;
  assert.ok(load?.cargo?.food>=20&&load.cargo.water>=30);
  assert.equal(task.spent,load.fee);
  assert.equal(c.stock.money,520-load.fee);
  tickFeatures(g,now+33000,0);
  assert.equal(g.state.shipments.length,1);
  Object.assign(to.stock,{clothing:29,goods:9});
  tickFeatures(g,now+34000,0);
  assert.equal(g.state.shipments.length,1,'do not order a truck for each unit consumed');
});
test('root can tell a temporary spending cap from a cash shortage without exposing city finances',()=>{
  const {g,c,f,task,now}=fixture(false);
  c.stock.money=1000;
  task.spent=900;
  tickBots(g,now);
  assert.equal(f.goal,'budget');
  c.stock.money=200;
  tickBots(g,now+31000);
  assert.equal(f.goal,'reserve');
  const [row]=g.view(root).bots.factions[0].review.budgets;
  assert.equal(row.cityId,c.id);
  assert.equal(row.cash,200);
  assert.equal(row.reserve,250);
  assert.equal(row.remaining,900);
  assert.equal(g.view({id:'other',role:'player'}).bots.factions[0].review,undefined);
});
test('a funded colony finishes power, water and grain before spending its construction cash on groceries',()=>{
  const {g,c,f}=fixture();
  const to=g.city(f,g.found(f,{x:12,y:8,sourceCityId:c.id}));
  g.tile(13,6).terrain='river';
  to.readyAt=null;delete to.foundingSource;c.transportWorkers=0;
  c.autoSupply=to.autoSupply=false;
  to.buildings.push({type:'wind',level:1,id:'fan',x:11,y:7});
  Object.assign(to.stock,{money:500,goods:0,clothing:0,meatProducts:0,food:40,water:40,vegetables:30});
  f.cursor=0;
  tickBots(g,g.now());
  assert.ok(to.buildings.some(b=>b.type==='waterworks'));
  assert.equal(to.stock.money,400);
});
test('a closed city keeps space for meat when its vegetable harvest would fill shared cold storage',()=>{
  const {g,f}=setup(false,54);
  for(let minute=0;minute<60;minute++)g.tick(g.state.lastTick+60000);
  const [home]=g.state.cities;
  assert.ok(home.stock.goods>=5,'the staple mill must receive grain');
  assert.ok(home.stock.vegetables>=5);
  assert.ok(home.stock.meatProducts>=5,'the meat plant must receive raw meat');
  assert.ok(home.basicSupply>.9);
  assert.ok(!f.history.some(item=>item.error));
});

test('a closed faction keeps iron accessible and does not repeatedly found unpowered colonies',()=>{
  const {g,f}=setup(false,123);
  for(let minute=0;minute<90;minute++)g.tick(g.state.lastTick+60000);
  const [capital,...colonies]=g.state.cities;
  assert.ok(capital.buildings.some(b=>b.type==='iron'));
  assert.ok(capital.buildings.some(b=>b.type==='blastFurnace'));
  assert.ok(colonies.some(c=>c.level>=2),'a smelting capital can share iron with colonies for upgrades');
  for(const c of colonies) {
    if(c.readyAt)continue;
    const supported=f.supported?.includes(c.id);
    const powered=c.buildings.some(b=>b.type==='wind'||b.type==='solar');
    if(supported&&!powered)assert.ok(c.stock.iron>=8 || c.stock.copper>=8 || g.state.shipments.some(sh=>sh.to===c.id&&sh.status==='transit'&&(sh.cargo?.iron||sh.cargo?.copper)));
    assert.ok(c.population>40,c.name);
  }
});
test('a wealthy capital can restore basic utilities to a previously funded but stalled colony',()=>{
  const {g,c,f,now}=fixture();
  const to=g.city(f,g.found(f,{x:12,y:8,sourceCityId:c.id}));
  to.readyAt=null;delete to.foundingSource;c.transportWorkers=0;
  to.buildings.push({type:'wind',level:1,id:'fan',x:11,y:7});
  to.stock.money=90;
  c.stock.money=3000;
  f.supported=[to.id];
  const h=new Game(JSON.parse(JSON.stringify(g.state)));
  tickBots(h,now);
  const [trip]=h.state.shipments;
  assert.ok(trip?.resource==='money'||trip?.cargo?.money);
  assert.equal(trip.to,to.id);
  assert.equal(h.city(f,c.id).stock.money,3000-trip.fee-(trip.cargo?.money??trip.amount));
  tickBots(h,now+10000);
  tickBots(h,now+20000);
  assert.equal(h.state.shipments.length,1);
});
