import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createState, Game } from '../server/game.js';
import { controlClock, restartClock } from '../server/clock.js';
import { inboundAmount } from '../server/cargo.js';
import { tickRail } from '../server/rail.js';

const player = id => ({id,username:id,role:'player'});
const alice=player('Alice'), bob=player('Bob'), chen=player('Chen'), dana=player('Dana');
const root={id:'root',username:'root',role:'root'};
const restored = g => new Game(JSON.parse(JSON.stringify(g.state)));
function fixture(crossTrade=false) {
  const g = new Game(createState(200));
  for(const tile of g.state.world.tiles) tile.terrain='plain';
  const settle = (owner,x,name,platforms) => {
    const source = g.state.cities.find(c=>c.owner===owner.id);
    const city = g.city(owner,g.found(owner,{x,y:8,name,sourceCityId:source?.id}));
    if (source) source.transportWorkers=0;
    delete city.foundingSource;
    Object.assign(city,{readyAt:null,autoSupply:false,population:140});
    Object.assign(city.stock,{money:20000,steel:100,machinery:20,copper:25,chips:20,wood:120,stone:130,iron:60,power:25});
    city.buildings=platforms.map(px=>({id:'platform-'+px,type:'station',level:1,x:px,y:8}));
    return city;
  };
  const mine=settle(alice,5,'Mine',[6]), factory=settle(bob,9,'Industry',[8,10]);
  const port=settle(chen,13,'Port',[14]), farm=settle(crossTrade?dana:alice,17,'Farm',[16]);
  for (let x=6;x<=16;x++) {
    const city=x<7?mine:x<=10?factory:x<=14?port:farm;
    g.state.claims[x+',8']=city.id;
    if (x!==9) g.state.rails[x+',8']={owner:city.owner};
  }
  const manifest={cityId:mine.id,to:farm.id,cargo:{wood:10,stone:4}};
  const line={cityId:mine.id,to:farm.id,capacity:25,minLoad:12,interval:10,
    items:[{resource:'wood',amount:20},{resource:'stone',amount:20}]};
  const terms = (city,access,fee=0) => g.action(player(city.owner),'railPolicy',{cityId:city.id,access,fee});
  const grant = (city,user,fee) => {
    g.action(user,'railRequest',{targetId:city.id,fee});
    const {id} = g.state.railway.agreements.at(-1);
    g.action(player(city.owner),'railResponse',{requestId:id,approve:true});
    return id;
  };
  const quote=()=>g.transportQuote(mine,farm,'wood',10);
  return {g,mine,farm,port,factory,manifest,line,terms,grant,quote};
}

test('mine → interchange → port → farm charges each operator once and protects a train already in transit',()=>{
  const {g,mine,farm,port,factory,manifest,terms,grant,quote}=fixture();
  terms(factory,'permit',12);
  terms(port,'public',4);
  factory.policy.tariff=10;
  port.policy.tariff=5;
  assert.equal(quote().mode,'road');
  const requestId = grant(factory,alice,7);
  const before=[mine.stock.money,factory.stock.money,port.stock.money,farm.stock.wood,farm.stock.stone];
  const route=quote();
  assert.equal(route.mode,'rail');
  assert.equal(route.serviceFee,11);
  assert.deepEqual(route.path.filter(n=>n.transfer),[{x:10,y:8,transfer:true}]);
  assert.deepEqual(route.hubs.map(p=>p.x),[8,10,14]);
  assert.deepEqual(g.view(root).railway.hubs.map(p=>p.x),[8,10,14]);
  const selected=g.action(alice,'quoteCargo',manifest).routes.find(v=>v.selected);
  assert.equal(selected.mode,'rail');
  assert.equal(selected.fee,selected.freight+11+selected.tariffs);
  assert.equal(selected.tariffs,Math.ceil(10*g.config.prices.wood/10)+Math.ceil(4*g.config.prices.stone/10)+
    Math.ceil(10*g.config.prices.wood/20)+Math.ceil(4*g.config.prices.stone/20));
  const sh=g.action(alice,'dispatchCargo',{...manifest,expectedFee:selected.fee,expectedMode:'rail',expectedService:11});
  assert.equal(mine.stock.money,before[0]-selected.fee);
  assert.equal(factory.stock.money+port.stock.money,before[1]+before[2]+11+selected.tariffs);
  assert.equal(g.view(bob).economy.books[factory.id].total['+railService'],700);
  assert.equal(g.view(chen).economy.books[port.id].total['+railService'],400);
  assert.equal(g.view(alice).shipments.length,1);
  for (const user of [bob,chen,root]) assert.equal(g.view(user).shipments.length,0);
  g.action(bob,'railRevoke',{requestId});
  g.action(chen,'removeRail',{cityId:port.id,x:13,y:8});
  const saved=restored(g), due=sh.arriveAt+2000;
  saved.tick(due);
  const trip=saved.state.shipments.find(v=>v.id===sh.id);
  assert.equal(trip.status,'arrived');
  assert.equal(trip.fee,sh.fee);
  assert.deepEqual(trip.receipts,{wood:10,stone:4});
  saved.tick(due);
  const delivered=saved.city(alice,farm.id);
  assert.deepEqual([delivered.stock.wood,delivered.stock.stone],[before[3]+10,before[4]+4]);
  assert.equal(saved.city(alice,mine.id).transportWorkers,0);
  assert.equal(saved.view(bob).economy.books[factory.id].total['+railService'],700);
  assert.equal(saved.transportQuote(saved.city(alice,mine.id),delivered,'wood',1).mode,'road');
});

test('permits require both parties and honor agreements, access changes and embargoes',()=>{
  const {g,port,factory,terms,grant,quote}=fixture(true);
  terms(factory,'permit',10);
  terms(port,'public',2);
  const requestId=grant(factory,alice,6);
  assert.equal(quote().mode,'road');
  assert.throws(()=>g.action(chen,'railRevoke',{requestId}),/许可|通行/);
  assert.throws(()=>g.action(alice,'railRequest',{targetId:factory.id,fee:1}),/已申请/);
  assert.throws(()=>g.action(dana,'railRequest',{targetId:factory.id,fee:11}),/条款/);
  g.action(dana,'railRequest',{targetId:factory.id,fee:8});
  const second = g.state.railway.agreements.at(-1).id;
  assert.throws(()=>g.action(dana,'railResponse',{requestId:second,approve:true}),/运营方/);
  g.action(bob,'railResponse',{requestId:second,approve:true});
  assert.equal(quote().serviceFee,10);
  terms(factory,'permit',4);
  assert.equal(quote().serviceFee,10);
  assert.equal(g.view(root).railway.agreements.length,0);
  assert.equal(g.view(alice).railway.agreements.length,1);
  factory.policy.players[dana.id]={tariff:0,embargo:true};
  assert.equal(quote().mode,'road');
  delete factory.policy.players[dana.id];
  g.action(alice,'railRevoke',{requestId});
  assert.equal(quote().mode,'road');
  terms(factory,'public',4);
  assert.equal(g.state.railway.agreements.length,0);
  assert.equal(quote().serviceFee,6);
  factory.stock.power=0;
  assert.equal(quote().mode,'road');
  factory.stock.power=10;
  terms(port,'private');
  assert.equal(quote().mode,'road');
  assert.throws(()=>g.action(alice,'railPolicy',{cityId:port.id,access:'public',fee:0}),/城市/);
  for(const fee of [-1,0.1,51,NaN]) assert.throws(()=>terms(factory,'public',fee),/服务费/);
});

test('a change in the service price rejects a stale quote without charging or moving cargo',()=>{
  const {g,mine,factory,port,terms,manifest}=fixture();
  terms(factory,'public',1);
  terms(port,'public');
  const q=g.action(alice,'quoteCargo',manifest).routes.find(v=>v.selected);
  terms(factory,'public',5);
  const before=structuredClone(mine.stock);
  assert.throws(()=>g.action(alice,'dispatchCargo',{...manifest,expectedFee:q.fee,expectedService:q.serviceFee}),/报价/);
  assert.deepEqual(mine.stock,before);
  assert.equal(g.state.shipments.length,0);
  assert.equal(g.view(bob).economy.books[factory.id].total['+railService'],undefined);
});

test('all tracks share occupied slots, double track enables two trains, electric and high-speed grades need research',()=>{
  const {g,mine,farm,factory,port,terms,manifest,quote}=fixture();
  terms(factory,'public');
  terms(port,'public');
  const before=quote(), oldMoney=mine.stock.money;
  const sh=g.action(alice,'dispatchCargo',manifest);
  sh.military=true;
  assert.equal(quote().mode,'road');
  assert.ok(quote().fallbackReasons.rail.some(v=>v.en.includes('slots')));
  assert.equal(inboundAmount(g,farm,'wood'),0);
  assert.throws(()=>g.transport(mine,farm,'wood',10,mine,g.now(),before),/运力/);
  assert.equal(mine.stock.money,oldMoney-sh.fee);
  const upgrade = (c,level,other={}) => g.action(player(c.owner),'railUpgrade',{cityId:c.id,level,...other});
  assert.throws(()=>upgrade(mine,2,{expectedCount:2}),/变化/);
  assert.throws(()=>upgrade(mine,2,{x:8,y:8}),/变化/);
  upgrade(mine,2);
  assert.equal(mine.stock.money,oldMoney-sh.fee-18);
  assert.equal(mine.stock.steel,99);
  assert.throws(()=>upgrade(mine,2),/变化/);
  assert.throws(()=>upgrade(mine,3),/交通科技/);
  assert.equal(quote().mode,'road');
  for(const c of [factory,port,farm]) upgrade(c,2);
  assert.equal(quote().mode,'rail');
  assert.equal(quote().unitsPerWorker,before.unitsPerWorker*1.5);
  g.action(alice,'dispatchCargo',manifest);
  assert.equal(quote().mode,'road');
  g.state.research={};
  for(const c of [mine,factory,port,farm]) {
    g.state.research[c.owner]={known:['railway']};
    upgrade(c,3);
    assert.throws(()=>upgrade(c,4),/交通科技/);
  }
  assert.ok(quote().seconds<before.seconds);
  assert.ok(quote().feeMultiplier<before.feeMultiplier);
  for(const c of [mine,factory,port,farm]) {
    g.state.research[c.owner]={known:['highSpeedRail','railway']};
    upgrade(c,4);
  }
  assert.equal(quote().unitsPerWorker,before.unitsPerWorker*2);
});

test('scheduled lines preserve priority and next departure through save, pause, outages and restoration',()=>{
  let {g,mine,farm,factory,port,line,terms}=fixture();
  terms(factory,'public',3);
  terms(port,'public',4);
  g.action(alice,'railSchedule',line);
  const saved=g.state.railway.schedules[0];
  const due=saved.nextAt;
  g.action(alice,'railSchedule',line);
  assert.equal(g.state.railway.schedules.length,1);
  assert.equal(g.state.railway.schedules[0].nextAt,due);
  assert.equal(g.view(root).railway.schedules.length,0);
  tickRail(g,due-1);
  assert.equal(g.state.shipments.length,0);
  tickRail(g,due);
  tickRail(g,due);
  assert.equal(g.state.shipments.length,1);
  assert.equal(g.state.shipments[0].mode,'rail');
  assert.deepEqual(g.state.shipments[0].cargo,{wood:20,stone:5});
  assert.equal(saved.last.fee,g.state.shipments[0].fee);
  g.action(alice,'railSchedule',{...line,items:line.items.slice().reverse(),lineId:saved.id});
  g.action(bob,'removeRail',{cityId:factory.id,x:8,y:8});
  g=restored(g);
  tickRail(g,due+10000);
  assert.equal(g.state.shipments.length,2);
  assert.equal(g.state.shipments[1].mode,'road');
  assert.deepEqual(g.state.shipments[1].cargo,{stone:20,wood:5});
  g.action(bob,'rail',{cityId:factory.id,x:8,y:8});
  for(const sh of g.state.shipments)sh.status='arrived';
  tickRail(g,due+20000);
  assert.equal(g.state.shipments[2].mode,'rail');
  g.action(alice,'railToggle',{cityId:mine.id,lineId:saved.id,enabled:false});
  tickRail(g,due+30000);
  assert.equal(g.state.shipments.length,3);
  g.action(alice,'railDelete',{cityId:mine.id,lineId:saved.id});
  assert.equal(g.state.railway.schedules.length,0);
  assert.equal(g.state.shipments[2].to,farm.id);
});

test('threshold, fee ceilings, crew, AI treasury and paused factions skip a slot without touching stock',()=>{
  const {g,mine,line}=fixture();
  mine.stock.wood=mine.stock.stone=3;
  g.action(alice,'railSchedule',line);
  const saved=g.state.railway.schedules[0];
  const run=()=>tickRail(g,saved.nextAt);
  run();
  assert.equal(saved.last.status,'low');
  mine.stock.wood=30;
  g.action(alice,'railSchedule',{...line,feeCap:0});
  run();
  assert.equal(saved.last.status,'funds');
  g.action(alice,'railSchedule',line);
  mine.transportWorkers=100;
  run();
  assert.equal(saved.last.status,'crew');
  mine.transportWorkers=0;
  const task={reserve:mine.stock.money,limit:80,spent:0,periodAt:saved.nextAt};
  const bot={paused:true,plans:{[mine.id]:task}};
  g.state.bots={enabled:true,factions:{[alice.id]:bot}};
  run();
  bot.paused=false;
  g.state.bots.enabled=false;
  run();
  g.state.bots.enabled=true;
  run();
  assert.equal(saved.last.status,'funds');
  task.reserve=300;
  task.limit=0;
  run();
  assert.equal(g.state.shipments.length,0);
  assert.equal(mine.stock.wood,30);
  task.limit=100;
  run();
  assert.equal(g.state.shipments.length,1);
  assert.equal(task.spent,g.state.shipments[0].fee);
});

test('fixed lines validate stations, goods and owner, and a city sale clears schedules and permits',()=>{
  const {g,mine,farm,port,line,terms,grant}=fixture();
  const schedule=p=>g.action(alice,'railSchedule',{...line,...p});
  for(const invalid of [{to:port.id},{fromStation:'gone'},{toStation:'gone'},{interval:9},{minLoad:28},
    {feeCap:-1},{capacity:0},{items:[null]},{items:[{resource:'power',amount:15}]},{items:[{resource:'money',amount:20}]},
    {items:[line.items[0],line.items[0]]}]) assert.throws(()=>schedule(invalid));
  assert.equal(g.state.railway.schedules.length,0);
  schedule({});
  const id=g.state.railway.schedules[0].id;
  assert.throws(()=>g.action(chen,'railDelete',{cityId:port.id,lineId:id}),/班次/);
  terms(farm,'permit',2);
  grant(farm,bob,1);
  g.action(alice,'sellCity',{cityId:farm.id,price:600});
  g.action(chen,'buyCity',{cityId:port.id,targetId:farm.id,expectedPrice:600});
  assert.equal(farm.owner,chen.id);
  assert.equal(g.state.railway.schedules.length,0);
  assert.equal(g.state.railway.agreements.length,0);
  assert.equal(g.state.railway.policies[farm.id],undefined);
  assert.equal(g.state.rails['16,8'].owner,chen.id);
  assert.equal(mine.owner,alice.id);
});

test('old tracks survive migration, stopped real time does not spend a scheduled departure',()=>{
  let {g,line} = fixture();
  delete g.state.railway;
  g=restored(g);
  assert.equal(g.state.railway.schedules.length,0);
  assert.equal(Object.keys(g.state.rails).length,10);
  g.action(alice,'railSchedule',line);
  const start=g.state.lastTick;
  controlClock(g,root,{op:'pause',value:true},start+5000);
  const remain=g.state.railway.schedules[0].nextAt-g.now();
  g=restored(g);
  restartClock(g.state,start+86400000);
  assert.equal(g.state.railway.schedules[0].nextAt-g.now(),remain);
  controlClock(g,root,{op:'pause',value:false},start+86400000);
  g.tick(start+86400000+remain-1);
  assert.equal(g.state.shipments.length,0);
  g.tick(start+86400000+remain);
  assert.equal(g.state.shipments.length,1);
  assert.equal(g.state.shipments[0].lineId,g.state.railway.schedules[0].id);
});

test('terrain edits preserve track investment and stale demolition previews cannot remove upgrades',async()=>{
  const {editTile}=await import('../server/admin-tools.js');
  const {previewPlan}=await import('../shared/planning.js');
  const {g,mine}=fixture();
  const tile={x:6,y:8}, items=[{kind:'removeRail',...tile}];
  const expectedRemoval=previewPlan(g.state,mine,items).removal;
  g.action(alice,'railUpgrade',{...tile,level:2,cityId:mine.id});
  editTile(g,{...tile,rail:true,terrain:'hill'});
  assert.equal(g.state.rails['6,8'].level,2);
  assert.throws(()=>g.action(alice,'plan',{cityId:mine.id,items,expectedRemoval,expectedCost:{}}),/已变化/);
  assert.throws(()=>g.action(alice,'removeRail',{cityId:mine.id,...tile,expectedLevel:1}),/已变化/);
  assert.equal(g.state.rails['6,8'].level,2);
});
