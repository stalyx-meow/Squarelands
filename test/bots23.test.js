import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { tickBots } from '../server/bots.js';
import { techIds } from '../server/research.js';
import { tickFeatures } from '../server/features.js';
import { siteValue } from '../server/bot-industry.js';
import { TECHS } from '../shared/research.js';

const root={id:'root',role:'root',username:'root'};
const player={id:'p',role:'player',username:'Player'};
function world(seed=123) {
  const g=new Game(createState(seed));
  g.action(root,'botSettings',{enabled:true,stewardship:true});
  return g;
}
function faction(g,profile='industry',trade=false,expand=false) {
  const id=g.action(root,'botAdd',{name:profile,profile,difficulty:3,trade,expand,maxCities:expand?2:1});
  const f=g.state.bots.factions[id];
  f.nextAt=g.now();
  return f;
}
function city(g,f,x=8,sourceCityId) {
  g.tile(x,9).terrain='plain';
  const c=g.city(f,g.action(f,'found',{x,y:9,sourceCityId,name:f.username}));
  c.readyAt=null;
  c.level=3;
  return c;
}
function campus(c) {
  c.buildings=['wind','school','laboratory'].map((type,i)=>({id:type,type,x:c.x-1+i,y:8,level:1}));
}

test('each autonomous profile specializes at level three without paying for repeated conversions',()=>{
  const pairs={farming:'agriculture',mining:'mining',industry:'industry',peaceful:'residential',
    commercial:'commerce',transport:'transport',science:'science',expansion:'transport'};
  for (const [profile,direction] of Object.entries(pairs)) {
    const g=world(), f=faction(g,profile), c=city(g,f);
    const before=c.stock.money;
    tickBots(g);
    assert.equal(c.specialization,direction);
    assert.equal(c.stock.money,before);
    assert.equal(f.history[0].direction,direction);
    assert.equal(g.view(player).bots.factions[0].review,undefined);
    assert.equal(g.view(root).bots.factions[0].review.specializations[0].direction,direction);
    g.action(root,'botEdit',{...f,profile:'science'});
    tickBots(g,g.now()+11000);
    assert.equal(c.specialization,direction);
    assert.equal(c.transition,undefined);
  }
});

test('research uses real staff, costs and power, survives reload and retires with the AI',()=>{
  const g=world(), f=faction(g), c=city(g,f);
  c.specialization='industry';
  campus(c);
  const before=c.stock.money;
  tickBots(g);
  assert.equal(f.history[0].techId,'smelting');
  assert.equal(before-c.stock.money,TECHS.smelting.cost.money);
  assert.equal(f.plans[c.id].spent,TECHS.smelting.cost.money);
  assert.equal(g.view(root).bots.factions[0].review.project,'smelting');
  g.action(root,'botPause',{id:f.id,paused:true});
  const restored=new Game(JSON.parse(JSON.stringify(g.state)));
  restored.tick(restored.state.lastTick+(TECHS.smelting.seconds+2)*1000);
  assert.deepEqual(techIds(restored,f.id),['smelting']);
  restored.action(root,'botRemove',{id:f.id,confirm:f.username});
  assert.equal(restored.state.research[f.id],undefined);
});

test('an industrial researcher selects cheaper delivered steel and counts it while in transit',()=>{
  const g=world(), f=faction(g,'industry',true), c=city(g,f), seller=city(g,player,15);
  g.refreshShop();
  c.specialization='industry';
  campus(c);
  seller.stock.steel=10;
  const amount=TECHS.mechanics.cost.steel;
  g.action(player,'offer',{cityId:seller.id,kind:'spot',resource:'steel',amount,price:5});
  g.action(f,'startResearch',{cityId:c.id,techId:'smelting'});
  f.paused=true;
  g.tick(g.state.lastTick+(TECHS.smelting.seconds+2)*1000);
  f.paused=false;
  const now=g.now(),later=now+300000;
  f.plans[c.id]={periodAt:now,reserve:250,spent:0,buildAt:later,growAt:later,tradeAt:later};
  const money=c.stock.money;
  tickBots(g,now);
  const [sh]=g.state.shipments;
  assert.equal(f.history[0].reason,'researchSupply');
  assert.equal(sh.resource,'steel');
  assert.equal(sh.amount,amount);
  assert.equal(c.stock.money,money-5*amount-sh.fee);
  assert.equal(c.stock.steel,0);
  tickBots(g,now+31000);
  assert.equal(g.state.shipments.length,1);
  assert.equal(c.stock.steel,0);
});

test('site selection rewards reciprocal station, farm and service links and avoids residential emissions',()=>{
  const c={buildings:[]}, near={x:3,y:4}, far={x:5,y:4};
  for(const [type,neighbour] of [['station','steelworks'],['blastFurnace','iron'],['stapleMill','farm'],['meatPlant','ranch'],['foodworks','ranch'],['school','housing']]){
    c.buildings=[{type:neighbour,x:3,y:3,level:1}];
    assert.ok(siteValue(c,type,near)>siteValue(c,type,far),type);
  }
  assert.ok(siteValue(c,'steelworks',near)<siteValue(c,'steelworks',far));
});

test('stewardship never authorizes research or specialization, no-trade AI cannot sell automatically',()=>{
  const g=world(), f=faction(g), agent=city(g,f), human=city(g,player,15);
  campus(human);
  g.action(player,'botSteward',{op:'save',cityId:human.id,care:true,buy:true,sell:true,production:true,reserve:0,limit:3000});
  tickBots(g,g.now()+10000);
  tickBots(g,g.now()+50000);
  assert.equal(human.specialization,undefined);
  assert.equal(g.state.research?.[player.id],undefined);
  agent.stock.chips=human.stock.chips=600;
  tickFeatures(g,g.now(),1);
  assert.equal(agent.stock.chips,600);
  assert.ok(human.stock.chips<600);
});

test('a new colony receives one budgeted startup shipment through the normal transport system',()=>{
  const g=world(), f=faction(g,'expansion',false,true), c=city(g,f);
  c.specialization='transport';
  const target=city(g,f,14,c.id);
  target.level=1;
  const before={...c.stock};
  tickBots(g);
  const [sh]=g.state.shipments;
  assert.equal(sh.to,target.id);
  assert.equal(sh.status,'transit');
  assert.equal(sh.cargo.iron,g.buildingCost('wind').iron);
  assert.equal(c.stock.iron,before.iron-sh.cargo.iron);
  assert.equal(c.stock.money,before.money-sh.cargo.money-sh.fee);
  assert.equal(f.plans[c.id].spent,sh.cargo.money+sh.fee);
  assert.ok(c.stock.money>=f.plans[c.id].reserve);
  f.cursor=1;
  tickBots(g,g.now()+11000);
  assert.equal(g.state.shipments.length,1);
});

test('default industrial AI builds, researches and lists all three new products from a fresh world',()=>{
  const g=world(54), f=faction(g,'industry',true);
  for(let minute=0;minute<75;minute++) {
    g.tick(g.state.lastTick+60000);
    assert.deepEqual(f.history.filter(h=>h.error),[]);
  }
  const [c]=g.state.cities;
  assert.equal(c.specialization,'industry');
  assert.ok(techIds(g,f.id).includes('automation'));
  for (const type of ['steelworks','machineFactory','chipFab']) {
    assert.ok(c.buildings.some(b=>b.type===type && !b.readyAt),type);
  }
  for (const key of ['steel','machinery','chips']) {
    assert.ok(g.state.offers.some(o=>o.owner===f.id && o.resource===key && o.kind==='spot'),key);
  }
  assert.ok(Object.values(c.stock).every(n=>Number.isFinite(n) && n>=0));
});
