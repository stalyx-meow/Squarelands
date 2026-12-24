import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { controlClock } from '../server/clock.js';
import { previewPlan } from '../shared/planning.js';
import { emissionEstimate } from '../client/map-extras.js';
import { simulateIndustry } from '../scripts/simulate-industry.mjs';

const owner={id:'one',username:'甲'}, other={id:'two',username:'乙'};
const facility=(type,x,y,level=1)=>({type,id:`${x}:${y}`,x,y,level});
function create(){
  const state=createState(230);
  state.lastTick=2_000_000_000_000;
  for(const tile of state.world.tiles)tile.terrain='plain';
  const game=new Game(state);
  const city=game.city(owner,game.found(owner,{x:7,y:7}));
  Object.assign(city,{readyAt:null,level:3,autoSupply:false});
  const select=(direction,expectedDirection)=>game.action(owner,'specialize',{cityId:city.id,direction,expectedDirection});
  return {game,city,select};
}

test('level and ownership gate specialization, a paid transition survives pause and restart and completes once',()=>{
  const {game,city,select}=create();
  const initial=city.stock.money, host={role:'root',username:'root'};
  city.level=2;
  assert.throws(()=>select('industry'),/3 级/);
  city.level=3;
  assert.throws(()=>select('__proto__'),/未知/);
  assert.throws(()=>game.action(other,'specialize',{cityId:city.id,direction:'commerce'}),/属于/);
  select('industry',null);
  assert.equal(city.stock.money,initial);
  assert.throws(()=>select('agriculture',null),/变化/);
  city.stock.money=299;
  assert.throws(()=>select('science','industry'),/资金/);
  assert.equal(city.transition,undefined);
  city.stock.money=initial;
  select('agriculture','industry');
  assert.equal(city.stock.money,initial-300);
  assert.throws(()=>select('mining'),/正在转型/);
  const start=game.state.lastTick;
  controlClock(game,host,{op:'pause',value:true},start+30000);
  const resumed=new Game(JSON.parse(JSON.stringify(game.state)));
  const c=resumed.city(owner,city.id);
  controlClock(resumed,host,{op:'pause',value:false},start+1000000);
  resumed.tick(start+1058000);
  assert.equal(c.specialization,'industry');
  resumed.tick(start+1060000);
  assert.equal(c.specialization,'agriculture');
  assert.equal(c.transition,undefined);
  assert.equal(resumed.view(owner).economy.books[c.id].total['-specialize'],30000);
});

test('same layout and inventory expose different operating costs and production over five cycles',()=>{
  const base=simulateIndustry(), farm=simulateIndustry('agriculture'), mine=simulateIndustry('mining');
  const factory=simulateIndustry('industry'), transport=simulateIndustry('transport');
  const science=simulateIndustry('science'), residential=simulateIndustry('residential');
  assert.ok(farm.food>base.food && farm.water<base.water);
  assert.ok(mine.ironOre>base.ironOre && mine.emissions>base.emissions);
  assert.ok(factory.iron>base.iron && factory.ironOre<base.ironOre && factory.netValue>base.netValue);
  assert.ok(transport.cash<base.cash);
  assert.ok(science.chips===-1 && science.cash<base.cash);
  assert.ok(residential.cash>base.cash && residential.comfort<base.comfort);
  assert.equal(simulateIndustry('commerce').cash,base.cash);
});

test('batch plans measure output and emissions at existing neighbours, including demolition, but not diagonals',()=>{
  const {game,city}=create();
  city.buildings=[facility('blastFurnace',6,6),facility('wind',8,8)];
  game.tile(6,7).deposit='iron';
  const plan=[['iron',6,7],['textile',7,6],['station',8,6]].map(([type,x,y])=>({kind:'build',type,x,y}));
  const q=previewPlan(game.state,city,plan);
  assert.deepEqual(q.issues,[]);
  assert.equal(q.links.find(l=>l.type==='blastFurnace').sources.length,2);
  assert.ok(Math.abs(q.output.iron-1.6)<.001);
  assert.equal(q.pollution,4);
  assert.ok(Math.abs(q.output.clothing-11.3)<.001);
  city.buildings.push(...plan.map(({type,x,y})=>facility(type,x,y)));
  const gone=city.buildings.slice(2).map(b=>({...b,kind:'demolish',buildingId:b.id}));
  const removed=previewPlan(game.state,city,gone).removal;
  assert.deepEqual(removed.output,q.output);
  assert.equal(removed.pollution,q.pollution);
  const view=game.view(owner);
  assert.deepEqual(previewPlan(view,view.cities[0],gone).removal,removed);
  const food=[facility('farm',6,7),facility('stapleMill',6,6),facility('ranch',7,6)];
  city.buildings=food.slice(0,1);
  const site=previewPlan(game.state,city,food.slice(1).map(b=>({...b,kind:'build'})));
  assert.equal(site.output.goods,16*1.15);
});

test('map emissions use actual operation at home, publicly visible layout elsewhere, and local housing exposure',()=>{
  const {game,city}=create();
  const plant=facility('blastFurnace',6,6);
  city.buildings=[plant,facility('wind',8,8),facility('housing',6,7),facility('park',6,8),facility('school',7,6)];
  game.simulate(game.now(),30);
  assert.equal(plant.emission,0);
  assert.equal(city.environment.amenity,3);
  assert.equal(emissionEstimate(city,plant,game.config.buildings),0);
  game.simulate(game.now(),0);
  assert.equal(plant.emission,0);
  assert.equal(city.environment.pollution,0);
  const foreign=game.view(other).cities[0];
  assert.equal(foreign.buildings[0].emission,undefined);
  assert.equal(emissionEstimate(foreign,foreign.buildings[0],game.config.buildings),4);
  city.stock.ironOre=20;
  game.simulate(game.now(),30);
  assert.equal(city.environment.penalty,2.6);
  assert.equal(plant.emission,4);
  city.buildings[2].x=8;
  game.simulate(game.now(),30);
  assert.equal(city.environment.penalty,.6);
  assert.equal(city.environment.amenity,0);
});

test('transport discount leaves tariffs intact and commercial income only follows an external delivery',()=>{
  const {game,city,select}=create();
  const target=game.city(other,game.found(other,{x:25,y:7}));
  Object.assign(target,{readyAt:null,autoSupply:false,level:3});
  game.action(other,'specialize',{cityId:target.id,direction:'commerce'});
  const route=()=>game.transportQuote(city,target,'wood',100);
  game.route=()=>({distance:40,tolls:{third:10},path:[]});
  const basic=route();
  select('transport');
  const reduced=route();
  assert.ok(reduced.seconds<basic.seconds && reduced.freight<basic.freight);
  assert.equal(reduced.fee-reduced.freight,basic.fee-basic.freight);
  const offerId=game.action(owner,'offer',{kind:'spot',amount:100,price:4,cityId:city.id,resource:'wood'});
  game.action(other,'buyOffer',{cityId:target.id,offerId});
  const income=()=>game.view(other).economy.books[target.id].total['+commerce'];
  assert.equal(income(),undefined);
  game.tick(game.state.shipments[0].arriveAt+1);
  assert.equal(income(),reduced.freight*20);
  game.tick(game.state.lastTick+60000);
  assert.equal(income(),reduced.freight*20);
  game.config.trade.maxOffers=1;
  const post=()=>game.action(other,'offer',{cityId:target.id,kind:'spot',price:2,amount:1,resource:'wood'});
  for(let n=0;n<6;n++)post();
  assert.throws(post,/上限/);
});

test('discoveries benefit all cities starting with the next production step regardless of their order',()=>{
  const {game,city}=create();
  const colony=game.city(owner,game.found(owner,{x:14,y:7,sourceCityId:city.id}));
  Object.assign(colony,{autoSupply:false,readyAt:null,buildings:[facility('vegetableFarm',13,6)]});
  colony.stock.water=100;
  game.config.needs.vegetables=0;
  game.config.rules.tickSeconds=4;
  city.buildings=[facility('school',6,6),facility('laboratory',7,6),facility('wind',8,6)];
  game.state.research={[owner.id]:{known:['irrigation'],held:{},licensed:[],offers:[],active:{techId:'greenhouse',cityId:city.id,progress:119}}};
  for (const reverse of [false,true]) {
    const trial=new Game(structuredClone(game.state));
    if(reverse)trial.state.cities.reverse();
    const farm=trial.city(owner,colony.id);
    trial.tick(trial.state.lastTick+4000);
    assert.equal(farm.stock.vegetables,3);
    trial.tick(trial.state.lastTick+4000);
    assert.equal(farm.stock.vegetables,6.45);
  }
});

test('a funded science campus pays once and loses its speed boost if it runs out of chips',()=>{
  const {game,city,select}=create();
  select('science');
  city.buildings=[facility('wind',6,6),facility('school',7,6),facility('laboratory',8,6)];
  city.stock.chips=1;
  game.action(owner,'startResearch',{cityId:city.id,techId:'education'});
  game.tick(game.state.lastTick+10000);
  assert.ok(Math.abs(game.view(owner).research.active.progress-13)<.001);
  assert.equal(city.stock.chips,0);
  assert.equal(city.education,1.2);
  city.scienceCycles=0;
  game.tick(game.state.lastTick+10000);
  assert.ok(Math.abs(game.view(owner).research.active.progress-23)<.001);
  assert.equal(city.education,1);
  assert.equal(game.view(owner).economy.books[city.id].total['-science'],1000);
});

test('nuclear power needs its technology, water and operating funds, and improves battery throughput',()=>{
  const {game,city}=create();
  const item={kind:'build',type:'nuclearPlant',x:6,y:6};
  assert.throws(()=>game.action(owner,'build',{cityId:city.id,...item}),/核能/);
  game.state.research={[owner.id]:{known:['thermal','grid','nuclear'],held:{},licensed:[],offers:[]}};
  Object.assign(city.stock,{money:1214,steel:30,machinery:8,chips:2});
  city.buildings=[facility('battery',6,7)];
  game.config.economy.taxRate=0;
  game.action(owner,'build',{cityId:city.id,...item});
  game.simulate(game.now()+30000,30);
  assert.equal(city.powerBalance.generated,68);
  assert.equal(city.powerBalance.charged,27);
  assert.equal(city.stock.money,0);
  assert.equal(game.view(owner).economy.books[city.id].total['-nuclearFuel'],1400);
  game.simulate(game.now()+60000,30);
  assert.equal(city.powerBalance.generated,0);
  Object.assign(city.stock,{money:20,water:0});
  game.simulate(game.now()+90000,30);
  assert.equal(city.powerBalance.generated,0);
  assert.equal(game.view(owner).economy.books[city.id].total['-nuclearFuel'],1400);
});
