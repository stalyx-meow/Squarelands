import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, createState } from '../server/game.js';
import { economyView } from '../server/economy.js';
import { controlClock, restartClock } from '../server/clock.js';
import { botMilitarySupply, militaryCityLocked, settleMilitaryCargo } from '../server/military.js';
import { DEFAULT_POLICY, ESCORT_CARGO } from '../shared/military.js';
import { inboundStock } from '../shared/storage.js';

const root = { id:'admin', role:'root', username:'测试服主' };
const a = { id:'guard', role:'player', username:'青松' };
const b = { id:'supplier', role:'player', username:'青鸟' };
const c = { id:'other', role:'player', username:'白山' };

function place(game, owner, x, y) {
  const city = game.city(owner,game.found(owner,{name:owner.username+x, x, y,
    sourceCityId:game.state.cities.find(p=>p.owner===owner.id)?.id}));
  city.readyAt = null;
  if (city.foundingSource) {
    game.city(owner,city.foundingSource).transportWorkers -= city.foundingWorkers;
    delete city.foundingSource;
  }
  city.autoSupply = false;
  Object.assign(city.stock,{ money:8000, equipment:50, food:200, goods:120, iron:200, stone:200 });
  city.buildings = ['barracks','wind'].map((type,i)=>({type,x:x-1+i,y:y+1,id:city.id+type,level:1}));
  return city;
}
function world(coop=true) {
  const state = createState(42);
  state.lastTick = 2_000_000_000_000;
  for (const tile of state.world.tiles) tile.terrain = 'plain';
  const game = new Game(state);
  game.config.rules.cycleSeconds = 4;
  const home = place(game,a,6,6), depot = place(game,b,10,6);
  if (coop) game.action(root,'militaryMode',{enabled:true});
  return { game, home, depot, state };
}
function recruit(game,policy={},count=12) {
  const { id } = game.action(a,'militaryRecruit',{cityId:game.state.cities[0].id,count,policy});
  return game.state.military.corps.find(unit => unit.id === id);
}
const campOrder = (game,unit,kind='attack',index=0) =>
  ({ corpsId:unit.id, kind, targetId:game.state.military.targets[index].id });
function step(game,seconds=4) {
  game.tick(game.state.lastTick + seconds*1000);
}
function pauseAndRestart(game) {
  controlClock(game,root,{op:'pause',value:true},game.state.lastTick);
  const before = structuredClone(game.state.military);
  const time = game.now();
  const loaded = new Game(JSON.parse(JSON.stringify(game.state)));
  restartClock(loaded.state,loaded.state.lastTick+9_999_000);
  step(loaded,300);
  assert.equal(loaded.now(),time);
  assert.deepEqual(loaded.state.military,before);
  controlClock(loaded,root,{op:'pause',value:false},loaded.state.lastTick);
  return loaded;
}

test('legacy saves default to peace and only root can enable cooperative missions',()=>{
  const { game, state, home } = world(false);
  const demand = game.operatingDemand(home);
  home.buildings.push({type:'armory',x:5,y:6,level:1,id:'armory'});
  Object.assign(home.stock,{ equipment:0, steel:4, machinery:2 });
  delete state.military;
  const restored = new Game(state);
  assert.equal(restored.view(a).military.enabled,false);
  assert.throws(()=>restored.action(a,'militaryMode',{enabled:true}),/root/);
  assert.throws(()=>restored.action(root,'militaryMode',{enabled:'war'}));
  assert.throws(()=>recruit(restored),/和平/);
  assert.throws(()=>restored.build(a,{cityId:home.id,type:'barracks',x:7,y:7}),/合作/);
  step(restored);
  assert.equal(home.stock.equipment,0);
  assert.equal(home.stock.steel,4);
  assert.equal(home.stock.machinery,2);
  assert.equal(restored.view(a).economy.books[home.id].total['-military'],undefined);
  assert.equal(restored.workers(home),Math.floor(home.population*restored.config.rules.laborRatio));
  assert.equal(restored.operatingDemand(home),demand);
  assert.equal(restored.view(a).cities[0].militaryWorkers,0);
  restored.action(root,'militaryMode',{enabled:true});
  step(restored);
  assert.equal(home.stock.equipment,6);
  assert.equal(home.stock.steel,2);
  assert.equal(home.stock.machinery,1);
  assert.equal(restored.view(a).military.targets.length,3);
});

test('offline mission results use each player’s own saved report cursor, including across restarts',()=>{
  const { game } = world();
  const unit = recruit(game);
  const now = Date.now();
  for (const user of [a,b]) economyView(game,user,now);
  game.action(a,'militaryOrder',campOrder(game,unit));
  step(game,48);
  const loaded = new Game(JSON.parse(JSON.stringify(game.state)));
  const {report} = economyView(loaded,a,now+62000);
  const result = loaded.state.military.reports[0];
  assert.equal(result.success,true);
  assert.deepEqual(report.military,{completed:1,success:1,supplied:0,losses:1,net:result.reward-result.spent});
  assert.equal(economyView(loaded,b,now+62000).report.military,undefined);
  assert.equal(economyView(loaded,a,now+124000).report.military,undefined);
});

test('recruitment shows the actual worker shortage, validates resources and policies, and returns unused kit once',()=>{
  const { game, state, home } = world();
  const params = { cityId:home.id, count:36 };
  const before = structuredClone(state);
  const q = game.coreAction(a,'militaryPreview',params);
  assert.deepEqual(state,before);
  assert.deepEqual(q.cost,{ money:144, food:54, equipment:18 });
  assert.equal(q.shortage,3);
  assert.equal(q.loss,37.5);
  for (const count of [0,2,7.3,'12',41,40]) assert.throws(()=>recruit(game,{},count));
  for (const policy of [{budget:-1},{minSupply:101},{minMorale:'10'},{autoSupply:1},{unknown:true}]) {
    assert.throws(()=>recruit(game,policy));
  }
  assert.deepEqual(state,before);
  home.stock.equipment = 0;
  const funds = home.stock.money;
  assert.throws(()=>recruit(game),/装备/);
  assert.equal(home.stock.money,funds);
  home.stock.equipment = 50;
  const unit = recruit(game,{},36);
  assert.deepEqual(unit.policy,DEFAULT_POLICY);
  assert.equal(game.workers(home),q.workers-36);
  assert.equal(game.view(a).cities[0].militaryWorkers,36);
  assert.equal(game.available(home),-q.shortage);
  assert.throws(()=>recruit(game));
  assert.throws(()=>game.action(a,'sellCity',{cityId:home.id,price:50}),/军团/);
  assert.throws(()=>game.action(a,'abandonCity',{cityId:home.id,confirm:home.name}),/军团/);
  assert.throws(()=>game.action(root,'militaryMode',{enabled:false}),/解散/);
  game.action(a,'militaryTemplate',{name:'轻装',policy:{budget:20}});
  game.action(a,'militaryTemplate',{name:'轻装',policy:{budget:10}});
  assert.equal(game.view(a).military.templates.length,1);
  assert.equal(game.view(a).military.templates[0].policy.budget,10);
  assert.deepEqual(game.view(b).military.templates,[]);
  const disband = () => game.action(a,'militaryDisband',{corpsId:unit.id});
  disband();
  assert.throws(disband);
  assert.equal(game.workers(home),q.workers);
  assert.equal(home.stock.money,funds-144);
  assert.equal(home.stock.food,200);
  assert.equal(home.stock.equipment,50);
  game.action(root,'militaryMode',{enabled:false});
  assert.equal(game.view(a).military.enabled,false);
});

test('no player attacks, foreign armies or invalid target commands; expanding onto a camp aborts the raid',()=>{
  const { game, home, depot, state } = world();
  const unit = recruit(game), input = campOrder(game,unit);
  for (const kind of ['attack','escort','guard','war','captured','constructor']) {
    assert.throws(()=>game.action(a,'militaryOrder',{...input,targetId:depot.id,kind}));
  }
  for (const action of ['militaryOrder','militaryRecall','militaryDisband','militaryPolicy','militaryResupply']) {
    assert.throws(()=>game.action(b,action,input));
    assert.throws(()=>game.action(root,action,input));
  }
  assert.deepEqual(game.view(b).military.corps,[]);
  const firstTarget = state.military.targets[0];
  game.action(a,'militaryOrder',input);
  const key = firstTarget.x+','+firstTarget.y;
  state.claims[key] = depot.id;
  step(game);
  assert.equal(state.claims[key],depot.id);
  assert.equal(state.military.reports[0].success,false);
  assert.match(state.military.reports[0].reason[0],/中立/);
  assert.throws(()=>game.action(a,'militaryOrder',input));
  assert.equal(unit.x,home.x);
});

test('watching, disconnecting, duplicate commands and restarts during march, battle and return give the same result',()=>{
  const { game, home } = world();
  const unit = recruit(game);
  const input = campOrder(game,unit);
  const quote = game.coreAction(a,'militaryPreview',input);
  assert.deepEqual(quote.path[0],{x:home.x,y:home.y});
  assert.equal(quote.seconds,4);
  assert.equal(quote.cycles,6);
  game.action(a,'militaryOrder',input);
  let watched = new Game(JSON.parse(JSON.stringify(game.state)));
  step(game,12);
  for (const status of ['march','fight','return']) {
    assert.equal(watched.state.military.corps[0].status,status);
    watched = pauseAndRestart(watched);
    const before = structuredClone(watched.state.military);
    for (let i=0;i<3;i++) {
      watched.view(a);
      assert.throws(()=>watched.action(a,'militaryOrder',input));
      watched.action(a,'militaryPolicy',{corpsId:unit.id,policy:DEFAULT_POLICY});
    }
    assert.deepEqual(watched.state.military,before);
    step(watched);
  }
  assert.deepEqual(watched.state.military,game.state.military);
  assert.deepEqual(watched.state.cities[0].stock,home.stock);
  assert.equal(unit.status,'idle');
  const report = game.view(a).military.reports[0];
  assert.equal(report.success,true);
  assert.equal(report.spent,quote.expense);
  assert.equal(report.reward,quote.reward);
  assert.deepEqual(report.used,{food:6,equipment:1});
  assert.equal(report.after,11);
  assert.equal(game.view(b).military.reports.length,0);
  const remaining = home.stock.money;
  const costs = game.action(a,'militaryResupply',{corpsId:unit.id}).cost;
  assert.deepEqual(costs,{food:6,equipment:1,money:9});
  assert.equal(unit.count,12);
  assert.equal(unit.morale,100);
  assert.equal(home.stock.money,remaining-9);
  assert.throws(()=>game.action(a,'militaryResupply',{corpsId:unit.id}));
  step(watched,60);
  assert.equal(watched.view(a).economy.books[home.id].total['+military'],quote.reward*100);
  assert.equal(watched.state.military.reports.length,1);
});

test('a corps respects its per-cycle cap, morale, soldier and ration limits, and can reinforce within budget',()=>{
  for (const [policy,mutate,reason] of [
    [{budget:5},()=>{},/预算/],
    [{},u=>u.morale=29,/士气/],
    [{},u=>u.food=4,/粮食/],
    [{minSupply:0,autoSupply:false},u=>u.food=0,/粮食/],
    [{autoEquip:false},u=>u.equipment=0,/装备/],
    [{minStrength:100},()=>{},/兵力/],
    [{},(u,city)=>city.stock.money=0,/军费/]
  ]) {
    const { game,home } = world();
    const unit = recruit(game,policy);
    game.action(a,'militaryOrder',campOrder(game,unit));
    mutate(unit,home);
    game.config.economy.taxRate=0;
    step(game,16);
    const [report] = game.view(a).military.reports;
    assert.match(report.reason[0],reason);
    assert.equal(report.reward,0);
    assert.equal(report.after,12);
    assert.equal(unit.status,'idle');
    if (policy.minStrength!==100) assert.equal(report.spent,0);
  }
  for (const budget of [6,10]) {
    const {game} = world();
    const unit = recruit(game,{budget,autoReinforce:true});
    game.action(a,'militaryOrder',campOrder(game,unit));
    step(game,12);
    const [report] = game.view(a).military.reports;
    assert.equal(report.spent,6+budget);
    assert.equal(report.reinforcements,budget===10?1:0);
    assert.equal(report.after,11+report.reinforcements);
  }
});

test('a failed strength check does not spend the remaining budget on replacements',()=>{
  const {game} = world();
  const unit = recruit(game, {minStrength:90});
  unit.count = 11;
  game.action(a,'militaryOrder',campOrder(game,unit));
  step(game);
  assert.equal(unit.status,'fight');
  game.action(a,'militaryPolicy',{corpsId:unit.id,policy:{autoReinforce:true}});
  step(game,8);
  const [report] = game.view(a).military.reports;
  assert.match(report.reason[0],/兵力/);
  assert.equal(report.reinforcements,0);
  assert.equal(report.after,11);
  assert.equal(report.spent,12);
});

test('garrisons reserve both cities, stay until recalled, and cannot accelerate a return',()=>{
  const {game,home}=world();
  const target = place(game,a,6,14);
  const unit = recruit(game);
  const order = {corpsId:unit.id,kind:'guard',targetId:target.id};
  game.action(a,'militaryOrder',order);
  step(game,20);
  assert.equal(unit.status,'guard');
  assert.equal(unit.y,14);
  assert.equal(militaryCityLocked(game,target),true);
  assert.equal(militaryCityLocked(game,home),true);
  assert.throws(()=>game.action(a,'sellCity',{cityId:target.id,price:100}));
  game.action(a,'militaryRecall',order);
  assert.equal(unit.status,'return');
  assert.throws(()=>game.action(a,'militaryRecall',order));
  step(game);
  assert.equal(unit.status,'idle');
  assert.equal(militaryCityLocked(game,target),false);
  assert.equal(unit.y,home.y);
  assert.equal(game.view(a).military.reports[0].spent,30);
});

function rail(game, from, to) {
  // Two real staffed stations and a single-track corridor.
  for (const city of [from,to]) {
    const x = city.x + Math.sign((from.x+to.x)/2-city.x);
    city.buildings.push({id:city.id+'-platform',x,y:6,type:'station',level:1});
    game.action({id:city.owner},'rail',{cityId:city.id,x,y:6});
  }
  game.state.claims['8,6'] = from.id;
  game.action({id:from.owner},'rail',{cityId:from.id,x:8,y:6});
  step(game,2);
}

test('two players share single-track slots with civilians, survive an outage, and settle each share just once',()=>{
  const {game,home,depot,state}=world();
  rail(game,depot,home);
  const unit=recruit(game);
  game.action(a,'militaryOrder',campOrder(game,unit,'escort'));
  const invite=game.view(b).military.escorts[0];
  const supply={cityId:depot.id,corpsId:unit.id,missionId:invite.missionId};
  assert.equal(game.view(a).military.escorts.length,0);
  assert.throws(()=>game.action(a,'militarySupply',{...supply,cityId:home.id}));
  assert.throws(()=>game.action(b,'militarySupply',{...supply,missionId:'stale'}));
  const initial=structuredClone(state);
  const quote=game.coreAction(b,'militaryPreview',supply);
  assert.equal(quote.mode,'rail');
  assert.deepEqual(state,initial);
  assert.throws(()=>game.action(b,'militarySupply',{...supply,expectedFee:quote.fee+1}));
  const result=game.action(b,'militarySupply',{...supply,expectedFee:quote.fee});
  assert.deepEqual(result.cargo,ESCORT_CARGO);
  assert.equal(depot.stock.money,initial.cities[1].stock.money-quote.fee);
  assert.equal(depot.stock.food,initial.cities[1].stock.food-10);
  assert.equal(depot.stock.goods,initial.cities[1].stock.goods-6);
  assert.equal(depot.transportWorkers,1);
  assert.equal(game.transportQuote(depot,home,'wood',1).mode,'road');
  assert.equal(game.view(c).shipments.length,0);
  assert.equal(game.view(c).military.escorts.length,0);
  assert.equal(inboundStock(state,home).food||0,0);
  assert.throws(()=>game.action(b,'militarySupply',supply));
  assert.throws(()=>game.action(b,'militaryRecall',supply));
  game.action(b,'removeRail',{cityId:depot.id,x:8,y:6});
  const resumed=pauseAndRestart(game);
  const [town,source]=resumed.state.cities;
  step(resumed,4);
  assert.equal(source.transportWorkers,0);
  assert.equal(resumed.state.shipments[0].status,'arrived');
  assert.equal(resumed.state.military.corps[0].status,'march');
  assert.equal(militaryCityLocked(resumed,source),true);
  assert.equal(resumed.transportQuote(source,town,'wood',1).mode,'road');
  resumed.action(b,'rail',{cityId:source.id,x:8,y:6});
  assert.equal(resumed.transportQuote(source,town,'wood',1).mode,'rail');
  step(resumed,16);
  assert.equal(militaryCityLocked(resumed,source),false);
  const [guard] = resumed.view(a).military.reports;
  const [supplier] = resumed.view(b).military.reports;
  assert.equal(guard.success,true);
  assert.equal(guard.reward,150);
  assert.equal(guard.fee,quote.fee);
  assert.equal(supplier.reward,160);
  assert.equal(supplier.fee,quote.fee);
  assert.deepEqual(supplier.cargo,ESCORT_CARGO);
  assert.equal(resumed.view(c).military.reports.length,0);
  const restored=pauseAndRestart(resumed);
  settleMilitaryCargo(restored,restored.state.shipments[0]);
  step(restored,60);
  assert.equal(restored.view(a).economy.books[town.id].total['+military'],15000);
  assert.equal(restored.view(b).economy.books[source.id].total['+military'],16000);
  assert.equal(restored.view(b).economy.books[source.id].total['-freight'],quote.fee*100);
});

test('a recalled convoy waits for committed freight, refunds unused cargo and grants no reward',()=>{
  const {game,depot}=world();
  const unit=recruit(game);
  game.action(a,'militaryOrder',campOrder(game,unit,'escort'));
  game.action(b,'militarySupply',{cityId:depot.id,corpsId:unit.id});
  game.action(a,'militaryRecall',{corpsId:unit.id});
  assert.equal(unit.status,'return');
  step(game,4);
  assert.equal(game.view(b).military.reports.length,0);
  step(game,24);
  const [report]=game.view(b).military.reports;
  assert.deepEqual(report.refunded,ESCORT_CARGO);
  assert.equal(report.reward,0);
  assert.equal(depot.transportWorkers,0);
  assert.equal(game.view(b).economy.books[depot.id].total['+military'],undefined);
});

test('emergency supplies travel once from an owned depot and keep the formation on hold during transit',()=>{
  const {game,home}=world();
  const depot=place(game,a,6,14);
  const unit=recruit(game);
  unit.food=6;
  home.stock.food=0;
  game.action(a,'militaryOrder',{corpsId:unit.id,kind:'guard',targetId:home.id});
  step(game);
  assert.equal(game.state.shipments.length,1);
  const [trip]=game.state.shipments;
  assert.equal(trip.from,depot.id);
  assert.equal(trip.military,true);
  assert.deepEqual(trip.cargo,{food:12});
  assert.equal(unit.mission.spent,trip.fee);
  assert.equal(unit.mission.supplyAt,trip.arriveAt);
  step(game,12);
  assert.equal(game.state.shipments.length,1);
  assert.equal(unit.food,6);
  const resumed=pauseAndRestart(game);
  step(resumed,6);
  const fresh=resumed.state.military.corps[0];
  assert.equal(fresh.food,18);
  assert.equal(fresh.mission.spent,trip.fee);
  assert.equal(resumed.state.cities[2].transportWorkers,0);
  step(resumed);
  assert.equal(fresh.food,15);
  assert.equal(fresh.mission.spent,trip.fee+6);
});

test('an independent supplier respects its cash budget, civilian reserve and mission ownership',()=>{
  const {game,depot}=world();
  const unit=recruit(game);
  game.action(a,'militaryOrder',campOrder(game,unit,'escort'));
  const join=budget=>botMilitarySupply(game,b,depot,game.now(),budget);
  const food=depot.stock.food;
  depot.stock.food=11;
  assert.equal(join(500),null);
  depot.stock.food=food;
  assert.equal(join(0),null);
  const receipt=join(100);
  assert.equal(receipt.cargo.food,10);
  assert.equal(join(100),null);
  assert.equal(game.state.shipments.length,1);
});

test('a garrison uses the host stock first and routes emergency supplies to the deployed city',()=>{
  const {game,home}=world();
  const post=place(game,a,6,14);
  const unit=recruit(game);
  game.action(a,'militaryOrder',{corpsId:unit.id,kind:'guard',targetId:post.id});
  step(game,12);
  assert.equal(unit.status,'guard');
  assert.equal(unit.food,9);
  home.stock.food=0;
  step(game);
  assert.equal(unit.food,15);
  assert.equal(game.state.shipments.length,0);
  assert.equal(game.view(root).military.worldCorpsCount,1);
  assert.equal(game.view(b).military.worldCorpsCount,undefined);
  home.stock.food=90;
  post.stock.food=0;
  step(game,16);
  const [trip]=game.state.shipments;
  assert.ok(trip?.military);
  assert.equal(trip.from,home.id);
  assert.equal(trip.to,post.id);
  assert.equal(unit.mission.supplyTo,post.id);
  assert.equal(home.transportWorkers,1);
  const resumed=pauseAndRestart(game);
  step(resumed,20);
  assert.equal(resumed.state.cities[0].transportWorkers,0);
  assert.equal(resumed.state.shipments.length,1);
  assert.equal(resumed.state.military.corps[0].food,18);
});

test('a supplier rotates through blocked invitations instead of ignoring later escorts',()=>{
  const {game,home,depot}=world();
  const partner=place(game,c,10,14);
  home.policy.players[b.id]={embargo:true,tariff:0};
  for(const [index,city] of [home,home,home,partner].entries()){
    const user=city===home?a:c;
    const {id}=game.action(user,'militaryRecruit',{cityId:city.id,count:4,name:'卫队'+index});
    game.action(user,'militaryOrder',{corpsId:id,kind:'escort',targetId:game.state.military.targets[0].id});
  }
  const attempt=()=>botMilitarySupply(game,b,depot,game.now(),100);
  assert.equal(attempt(),null);
  assert.ok(attempt());
  assert.equal(game.state.shipments[0].to,partner.id);
  assert.equal(game.state.shipments.length,1);
});
