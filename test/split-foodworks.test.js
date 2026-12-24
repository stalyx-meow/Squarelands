import test from 'node:test';
import assert from 'node:assert/strict';
import { Game,createState } from '../server/game.js';

const owner={id:'owner',username:'林',role:'player'};
function setup(){
  const game=new Game(createState(230));
  for(const tile of game.state.world.tiles)tile.terrain='plain';
  const city=game.city(owner,game.found(owner,{x:7,y:7,name:'江城'}));
  city.readyAt=null;
  const plant={id:'legacy',type:'foodworks',x:6,y:6,level:3,readyAt:null,overrides:{},
    emission:3,poweredAt:game.now(),poweredLevel:3,poweredDemand:6};
  city.buildings.push(plant,{id:'field',type:'farm',x:6,y:7,level:2});
  const params={cityId:city.id,buildingId:plant.id,expectedLevel:plant.level,x:8,y:6};
  const split=(changes={},user=owner)=>game.action(user,'splitFoodworks',{...params,...changes});
  const reject=(reason,changes,user)=>{
    const before=structuredClone(game.state);
    assert.throws(()=>split(changes,user),reason);
    assert.deepEqual(game.state,before);
  };
  return {game,city,plant,params,split,reject};
}

test('splitting a legacy plant preserves both levels, the original ID and all rails without spending or granting stock',()=>{
  const {game,city,plant,params,split,reject}=setup();
  for(const key of Object.keys(city.stock))city.stock[key]=0;
  game.state.rails={'6,6':{owner:owner.id,level:2},'8,6':{owner:owner.id,level:3}};
  const rails=structuredClone(game.state.rails),stock={...city.stock},farm={...city.buildings[1]};
  const workers=game.operatingDemand(city);
  split();
  const mill=city.buildings.find(b=>b.type==='stapleMill');
  const meat=city.buildings.find(b=>b.type==='meatPlant');
  assert.equal(city.buildings.length,3);
  assert.equal(mill.id,params.buildingId);
  assert.ok(meat.id && ![plant.id,farm.id].includes(meat.id));
  for(const [b,x,y] of [[mill,6,6],[meat,8,6]]){
    assert.deepEqual([b.x,b.y,b.level],[x,y,3]);
    assert.ok(!b.readyAt && !b.upgrading);
    for(const key of ['poweredAt','poweredLevel','poweredDemand','emission','overrides'])assert.equal(b[key],undefined);
  }
  assert.deepEqual(city.buildings.find(b=>b.id===farm.id),farm);
  assert.deepEqual(game.state.rails,rails);
  assert.deepEqual(city.stock,stock);
  assert.equal(game.operatingDemand(city),workers);
  assert.equal(game.constructionBusy(city),0);
  assert.match(game.state.events[0].message,/拆分/);
  reject(/已变化/,{x:8,y:8});
  reject(/已变化/,{buildingId:meat.id,x:8,y:8});
});

test('splitting requires an owned, completed legacy plant at the reviewed level with no financing or custom recipe',()=>{
  const {game,city,plant,reject}=setup();
  reject(/属于/,{}, {id:'guest'});
  reject(/已变化/,{buildingId:'unknown'});
  reject(/已变化/,{buildingId:'field',expectedLevel:2});
  reject(/已变化/,{expectedLevel:undefined});
  reject(/已变化/,{expectedLevel:2});
  city.readyAt=game.now()+1000;reject(/建设/);city.readyAt=null;
  plant.readyAt=game.now()+1000;reject(/施工/);plant.readyAt=null;
  plant.upgrading=true;reject(/施工/);delete plant.upgrading;
  plant.overrides={output:{goods:23}};reject(/参数/);
  plant.overrides={power:0};reject(/参数/);
  plant.overrides={};
  const funding={cityId:city.id,buildingId:plant.id};
  game.state.finance.loans.push({...funding,remaining:1});reject(/融资/);
  game.state.finance.loans.pop();
  game.state.finance.investments.push({...funding,status:'active'});reject(/融资/);
});

test('splitting rejects an invalid site, city center, occupied tile, foreign land and water without changing either site',()=>{
  const {game,reject}=setup();
  reject(/空地/,{x:'8'});
  reject(/已有建筑/,{x:7,y:7});
  reject(/已有建筑/,{x:6,y:6});
  reject(/已有建筑/,{x:6,y:7});
  reject(/空地/,{x:9,y:6});
  game.state.claims['9,6']='foreign';reject(/空地/,{x:9,y:6});
  for(const terrain of ['ocean','river','lake']){
    game.tile(8,6).terrain=terrain;
    reject(/水面/);
  }
});
