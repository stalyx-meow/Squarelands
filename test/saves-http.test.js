import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { VERSION } from '../shared/release.js';

const password='temporary-world-test';
const exportPath=id=>`/api/saves/export?id=${encodeURIComponent(id)}`;
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'squarelands-saves-'));
  let child,closed,url;
  async function stop(){
    if(child?.connected)child.send({type:'shutdown'});
    await closed;
  }
  async function start(){
    child=fork(new URL('../server/index.js',import.meta.url),[],{cwd:dir,env:{...process.env,
      DATA_DIR:dir,HOST:'127.0.0.1',TCP_HOST:'127.0.0.1',PORT:'0',TCP_PORT:'0',ROOT_PASSWORD:password,COOKIE_SECURE:'0'}});
    closed=once(child,'exit');
    const ready=new Promise(resolve=>child.on('message',m=>{if(m.type==='ready')resolve(m.url);}));
    url=await Promise.race([ready,closed.then(()=>{throw new Error('Save test server did not start');})]);
  }
  t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true});});
  await start();
  async function request(path,data,cookie,expected=200,headers={}){
    const response=await fetch(url+path,{method:data===undefined?'GET':'POST',
      headers:{'Content-Type':'application/json',...(cookie?{cookie}:{}),...headers},
      body:typeof data==='string'?data:JSON.stringify(data)});
    const text=await response.text();
    assert.equal(response.status,expected,`${path} ${response.status}: ${text.slice(0,160)}`);
    return {body:JSON.parse(text),cookie:response.headers.get('set-cookie')?.split(';')[0],headers:response.headers};
  }
  const root=await request('/api/login',{username:'root',password});
  const player=await request('/api/register',{username:'山城',password});
  const api=async(path,data,expected)=>(await request(path,data,root.cookie,expected)).body;
  const saves=(data,expected)=>api('/api/saves',data,expected);
  const state=async()=>(await request('/api/state',undefined,player.cookie)).body;
  async function settle(){
    const {world}=await state();
    const {x,y}=world.tiles.find(t=>['plain','hill','plateau'].includes(t.terrain));
    const {body}=await request('/api/action',{action:'found',name:'海风',x,y},player.cookie);
    await api('/api/admin',{op:'timeScale',value:2});
    await api('/api/admin',{op:'pause',value:true});
    return body.result;
  }
  return {dir,request,api,root,player,saves,state,settle,stop,start,restart:async()=>{await stop();await start();}};
}

test('only root can list, create, import or download world saves',async t=>{
  const {request,player,saves}=await fixture(t);
  const op={op:'save',name:'首份备份',note:'开局'};
  await saves(op);
  const {slots}=await saves();
  const routes=[['/api/saves'],['/api/saves',op],['/api/saves/import',{}],[exportPath(slots[0].id)],['/api/saves/preview?seed=0']];
  for(const [path,data] of routes){
    await request(path,data,undefined,401);
    await request(path,data,player.cookie,403);
  }
  assert.deepEqual((await saves()).slots,slots);
});

test('map previews validate uint32 seeds and exactly match the world created from seed zero',async t=>{
  const {request,root,saves,state}=await fixture(t);
  const preview=(await request('/api/saves/preview?seed=0',undefined,root.cookie)).body;
  assert.equal(preview.seed,0);
  assert.equal(preview.generatorVersion,2);
  assert.equal(preview.tiles.length,preview.width*preview.height);
  assert.ok(preview.tiles.some(tile=>tile.biome));
  assert.equal((await request('/api/saves/preview?seed=4294967295',undefined,root.cookie)).body.seed,0xffffffff);
  for(const seed of ['', '-1','1.5','4294967296','not-a-seed']){
    await request(`/api/saves/preview?seed=${encodeURIComponent(seed)}`,undefined,root.cookie,400);
  }
  await saves({op:'new',name:'尺寸已变更',seed:0,width:preview.width+1,height:preview.height,confirm:'NEW'},400);
  assert.equal((await saves()).slots.length,0);
  await saves({op:'new',name:'零号山河',seed:0,width:preview.width,height:preview.height,confirm:'NEW'});
  const created=(await state()).world;
  assert.equal(created.seed,0);
  assert.equal(created.generatorVersion,2);
  assert.equal(created.width,preview.width);
  assert.equal(created.height,preview.height);
  const visibleTiles=tiles=>JSON.parse(JSON.stringify(tiles.map(({x,y,terrain,deposit,biome})=>({x,y,terrain,deposit,biome}))));
  assert.deepEqual(visibleTiles(created.tiles),preview.tiles);
});

test('old browser actions are rejected after loading another copy of the same world',async t=>{
  const {request,root,saves,state,settle}=await fixture(t);
  const cityId=await settle();
  const before=await state();
  const {result:slot}=await saves({op:'save',name:'同图'});
  await saves({op:'load',id:slot.id,confirm:slot.name});
  const after=await state();
  assert.notEqual(after.worldEpoch,before.worldEpoch);
  const grant={op:'grant',cityId,resource:'money',amount:10};
  await request('/api/admin',grant,root.cookie,409,{'X-Squarelands-World':before.worldEpoch});
  assert.equal((await state()).cities[0].stock.money,before.cities[0].stock.money);
  await request('/api/admin',grant,root.cookie,200,{'X-Squarelands-World':after.worldEpoch});
  assert.equal((await state()).cities[0].stock.money,before.cities[0].stock.money+10);
});

test('loading and starting a world protect current progress and retain accounts across restarts',async t=>{
  const {request,player,saves,api,state,settle,restart}=await fixture(t);
  const cityId=await settle();
  const original=await state();
  const options={enabled:true,intervalMinutes:15,keep:3};
  await saves({op:'settings',...options});
  const name='初春',note='桥梁施工前';
  await saves({op:'save',name,note});
  const {current,slots}=await saves();
  assert.equal(slots.length,1);
  const [slot]=slots;
  assert.equal(slot.name,name);
  assert.equal(slot.note,note);
  assert.equal(slot.kind,'manual');
  assert.ok(slot.createdAt>0 && slot.worldName);
  for(const row of [current,slot]){
    assert.equal(row.cities,1);
    assert.equal(row.seed,original.world.seed);
    assert.equal(row.population,Math.floor(original.cities[0].population));
    assert.ok(row.players>=1);
    assert.equal(row.worldTime,original.serverTime);
    assert.equal(row.paused,true);
    assert.equal(row.scale,2);
  }
  const newcomer=await request('/api/register',{username:'星河',password});
  await api('/api/admin',{op:'grant',cityId,resource:'money',amount:500});
  const changed=await state();
  assert.equal(changed.cities[0].stock.money,original.cities[0].stock.money+500);
  await saves({op:'load',id:slot.id,confirm:'错误名称'},400);
  await saves({op:'new',name:'新世界'},400);
  assert.deepEqual((await saves()).slots,slots);
  assert.deepEqual((await state()).cities[0].stock,changed.cities[0].stock);
  await saves({op:'load',id:slot.id,confirm:name});
  const restored=await state();
  assert.equal(restored.serverTime,original.serverTime);
  assert.equal(restored.resumeTimeScale,2);
  assert.equal(restored.paused,true);
  assert.deepEqual(restored.cities[0].stock,original.cities[0].stock);
  assert.equal(restored.cities[0].owner,player.body.user.id);
  const backup=(await saves()).slots.find(s=>s.kind==='safety');
  assert.equal((await api(exportPath(backup.id))).state.cities[0].stock.money,changed.cities[0].stock.money);
  await saves({op:'new',name:'群岛',confirm:'NEW'});
  assert.equal((await state()).cities.length,0);
  await restart();
  const catalog=await saves();
  assert.equal(catalog.current.worldName,'群岛');
  assert.equal(catalog.current.cities,0);
  assert.equal(catalog.slots.filter(s=>s.kind==='safety').length,2);
  assert.ok(catalog.slots.some(s=>s.id===slot.id));
  for(const [key,value] of Object.entries(options))assert.equal(catalog.settings[key],value);
  assert.equal((await request('/api/state',undefined,newcomer.cookie)).body.user.id,newcomer.body.user.id);
  await saves({op:'load',id:backup.id,confirm:backup.name});
  await restart();
  assert.deepEqual((await state()).cities[0].stock,changed.cities[0].stock);
  assert.equal((await saves()).current.worldName,slot.worldName);
});

test('a portable world round-trips as a separate slot, excludes login data and requires delete confirmation',async t=>{
  const {request,root,player,api,saves,settle,state}=await fixture(t);
  const cityId=await settle();
  await saves({op:'save',name:'旧都',note:'保留此城'});
  const [source]=(await saves()).slots;
  const {body:file,headers}=await request(exportPath(source.id),undefined,root.cookie);
  assert.match(headers.get('content-disposition'),/attachment/i);
  assert.equal(file.format,'squarelands-world');
  assert.equal(file.version,1);
  assert.equal(file.gameVersion,VERSION);
  assert.equal(file.state.cities[0].id,cityId);
  const raw=JSON.stringify(file);
  assert.ok(Buffer.byteLength(raw)>32768,'world uploads exceed the normal JSON action limit');
  assert.doesNotMatch(raw,/"(?:password|hash|salt|sessions|token)":/);
  for(const secret of [password,root.cookie.slice(8),player.cookie.slice(8)])assert.ok(!raw.includes(secret));
  await api('/api/admin',{op:'grant',cityId,resource:'money',amount:77});
  await api('/api/saves/import',file);
  assert.equal((await state()).cities[0].stock.money,file.state.cities[0].stock.money+77);
  const {slots}=await saves();
  assert.equal(slots.length,2);
  const imported=slots.find(s=>s.kind==='import');
  assert.notEqual(imported.id,source.id);
  assert.equal(imported.cities,1);
  await saves({op:'load',id:imported.id,confirm:imported.name});
  assert.deepEqual((await state()).cities[0].stock,file.state.cities[0].stock);
  await saves({op:'delete',id:imported.id},400);
  await saves({op:'delete',id:imported.id,confirm:'错误名称'},400);
  assert.ok((await saves()).slots.some(s=>s.id===imported.id));
  await saves({op:'delete',id:imported.id,confirm:imported.name});
  const after=(await saves()).slots;
  assert.ok(!after.some(s=>s.id===imported.id));
  assert.ok(after.some(s=>s.id===source.id));
  assert.equal((await state()).cities[0].id,cityId);
});

test('invalid files and settings leave the live state, preferences and catalog intact',async t=>{
  const {api,saves,settle,state}=await fixture(t);
  await settle();
  await saves({op:'save',name:'第一季',note:''});
  const before=await saves();
  const file=await api(exportPath(before.slots[0].id));
  const invalid=structuredClone(file);
  invalid.state.cities[0].stock.money=-1;
  for(const data of ['{',{},invalid,{...file,version:99},{...file,format:'other'},
    {...file,gameVersion:'999.0.0'},{...file,state:{...file.state,schemaVersion:999}},{...file,state:{}}]){
    await api('/api/saves/import',data,400);
  }
  for(const patch of [{keep:0},{keep:101},{intervalMinutes:0},{intervalMinutes:1441},{enabled:'false'}]){
    await saves({op:'settings',enabled:true,intervalMinutes:15,keep:10,...patch},400);
  }
  await saves({op:'save',name:'  '},400);
  assert.deepEqual((await saves()).settings,before.settings);
  assert.deepEqual((await saves()).slots,before.slots);
  assert.deepEqual((await state()).cities[0].stock,file.state.cities[0].stock);
});

test('failed persistence rolls back the world switch and its automatic safety save together',async t=>{
  const {dir,saves,settle,state}=await fixture(t);
  await settle();
  const before=await saves();
  const city=(await state()).cities[0];
  const db=new DatabaseSync(join(dir,'game.sqlite'));
  try {
    db.exec("CREATE TRIGGER reject_change BEFORE UPDATE ON saves BEGIN SELECT RAISE(FAIL,'injected'); END");
    await saves({op:'new',name:'沙海',confirm:'NEW'},500);
  } finally {
    db.exec('DROP TRIGGER IF EXISTS reject_change');
    db.close();
  }
  const after=await saves();
  assert.equal(after.current.worldName,before.current.worldName);
  assert.deepEqual(after.slots,before.slots);
  assert.equal((await state()).cities[0].id,city.id);
});

test('startup makes one v3.1 generator migration backup for an unversioned paused sqlite world',async t=>{
  const fixtureData=await fixture(t);
  const {dir,settle,state,stop,start}=fixtureData;
  await settle();
  const before=await state();
  assert.equal(before.paused,true);
  await stop();
  const path=join(dir,'game.sqlite');
  const db=new DatabaseSync(path);
  let legacy;
  try {
    legacy=JSON.parse(db.prepare('SELECT state FROM saves WHERE id=1').get().state);
    delete legacy.world.generatorVersion;
    legacy.world.tiles=legacy.world.tiles.map(({x,y,terrain,deposit})=>({x,y,terrain,deposit}));
    db.prepare('UPDATE saves SET state=? WHERE id=1').run(JSON.stringify(legacy));
  } finally { db.close(); }
  await start();
  const first=(await readdir(dir)).filter(name=>/^backup-before-v310-\d+\.sqlite$/.test(name));
  assert.equal(first.length,1);
  const backup=new DatabaseSync(join(dir,first[0]),{readOnly:true});
  try {
    const archived=JSON.parse(backup.prepare('SELECT state FROM saves WHERE id=1').get().state);
    assert.equal(archived.world.generatorVersion,undefined);
    assert.equal(archived.world.seed,legacy.world.seed);
    assert.equal(archived.paused,true);
  } finally { backup.close(); }
  const upgraded=await state();
  assert.equal(upgraded.world.generatorVersion,1);
  assert.equal(upgraded.world.seed,legacy.world.seed);
  assert.deepEqual(upgraded.world.tiles,legacy.world.tiles);
  assert.equal(upgraded.paused,true);
  await fixtureData.restart();
  const second=(await readdir(dir)).filter(name=>/^backup-before-v310-\d+\.sqlite$/.test(name));
  assert.deepEqual(second,first);
});
