import assert from 'node:assert/strict';
import test from 'node:test';
import {makeTile,makeWorld,expandWorld} from '../server/world.js';
import {Game,createState} from '../server/game.js';
import {BIOMES} from '../shared/geography.js';
import {generateChunk,mix} from '../server/landscape.js';
import {editTile} from '../server/admin-tools.js';

const key=({x,y})=>`${x},${y}`;
const fresh=t=>t.terrain==='river'||t.terrain==='lake';
const water=t=>t.terrain==='ocean'||fresh(t);

test('generator v2 preserves known landscape samples after cache eviction',()=>{
  assert.equal(mix(42,-3,1),3759976154);
  const tile={x:-20,y:-34,terrain:'plateau',deposit:'iron',elevation:1389,temperature:-2,rainfall:74,biome:'snow',fertility:0};
  assert.deepEqual(makeTile(42,tile.x,tile.y),tile);
  const before=makeWorld(42);
  for(let i=0;i<67;i++)makeTile(42,32*i,32);
  assert.deepEqual(makeTile(42,tile.x,tile.y),tile);
  assert.deepEqual(makeWorld(42),before);
  for(const seed of [-1,NaN,2**32,1.25,'42',null])assert.throws(()=>makeWorld(seed),/种子/);
});

test('overlapping windows agree on every field even when their drainage halos differ',()=>{
  for(const seed of [0,42,77,0xffffffff]){
    const base=new Map(generateChunk(seed,0,0).map(t=>[key(t),t]));
    for(const [x,y] of [[15,17],[-12,-11],[4,-6],[-5,3]]){
      for(const tile of generateChunk(seed,x,y)){
        const reference=base.get(key(tile));
        if(reference)assert.deepEqual(tile,reference);
      }
    }
  }
});

test('host edits remove stale land biomes under water and restore them on dry land only on v2 maps',()=>{
  for(const version of [1,2]){
    const state=createState(42);state.world=makeWorld(42,undefined,version);
    const g=new Game(state),t=state.world.tiles.find(tile=>tile.deposit);
    const pos={x:t.x,y:t.y};
    editTile(g,{...pos,terrain:'ocean'});
    assert.equal(t.biome,undefined);assert.equal(t.fertility,undefined);
    if(version===2){assert.equal(t.deposit,null);assert.ok(t.elevation<=0);}
    editTile(g,{...pos,terrain:'hill',deposit:'coal'});
    assert.equal(t.deposit,'coal');
    if(version===2){assert.ok(BIOMES.includes(t.biome));assert.ok(t.elevation>740 && t.elevation<=1130);}
    else {assert.equal(t.biome,undefined);assert.equal(t.elevation,undefined);}
  }
});

test('new seeds use their full 32 bits, with a repeatable map and independent mutable copies',()=>{
  const a=makeWorld(42), b=makeWorld(1039),c=makeWorld(42);
  assert.equal(a.generatorVersion,2);
  assert.ok(a.tiles.filter((t,i)=>t.terrain!==b.tiles[i].terrain).length>400);
  assert.deepEqual(a,c);
  a.tiles[40].terrain='edited';
  assert.deepEqual(c,makeWorld(42));
  for(const seed of [0,0xffffffff,0x80000000])assert.equal(makeWorld(seed).seed,seed);
});

test('unversioned saves preserve the classic algorithm even after edition changes and expansion',()=>{
  const state=createState(42);
  state.world=makeWorld(42,undefined,1);
  delete state.world.generatorVersion;
  const g=new Game(JSON.parse(JSON.stringify(state)));
  assert.equal(g.state.world.generatorVersion,1);
  const old=g.tile(9,23);
  assert.deepEqual(old,{x:9,y:23,terrain:'lake',deposit:null});
  old.terrain='hill';old.deposit='gold';
  expandWorld(g.state.world,[{x:0,y:0},{x:39,y:31}]);
  assert.equal(g.tile(9,23),old);
  assert.deepEqual(g.tile(-1,-1),{x:-1,y:-1,terrain:'hill',deposit:null});
  assert.deepEqual(g.tile(41,33),{x:41,y:33,terrain:'plateau',deposit:null});
  assert.deepEqual(makeTile(54,-16,-10,1),{x:-16,y:-10,terrain:'plain',deposit:'gold'});
  assert.throws(()=>new Game({...state,world:{...state.world,generatorVersion:20}}),/地图/);
});

test('chunks agree on crops, negative coordinates, and different expansion orders without overwriting discoveries',()=>{
  const a=makeWorld(77),b=makeWorld(77),large=makeWorld(77,{width:80,height:80});
  const left={x:0,y:0},right={x:39,y:31};
  const after=a.tiles[100];after.deposit='gold';
  expandWorld(a,[left]);expandWorld(a,[right]);expandWorld(b,[right]);expandWorld(b,[left]);
  assert.equal(a.tiles.find(t=>key(t)===key(after)),after);
  for(const [i,t] of b.tiles.entries()){
    if(key(t)!==key(after))assert.deepEqual(t,a.tiles[i]);
    if(t.x>=0 && t.y>=0)assert.deepEqual(t,large.tiles[t.y*80+t.x]);
    if(i%37===0)assert.deepEqual(t,makeTile(77,t.x,t.y));
  }
  assert.deepEqual(a.tiles.find(t=>key(t)===key(after)),after);
});

test('watersheds keep flowing across chunk boundaries, lakes and oceans contain no mines',()=>{
  const {tiles,width,height}=makeWorld(42,{width:128,height:96});
  let crossings=0,joins=0;
  const kinds=new Set();
  for(const t of tiles){
    assert.ok(Number.isInteger(t.elevation)&&Number.isInteger(t.rainfall)&&Number.isInteger(t.temperature));
    if(water(t)){
      assert.equal(t.biome,undefined);assert.equal(t.deposit,null);
      if(t.terrain==='river'&&t.x>0&&t.y>0&&t.x<width-1&&t.y<height-1){
        const i=t.y*width+t.x,near=[tiles[i-1],tiles[i+1],tiles[i-width],tiles[i+width]].filter(water);
        assert.ok(near.some(n=>n.elevation<=t.elevation),`no outlet at ${key(t)}`);
        if(near.length>=3)joins++;
        if(near.some(n=>(n.x>>5)!==(t.x>>5)||(n.y>>5)!==(t.y>>5)))crossings++;
      }
    }else{
      assert.ok(BIOMES.includes(t.biome));kinds.add(t.biome);
      assert.ok(t.elevation>0 && t.fertility>=0 && t.fertility<=100);
    }
  }
  assert.equal(kinds.size,5);assert.ok(crossings>2 && joins>2);
});
