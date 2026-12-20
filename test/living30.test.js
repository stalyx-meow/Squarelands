import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, createState } from '../server/game.js';
import { controlClock, restartClock } from '../server/clock.js';
import { economyView } from '../server/economy.js';
import { livingReport, livingView, tickLiving } from '../server/living.js';
import { DEFAULT_CIVIC, CALENDAR, QUARTER_SECONDS, EVENT_SECONDS, POLICY_FEE } from '../shared/living.js';

const owner={id:'a',username:'南风'}, visitor={id:'b',username:'北风'}, root={id:'admin',role:'root'};
const approx=(actual,expected,tolerance=.01)=>assert.ok(Math.abs(actual-expected)<tolerance,`${actual} ≈ ${expected}`);
const building=(type,x,y,level=1)=>({id:`${type}-${x}-${y}`,type,x,y,level});
function cityAt(game,user,x){
  const source=game.state.cities.find(c=>c.owner===user.id);
  const city=game.city(user,game.found(user,{x,y:7,name:user.username+x,sourceCityId:source?.id}));
  if(source){source.transportWorkers-=city.foundingWorkers;delete city.foundingSource;}
  Object.assign(city,{readyAt:null,autoSupply:false});
  city.buildings=[building('wind',x-1,6,2)];
  return city;
}
function world(){
  const state=createState(300);
  state.lastTick=2_000_000_000_000;
  for(const tile of state.world.tiles)tile.terrain='plain';
  const game=new Game(state);
  Object.assign(game.config.economy,{growthRate:0,declineRate:0});
  const city=cityAt(game,owner,7);
  return {game,city,state,life:state.living};
}
function step(game,seconds=2){
  game.tick(game.state.lastTick+seconds*1000);
  while(game.state.clock.pendingMs>0)game.tick(game.state.lastTick);
}
function begin(game,type){
  Object.assign(game.state.living,{index:CALENDAR.indexOf(type),nextAt:game.now()+2000});
  step(game);
  return game.state.living.active;
}
function policy(game,city,values,version=0,user=owner){
  return game.action(user,'livingPolicy',{cityId:city.id,policy:{...DEFAULT_CIVIC,...values},version});
}

test('season previews, simulated time and active procurement survive pause, reload and a speed change',()=>{
  const {game,life}=world();
  const start=game.now();
  assert.equal(game.view(owner).living.next.at,start+(QUARTER_SECONDS-EVENT_SECONDS)*1000);
  assert.equal(game.view(owner).living.seasonEnds,start+QUARTER_SECONDS*1000);
  step(game,QUARTER_SECONDS-EVENT_SECONDS-2);
  assert.equal(life.active,null);
  step(game);
  assert.equal(life.active.type,'expo');
  assert.equal(life.active.endsAt,start+QUARTER_SECONDS*1000);
  assert.equal(livingView(game,owner).next.type,'explore');
  controlClock(game,root,{op:'pause',value:true},game.state.lastTick);
  const restored=new Game(JSON.parse(JSON.stringify(game.state)));
  restartClock(restored.state,restored.state.lastTick+86400000);
  step(restored,1000);
  assert.deepEqual(restored.state.living,life);
  assert.throws(()=>policy(restored,restored.state.cities[0],{}),/暂停/);
  controlClock(restored,root,{op:'timeScale',value:4},restored.state.lastTick);
  controlClock(restored,root,{op:'pause',value:false},restored.state.lastTick);
  step(restored,EVENT_SECONDS/4);
  const view=restored.view(owner);
  assert.equal(view.living.active,null);
  assert.equal(view.living.index,1);
  assert.equal(view.living.history.length,1);
  assert.equal(view.living.next.at,start+(2*QUARTER_SECONDS-EVENT_SECONDS)*1000);
  assert.equal(view.seasons.history.filter(e=>e.kind==='event').length,1);
  assert.equal(view.living.cities[game.state.cities[0].id].effects.needs.goods,undefined);
});

test('public orders share a quota, reject stale or invalid deliveries and show only personal receipts and local impact',()=>{
  const {game,city}=world(), other=cityAt(game,visitor,13);
  const event=begin(game,'expo'), o=event.orders[0];
  const req={cityId:city.id,eventId:event.id,resource:o.resource,amount:8,version:0};
  const deliver=(params={},user=owner)=>game.action(user,'livingDeliver',{...req,...params});
  const money=city.stock.money, stock=city.stock.goods;
  assert.throws(()=>deliver({},visitor),/属于/);
  for(const amount of [-1,0,1.5,Number.NaN,stock+100,999])assert.throws(()=>deliver({amount}));
  assert.throws(()=>deliver({resource:'iron'}));
  assert.throws(()=>deliver({eventId:'wrong'}));
  const {income}=deliver();
  approx(city.stock.money-money,income);
  assert.equal(city.stock.goods,stock-8);
  assert.equal(game.view(owner).economy.books[city.id].total['+eventOrder'],Math.round(income*100));
  assert.equal(o.left,o.limit-8);
  assert.throws(()=>deliver(),/变化/);
  const seen=game.now();
  const wall=Date.now()+10000;
  economyView(game,owner,wall);
  assert.equal(livingView(game,visitor).active.earnings,0);
  assert.equal(livingView(game,visitor).cities[city.id],undefined);
  assert.equal(livingView(game,visitor).active.sales,undefined);
  assert.equal(livingView(game,visitor).active.census,undefined);
  step(game);
  const second=deliver({version:1,amount:2});
  other.stock.goods=500;
  assert.throws(()=>deliver({cityId:other.id,amount:o.left+1,version:2},visitor),/余量/);
  deliver({cityId:other.id,amount:o.left,version:2},visitor);
  assert.equal(o.left,0);
  city.stock.water=0;
  step(game,EVENT_SECONDS-2);
  assert.throws(()=>deliver({version:3}),/结束/);
  const report=economyView(game,owner,wall+61000).report.living;
  assert.deepEqual(report,livingReport(game,owner,seen));
  assert.equal(report.earnings,second.income);
  assert.equal(report.events[0].units,10);
  assert.match(report.events[0].summary,/最低民生供应 86%/);
  assert.match(report.events[0].summaryEn,/Lowest needs met 86%/);
  assert.match(livingView(game,visitor).history[0].summary,/最低民生供应 100%/);
  assert.equal(livingReport(game,owner,game.now()),undefined);
});

test('school funding, emissions and taxes take effect in production and charge once per prepaid period',()=>{
  const {game,city}=world();
  city.buildings.push(building('school',6,7),building('blastFurnace',6,8));
  city.stock.ironOre=100;
  step(game);
  const tax=city.budget.tax,money=city.stock.money,comfort=city.comfort;
  assert.equal(city.education,1);
  assert.equal(city.buildings[2].emission,4);
  assert.throws(()=>policy(game,city,{green:'always'}),/无效/);
  assert.throws(()=>policy(game,city,{extra:true}),/无效/);
  const funded={green:'funded',education:'funded',tax:'high'};
  policy(game,city,funded);
  assert.throws(()=>policy(game,city,{}),/变更/);
  policy(game,city,{},1);
  policy(game,city,funded,2);
  assert.equal(city.stock.money,money-2*POLICY_FEE);
  step(game);
  assert.equal(city.education,1.5);
  assert.equal(city.buildings[2].emission,2);
  assert.ok(city.comfort<comfort);
  assert.ok(city.budget.tax>tax*1.14);
  step(game,game.config.rules.cycleSeconds-2);
  const {total}=game.view(owner).economy.books[city.id];
  assert.equal(total['-greenPolicy'],2*POLICY_FEE*100);
  assert.equal(total['-educationBudget'],2*POLICY_FEE*100);
  policy(game,city,{green:'relaxed',tax:'low'},3);
  step(game);
  assert.equal(city.buildings[2].emission,6);
  assert.ok(city.budget.tax<tax);
  city.owner=visitor.id;
  assert.deepEqual(livingView(game,visitor).cities[city.id].policy,DEFAULT_CIVIC);
});

test('unfunded policies give no benefits and resume only after a payment',()=>{
  const {game,city}=world();
  city.stock.money=0;
  policy(game,city,{education:'funded',green:'funded'});
  const effects=()=>livingView(game,owner).cities[city.id].effects;
  assert.equal(effects().education,1);
  assert.equal(effects().emission,1);
  city.stock.money=POLICY_FEE;
  tickLiving(game,game.now(),1);
  assert.equal(effects().education,1.5);
  assert.equal(effects().emission,1);
  assert.equal(city.stock.money,0);
});

test('the census converts existing residents, boosting actual commerce, industry and research',()=>{
  const {game,city,life}=world();
  city.buildings.push(building('school',6,7,2),building('hospital',8,6),building('laboratory',8,8),building('mall',6,8),building('steelworks',8,7));
  policy(game,city,{education:'funded'});
  life.censusAt=game.now()+2000;
  step(game);
  const data=livingView(game,owner).cities[city.id];
  assert.equal(Object.values(data.distribution).reduce((n,v)=>n+v,0),Math.floor(city.population));
  assert.ok(Object.values(data.distribution).every(n=>n>0));
  assert.ok(data.effects.output.steelworks>1);
  assert.ok(data.effects.science>1);
  const stock=city.stock.steel;
  game.action(owner,'startResearch',{cityId:city.id,techId:'education'});
  step(game);
  assert.ok(city.stock.steel-stock>4*2/game.config.rules.cycleSeconds);
  assert.ok(game.view(owner).economy.books[city.id].total['+commerceTax']>0);
  assert.ok(game.state.research[owner.id].active.progress>2);
});

function census(game,from,to){
  Object.assign(from,{comfort:35,housing:90,basicSupply:.8,budget:{employment:.25}});
  Object.assign(to,{comfort:84,housing:100,basicSupply:1,budget:{employment:.85}});
  game.state.living.censusAt=game.now();
  tickLiving(game,game.now(),1);
}

test('migration conserves residents, respects city consent and never takes workers from staffed jobs',()=>{
  const {game,city,life}=world(), to=cityAt(game,visitor,13);
  census(game,city,to);
  assert.equal(life.moves.length,0);
  policy(game,city,{migration:'open'});
  census(game,city,to);
  assert.equal(life.moves.length,0);
  policy(game,to,{migration:'open'},0,visitor);
  city.constructionReserve=99;
  census(game,city,to);
  assert.equal(life.moves.length,0);
  city.constructionReserve=4;
  census(game,city,to);
  assert.equal(city.population+to.population,160);
  assert.equal(life.moves[0].n,2);
  assert.equal(livingReport(game,owner,game.now()-1000).migration,-2);
  assert.equal(livingReport(game,visitor,game.now()-1000).migration,2);
  assert.deepEqual(livingView(game,root).moves,[]);
  policy(game,to,{migration:'closed'},1,visitor);
  census(game,city,to);
  assert.equal(life.moves.length,1);
  const local=cityAt(game,owner,19);
  census(game,city,local);
  assert.equal(local.population,81);
  assert.equal(life.moves[0].toId,local.id);
});

test('harvest, drought, expo and cold snap modify real output and consumption while rail demand is finite',()=>{
  function changes(event){
    const {game,city}=world();
    city.buildings.push(building('farm',6,7),building('vegetableFarm',8,7),building('waterworks',7,6));
    Object.assign(city.stock,{water:60,food:100,vegetables:70});
    if(event)begin(game,event);else step(game);
    game.simulate(game.now(),30);
    return {...city.rates,power:city.powerBalance.demand,orders:game.state.living.active?.orders};
  }
  const base=changes(), harvest=changes('harvest'), drought=changes('drought');
  const winter=changes('winter'), expo=changes('expo'), rail=changes('rail');
  approx(harvest.food-base.food,18*1.25*.25);
  approx(harvest.vegetables-base.vegetables,18*1.25*.25);
  // Plain terrain raises both field throughput and water use by 25%.
  approx(base.water-drought.water,30*.2+4*1.25*.2);
  approx(winter.power-base.power,80*.04*.25);
  approx(winter.clothing/base.clothing,1.3);
  approx(expo.goods/base.goods,1.5);
  approx(expo.clothing/base.clothing,1.35);
  assert.deepEqual(rail.orders.map(o=>[o.resource,o.left]),[['steel',120],['machinery',60]]);
});

test('a frontier survey points to minerals, preserves claimed tiles and respects the world area limit',()=>{
  for(const full of [false,true]){
    const {game,state}=world();
    const old=structuredClone(state.world);
    if(full)game.config.territory.maxTiles=old.tiles.length;
    const {x,y}=begin(game,'explore');
    assert.ok(Number.isInteger(x)&&Number.isInteger(y));
    assert.equal(state.world.width,old.width+(full?0:game.config.territory.expansion));
    assert.equal(state.claims[`${x},${y}`],undefined);
    for(const tile of old.tiles)if(!full||state.claims[`${tile.x},${tile.y}`])assert.deepEqual(game.tile(tile.x,tile.y),tile);
    assert.ok(state.world.tiles.some(t=>Math.abs(t.x-x)<=2&&Math.abs(t.y-y)<=2&&t.deposit==='rare'));
    assert.equal(state.seasons.history[0].x,x);
  }
});
