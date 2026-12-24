import { randomUUID } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { Game, createState } from './game.js';
import { restartClock } from './clock.js';
import { SCHEMA_VERSION } from './state.js';
import { VERSION } from '../shared/release.js';
import { TERRAINS, BUILDINGS } from '../shared/config.js';
import { focuses } from './bot-industry.js';
import { makeWorld, generatorOf, checkSeed } from './world.js';
import { BIOMES } from '../shared/geography.js';

export const MAX_IMPORT_BYTES=64*1024*1024;
const format='squarelands-world';
const requireValue=(condition,message='存档内容无效 / Invalid save data')=>{if(!condition)throw new Error(message);};
const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const integer=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const accountId=id=>typeof id==='string' && /^[a-f0-9]{32}$/.test(id);
function title(name){
  requireValue(typeof name==='string' && name.trim() && name.trim().length<=40 && !/[\u0000-\u001f]/.test(name),'请输入 1–40 字的名称 / Enter a name of 1–40 characters');
  return name.trim();
}
function notes(value=''){
  requireValue(typeof value==='string' && value.length<=200,'备注最多 200 字 / Notes may contain up to 200 characters');
  return value.trim();
}
function preview(state,players){
  return {worldName:state.worldName??'方域',worldTime:state.lastTick+state.clock.offsetMs,seed:state.world.seed,generatorVersion:generatorOf(state.world),
    players,cities:state.cities.length,population:Math.floor(state.cities.reduce((total,c)=>total+c.population,0)),
    paused:state.paused,scale:state.clock.scale};
}
function compatible(version){
  if(typeof version!=='string'||!/^\d+\.\d+\.\d+$/.test(version))return false;
  const current=VERSION.split('.').map(Number);
  for(const [i,n] of version.split('.').map(Number).entries())if(n!==current[i])return n<current[i];
  return true;
}

// Only the host identity can be mapped between installations. Player ownership
// always follows the original internal account ID, never a matching username.
function remapHost(value,from,to){
  if(typeof value==='string')return value===from?to:value;
  if(!value || typeof value!=='object')return value;
  for(const key of Object.keys(value)){
    const next=key.replaceAll(from,to);
    if(next!==key)requireValue(!Object.hasOwn(value,next));
    value[next]=remapHost(value[key],from,to);
    if(next!==key)delete value[key];
  }
  return value;
}
function checkTree(value,depth=0){
  requireValue(depth<70);
  if(typeof value==='number')requireValue(Number.isFinite(value));
  if(Array.isArray(value)){for(const child of value)checkTree(child,depth+1);}
  else if(record(value))for(const [key,child] of Object.entries(value)){
    requireValue(!['__proto__','prototype','constructor'].includes(key));
    if(depth===0)requireValue(!['users','sessions','password','salt','hash','token'].includes(key));
    checkTree(child,depth+1);
  }
}
function validateBots(bots){
  if(bots===undefined)return;
  const message='人机或托管数据无效 / Invalid faction or stewardship data';
  requireValue(record(bots) && record(bots.factions) && record(bots.stewards) &&
    typeof bots.enabled==='boolean' && typeof bots.stewardship==='boolean',message);
  for(const [id,f] of Object.entries(bots.factions)){
    requireValue(/^bot-[a-f0-9-]{36}$/.test(id) && f?.id===id && !f.cityId &&
      typeof f.username==='string' && /^\[AI\] [\p{L}\p{N}_-]{1,12}$/u.test(f.username) &&
      typeof f.profile==='string' && Object.hasOwn(focuses,f.profile) && integer(f.difficulty,1,5) &&
      (f.maxCities==null || integer(f.maxCities,1,Number.MAX_SAFE_INTEGER)) &&
      [f.trade,f.expand,f.paused].every(v=>typeof v==='boolean') && record(f.plans) &&
      Array.isArray(f.history) && Number.isFinite(f.nextAt),message);
  }
  for(const [cityId,task] of Object.entries(bots.stewards)){
    requireValue(task?.cityId===cityId && accountId(task.owner) && Array.isArray(task.history) &&
      Number.isFinite(task.nextAt) && Number.isFinite(task.limit) && Number.isFinite(task.reserve),message);
  }
}
function validateWorld(state){
  requireValue(record(state) && integer(state.schemaVersion,1,SCHEMA_VERSION),'存档版本不兼容 / Incompatible world version');
  requireValue(record(state.world) && record(state.claims) && record(state.shop?.stock) && record(state.settings) &&
    ['cities','offers','contracts','shipments','events'].every(k=>Array.isArray(state[k])));
  validateBots(state.bots);
  const w=state.world;
  const version=generatorOf(w);
  if(version===2)checkSeed(w.seed);
  requireValue(Number.isSafeInteger(w.seed) && integer(w.width,1,1048576) && integer(w.height,1,1048576) &&
    Number.isSafeInteger(w.minX) && Number.isSafeInteger(w.minY) && integer(w.revision,1,Number.MAX_SAFE_INTEGER-2) &&
    Array.isArray(w.tiles) && w.tiles.length===w.width*w.height && w.tiles.length<=1048576);
  for(const [i,tile] of w.tiles.entries()){
    requireValue(tile?.x===w.minX+i%w.width && tile.y===w.minY+Math.floor(i/w.width) &&
      typeof tile.terrain==='string' && Object.hasOwn(TERRAINS,tile.terrain) &&
      (tile.deposit==null || ['iron','coal','copper','gold','silver','rare','oil'].includes(tile.deposit)), '地图数据无效 / Invalid map');
    if(version===2){
      const water=['ocean','river','lake'].includes(tile.terrain);
      requireValue(integer(tile.elevation,-12000,12000) && integer(tile.temperature,-100,100) &&
        integer(tile.rainfall,0,10000) && (water ? tile.biome===undefined && tile.fertility===undefined :
          BIOMES.includes(tile.biome) && integer(tile.fertility,0,100)),'地图生态数据无效 / Invalid biome data');
    }else requireValue(tile.biome===undefined,'地图生成版本与生态数据不匹配 / Inconsistent map generator');
  }
  const sites=new Set(),ids=new Set();
  const point=({x,y})=>`${x},${y}`;
  const inside=({x,y})=>Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=w.minX&&y>=w.minY&&x<w.minX+w.width&&y<w.minY+w.height;
  const identifier=id=>typeof id==='string' && /^[\w-]{1,80}$/.test(id);
  for(const city of state.cities){
    requireValue(identifier(city.id) && !ids.has(city.id) && !sites.has(point(city)) && inside(city) && state.claims[point(city)]===city.id &&
      typeof city.name==='string' && (accountId(city.owner) || Object.hasOwn(state.bots?.factions??{},city.owner)) && Number.isFinite(city.population) && city.population>=0 && integer(city.level,1,10) &&
      record(city.stock) && record(city.policy) && Array.isArray(city.buildings),'城市数据无效 / Invalid city');
    ids.add(city.id);sites.add(point(city));
    for(const b of city.buildings){
      requireValue(identifier(b.id) && inside(b) && !sites.has(point(b)) && state.claims[point(b)]===city.id &&
        typeof b.type==='string' && Object.hasOwn(BUILDINGS,b.type) && integer(b.level,1,10),'建筑数据无效 / Invalid building');
      sites.add(point(b));
    }
  }
  for(const [key,id] of Object.entries(state.claims)){
    const [x,y]=key.split(',').map(Number);
    requireValue(key===point({x,y}) && inside({x,y}) && ids.has(id),'领地数据无效 / Invalid territory');
  }
  for(const [key,track] of Object.entries(state.rails||{}))requireValue(state.claims[key] && record(track) && integer(track.level??1,1,4));
  for(const row of Object.values(state.cityBooks||{}))requireValue(Number.isFinite(row.elapsed) && row.elapsed>=0 && row.elapsed<=300);
  requireValue(Number.isFinite(state.lastTick) && record(state.clock) && Number.isFinite(state.clock.offsetMs));
  const time=state.lastTick+state.clock.offsetMs;
  requireValue(Math.abs(time)<8.64e15 && (!state.seasons || Number.isFinite(state.seasons.endAt) && state.seasons.endAt>time));
  for(const m of state.war?.matches??[])if(m.payments)requireValue(integer(m.payments,1,100000));
}

// An archive contains the simulation only. Its catalog, backup schedule, and
// the server's login tables live outside the world being switched.
export class SaveSlots {
  constructor(db,game){
    this.db=db;this.game=game;
    db.exec(`CREATE TABLE IF NOT EXISTS world_slots (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, created INTEGER NOT NULL, metadata TEXT NOT NULL, payload BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS backup_schedule (
      id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL, intervalMinutes INTEGER NOT NULL, keep INTEGER NOT NULL, nextAt INTEGER NOT NULL
    )`);
    db.prepare('INSERT OR IGNORE INTO backup_schedule VALUES(1,1,15,10,?)').run(Date.now()+900000);
    this.root=db.prepare("SELECT id,username,role FROM users WHERE role='root'").get();
    this.schedule=db.prepare('SELECT enabled,intervalMinutes,keep,nextAt FROM backup_schedule WHERE id=1');
  }
  players(){return this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='player'").get().n;}
  previewMap(seed){
    requireValue(typeof seed==='string' && /^\d{1,10}$/.test(seed),'请输入地图种子 / Enter a map seed');
    const {width,height,tiles,generatorVersion}=makeWorld(checkSeed(Number(seed)),this.game.config.rules);
    return {seed:Number(seed),width,height,generatorVersion,tiles:tiles.map(({x,y,terrain,deposit,biome})=>({x,y,terrain,deposit,biome}))};
  }
  list(){
    const {enabled,intervalMinutes,keep}=this.schedule.get();
    return {current:preview(this.game.state,this.players()),settings:{enabled:!!enabled,intervalMinutes,keep},
      slots:this.db.prepare('SELECT metadata FROM world_slots ORDER BY created DESC,rowid DESC').all().map(row=>JSON.parse(row.metadata))};
  }
  insert(kind,name,note,now,state=this.game.state,players=this.players()){
    const slot={id:randomUUID(),kind,name,note,createdAt:now,...preview(state,players)};
    const payload=gzipSync(JSON.stringify(state),{level:1});
    this.db.prepare('INSERT INTO world_slots VALUES(?,?,?,?,?)').run(slot.id,kind,now,JSON.stringify(slot),payload);
    return slot;
  }
  read(id,withState=true){
    requireValue(typeof id==='string');
    const row=this.db.prepare(`SELECT metadata${withState?',payload':''} FROM world_slots WHERE id=?`).get(id);
    requireValue(row,'找不到该存档，请刷新 / Save not found. Refresh the list.');
    const slot=JSON.parse(row.metadata);
    return {slot,state:withState?JSON.parse(gunzipSync(row.payload).toString('utf8')):undefined};
  }
  export(id){
    const {slot,state}=this.read(id);
    return {format,version:1,gameVersion:VERSION,hostId:this.root.id,name:slot.name,note:slot.note,players:slot.players,state};
  }
  import(file,now=Date.now()){
    requireValue(file?.format===format && file.version===1 && compatible(file.gameVersion),'请使用兼容版本的方域 JSON 存档 / Unsupported save format or game version');
    requireValue(accountId(file.hostId) && integer(file.players,0,5000));
    const name=title(file.name),note=notes(file.note),state=file.state;
    checkTree(state);validateWorld(state);
    if(file.hostId!==this.root.id){
      requireValue(!this.db.prepare('SELECT id FROM users WHERE id=?').get(file.hostId),'账号归属冲突 / Host account conflict');
      remapHost(state,file.hostId,this.root.id);
    }
    if(state.worldName!==undefined)state.worldName=title(state.worldName);
    const candidate=new Game(state);
    // Reject unassignable cities up front, without leaving an unusable slot.
    this.reconcile(candidate.state);
    // Try rendering and one ordinary production step on an isolated copy.
    // The archived copy stays at its exact saved time, including pause state.
    const trial=new Game(structuredClone(candidate.state));
    trial.view(this.root);trial.state.paused=false;
    restartClock(trial.state,now);trial.tick(now+1000);
    return this.insert('import',name,note,now,candidate.state,file.players);
  }
  reconcile(state){
    const accounts=new Map(this.db.prepare('SELECT id,username,role,banned FROM users').all().map(u=>[u.id,u]));
    const factions=state.bots?.factions??{};
    for(const [id,f] of Object.entries(factions))requireValue(id.startsWith('bot-') && f.id===id && !accounts.has(id));
    for(const c of state.cities){
      const owner=accounts.get(c.owner)??(Object.hasOwn(factions,c.owner)?factions[c.owner]:null);
      requireValue(owner,'缺少原城主账号，请迁移原服务器账号库 / Original city owner missing. Migrate the account database.');
      c.ownerName=owner.username;
    }
    for(const o of state.offers)if(accounts.has(o.owner))o.seller=accounts.get(o.owner).username;
    state.pendingActions=state.pendingActions.filter(p=>{
      const user=accounts.get(p.user.id);
      if(!user||user.banned)return false;
      p.user={id:user.id,username:user.username,role:user.role};
      return true;
    });
    for(const [id,task] of Object.entries(state.bots?.stewards||{})){
      const user=accounts.get(task.owner);
      if(!user||user.banned)delete state.bots.stewards[id];
    }
  }
  switchTo(next,reason,now){
    const current=this.game.state;
    this.reconcile(next.state);
    const safety=this.insert('safety',`切换前 · ${new Date(now).toISOString().slice(0,19).replace('T',' ')} UTC`,reason,now);
    restartClock(next.state,now);
    next.state.world.revision=Math.max(current.world.revision,next.state.world.revision)+1;
    next.state.worldEpoch=randomUUID();
    next.log(reason);
    this.game.state=next.state;
    this.delay(now);
    return safety;
  }
  delay(now){this.db.prepare('UPDATE backup_schedule SET nextAt=?+intervalMinutes*60000 WHERE id=1').run(now);}
  trim(keep){
    this.db.prepare(`DELETE FROM world_slots WHERE kind='auto' AND rowid NOT IN
      (SELECT rowid FROM world_slots WHERE kind='auto' ORDER BY created DESC,rowid DESC LIMIT ?)` ).run(keep);
  }
  // Called inside the same transaction as writing the active world.
  perform(p,now=Date.now()){
    if(p?.op==='save')return this.insert('manual',title(p.name),notes(p.note),now);
    if(p?.op==='settings'){
      requireValue(typeof p.enabled==='boolean' && integer(p.intervalMinutes,1,1440) && integer(p.keep,1,100),'自动备份设置无效 / Invalid backup settings');
      this.db.prepare('UPDATE backup_schedule SET enabled=?,intervalMinutes=?,keep=?,nextAt=? WHERE id=1')
        .run(Number(p.enabled),p.intervalMinutes,p.keep,now+p.intervalMinutes*60000);
      this.trim(p.keep);return;
    }
    if(p?.op==='new'){
      requireValue(p.confirm==='NEW','请确认新建世界 / Confirm new world');
      const {width,height}=this.game.config.rules;
      if(p.width!==undefined||p.height!==undefined)requireValue(p.width===width && p.height===height,
        '地图尺寸已更改，请重新预览 / Map size changed. Preview again.');
      const name=title(p.name);
      const next=new Game(createState(p.seed===undefined?undefined:checkSeed(p.seed),this.game.config));
      next.state.settings=structuredClone(this.game.config);
      next.state.worldName=name;next.refreshShop();
      return this.switchTo(next,`管理员新建世界「${name}」`,now);
    }
    requireValue(p?.op==='load'||p?.op==='delete','未知存档操作 / Unknown save action');
    const {slot,state}=this.read(p.id,p.op==='load');
    requireValue(p.confirm===slot.name,'请核对存档名称后确认 / Confirm the save name');
    if(p.op==='delete'){this.db.prepare('DELETE FROM world_slots WHERE id=?').run(slot.id);return;}
    return this.switchTo(new Game(state),`管理员载入存档「${slot.name}」`,now);
  }
  automatic(now=Date.now()){
    if(this.game.state.paused)return;
    const {enabled,nextAt,keep}=this.schedule.get();
    if(!enabled || now<nextAt)return;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.insert('auto','自动备份','',now);
      this.trim(keep);this.delay(now);
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
}
