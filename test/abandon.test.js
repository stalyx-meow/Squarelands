import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { blockers, closurePreview } from '../shared/abandon.js';

const owner={id:'owner',username:'Owner',role:'player'}, stranger={id:'stranger',username:'Guest',role:'player'};
function setup() {
  const g=new Game(createState(23));
  for(const tile of g.state.world.tiles)tile.terrain='plain';
  g.tick();
  const a=g.city(owner,g.found(owner,{x:6,y:6,name:'青川'}));
  a.readyAt=null;
  const b=g.city(owner,g.found(owner,{x:12,y:6,name:'云港',sourceCityId:a.id}));
  b.readyAt=null;delete b.foundingSource;a.transportWorkers=0;
  for(const c of [a,b]) c.autoSupply=false;
  return {g,a,b};
}
function request(g,c,dest,mode=dest?'transfer':'relocate') {
  const s=g.view(owner);
  const target=dest && s.cities.find(v=>v.id===dest.id);
  const preview=closurePreview(s,c,target,mode==='relocate');
  return {cityId:c.id,mode,to:dest?.id,signature:preview.signature,confirm:c.name,lossLimit:preview.lost,acceptLoss:true};
}
function mustReject(g,p,actor=owner) {
  const before=structuredClone(g.state);
  assert.throws(()=>g.action(actor,'abandonCity',p));
  assert.deepEqual(g.state,before);
}
test('abandoning a city checks ownership, name, target, choice, pending construction and stale confirmation',()=>{
  const {g,a,b}=setup();
  const p=request(g,b,a);
  mustReject(g,p,stranger);
  for(const change of [{confirm:'wrong'},{confirm:''},{mode:'relocate'},{mode:'discard',acceptLoss:false},{to:b.id},{to:'missing'}])mustReject(g,{...p,...change});
  const foreign=g.found(stranger,{x:18,y:6,name:'Guest'});
  mustReject(g,{...p,to:foreign});
  g.state.rails['12,6']={owner:owner.id};mustReject(g,p);
  b.upgradeAt=Date.now()+10000;b.salePrice=123;
  g.state.offers.push({cityId:b.id,status:'open'});
  g.state.contracts.push({buyer:b.id,status:'active'});
  g.state.shipments.push({payer:b.id,status:'transit'});
  g.state.pendingActions.push({cityId:a.id,params:{to:b.id},user:owner});
  a.foundingSource=b.id;a.readyAt=Date.now()+5000;
  assert.deepEqual(blockers(g.state,b),['building','founding','selling','offers','contracts','transit','pending']);
  mustReject(g,request(g,b,a));
});
test('abandonment releases only owned plots, removes all related routes and transfers balances exactly once',()=>{
  const {g,a,b}=setup();
  g.state.rails['12,6']={owner:owner.id};g.state.rails['6,6']={owner:owner.id};
  g.state.shipments.push({status:'arrived',from:b.id,to:a.id,owner:owner.id});
  b.buildings.push({id:'farm',type:'farm',level:1,x:11,y:6});
  a.transferRules.push({id:'r',to:b.id});b.transferRules.push({id:'other',to:a.id});
  const p=request(g,b,a), old=structuredClone(a.stock);
  const result=g.action(owner,'abandonCity',p);
  assert.equal(result.last,false);assert.deepEqual(result.lost,{});
  assert.equal(g.state.cities.length,1);assert.equal(a.transferRules.length,0);
  assert.equal(g.state.shipments[0].fromName,b.name);
  assert.equal(g.state.claims['12,6'],undefined);assert.equal(g.state.rails['12,6'],undefined);
  assert.ok(g.state.rails['6,6']);assert.equal(g.state.claims['6,6'],a.id);
  for(const [k,value] of Object.entries(old))assert.equal(a.stock[k],value+b.stock[k]);
  assert.equal(g.state.cityBooks[`city:${b.id}`],undefined);
  mustReject(g,p);
  const replacement=g.city(owner,g.found(owner,{x:12,y:6,name:'新港',sourceCityId:a.id}));
  for (const [k,n] of Object.entries(replacement.stock))assert.ok(n<=(g.config.rules.foundingCost[k]||0));
});
test('receiving capacity accounts for in-transit stock and rejects newly increased loss',()=>{
  const {g,a,b}=setup();a.stock.wood=g.capacity(a)-10;
  g.state.shipments.push({status:'transit',from:'external',to:a.id,cargo:{wood:4,stone:5}});
  const p=request(g,b,a);assert.equal(p.lossLimit.wood,b.stock.wood-6);
  mustReject(g,{...p,acceptLoss:false});
  a.stock.wood++;mustReject(g,p);
  const result=g.action(owner,'abandonCity',request(g,b,a));
  assert.equal(result.saved.wood,5);assert.equal(result.lost.wood,b.stock.wood-5);assert.equal(a.stock.wood,g.capacity(a)-4);
});
test('last-city resettlement requires no new starter stock, remains private and survives restart',()=>{
  const {g,a,b}=setup();
  g.action(owner,'abandonCity',request(g,b,null,'discard'));
  a.stock.money=17.5;a.stock.wood=2;a.stock.stone=0;
  mustReject(g,request(g,a,null,'discard'));
  const p=request(g,a);g.action(owner,'abandonCity',p);
  assert.equal(g.state.cities.length,0);assert.equal(g.view(stranger).resettlement,undefined);
  const saved=new Game(JSON.parse(JSON.stringify(g.state)));
  assert.deepEqual(saved.view(owner).resettlement.stock,a.stock);
  assert.throws(()=>saved.action(owner,'found',{x:-9999,y:0,name:'Lost'}));
  for (let i=0;i<2;i++) {
    const city=saved.city(owner,saved.action(owner,'found',{x:9,y:7,name:'New'}));
    assert.deepEqual(city.stock,a.stock);assert.equal(city.level,1);
    assert.equal(saved.view(owner).resettlement.stock,undefined);
    city.readyAt=null;saved.action(owner,'abandonCity',request(saved,city));
  }
});
