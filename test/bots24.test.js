import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { tickBots } from '../server/bots.js';
import { tickRail } from '../server/rail.js';
import { settleMilitaryCargo } from '../server/military.js';
import { ESCORT_CARGO } from '../shared/military.js';

const root = {id:'root',role:'root',username:'root'};
const guard = {id:'guard',role:'player',username:'向日葵'};
const player = {id:'player',role:'player',username:'松林'};

function fixture() {
  const game = new Game(createState(54));
  const s = game.state;
  for (const tile of s.world.tiles) tile.terrain='plain';
  game.action(root,'botSettings',{enabled:true,stewardship:true});
  const id = game.action(root,'botAdd',{name:'临港',profile:'transport',difficulty:3,maxCities:2,trade:true,expand:true});
  const bot = s.bots.factions[id];
  const now = game.now();
  bot.nextAt=now;
  function found(user,x) {
    const home = s.cities.find(c=>c.owner===user.id);
    const c = game.city(user,game.action(user,'found',{x,y:9,name:user.username+x,sourceCityId:home?.id}));
    if (home) home.transportWorkers=0;
    delete c.foundingSource;
    Object.assign(c,{readyAt:null,autoSupply:false,level:3,population:100,specialization:'transport'});
    Object.assign(c.stock,{money:5000,wood:200,iron:100,stone:160,food:180,goods:100,power:20});
    c.buildings=[{id:`station${x}`,type:'station',x,y:8,level:1}];
    if (user===bot) {
      const later=now+10000000;
      bot.plans[c.id]={periodAt:now,reserve:250,spent:0,buildAt:later,growAt:later,tradeAt:later};
    }
    return c;
  }
  function escort() {
    const c=found(guard,15);
    game.action(root,'militaryMode',{enabled:true});
    c.stock.equipment=12;
    c.buildings.push({type:'barracks',x:16,y:8,id:'camp',level:1});
    const {id}=game.action(guard,'militaryRecruit',{cityId:c.id,count:8});
    game.action(guard,'militaryOrder',{corpsId:id,kind:'escort',targetId:s.military.targets[0].id});
    return s.military.corps[0];
  }
  return {game,bot,s,found,now,escort};
}

test('AI pays for land, connects both stations, publishes terms, schedules shortages and protects stock on each departure',()=>{
  const {game,bot,s,found,now}=fixture();
  const a=found(bot,7), b=found(bot,12);
  Object.assign(a.stock,{wood:200,stone:160});
  Object.assign(b.stock,a.stock);
  b.stock.food=2;
  a.supplyThresholds.food=130;
  const money=a.stock.money+b.stock.money, iron=a.stock.iron+b.stock.iron;
  for (let i=0;i<18 && !s.railway.schedules.length;i++) tickBots(game,now+i*31000);
  assert.equal(bot.issue,undefined);
  assert.equal(Object.keys(s.rails).length,6);
  assert.equal(money-a.stock.money-b.stock.money,6*game.config.transport.railCost.money+2*game.config.territory.unlockMoney);
  assert.equal(iron-a.stock.iron-b.stock.iron,6*game.config.transport.railCost.iron);
  for (const c of [a,b]) assert.equal(s.railway.policies[c.id].access,'public');
  assert.equal(s.railway.schedules.length,1);
  const [line]=s.railway.schedules;
  assert.equal(line.to,b.id);
  assert.equal(line.items[0].resource,'food');
  assert.equal(game.view(guard).railway.schedules.length,0);
  assert.equal(game.view(root).bots.factions[0].review.schedules,1);
  const task=bot.plans[a.id];
  task.periodAt=line.nextAt-30000;
  task.reserve=a.stock.money;
  tickRail(game,line.nextAt);
  assert.equal(line.last.status,'funds');
  task.reserve=250;
  a.stock.food=133;
  tickRail(game,line.nextAt);
  assert.equal(line.last.status,'low');
  a.stock.food=180;
  game.action(root,'botPause',{id:bot.id,paused:true});
  tickRail(game,line.nextAt);
  game.action(root,'botPause',{id:bot.id,paused:false});
  assert.equal(s.shipments.length,0);
  tickRail(game,line.nextAt);
  const [sh]=s.shipments;
  assert.equal(sh.mode,'rail');
  assert.equal(sh.amount,34);
  assert.equal(sh.fee,task.spent);
  assert.equal(sh.lineId,line.id);
  assert.equal(a.stock.food,146);
  tickRail(game,line.nextAt);
  assert.equal(s.shipments.length,1,'cargo in transit covers this shortage');
  game.action(root,'botEdit',{...bot,trade:false});
  assert.equal(s.railway.policies[a.id].access,'private');
  b.stock.food=0;
  b.supplyThresholds.food=60;
  tickRail(game,line.nextAt);
  assert.equal(s.shipments.length,1);
});

test('a public AI junction connects neighbouring public tracks and earns one service fee per train',()=>{
  const {game,bot,s,found,now}=fixture();
  const c=found(bot,10), west=found(player,7), east=found(player,13);
  for (const other of [west,east]) {
    game.action(player,'railPolicy',{cityId:other.id,access:'public',fee:4});
    for (const x of [other.x,other.x<10?8:12]) game.action(player,'rail',{cityId:other.id,x,y:8});
  }
  for (let i=0;i<8;i++) tickBots(game,now+i*31000);
  assert.equal(s.railway.schedules.length,0);
  const before=c.stock.money;
  game.action(player,'dispatchCargo',{cityId:west.id,to:east.id,cargo:{wood:8}});
  assert.equal(s.shipments[0].mode,'rail');
  assert.equal(s.shipments[0].serviceFee,2);
  assert.equal(c.stock.money,before+2);
  assert.equal(game.view(bot).shipments.length,0);
});

test('a cooperating AI pays actual freight once, keeps its reserve and stays locked to the escort after delivery',()=>{
  const {game,bot,s,found,now,escort}=fixture();
  const depot=found(bot,8), unit=escort(), task=bot.plans[depot.id];
  const stock={...depot.stock};
  task.reserve=stock.money;
  tickBots(game,now);
  assert.equal(s.shipments.length,0);
  task.reserve=250;
  depot.supplyThresholds.food=stock.food;
  tickBots(game,now+31000);
  assert.equal(s.shipments.length,0);
  depot.supplyThresholds.food=20;
  const cash=depot.stock.money;
  tickBots(game,now+62000);
  const [trip]=s.shipments;
  assert.equal(trip.military,true);
  assert.equal(unit.mission.partnerCity,depot.id);
  assert.equal(cash-depot.stock.money,trip.fee);
  assert.equal(task.spent,trip.fee);
  assert.equal(bot.history[0].reason,'escortSupply');
  assert.equal(bot.history[0].cost,trip.fee);
  assert.equal(s.military.corps.length,1);
  assert.equal(unit.owner,guard.id);
  for (const [k,n] of Object.entries(ESCORT_CARGO)) assert.equal(depot.stock[k],stock[k]-n);
  settleMilitaryCargo(game,trip);
  tickBots(game,now+93000);
  assert.equal(s.shipments.length,1);
  game.action(root,'botPause',{id:bot.id,paused:true});
  const review=game.view(root).bots.factions[0].review;
  assert.deepEqual(review.obligations,['military']);
  assert.equal(review.clear,false);
  assert.throws(()=>game.action(root,'botRemove',{id:bot.id,confirm:bot.username}),/暂不可移除/);
});

test('no commerce grant, a paused AI or human stewardship cannot accept military supply or operate public rail',()=>{
  const {game,bot,s,found,now,escort}=fixture();
  const human=found(player,7);
  found(bot,11);
  const unit=escort();
  game.action(player,'botSteward',{op:'save',cityId:human.id,care:true,sell:true,buy:true,production:true,limit:1000,reserve:0});
  game.action(root,'botEdit',{...bot,trade:false});
  tickBots(game,now+31000);
  game.action(root,'botEdit',{...bot,trade:true});
  game.action(root,'botPause',{id:bot.id,paused:true});
  tickBots(game,now+62000);
  assert.equal(unit.status,'waiting');
  assert.equal(unit.mission.partnerCity,undefined);
  assert.equal(s.shipments.length,0);
  assert.equal(Object.keys(s.rails).length,0);
  assert.equal(s.military.corps.length,1);
});

test('a transport faction develops a two-city public rail network from an ordinary start',()=>{
  const game = new Game(createState(54));
  game.action(root,'botSettings',{enabled:true,stewardship:false});
  const id = game.action(root,'botAdd',{name:'海河',profile:'transport',difficulty:3,maxCities:2,trade:true,expand:true});
  const {state:s}=game, bot=s.bots.factions[id];
  bot.nextAt=s.lastTick;
  for (let minute=0;minute<160 && s.railway.schedules.length<2;minute++) {
    game.tick(s.lastTick+60000);
    assert.deepEqual(bot.history.filter(h=>h.error),[]);
  }
  assert.equal(s.railway.schedules.length,2);
  for (const city of s.cities) {
    assert.equal(city.owner,id);
    const platform=city.buildings.find(b=>b.type==='station' && !b.readyAt);
    assert.equal(s.rails[`${platform.x},${platform.y}`].owner,id);
    assert.equal(s.railway.policies[city.id].access,'public');
    assert.ok(s.railway.schedules.some(line=>line.cityId===city.id));
  }
});
