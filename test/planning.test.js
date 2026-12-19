import assert from 'node:assert/strict';
import test from 'node:test';
import { Game,createState } from '../server/game.js';
import { applyPlan } from '../server/planning.js';
import { MAX_PLAN,previewPlan,railPath,cityLayout,placeLayout } from '../shared/planning.js';

const user={id:'owner',username:'Test player',role:'player'};
const farm=(x,y)=>({kind:'build',x,y,type:'farm'});
const rail=(x,y)=>({kind:'rail',x,y});
const upgrade=b=>({kind:'upgrade',buildingId:b.id,x:b.x,y:b.y,level:b.level});
function setup(){
  const g=new Game(createState(123));
  for(const t of g.state.world.tiles){t.terrain='plain';t.deposit=null;}
  const c=g.city(user,g.found(user,{x:5,y:5}));c.readyAt=null;
  const plan=items=>({cityId:c.id,items,expectedCost:previewPlan(g.state,c,items).cost});
  return {g,c,plan};
}

test('plans quote terrain bonuses and bill only once for simultaneous construction and rail',()=>{
  const {g,c,plan}=setup();
  g.tile(4,5).terrain='lake';
  const items=[farm(4,4),farm(5,4),rail(4,4),rail(4,5)];
  const q=previewPlan(g.view(user),c,items);
  assert.deepEqual(q.cost,{money:170,wood:30,stone:16,iron:4});
  assert.equal(q.output.food,18*1.25*1.15+18*1.25);
  assert.equal(q.input.water,2*1.25*1.15+2*1.25);
  assert.equal(q.workers,8);assert.equal(q.seconds,18);
  const p=plan(items),before={...c.stock};
  applyPlan(g,user,p);
  for(const [k,n] of Object.entries(q.cost))assert.equal(c.stock[k],before[k]-n);
  assert.equal(c.buildings.length,2);assert.equal(g.constructionBusy(c),8);
  assert.deepEqual(Object.keys(g.state.rails),['4,4','4,5']);
  assert.throws(()=>applyPlan(g,user,p),/已有建筑/);
  assert.equal(c.stock.money,2030);
});

test('batch upgrades require the exact building and level previewed',()=>{
  const {g,c,plan}=setup();
  applyPlan(g,user,plan([farm(4,4),farm(4,5)]));
  for(const b of c.buildings)b.readyAt=null;
  const p=plan(c.buildings.map(upgrade));
  assert.deepEqual(p.expectedCost,{money:216,wood:50,stone:18});
  c.buildings[1].level=2;
  assert.throws(()=>applyPlan(g,user,p),/变化/);
  assert.equal(c.buildings[0].readyAt,null);
  c.buildings[1].level=1;
  applyPlan(g,user,p);
  assert.ok(c.buildings.every(b=>b.upgrading&&b.readyAt));
  assert.throws(()=>applyPlan(g,user,p),/施工/);
});

test('invalid, duplicate, unaffordable or overstaffed drafts leave no partial construction',()=>{
  const {g,c,plan}=setup();
  const good=plan([rail(4,4),farm(4,4)]);
  for(const bad of [farm(5,5),farm(9,9),{...farm(4,5),type:'iron'},{...farm(4,5),type:'waterworks'},farm(4,4),rail(4,4),{...farm(4,5),type:'__proto__'}]){
    assert.throws(()=>applyPlan(g,user,plan([...good.items,bad])));
  }
  for(const item of [null,{},rail(.2,4),{x:4,y:4,kind:'demolish'}])assert.throws(()=>applyPlan(g,user,{...good,items:[item]}));
  for(const items of [[],Array(MAX_PLAN+1).fill(rail(4,4))])assert.throws(()=>applyPlan(g,user,{...good,items}));
  assert.throws(()=>applyPlan(g,{id:'other'},good),/属于/);
  assert.throws(()=>applyPlan(g,user,{...good,expectedCost:{}}),/造价/);
  c.population=8;assert.throws(()=>applyPlan(g,user,good),/工人/);
  c.population=80;c.stock.wood=0;assert.throws(()=>applyPlan(g,user,good),/物资/);
  assert.deepEqual(g.state.rails,{});assert.equal(c.buildings.length,0);assert.equal(c.stock.money,2200);
});

test('blueprints are relative, omit private state and skip matching buildings or rails',()=>{
  const {g,c,plan}=setup();
  applyPlan(g,user,plan([farm(4,5),rail(4,5)]));
  c.buildings[0].level=4;
  const layout=cityLayout(c,g.state);
  assert.deepEqual(layout,[farm(-1,0),rail(-1,0)]);
  assert.deepEqual(placeLayout(layout,c,g.state),[]);
  const target=g.city(user,g.found(user,{x:10,y:11,sourceCityId:c.id}));target.readyAt=null;
  // Initialize the shop as the server does before importing track material.
  g.refreshShop();
  g.action(user,'shop',{cityId:target.id,side:'buy',resource:'iron',amount:2});
  const items=placeLayout(layout,target,g.state);
  assert.deepEqual(items,[farm(9,11),rail(9,11)]);
  applyPlan(g,user,{cityId:target.id,items,expectedCost:previewPlan(g.state,target,items).cost});
  assert.equal(target.buildings[0].level,1);
});

test('rail drags interpolate every orthogonal step and bound oversize routes',()=>{
  for(const [x,y] of [[0,0],[1,-3],[-21,-3],[8,8],[-2,7],[0,19],[19,0]]){
    const path=railPath({x:0,y:0},{x,y});
    assert.deepEqual(path.at(-1),{x,y});assert.equal(path.length,1+Math.abs(x)+Math.abs(y));
    for(let i=1;i<path.length;i++)assert.equal(Math.abs(path[i].x-path[i-1].x)+Math.abs(path[i].y-path[i-1].y),1);
  }
  assert.equal(railPath({x:1,y:1},{x:9999,y:777}).length,MAX_PLAN+1);
});

test('plan action uses world pause checks and rolls back a failing final operation',()=>{
  const {g,c,plan}=setup();
  const p=plan([rail(4,4),farm(4,4)]);
  g.state.paused=true;
  assert.throws(()=>g.action(user,'plan',p),/暂停/);
  g.state.paused=false;
  const stock={...g.city(user,c.id).stock};
  const build=g.build;
  g.build=()=>{throw new Error('late conflict');};
  assert.throws(()=>g.action(user,'plan',p),/late conflict/);
  assert.deepEqual(g.state.rails,{});
  assert.deepEqual(g.city(user,c.id).stock,stock);
  g.build=build;
  assert.equal(g.action(user,'plan',p).count,2);
});

const demolish=({x,y,type,id,level})=>({kind:'demolish',x,y,type,buildingId:id,level});
const removeRail=(x,y)=>({kind:'removeRail',x,y});
function removalRequest(g,c,items){
  const state=JSON.parse(JSON.stringify(g.view(user)));
  const quote=previewPlan(state,state.cities.find(city=>city.id===c.id),items);
  return JSON.parse(JSON.stringify({cityId:c.id,items,expectedCost:quote.cost,expectedRemoval:quote.removal}));
}

test('batch demolition previews current-level salvage, released workers and terrain-adjusted lost production, leaving tracks intact',()=>{
  const {g,c,plan}=setup();
  applyPlan(g,user,plan([farm(4,4),farm(5,4),rail(4,4)]));
  for (const b of c.buildings)b.readyAt=null;
  c.buildings[0].level=2;g.config.economy.demolishRefund=.5;
  const request=removalRequest(g,c,c.buildings.map(demolish));
  const r=request.expectedRemoval;
  assert.deepEqual(r.refund,{money:86.5,wood:20,stone:7});
  assert.equal(r.freed,12);assert.equal(r.output.food,18*3*1.25);assert.equal(r.input.water,2*3*1.25);
  const before={...c.stock};
  assert.equal(g.action(user,'plan',request).count,2);
  assert.equal(c.buildings.length,0);assert.ok(g.state.rails['4,4']);
  for(const [key,n] of Object.entries(r.refund))assert.equal(c.stock[key],before[key]+n);
  assert.throws(()=>g.action(user,'plan',request),/变化/);
});

test('track-only and combined removal accept co-located layers without manufacturing rail refunds',()=>{
  const {g,c,plan}=setup();
  applyPlan(g,user,plan([farm(4,4),rail(4,4),rail(4,5)]));
  c.buildings[0].readyAt=null;
  const stock={...c.stock};
  const tracks=removalRequest(g,c,[removeRail(4,5)]);
  g.action(user,'plan',tracks);
  assert.deepEqual(c.stock,stock);assert.equal(c.buildings.length,1);
  const p=removalRequest(g,c,[removeRail(4,4),demolish(c.buildings[0])]);
  assert.equal(p.expectedRemoval.rails,1);
  g.action(user,'plan',p);
  assert.deepEqual(g.state.rails,{});assert.equal(c.buildings.length,0);assert.equal(c.stock.money,stock.money+19.5);
});

test('all selected warehouses are removed before clipping salvage, with no loss of existing over-capacity stock',()=>{
  const {g,c,plan}=setup();
  applyPlan(g,user,plan([farm(4,4),{...farm(5,4),type:'warehouse'},{...farm(6,4),type:'warehouse'}]));
  for (const b of c.buildings)b.readyAt=null;
  c.stock.wood=598;c.stock.stone=650;
  const items=c.buildings.map(demolish);
  const request=removalRequest(g,c,items),r=request.expectedRemoval;
  assert.deepEqual(r,removalRequest(g,c,items.reverse()).expectedRemoval);
  assert.equal(r.capacity,600);assert.equal(r.effects.storage,1200);
  assert.equal(r.refund.wood,2);assert.equal(r.overflow.wood,20.5);
  assert.equal(r.overflow.stone,10.5);assert.equal(r.refund.stone,undefined);
  g.action(user,'plan',request);
  assert.equal(g.capacity(c),600);assert.equal(c.stock.wood,600);assert.equal(c.stock.stone,650);
});

test('expired, forged, mixed and duplicate removal requests leave the entire batch unchanged',()=>{
  const {g,c,plan}=setup();
  applyPlan(g,user,plan([farm(4,4),farm(5,4),rail(4,4)]));
  const items=[removeRail(4,4),...c.buildings.map(demolish)];
  assert.throws(()=>g.action(user,'plan',removalRequest(g,c,items)),/施工/);
  for (const b of c.buildings)b.readyAt=null;
  const request=removalRequest(g,c,items);
  const saved=structuredClone(g.state);
  for(const extra of [items[0],items[1],rail(4,5),removeRail(1,1),farm(4,5)]){
    assert.throws(()=>g.action(user,'plan',{...request,items:[...items,extra]}));
  }
  assert.throws(()=>g.action({id:'other'},'plan',request),/属于/);
  assert.throws(()=>g.action(user,'plan',{...request,expectedRemoval:undefined}),/影响/);
  assert.throws(()=>g.action(user,'plan',{...request,expectedRemoval:{...request.expectedRemoval,rails:100}}),/影响/);
  assert.deepEqual(g.state,saved);
  g.config.economy.demolishRefund=.6;
  assert.throws(()=>g.action(user,'plan',request),/影响/);
  c.buildings[1].level=2;
  assert.throws(()=>g.action(user,'plan',request),/变化/);
  assert.equal(c.buildings.length,2);assert.ok(g.state.rails['4,4']);
});

test('late credit failure during combined removal rolls back buildings, rails, balances and cash book',()=>{
  const {g,c,plan}=setup();
  applyPlan(g,user,plan([farm(4,4),farm(5,4),rail(4,4)]));
  for (const b of c.buildings)b.readyAt=null;
  const request=removalRequest(g,c,[removeRail(4,4),...c.buildings.map(demolish)]);
  const before=structuredClone(g.state),credit=g.credit.bind(g);
  g.credit=(city,key,...args)=>{if(key==='wood')throw new Error('late failure');return credit(city,key,...args);};
  assert.throws(()=>g.action(user,'plan',request),/late failure/);
  assert.deepEqual(g.state,before);
});

test('mixed construction and upgrades distinguish cold, fuel and ordinary storage',()=>{
  const {g,c}=setup();
  c.buildings.push({id:'cold',type:'coldStorage',x:4,y:4,level:2,overrides:{storage:100}});
  const quote=previewPlan(g.state,c,[upgrade(c.buildings[0]),{...farm(4,5),type:'fuelTank'},{...farm(6,5),type:'warehouse'}]);
  const rows=Object.fromEntries(quote.storage.map(row=>[row.type,row]));
  assert.deepEqual(rows.coldStorage.keys,['vegetables','meatProducts','meat']);
  assert.equal(rows.coldStorage.before,500);
  assert.equal(rows.coldStorage.after,600);
  assert.equal(rows.fuelTank.after,300);
  assert.equal(rows.warehouse.after,1200);
  assert.ok(!rows.warehouse.keys.some(k=>['fuel','food','oil','goods','vegetables','power','money'].includes(k)));
});

test('batch salvage reserves inbound space after removing all selected warehouses and honors upgrades',()=>{
  const {g,c}=setup();
  c.buildings=[{id:'a',type:'warehouse',x:4,y:4,level:1},{id:'b',type:'warehouse',x:4,y:5,level:1},
    {id:'retained',type:'warehouse',x:4,y:6,level:1,readyAt:g.now()+60000,upgrading:true,overrides:{storage:50}}];
  c.stock.wood=636;
  g.state.shipments.push({status:'transit',to:c.id,resource:'wood',amount:10,arriveAt:g.now()+5000});
  const items=c.buildings.slice(0,2).map(demolish);
  const request=removalRequest(g,c,items),r=request.expectedRemoval;
  assert.equal(r.capacity,650);
  assert.equal(r.refund.wood,4);
  assert.equal(r.overflow.wood,14);
  assert.deepEqual(r.storage[0].reserved,{wood:10});
  assert.deepEqual(r,removalRequest(g,c,items.slice().reverse()).expectedRemoval);
  g.action(user,'plan',request);
  assert.equal(c.stock.wood,640);
  assert.equal(g.room(c,'wood'),0);
});

test('cold storage demolition keeps existing stock, counts shared transit once and protects legacy deliveries',()=>{
  const {g,c}=setup();
  c.buildings=[{id:'cold',type:'coldStorage',x:4,y:4,level:1},{id:'oil',type:'oilTank',x:4,y:5,level:1}];
  Object.assign(c.stock,{oil:250,vegetables:280,meat:0,meatProducts:0});
  const arrival=g.now()+1000;
  g.state.shipments.push({status:'transit',to:c.id,resource:'meat',amount:8,legacyDelivery:true,arriveAt:arrival},
    {status:'transit',to:c.id,cargo:{meat:10,vegetables:10},arriveAt:arrival},
    {status:'transit',to:c.id,resource:'oil',amount:40,arriveAt:arrival});
  const request=removalRequest(g,c,c.buildings.map(demolish));
  const [cold,oil]=request.expectedRemoval.storage;
  assert.deepEqual(cold.reserved,{meat:18,vegetables:10});
  assert.deepEqual(cold.loss,{vegetables:8});
  assert.deepEqual(oil.excess,{oil:250});
  assert.deepEqual(oil.loss,{oil:40});
  g.action(user,'plan',request);
  assert.equal(c.stock.oil,250);
  assert.equal(c.stock.vegetables,280);
  assert.equal(g.room(c,'meat'),0);
});


test('storage removal survives normal consumption but requires review for increased inbound losses',()=>{
  const {g,c}=setup();
  c.buildings=[{id:'cold',type:'coldStorage',x:4,y:4,level:1}];
  Object.assign(c.stock,{vegetables:290,meat:0,meatProducts:0});
  g.state.shipments.push({status:'transit',to:c.id,resource:'meat',amount:25,arriveAt:g.now()+10000});
  const request=removalRequest(g,c,c.buildings.map(demolish));
  c.stock.vegetables=295;
  assert.throws(()=>g.action(user,'plan',request),/拆除影响/);
  assert.equal(c.buildings.length,1);
  c.stock.vegetables=285;
  const result=g.action(user,'plan',request);
  assert.equal(result.removal.storage[0].loss.meat,10);
  assert.equal(c.buildings.length,0);
});
