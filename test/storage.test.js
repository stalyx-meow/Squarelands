import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { startPower, ensureRoom } from '../server/storage.js';
import { applySettings } from '../server/settings.js';
import { COLD_GOODS, capacityFor } from '../shared/storage.js';

const player={id:'p',username:'Player',role:'player'};
const building=(type,level=1)=>({id:type,type,level,x:4,y:4});
function setup() {
  const game=new Game(createState(22));
  for (const tile of game.state.world.tiles) {tile.terrain='plain';delete tile.biome;}
  game.tick();
  const city=game.city(player,game.found(player,{x:5,y:5,name:'River'}));
  city.readyAt=null;
  city.autoSupply=false;
  return {game,city};
}
function cycle(game,city,generated,demand) {
  const grid=startPower(game,city,1);
  grid.generate(generated);
  grid.supply(demand);
  grid.settle();
  return city.powerBalance;
}

test('direct power serves current demand, never carries surplus without a battery',()=>{
  const {game,city}=setup();
  assert.equal(city.stock.power,0);
  assert.deepEqual(cycle(game,city,100,60),{generated:100,demand:60,supplied:60,charged:0,discharged:0,curtailed:40,shortfall:0,loss:0});
  assert.equal(city.stock.power,0);
  assert.equal(cycle(game,city,0,60).shortfall,60);
  city.buildings=[building('lumber'),building('wind')];
  game.tick(game.state.lastTick+2000);
  assert.ok(city.stock.wood>220);
  assert.equal(city.powerBalance.generated,10);
  assert.equal(city.powerBalance.supplied,4.2);
  assert.equal(city.powerBalance.curtailed,5.8);
  assert.equal(city.stock.power,0);
  const wood=city.stock.wood;
  city.buildings.pop();
  game.tick(game.state.lastTick+2000);
  assert.equal(city.stock.wood,wood);
  assert.equal(city.powerBalance.supplied,0);
  assert.ok(city.basicSupply<1);
});

test('battery flow respects charging efficiency, power limit, headroom and save boundaries',()=>{
  const {game,city}=setup();
  city.buildings=[building('battery')];
  assert.equal(cycle(game,city,100,60).charged,21.6);
  assert.equal(city.powerBalance.curtailed,16);
  assert.equal(city.powerBalance.loss,2.4);
  assert.equal(city.stock.power,21.6);
  const loaded=new Game(JSON.parse(JSON.stringify(game.state)));
  const c=loaded.city(player,city.id);
  assert.equal(c.stock.power,21.6);
  assert.equal(cycle(loaded,c,0,60).discharged,19.44);
  assert.equal(c.powerBalance.shortfall,40.56);
  assert.equal(c.stock.power,0);
  c.stock.power=179.997;
  cycle(loaded,c,100,0);
  assert.equal(c.stock.power,180);
  assert.equal(cycle(loaded,c,0,100).discharged,21.6);
  assert.equal(c.stock.power,156);
  assert.throws(()=>applySettings(game.config,{'buildings.battery.chargeEfficiency':1.1}));
  assert.throws(()=>applySettings(game.config,{'buildings.battery.dischargeEfficiency':0}));
});

test('oil and fuel tanks are independent, storage upgrades cannot grow every limit',()=>{
  const {game,city}=setup();
  const special=['power','oil','fuel','food','vegetables','meat','meatProducts','goods'];
  const before=special.map(k=>game.capacity(city,k));
  city.buildings.push(building('warehouse',3));
  assert.deepEqual(special.map(k=>game.capacity(city,k)),before);
  assert.equal(game.capacity(city),2400);
  assert.equal(game.credit(city,'oil',1),0);
  city.buildings.push(building('oilTank'),building('fuelTank'),building('granary'),building('coldStorage'),building('foodStorage'));
  assert.equal(game.credit(city,'oil',500),300);
  assert.equal(game.room(city,'oil'),0);
  assert.equal(game.room(city,'fuel'),300);
  assert.throws(()=>ensureRoom(game,city,{oil:1}),/原油储罐/);
  assert.equal(game.capacity(city,'food'),850);
  assert.equal(game.capacity(city,'goods'),600);
  const view=game.view(player).cities[0];
  for(const key of special)assert.equal(view.capacities[key],capacityFor(view,key,game.config));
  game.demolish(player,{cityId:city.id,buildingId:'oilTank'});
  assert.equal(city.stock.oil,300);
  assert.equal(game.credit(city,'oil',1),0);
});

test('cold goods reserve a shared space including mixed cargo and market buys',()=>{
  const {game,city}=setup();
  game.config.rules.baseColdStorage=100;
  Object.assign(city.stock,{vegetables:60,meat:0,meatProducts:0});
  game.state.shipments.push({status:'transit',to:city.id,amount:28,cargo:{meat:25,stone:3}});
  const view=game.view(player).cities[0];
  for(const key of COLD_GOODS)assert.equal(view.rooms[key],15);
  assert.throws(()=>ensureRoom(game,city,{meat:10,vegetables:6}),/冷藏仓库/);
  const buy=n=>game.action(player,'shop',{side:'buy',resource:'meatProducts',amount:n,cityId:city.id});
  const money=city.stock.money;
  assert.throws(()=>buy(16),/冷藏仓库/);
  assert.equal(city.stock.money,money);
  buy(15);
  assert.equal(game.room(city,'vegetables'),0);
  assert.equal(game.credit(city,'vegetables',8,'output'),0);
  assert.equal(game.credit(city,'meat',25,'delivery'),25);
  assert.equal(city.stock.meat,25);
});

test('electricity cannot be freighted or bought without space, city grants obey typed limits',()=>{
  const {game,city}=setup();
  const buy=n=>game.action(player,'shop',{side:'buy',resource:'power',amount:n,cityId:city.id});
  assert.throws(()=>buy(1),/储能电站/);
  assert.equal(game.credit(city,'power',20),0);
  city.buildings.push(building('battery'));
  buy(10);
  assert.equal(city.stock.power,10);
  assert.throws(()=>buy(171),/储能电站/);
  for(const action of ['transfer','offer'])assert.throws(()=>game.action(player,action,{cityId:city.id,resource:'power',amount:2}),/电力/);
  assert.equal(city.stock.power,10);
});

test('legacy excess and committed shipments survive migration and settle once',()=>{
  const {game,city}=setup();
  delete game.state.storageVersion;
  game.state.settings.startStock.power=220;
  city.stock.oil=550;
  city.stock.power=10;
  city.supplyThresholds.power=5;
  game.state.cityManagers={'user:owner':{templates:[{rules:{thresholds:{power:8,wood:40},supplyThresholds:{power:5}}}]}};
  game.state.shipments.push({id:'oil',to:city.id,resource:'oil',amount:25,status:'transit',arriveAt:game.now()+1000});
  const loaded=new Game(structuredClone(game.state));
  const c=loaded.city(player,city.id);
  assert.equal(loaded.config.startStock.power,0);
  assert.equal(c.stock.oil,550);
  assert.equal(c.stock.power,10);
  assert.equal(c.supplyThresholds.power,undefined);
  assert.deepEqual(loaded.state.cityManagers['user:owner'].templates[0].rules,{thresholds:{wood:40},supplyThresholds:{}});
  loaded.tick(loaded.state.lastTick+2000);
  assert.equal(c.stock.oil,575);
  assert.ok(c.stock.power<10);
  const restarted=new Game(structuredClone(loaded.state));
  restarted.tick(restarted.state.lastTick+2000);
  assert.equal(restarted.city(player,c.id).stock.oil,575);
});


test('a mixed shipment shares fresh capacity and can arrive without reserving its own space twice',()=>{
  const {game,city}=setup();
  const other={id:'q',username:'Neighbor',role:'player'};
  const to=game.city(other,game.found(other,{x:10,y:5,name:'Hill'}));
  to.owner=player.id;to.readyAt=null;to.autoSupply=false;
  Object.assign(to.stock,{vegetables:260,meat:0,meatProducts:0});
  const send=cargo=>game.action(player,'dispatchCargo',{cityId:city.id,to:to.id,cargo});
  assert.throws(()=>send({meat:21,vegetables:20}),/冷藏仓库/);
  const shipment=send({meat:20,vegetables:20});
  assert.equal(game.room(to,'meatProducts'),0);
  assert.throws(()=>send({meatProducts:1}),/冷藏仓库/);
  game.tick(shipment.arriveAt+1);
  assert.deepEqual(shipment.receipts,{meat:20,vegetables:20});
  assert.equal(game.view(player).cities.find(c=>c.id===to.id).inbound.meat,undefined);
});

test('a new city has food storage and can start water, power and grain production without a battery',()=>{
  const {game,city}=setup();
  game.tile(3,4).terrain='river';
  for(const [type,x,y] of [['wind',4,5],['waterworks',4,4],['farm',5,4]])game.build(player,{cityId:city.id,x,y,type});
  game.tick(Math.max(...city.buildings.map(b=>b.readyAt))+9000);
  assert.ok(city.buildings.every(b=>!b.readyAt));
  assert.equal(city.powerBalance.shortfall,0);
  assert.equal(city.stock.power,0);
  assert.ok(city.rates.food>0);
  assert.ok(city.rates.water>0);
});
