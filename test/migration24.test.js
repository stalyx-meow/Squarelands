import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { VERSION } from '../shared/release.js';

// CI needs no previous checkout. A release rehearsal may supply a real 2.3 tree.
const current = new URL('../server/',import.meta.url);
const prior = process.env.SQUARELANDS_LEGACY_ROOT ? pathToFileURL(join(process.env.SQUARELANDS_LEGACY_ROOT,'server')+'/') : current;
const password = 'temporary-migration-test';

async function session(dir,source,run) {
  const proc = fork(new URL('index.js',source),[],{cwd:dir,env:{...process.env,
    PORT:'0',TCP_PORT:'0',HOST:'127.0.0.1',TCP_HOST:'127.0.0.1',DATA_DIR:dir,ROOT_PASSWORD:password,COOKIE_SECURE:'0'}});
  const closed = once(proc,'exit');
  try {
    const ready = new Promise(resolve=>proc.on('message',m=>{if(m.type==='ready')resolve(m.url);}));
    const url = await Promise.race([ready,closed.then(()=>{throw new Error('Failed to load migration fixture');})]);
    const login = await fetch(url+'/api/login',{method:'POST',body:JSON.stringify({username:'root',password})});
    assert.ok(login.ok,await login.text());
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const res = await fetch(url+'/api/state',{headers:{cookie}});
    assert.ok(res.ok);
    await run(await res.json());
  } finally {
    if(proc.connected) proc.send({type:'shutdown'});
    await closed;
  }
}

function inSave(path,fn) {
  const db=new DatabaseSync(path);
  try {return fn(JSON.parse(db.prepare('SELECT state FROM saves WHERE id=1').get().state),db);}
  finally {db.close();}
}

test('2.3 database migration retains login, rail, settings and paid cargo, backing up exactly once',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'squarelands-upgrade24-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'game.sqlite');
  let user;
  await session(dir,prior,view=>{user=view.user;});
  const { Game } = await import(new URL('game.js',prior));
  const before=inSave(path,(state,db)=>{
    const g=new Game(state);
    for (const tile of state.world.tiles) tile.terrain='plain';
    g.config.economy.taxRate=.17;
    const source=g.city(user,g.found(user,{x:8,y:7,name:'原港'}));
    source.readyAt=null;
    const to=g.city(user,g.found(user,{x:13,y:7,name:'东岭',sourceCityId:source.id}));
    to.readyAt=null;
    source.transportWorkers=0;
    delete to.foundingSource;
    g.action(user,'rail',{cityId:source.id,x:9,y:7});
    g.action(user,'dispatchCargo',{cityId:source.id,to:to.id,cargo:{wood:8,iron:2}});
    state.paused=true;
    if(prior===current){
      for(const key of ['continentVersion','railway','military'])delete state[key];
      for(const table of [g.config.prices,g.config.startStock,g.config.colonyStock,state.shop.stock,...state.cities.map(c=>c.stock)])delete table.equipment;
      for(const key of ['armory','barracks'])delete g.config.buildings[key];
    }
    assert.equal(state.continentVersion,undefined);
    const json=JSON.stringify(state);
    db.prepare('UPDATE saves SET state=? WHERE id=1').run(json);
    return JSON.parse(json);
  });
  for(let n=0;n<2;n++){
    await session(dir,current,view=>{
      assert.equal(view.user.id,user.id);
      assert.equal(view.version,VERSION);
      assert.equal(view.military.enabled,false);
      assert.deepEqual(view.railway.schedules,[]);
      assert.deepEqual(view.rails,before.rails);
      assert.equal(view.settings.economy.taxRate,.17);
      assert.equal(view.settings.buildings.armory.output.equipment,6);
      assert.equal(view.shop.refreshAt,before.shop.refreshAt);
      assert.ok(view.paused);
      assert.deepEqual(view.shipments,before.shipments);
      for(const [i,c] of view.cities.entries()){
        assert.deepEqual(c.stock,{...before.cities[i].stock,equipment:0});
        assert.equal(c.militaryWorkers,0);
        assert.equal(c.transportWorkers,before.cities[i].transportWorkers);
      }
    });
    const copies=(await readdir(dir)).filter(f=>/^backup-before-v240-\d+\.sqlite$/.test(f));
    assert.equal(copies.length,1);
    inSave(join(dir,copies[0]),s=>assert.deepEqual(s,before));
    inSave(path,s=>assert.equal(s.continentVersion,1));
  }
});
