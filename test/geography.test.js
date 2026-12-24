import assert from 'node:assert/strict';
import test from 'node:test';
import { BIOMES, biomeMultiplier } from '../shared/geography.js';
import { Game, createState } from '../server/game.js';
import { previewPlan } from '../shared/planning.js';
import { tickBots } from '../server/bots.js';

const user={id:'geography',username:'地貌测试',role:'player'};
const root={id:'root',username:'root',role:'root'};
function setup(){
  const game=new Game(createState(202));
  for(const tile of game.state.world.tiles){tile.terrain='plain';tile.deposit=null;delete tile.biome;}
  const city=game.city(user,game.found(user,{x:5,y:5,name:'地貌测试'}));
  city.readyAt=null;
  return {game,city};
}

test('biome production multipliers match each supported building and biome',()=>{
  assert.deepEqual(BIOMES,['forest','grassland','desert','snow','wetland']);
  const cases=[
    [{terrain:'plain',biome:'forest'},'lumber',1.2],
    [{terrain:'plain',biome:'grassland'},'farm',1.1],
    [{terrain:'plain',biome:'grassland'},'vegetableFarm',1.1],
    [{terrain:'plain',biome:'desert'},'solar',1.2],
    [{terrain:'plain',biome:'snow'},'wind',1.15],
    [{terrain:'plain',biome:'wetland'},'farm',1.15],
    [{terrain:'plain',biome:'wetland'},'vegetableFarm',1.15]
  ];
  for(const [tile,type,want] of cases)assert.equal(biomeMultiplier(tile,type),want,`${tile.biome} ${type}`);
});

test('missing, unmatched and water biomes preserve the base production rate',()=>{
  for(const terrain of ['ocean','river','lake'])assert.equal(biomeMultiplier({terrain,biome:'forest'},'lumber'),1);
  assert.equal(biomeMultiplier({terrain:'plain'},'lumber'),1);
  assert.equal(biomeMultiplier({terrain:'plain',biome:'forest'},'farm'),1);
  assert.equal(biomeMultiplier({terrain:'plain',biome:'unknown'},'lumber'),1);
  assert.equal(biomeMultiplier(null,'lumber'),1);
});

test('server production applies biome throughput while a biome-less save keeps its old rate',()=>{
  const sample=biome=>{
    const {game,city}=setup();
    const tile=game.tile(4,4);
    if(biome)tile.biome=biome;
    city.buildings=[{id:'lumber',type:'lumber',x:4,y:4,level:1,readyAt:null}];
    city.stock.wood=0;
    city.stock.power=100;
    game.simulate(game.now()+game.config.rules.cycleSeconds*1000,game.config.rules.cycleSeconds);
    return city.stock.wood;
  };
  assert.equal(sample(undefined),12);
  assert.equal(sample('forest'),14.4);
});

test('planning preview includes biome and existing terrain multipliers together',()=>{
  const {game,city}=setup();
  game.tile(4,4).biome='grassland';
  const quote=previewPlan(game.state,city,[{kind:'build',type:'farm',x:4,y:4}]);
  assert.equal(quote.output.food,24.75);
  assert.equal(quote.input.water,2.75);
});

test('seed 42 starter town can build on real wetlands, forest, hills and iron with initial supplies',()=>{
  const game=new Game(createState(42));game.refreshShop();
  const city=game.city(user,game.found(user,{name:'苔湖镇',x:11,y:23}));
  game.tick(game.state.lastTick+26000);
  const items=[['waterworks',10,22],['farm',11,22],['wind',10,24],['lumber',12,22],['iron',12,24]]
    .map(([type,x,y])=>({kind:'build',type,x,y}));
  const quote=previewPlan(game.state,city,items);
  assert.deepEqual(quote.issues,[]);assert.deepEqual(quote.shortfall,{});
  assert.ok(Math.abs(quote.output.food-18*1.25*1.15*1.15)<1e-9);
  assert.ok(Math.abs(quote.input.water-2*1.25*1.15*1.15)<1e-9);
  assert.equal(game.action(user,'plan',{cityId:city.id,items,expectedCost:quote.cost}).count,5);
  game.tick(game.state.lastTick+22000);
  const removal=previewPlan(game.state,city,city.buildings.map(b=>({...b,kind:'demolish',buildingId:b.id})));
  assert.deepEqual(removal.issues,[]);
  assert.deepEqual(removal.removal.output,quote.output);
  assert.deepEqual(removal.removal.input,quote.input);
  const before={...city.stock};
  game.tick(game.state.lastTick+30000);
  assert.equal(city.stock.ironOre-before.ironOre,6);
  assert.ok(Math.abs(city.stock.wood-before.wood-14.4)<1e-9);
  assert.equal(city.powerBalance.generated,12.5);
  assert.ok(city.stock.food>before.food);
});

test('AI construction prefers a biome matching its next production building',()=>{
  const {game,city}=setup();
  game.action(root,'botSettings',{enabled:false,stewardship:true});
  game.action(user,'botSteward',{cityId:city.id,op:'save',care:true,buy:false,sell:false,production:false,reserve:0,limit:1000});
  for(const key of game.area(city.x,city.y,1)){
    const [x,y]=key.split(',').map(Number),tile=game.tile(x,y);
    tile.biome='forest';
  }
  game.tile(4,4).biome='snow';
  const task=game.state.bots.stewards[city.id];
  task.nextAt=game.now();
  tickBots(game,game.now());
  assert.equal(city.buildings[0].type,'wind');
  assert.deepEqual([city.buildings[0].x,city.buildings[0].y],[4,4]);
});
