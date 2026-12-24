import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { editTile } from '../server/admin-tools.js';
import { placeLayout, previewPlan } from '../shared/planning.js';
import { productionChain } from '../client/production-chain.js';
import '../shared/i18n.js';

const player={id:'mill',username:'溪镇',role:'player'};
const site=(type,x,y)=>({id:`${x},${y}`,level:1,x,y,type});
const plans=[{kind:'build',type:'stapleMill',x:6,y:6},{kind:'build',type:'meatPlant',x:8,y:8}];
function setup(){
  const g=new Game(createState(31));
  for(const tile of g.state.world.tiles)tile.terrain='plain';
  const city=g.city(player,g.action(player,'found',{name:'溪镇',x:7,y:7}));
  Object.assign(city,{readyAt:null,autoSupply:false});
  // Isolate gross input and output from household consumption.
  for(const key in g.config.needs)g.config.needs[key]=0;
  g.config.economy.meatRate=0;
  Object.assign(city.stock,{meatProducts:0,goods:0,water:10});
  city.buildings=[site('wind',6,8)];
  return {g,city};
}

test('both level-one plants together match the old base cost, demand and output, and upgrade separately',()=>{
  const {g,city}=setup();
  const q=previewPlan(g.state,city,plans);
  assert.deepEqual(q.issues,[]);
  assert.deepEqual(q.cost,{money:150,wood:25,stone:25});
  assert.deepEqual(q.output,{goods:16,meatProducts:6});
  assert.deepEqual(q.input,{food:8,meat:4,water:1,power:2});
  assert.equal(q.effects.workers,6);
  assert.equal(q.pollution,1);
  g.action(player,'plan',{cityId:city.id,items:plans,expectedCost:q.cost});
  const [,mill,plant]=city.buildings;
  assert.ok(mill.readyAt && plant.readyAt);
  mill.readyAt=plant.readyAt=null;
  const upgrade=previewPlan(g.state,city,[{kind:'upgrade',x:6,y:6,buildingId:mill.id,level:1}]);
  assert.deepEqual(upgrade.output,{goods:16});
  assert.deepEqual(upgrade.input,{food:8,water:.5,power:1});
  g.action(player,'upgrade',{cityId:city.id,buildingId:mill.id});
  assert.ok(mill.upgrading);
  assert.ok(!plant.readyAt);
});

test('one missing raw material stops only the corresponding production line',()=>{
  for(const [food,meat,goods,meatProducts] of [[8,0,16,0],[0,4,0,6],[8,4,16,6],[4,4,8,6]]){
    const {g,city}=setup();
    Object.assign(city.stock,{food,meat});
    for(const p of plans){
      g.action(player,'build',{cityId:city.id,...p});
      city.buildings.at(-1).readyAt=null;
    }
    g.simulate(g.now(),g.config.rules.cycleSeconds);
    assert.deepEqual([city.stock.goods,city.stock.meatProducts],[goods,meatProducts]);
    assert.equal(city.stock.food,0);assert.equal(city.stock.meat,0);
    assert.equal(city.stock.water,10-.5*(goods/16+meatProducts/6));
  }
});

test('grain fields and ranches boost only the matching plant once, stacking with agriculture',()=>{
  const {g,city}=setup();
  const preview=()=>previewPlan(g.state,city,plans);
  city.buildings=[site('ranch',6,7),site('vegetableFarm',7,6),site('farm',8,7)];
  assert.deepEqual(preview().output,{goods:16,meatProducts:6});
  city.buildings=[site('farm',6,7),site('farm',7,6),site('ranch',8,7)];
  assert.deepEqual(preview().output,{goods:16*1.15,meatProducts:6*1.15});
  city.specialization='agriculture';
  assert.deepEqual(preview().output,{goods:16*(1.15*1.2),meatProducts:6*(1.15*1.2)});
  assert.equal(preview().input.water,1.25);
  assert.deepEqual(preview().links.map(l=>l.sources.map(s=>s.type)),[['farm'],['ranch']]);
});

test('a pre-split save keeps its combined recipe and upgrades, without allowing new combined plants',()=>{
  const {g,city}=setup();
  const defs=g.config.buildings;
  delete defs.stapleMill;delete defs.meatPlant;delete defs.foodworks.legacy;
  defs.foodworks.output.goods=13;
  const old=site('foodworks',6,6);
  city.buildings.push(old);
  const restored=new Game(JSON.parse(JSON.stringify(g.state)));
  const home=restored.city(player,city.id);
  restored.simulate(restored.now(),restored.config.rules.cycleSeconds);
  assert.deepEqual([home.stock.goods,home.stock.meatProducts],[13,6]);
  assert.equal(restored.config.buildings.stapleMill.output.goods,16);
  const item={kind:'build',type:'foodworks',x:8,y:6};
  assert.throws(()=>restored.action(player,'build',{cityId:city.id,...item}),/旧版/);
  assert.throws(()=>restored.action(player,'plan',{cityId:city.id,items:[item],expectedCost:defs.foodworks.cost}),/旧版/);
  assert.throws(()=>editTile(restored,{buildingType:'foodworks',x:8,y:6}),/旧版/);
  restored.action(player,'upgrade',{cityId:city.id,buildingId:old.id});
  assert.ok(home.buildings[1].upgrading);
});

test('production chains and old blueprints distinguish the two recipes and preserve existing facilities',()=>{
  const {g,city}=setup();
  const chain=(key,en=false)=>productionChain(g.view(player),city,key,(zh,eng)=>en?eng:zh,String);
  assert.match(chain('goods'),/主食加工厂/);
  assert.doesNotMatch(chain('goods'),/肉制品加工厂|foodworks/);
  assert.match(chain('meatProducts'),/肉制品加工厂/);
  assert.doesNotMatch(chain('meatProducts'),/主食加工厂|foodworks/);
  for(const key of ['goods','meatProducts'])assert.doesNotMatch(chain(key,true),/\p{Script=Han}/u);
  const layout=[{kind:'build',type:'foodworks',x:-1,y:-1}];
  assert.deepEqual(placeLayout(layout,city,g.state,'stapleMill'),[plans[0]]);
  assert.equal(placeLayout(layout,city,g.state,'meatPlant')[0].type,'meatPlant');
  assert.equal(layout[0].type,'foodworks');
  city.buildings.push(site('foodworks',6,6));
  assert.deepEqual(placeLayout(layout,city,g.state,'meatPlant'),[]);
  assert.match(chain('goods'),/旧式食品加工厂/);
});
