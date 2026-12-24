import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { tickBots } from '../server/bots.js';
import { canExpand, infrastructurePlan, recoveryPlan } from '../server/bot-growth.js';
import { industrialBuildings, industrialSupply } from '../server/bot-industry.js';

const host={id:'host',role:'root',username:'host'};
function simulation(seed,profile='peaceful',trade=false) {
  const g=new Game(createState(seed));
  g.action(host,'botSettings',{enabled:true,stewardship:true});
  const id=g.action(host,'botAdd',{name:'test',difficulty:3,maxCities:5,profile,trade,expand:true});
  const f=g.state.bots.factions[id];
  f.nextAt=g.state.lastTick;
  return {g,f};
}
function town() {
  const {g,f}=simulation(54);
  for (const t of g.state.world.tiles) t.terrain='plain';
  g.tile(8,6).terrain='river';
  const c=g.city(f,g.found(f,{x:8,y:8}));
  Object.assign(c,{readyAt:null,level:5,specialization:'residential',population:220,housing:240});
  g.claim(c);
  const plots=g.area(c.x,c.y,1).filter(k=>k!==`${c.x},${c.y}`);
  c.buildings=['solar','waterworks','farm','wind','lumber','quarry','ranch','vegetableFarm'].map((type,i)=>{
    const [x,y]=plots[i].split(',').map(Number);
    return {type,level:1,id:type,x,y};
  });
  Object.assign(c.stock,{money:6000,stone:450,wood:400,water:0,vegetables:45});
  const now=g.state.lastTick;
  const task=f.plans[c.id]={reserve:250,limit:900,spent:0,periodAt:now,buildAt:now+600000,growAt:now+600000};
  return {g,f,c,now,task};
}

test('an independent city pays to upgrade a persistently undersized waterworks and resumes production after reload',()=>{
  const {g,f,c}=town();
  c.stock.water=0;
  c.buildings.push({id:'food',type:'foodworks',x:6,y:7,level:1},{id:'mill',type:'textile',x:6,y:8,level:1});
  c.buildings.find(b=>b.type==='farm').level=2;
  c.buildings[0].level=2;
  const before=c.stock.wood;
  for(let i=0;i<90 && !c.buildings[1].upgrading;i++)g.tick(g.state.lastTick+2000);
  assert.ok(c.buildings[1].upgrading,'water supply cannot keep pace with residents and factories');
  assert.ok(c.stock.wood>=before-33);
  assert.equal(f.history.find(a=>a.action==='upgrade')?.cost,165);
  const h=new Game(structuredClone(g.state));
  h.tick(h.state.lastTick+90000);
  const after=h.city(f,c.id);
  assert.ok(after.buildings[1].level>=2);
  assert.ok(after.rates.water>0);
});

test('a ranch gets cold storage space before a colony can afford a meat plant',()=>{
  const {g,c,now}=town();
  Object.assign(c.stock,{water:100,money:250,vegetables:290,meat:0,meatProducts:0});
  tickBots(g,now);
  assert.equal(c.buildings.find(b=>b.id==='vegetableFarm').type,'farm');
  assert.equal(c.stock.money,250);
});

test('independent cities process grain before raising livestock',()=>{
  const {g,f,c,now,task}=town();
  c.buildings=c.buildings.filter(b=>b.type!=='ranch');
  c.stock.water=120;
  task.buildAt=now;
  c.housing=300;
  const candidates=()=>industrialBuildings(g,c,f,[]);
  assert.ok(candidates().includes('stapleMill'));
  assert.ok(!candidates().includes('meatPlant'));
  assert.ok(!candidates().includes('foodworks'));
  tickBots(g,now);
  assert.equal(c.buildings.at(-1).type,'stapleMill');
});

test('legacy food plants still cover both products after reload',()=>{
  const {g,f,c}=town();
  c.buildings.push({id:'legacy',type:'foodworks',level:1,x:6,y:6});
  Object.assign(c.stock,{water:120,meatProducts:0});
  const restored=new Game(structuredClone(g.state));
  const city=restored.city(f,c.id);
  const next=industrialBuildings(restored,city,f,[]);
  assert.ok(!next.includes('stapleMill')&&!next.includes('meatPlant'));
  assert.equal(infrastructurePlan(restored,city,f,900).params.buildingId,'legacy');
});

test('low stocks trigger upgrades of only the plant that makes the missing product',()=>{
  const {g,f,c}=town();
  c.buildings.push({id:'staples',type:'stapleMill',level:1,x:6,y:6},{id:'meats',type:'meatPlant',level:1,x:6,y:7});
  Object.assign(c.stock,{water:120,goods:0,meatProducts:50});
  const upgrade=()=>infrastructurePlan(g,c,f,900)?.params.buildingId;
  assert.equal(upgrade(),'staples');
  Object.assign(c.stock,{goods:100,meatProducts:0});
  assert.equal(upgrade(),'meats');
  c.stock.meat=0;
  assert.equal(upgrade(),undefined);
});

function lastPlot(replace,money) {
  const {g,f,c,now}=town();
  const d=g.city(f,g.found(f,{x:15,y:8,sourceCityId:c.id}));
  d.readyAt=null;
  d.buildings=c.buildings.filter(b=>b.type!=='solar').map(b=>({...b,id:d.id+b.type,x:b.x+7,type:b.type===replace?'stapleMill':b.type}));
  Object.assign(d.stock,{money,wood:80,stone:80,food:120,water:120,goods:60});
  f.cursor=0;
  return {g,f,d,now};
}

test('a closed colony defers livestock when there is no room to process its meat',()=>{
  const {g,d,now}=lastPlot('ranch',390);
  tickBots(g,now);
  assert.equal(d.buildings.at(-1).type,'textile');
  assert.equal(d.stock.money,250);
});

test('a closed colony saves its last plot and construction cash for meat processing',()=>{
  const {g,f,d,now}=lastPlot('vegetableFarm',319);
  tickBots(g,now);
  assert.equal(d.buildings.length,7,'a vegetable field would block the meat plant');
  assert.equal(d.stock.money,319);
  d.stock.money=320;
  f.cursor=0;
  tickBots(g,now+10000);
  assert.equal(d.buildings.at(-1).type,'meatPlant');
  assert.equal(d.stock.money,250);
});

test('additional colonies wait for existing cities to have utilities and a viable workforce',()=>{
  const {g,f,c,task,now}=town();
  c.stock.water=300;
  g.tile(16,6).terrain='river';
  const d=g.city(f,g.found(f,{x:15,y:8,sourceCityId:c.id}));
  d.readyAt=null;
  d.buildings=[{id:'gen',type:'wind',x:14,y:8,level:1}];
  const allowed=()=>canExpand(g,c,f,task,2200,now);
  assert.equal(allowed(),false,'a single generator does not make a colony viable');
  d.buildings.push({id:'well',type:'waterworks',x:16,y:7,level:1},{id:'field',type:'farm',x:16,y:9,level:1});
  Object.assign(d.stock,{food:140,water:140,goods:60,meatProducts:40});
  d.comfort=20;d.basicSupply=.71;
  assert.equal(allowed(),false,'a shrinking colony needs attention first');
  d.basicSupply=1;d.comfort=70;
  assert.equal(allowed(),true);
});

test('recovery removes optional work only during low supply and a lasting labor shortage',()=>{
  const {g,f,c}=town();
  c.buildings.push({id:'furnace',type:'blastFurnace',x:6,y:7,level:1},{id:'market',type:'mall',x:6,y:8,level:1});
  c.basicSupply=.7;
  c.population=114;
  assert.ok(g.available(c)>=0);
  assert.equal(recoveryPlan(g,c,f),undefined);
  c.transportWorkers=c.transportReserve+g.available(c)+1;
  assert.ok(g.available(c)<0);
  assert.equal(recoveryPlan(g,c,f),undefined,'returning freight workers will cover all permanent jobs');
  c.transportWorkers=0;
  c.population=96;
  c.basicSupply=1;
  assert.ok(g.available(c)<0);
  assert.equal(recoveryPlan(g,c,f),undefined,'labor shortage alone does not justify demolition');
  c.basicSupply=.7;
  const plan=recoveryPlan(g,c,f);
  assert.equal(plan.action,'demolish');
  assert.equal(plan.params.buildingId,'market');
  g.action(f,plan.action,{cityId:c.id,...plan.params});
  assert.ok(c.buildings.some(b=>b.id==='furnace'));
  assert.ok(g.available(c)<0);
  assert.equal(recoveryPlan(g,c,f),undefined,'keep the production chain intact');
});

test('a closed faction can source coal from a colony for a furnace elsewhere',()=>{
  const {g,f,c}=town();
  const colony=g.city(f,g.found(f,{x:15,y:8,sourceCityId:c.id}));
  colony.readyAt=null;
  const plot=g.tile(15,7);
  plot.deposit='coal';
  const candidates=()=>industrialBuildings(g,colony,f,[plot]);
  assert.ok(!candidates().includes('coal'));
  c.buildings.push({id:'furnace',type:'blastFurnace',x:6,y:7,level:1});
  assert.equal(candidates()[0],'coal');
  assert.ok(!industrialBuildings(g,colony,f,[]).includes('coal'));
  g.tile(6,8).deposit='coal';
  c.buildings.push({id:'pit',type:'coal',x:6,y:8,level:1});
  assert.ok(!candidates().includes('coal'),'another mine already supplies this network');
});

test('transport AI prepares a tank and pays for only the missing fuel for two flights',()=>{
  const {g,f,c}=town();
  Object.assign(f,{profile:'transport',trade:true});
  g.refreshShop();
  const plots=[g.tile(6,7),g.tile(6,8)];
  const candidates=()=>industrialBuildings(g,c,f,plots);
  assert.ok(candidates().includes('fuelTank'));
  assert.ok(!candidates().includes('airport'));
  c.buildings.push({id:'tank',type:'fuelTank',x:6,y:7,level:1});
  assert.ok(candidates().includes('airport'));
  c.buildings.push({id:'air',type:'airport',x:6,y:8,level:1});
  const target=2*g.config.transport.airFuel;
  c.stock.fuel=target-1;
  const before=c.stock.money,plan=industrialSupply(g,c,f,300);
  assert.equal(plan.params.resource,'fuel');
  assert.equal(plan.params.amount,1);
  g.action(f,plan.action,{cityId:c.id,...plan.params});
  assert.equal(c.stock.fuel,target);
  assert.equal(c.stock.money,before-plan.cost);
  assert.equal(industrialSupply(g,c,f,300),undefined);
  c.stock.fuel--;
  g.state.shipments.push({status:'transit',to:c.id,resource:'fuel',amount:1});
  assert.equal(industrialSupply(g,c,f,300),undefined,'count fuel already in transit');
});

test('a closed mining faction sustains population and grows past its starter plots in the long run',()=>{
  const {g,f}=simulation(123,'mining');
  for(let i=0;i<180;i++){
    g.tick(g.state.lastTick+60000);
    assert.ok(!f.issue,f.issue);
  }
  const colonies=g.state.cities.slice(1);
  assert.ok(colonies.length>=1);
  assert.ok(colonies.every(c=>c.population>g.config.rules.minPopulation));
  assert.ok(colonies.every(c=>c.stock.money>0));
  assert.ok(colonies.some(c=>c.level>1));
  assert.ok(colonies.some(c=>['stapleMill','meatPlant'].every(type=>c.buildings.some(b=>b.type===type&&!b.readyAt))));
  assert.ok(colonies.every(c=>(c.basicSupply??0)>=.7));
  assert.equal(g.state.offers.length,0);
});
