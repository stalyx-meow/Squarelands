import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { tickFeatures } from '../server/features.js';
import { botLoadLimit, railPlan } from '../server/bot-rail.js';
import { settleCargo } from '../server/cargo.js';

function network(west=6,east=12,y=8) {
  const g=new Game(createState(54)), root={id:'host',role:'root'};
  for (const tile of g.state.world.tiles) tile.terrain='plain';
  g.action(root,'botSettings',{enabled:true,stewardship:false});
  const id=g.action(root,'botAdd',{name:'Test',profile:'mining',difficulty:3,maxCities:2,trade:false,expand:true});
  const bot=g.state.bots.factions[id], now=g.now();
  const from=g.city(bot,g.found(bot,{x:west,y}));
  from.readyAt=null;
  const to=g.city(bot,g.found(bot,{x:east,y,sourceCityId:from.id}));
  to.readyAt=null;
  delete to.foundingSource;
  from.transportWorkers=0;
  Object.assign(to.stock,from.stock);
  const task=bot.plans[from.id]={periodAt:now,spent:0,reserve:250,limit:900};
  return {g,from,to,task,now,bot};
}

test('emergency freight still protects the donor reserve and shares the cycle budget',()=>{
  const {g,from,to,task,now}=network();
  Object.assign(to,{population:40,basicSupply:.4});
  to.stock.water=0;
  from.stock.money=250;
  tickFeatures(g,now,0);
  assert.equal(g.state.shipments.length,0);
  from.stock.money=450;
  task.spent=899;
  tickFeatures(g,now+1000,0);
  assert.equal(g.state.shipments.length,0);
  assert.equal(task.spent,899);
  tickFeatures(g,now+30000,0);
  const [trip]=g.state.shipments;
  assert.equal(trip.resource,'water');
  assert.equal(from.stock.money,450-trip.fee);
  assert.equal(task.spent,trip.fee);
});

test('AI road and rail only restock coal for an operating production chain',()=>{
  const {g,from,to,now}=network();
  from.buildings.push({type:'coal',id:'pit',x:5,y:7,level:1});
  to.stock.coal=0;
  assert.equal(botLoadLimit(g,from,to,'coal'),0);
  tickFeatures(g,now,0);
  assert.equal(g.state.shipments.length,0);
  const furnace={type:'blastFurnace',id:'smelter',x:11,y:7,level:1,readyAt:now+30000};
  to.buildings.push(furnace);
  tickFeatures(g,now+10000,0);
  assert.equal(g.state.shipments.length,0);
  furnace.readyAt=null;
  tickFeatures(g,now+30000,0);
  const [trip]=g.state.shipments;
  assert.equal(trip.resource,'coal');
  assert.ok(trip.amount>=24);
  assert.equal(botLoadLimit(g,from,to,'coal'),0,'in-flight shipment supplies the furnace');
});

test('a smelter delivers the last whole iron unit for a city upgrade without counting inbound stock twice',()=>{
  const {g,from,to,now}=network();
  from.level=4;
  from.stock.iron=66;
  from.buildings.push({type:'blastFurnace',id:'furnace',x:5,y:7,level:1});
  to.level=3;
  to.stock.iron=39.5;
  g.action({id:from.owner,role:'player'},'dispatchCargo',{cityId:from.id,to:to.id,cargo:{iron:5,wood:1}});
  tickFeatures(g,now,0);
  assert.equal(g.state.shipments.length,2);
  const [,trip]=g.state.shipments;
  assert.equal(trip.resource,'iron');
  assert.equal(trip.amount,1);
  assert.equal(from.stock.iron,60,'the sender can still afford its level-five upgrade');
  assert.equal(botLoadLimit(g,from,to,'iron'),0);
  for (const load of g.state.shipments) settleCargo(g,load);
  assert.equal(to.stock.iron,45.5);
});

test('two AI stations finish an interlocking border even when each nearest gap belongs to the other city',()=>{
  const {g,from,to,bot}=network(12,19,20);
  bot.trade=true;
  from.level=to.level=3;
  // The cheapest path crosses B, A, then B again at the edge of the two cities.
  // A owns the north side of the crossing and B owns the south side.
  for (const [city,plots] of [[from,[[14,19],[15,19],[15,18],[16,18]]],[to,[[17,19],[17,18],[16,19]]]]) {
    for (const [x,y] of plots) g.action(bot,'unlock',{cityId:city.id,x,y});
    const [x,y]=city===from ? plots[0] : plots[1];
    city.buildings.push({type:'station',id:`stop-${x}`,level:1,x,y});
    g.action(bot,'rail',{cityId:city.id,x,y});
    g.action(bot,'railPolicy',{cityId:city.id,access:'public',fee:2});
  }
  g.action(bot,'rail',{cityId:from.id,x:15,y:19});
  to.stock.food=0;
  from.stock.water=0;
  for (let i=0;i<4;i++) for (const city of [from,to]) {
    const plan=railPlan(g,bot,city);
    if (plan) g.action(bot,plan.action,{...plan.params,cityId:city.id});
  }
  assert.equal(g.state.railway.schedules.length,2);
  assert.equal(Object.keys(g.state.rails).length,5,'complete the shared route without parallel tracks');
});
