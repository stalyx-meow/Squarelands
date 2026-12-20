import assert from 'node:assert/strict';
import test from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_CIVIC, EVENT_SECONDS, QUARTER_SECONDS } from '../shared/living.js';
import { VERSION } from '../shared/release.js';

// The release rehearsal can point at a 2.4 checkout. CI only needs this tree.
const current=new URL('../server/',import.meta.url);
const legacy=process.env.SQUARELANDS_LEGACY_24_ROOT;
const prior=legacy?pathToFileURL(join(legacy,'server')+'/'):current;
const password='temporary-upgrade30';

async function load(dir,source){
  const child=fork(new URL('index.js',source),[],{cwd:dir,env:{...process.env,
    DATA_DIR:dir,HOST:'127.0.0.1',TCP_HOST:'127.0.0.1',PORT:'0',TCP_PORT:'0',ROOT_PASSWORD:password,COOKIE_SECURE:'0'}});
  const closed=once(child,'exit');
  try {
    const ready=new Promise(resolve=>child.on('message',m=>{if(m.type==='ready')resolve(m.url);}));
    const base=await Promise.race([ready,closed.then(()=>{throw new Error('Upgrade fixture failed to start');})]);
    const login=await fetch(base+'/api/login',{method:'POST',body:JSON.stringify({username:'root',password})});
    assert.equal(login.status,200);
    const cookie=login.headers.get('set-cookie').split(';')[0];
    const response=await fetch(base+'/api/state',{headers:{cookie}});
    assert.equal(response.status,200);
    return await response.json();
  } finally {
    if(child.connected)child.send({type:'shutdown'});
    await closed;
  }
}

function saved(path,edit){
  const db=new DatabaseSync(path,{readOnly:!edit});
  try {
    const state=JSON.parse(db.prepare('SELECT state FROM saves WHERE id=1').get().state);
    if(!edit)return state;
    edit(state);
    const json=JSON.stringify(state);
    db.prepare('UPDATE saves SET state=? WHERE id=1').run(json);
    return JSON.parse(json);
  } finally {db.close();}
}

test('2.4 cooperative worlds keep corps, cargo and assets after a single 3.0 backup and restart',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'squarelands-upgrade30-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'game.sqlite');
  const {user,version}=await load(dir,prior);
  if(legacy)assert.equal(version,'2.4.0');
  const {Game}=await import(new URL('game.js',prior));
  const before=saved(path,state=>{
    const game=new Game(state);
    for(const tile of state.world.tiles)tile.terrain='plain';
    game.config.economy.taxRate=.23;
    const home=game.city(user,game.found(user,{name:'丰川',x:6,y:6}));
    home.readyAt=null;
    const depot=game.city(user,game.found(user,{name:'新港',x:12,y:6,sourceCityId:home.id}));
    home.transportWorkers=0;
    delete depot.foundingSource;
    depot.readyAt=null;
    game.action(user,'militaryMode',{enabled:true});
    home.buildings.push({id:'camp',type:'barracks',level:1,x:6,y:7});
    Object.assign(home.stock,{food:180,equipment:65,money:2100});
    game.action(user,'militaryRecruit',{cityId:home.id,count:8,name:'守望营'});
    game.action(user,'rail',{cityId:home.id,x:7,y:6});
    game.action(user,'dispatchCargo',{cityId:home.id,to:depot.id,cargo:{wood:14,iron:5}});
    state.clock.scale=2;
    state.paused=true;
    if(!legacy)for(const key of ['livingVersion','living','war','league','seasons','finance'])delete state[key];
    assert.equal(state.continentVersion,1);
    assert.equal(state.livingVersion,undefined);
  });
  const at=before.lastTick+before.clock.offsetMs;
  for(let i=0;i<2;i++){
    const view=await load(dir,current);
    assert.equal(view.version,VERSION);
    assert.deepEqual(view.user,user);
    assert.ok(view.paused);
    assert.equal(view.resumeTimeScale,2);
    assert.equal(view.serverTime,at);
    assert.equal(view.settings.economy.taxRate,.23);
    assert.equal(view.military.enabled,true);
    assert.deepEqual(view.military.corps,before.military.corps);
    assert.equal(view.war.enabled,false);
    assert.deepEqual(view.rails,before.rails);
    assert.deepEqual(view.shipments,before.shipments);
    assert.deepEqual(view.claims,before.claims);
    for(const [n,city] of view.cities.entries()){
      for(const k of ['stock','population','buildings','level','transportWorkers'])assert.deepEqual(city[k],before.cities[n][k]);
      assert.deepEqual(view.living.cities[city.id].policy,DEFAULT_CIVIC);
    }
    assert.equal(view.living.next.at,at+(QUARTER_SECONDS-EVENT_SECONDS)*1000);
    assert.equal(view.living.active,null);
    const copies=(await readdir(dir)).filter(f=>/^backup-before-v300-\d+\.sqlite$/.test(f));
    assert.equal(copies.length,1);
    assert.deepEqual(saved(join(dir,copies[0])),before);
    const upgraded=saved(path);
    assert.equal(upgraded.livingVersion,1);
    assert.deepEqual(upgraded.finance.loans,[]);
    assert.deepEqual(upgraded.league.projects,[]);
    assert.deepEqual(upgraded.war.matches,[]);
    assert.equal(upgraded.seasons.startAt,at);
  }
});
