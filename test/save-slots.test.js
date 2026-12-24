import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Game,createState} from '../server/game.js';
import {SaveSlots} from '../server/save-slots.js';

function setup(t,rootId='a'.repeat(32)) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,role TEXT,banned INTEGER DEFAULT 0)');
  db.prepare('INSERT INTO users(id,username,role) VALUES (?,?,?)').run(rootId,'root','root');
  const g=new Game(createState(17));g.refreshShop();
  const slots=new SaveSlots(db,g);
  return {db,g,slots,root:{id:rootId,username:'root',role:'root'}};
}

test('scheduled saves follow real minutes, respect pause and trim only automatic copies',t=>{
  const {slots,g,db}=setup(t),start=Date.now();
  const settings={op:'settings',enabled:true,intervalMinutes:1,keep:2};
  slots.perform(settings,start);
  slots.perform({op:'save',name:'开局'},start);
  slots.perform({op:'new',name:'新城',confirm:'NEW'},start);
  g.state.clock.scale=4;
  slots.automatic(start+59999);
  assert.equal(slots.list().slots.length,2);
  slots.automatic(start+60000);
  g.state.paused=true;
  slots.automatic(start+120000);
  assert.equal(slots.list().slots.length,3);
  g.state.paused=false;
  const reopened=new SaveSlots(db,g);
  reopened.automatic(start+120000);
  reopened.automatic(start+180000);
  assert.deepEqual(reopened.list().slots.map(s=>s.kind),['auto','auto','safety','manual']);
  assert.equal(reopened.list().slots[1].createdAt,start+120000);
  reopened.perform({...settings,enabled:false,keep:1},start+190000);
  reopened.automatic(start+280000);
  assert.deepEqual(reopened.list().slots.map(s=>s.kind),['auto','safety','manual']);
});

test('same-seed loads refresh the terrain cache and respect current account names and bans',t=>{
  const {db,g,slots}=setup(t);
  const u={id:'b'.repeat(32),username:'小镇',role:'player'};
  db.prepare('INSERT INTO users(id,username,role) VALUES (?,?,?)').run(u.id,u.username,u.role);
  const tile=g.state.world.tiles.find(t=>t.terrain==='plain');
  const id=g.found(u,tile);
  g.state.bots={enabled:false,factions:{},stewards:{[id]:{owner:u.id}}};
  g.state.pendingActions.push({user:u,cityId:id,action:'build',params:{cityId:id}});
  slots.perform({op:'save',name:'一'});
  const [slot]=slots.list().slots;
  db.prepare('UPDATE users SET username=?,banned=1 WHERE id=?').run('新名',u.id);
  const token=`${g.state.world.seed}:${g.state.world.revision}`;
  slots.perform({op:'load',id:slot.id,confirm:slot.name});
  assert.ok(g.view(u,token).world.tiles);
  assert.equal(g.city(u,id).ownerName,'新名');
  assert.deepEqual(g.state.pendingActions,[]);
  assert.deepEqual(g.state.bots.stewards,{});
});

test('portable solo saves map the original root to the current host without creating accounts',t=>{
  const {g,slots,root}=setup(t);
  const id=g.found(root,g.state.world.tiles.find(t=>t.terrain==='plain'));
  g.state.profiles[root.id]={color:'#123456'};
  slots.perform({op:'save',name:'家园'});
  const file=slots.export(slots.list().slots[0].id);
  const other=setup(t,'c'.repeat(32));
  other.slots.import(file);
  const [slot]=other.slots.list().slots;
  other.slots.perform({op:'load',id:slot.id,confirm:slot.name});
  assert.equal(other.g.city(other.root,id).owner,other.root.id);
  assert.equal(other.g.state.profiles[other.root.id].color,'#123456');
  assert.equal(other.db.prepare('SELECT COUNT(*) AS n FROM users').get().n,1);
});

test('import rejects a missing city owner even when the destination has a player with the same name',t=>{
  const {g,slots,db}=setup(t);
  const user={id:'b'.repeat(32),username:'东海',role:'player'};
  db.prepare('INSERT INTO users(id,username,role) VALUES (?,?,?)').run(user.id,user.username,user.role);
  g.found(user,g.state.world.tiles.find(t=>t.terrain==='plain'));
  const saved=slots.perform({op:'save',name:'海港'});
  const other=setup(t,'c'.repeat(32));
  other.db.prepare('INSERT INTO users(id,username,role) VALUES (?,?,?)').run('d'.repeat(32),user.username,user.role);
  assert.throws(()=>other.slots.import(slots.export(saved.id)),/城主账号/);
  assert.equal(other.slots.list().slots.length,0);
  assert.equal(other.g.state.cities.length,0);
});

test('world exports preserve unlimited and capped AI cities and reject malformed faction data before import',t=>{
  const {g,slots,root}=setup(t);
  g.action(root,'botSettings',{enabled:true,stewardship:false});
  const add=(name,maxCities)=>g.action(root,'botAdd',{name,profile:'peaceful',difficulty:3,trade:true,expand:true,maxCities});
  const bot=add('南江',null),capped=add('青松',5);
  g.tick(g.state.lastTick+12000);
  assert.ok(g.state.cities.some(c=>c.owner===bot));
  const saved=slots.perform({op:'save',name:'海外诸城'});
  const other=setup(t,'c'.repeat(32));
  const loaded=other.slots.import(slots.export(saved.id));
  other.slots.perform({op:'load',id:loaded.id,confirm:loaded.name});
  assert.equal(other.g.cityLimit(bot),Infinity);
  assert.equal(other.g.cityLimit(capped),5);
  assert.ok(other.g.state.cities.some(c=>c.owner===bot));
  for(const changes of [{maxCities:-1},{maxCities:1.5},{difficulty:0},{id:capped},{profile:'unknown'},{history:null}]){
    const file=slots.export(saved.id);
    Object.assign(file.state.bots.factions[bot],changes);
    assert.throws(()=>other.slots.import(file),/人机/);
  }
  assert.equal(other.slots.list().slots.length,2);
});

test('imports reject unknown generator versions and malformed biome data',t=>{
  const {slots}=setup(t);
  const saved=slots.perform({op:'save',name:'生态地图'});
  const destination=setup(t,'c'.repeat(32));
  const invalidGenerator=slots.export(saved.id);
  invalidGenerator.state.world.generatorVersion=99;
  assert.throws(()=>destination.slots.import(invalidGenerator),/地图生成版本|generator/);
  const invalidBiome=slots.export(saved.id);
  const tile=invalidBiome.state.world.tiles.find(tile=>tile.biome);
  assert.ok(tile,'generated world should contain a biome-bearing tile');
  tile.biome='volcanic';
  assert.throws(()=>destination.slots.import(invalidBiome),/地图生态数据|biome/);
  delete tile.biome;
  assert.throws(()=>destination.slots.import(invalidBiome),/地图生态数据|biome/);
  const flooded=slots.export(saved.id);
  flooded.state.world.tiles.find(tile=>tile.biome).terrain='river';
  assert.throws(()=>destination.slots.import(flooded),/地图生态数据|biome/);
  assert.equal(destination.slots.list().slots.length,0);
});

test('an unversioned legacy map imports and loads as the classic generator',t=>{
  const {slots}=setup(t);
  const saved=slots.perform({op:'save',name:'旧版大陆'});
  const file=slots.export(saved.id);
  delete file.state.world.generatorVersion;
  for(const tile of file.state.world.tiles){
    delete tile.biome;
    delete tile.elevation;
    delete tile.temperature;
    delete tile.rainfall;
    delete tile.fertility;
  }
  const destination=setup(t,'c'.repeat(32));
  const imported=destination.slots.import(file);
  assert.equal(imported.generatorVersion,1);
  destination.slots.perform({op:'load',id:imported.id,confirm:imported.name});
  assert.equal(destination.g.state.world.generatorVersion,1);
  assert.equal(destination.g.state.world.seed,file.state.world.seed);
  assert.ok(destination.g.state.world.tiles.every(tile=>tile.biome===undefined));
});
