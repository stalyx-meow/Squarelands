import { financed } from './finance.js';
import { buildingCost } from './config.js';
import { siteIndex, productionProfile, adjacentSites } from './industry.js';
import { REQUIRED_TECH, TECHS } from './research.js';
import { capacityFor, inboundStock, occupied, storageChanges, storageGroup } from './storage.js';
import { buildingDefinition, buildingStats } from './building-stats.js';
import { TRACK, trackCost } from './rail.js';
import { tileAt, nearWater, terrainFactor } from './geography.js';

export const MAX_PLAN = 256;
const point = ({x,y}) => `${x},${y}`;
export const isRailTool = kind => kind==='rail' || kind==='railUpgrade' || kind==='removeRail';
export const planKey = item => `${isRailTool(item.kind) ? 'r' : 'b'}:${point(item)}`;

// Keep adjacent railway cells connected even if a pointer jumps diagonally.
export function railPath(a,b) {
  let {x,y}=a;
  const path=[{x,y}], dx=Math.abs(b.x-x), dy=Math.abs(b.y-y);
  while ((x!==b.x || y!==b.y) && path.length<=MAX_PLAN) {
    // At a corner, take the horizontal step first when moving east and last
    // when moving west. Dragging back then retraces the exact same tiles.
    const verticalEdge=(Math.abs(x-a.x)+.5)*dy, horizontalEdge=(Math.abs(y-a.y)+.5)*dx;
    if (verticalEdge<horizontalEdge || (verticalEdge===horizontalEdge && b.x>a.x)) x+=Math.sign(b.x-x);
    else y+=Math.sign(b.y-y);
    path.push({x,y});
  }
  return path;
}

// A stroke follows the same connected path in all three modes. Previous
// strokes may share endpoints, but one tile is billed at most once per plan.
export function railStroke(state,city,draft,kind,start,end) {
  const path=railPath(start,end);
  if(path.length>MAX_PLAN)return null;
  const selected=new Map(draft.map(item=>[planKey(item),item]));
  for(const pos of path){
    const item={...pos,kind}, key=planKey(item), tile=point(pos);
    if(selected.has(key)){
      if(path.length===1)selected.delete(key);
      continue;
    }
    const track=state.rails[tile];
    if(kind==='rail' ? track : !track)continue;
    if(kind==='removeRail' && state.claims[tile]!==city.id)continue;
    if(kind==='railUpgrade'){
      item.level=track.level||1;
      item.targetLevel=item.level+1;
      if(!TRACK[item.targetLevel])continue;
    }
    selected.set(key,item);
  }
  return selected.size>MAX_PLAN?null:[...selected.values()];
}

// Save only the layout. Reusing a blueprint never copies upgrades, IDs or free stock.
export function cityLayout(city,state) {
  const pieces=city.buildings.map(({x,y,type})=>({kind:'build',x:x-city.x,y:y-city.y,type}));
  for (const key of Object.keys(state.rails)) if (state.claims[key]===city.id) {
    const [x,y]=key.split(',').map(Number);
    pieces.push({kind:'rail',x:x-city.x,y:y-city.y});
  }
  return pieces;
}
export function placeLayout(pieces,city,state,foodReplacement) {
  return pieces.map(item=>({...item,x:city.x+item.x,y:city.y+item.y})).filter(item=>
    item.kind==='rail' ? !state.rails[point(item)] : !city.buildings.some(b=>b.x===item.x && b.y===item.y &&
      (b.type===item.type || item.type==='foodworks' && b.type===foodReplacement)))
    .map(item=>item.type==='foodworks' && foodReplacement ? {...item,type:foodReplacement} : item);
}

// A saved combined plant occupies only one tile. Leave it intact until its
// owner chooses a second site and confirms the change.
export function legacyPlantIssue(state,city,building,expectedLevel) {
  if(building?.type!=='foodworks' || building.level!==expectedLevel)
    return ['旧式食品加工厂或等级已变化','Legacy plant or level changed'];
  if(building.readyAt || building.upgrading)return ['建筑正在施工','Under construction'];
  if(financed(city,building.id,state))return ['请先结清融资','Settle financing first'];
  if(Object.keys(building.overrides||{}).length)
    return ['这座旧厂有单独设置的参数，请联系管理员核对后再拆分。','Ask the administrator to review the custom settings for this plant before splitting.'];
}
export function foodSplitIssue(state,city,building,{x,y,expectedLevel}) {
  const issue=legacyPlantIssue(state,city,building,expectedLevel);
  if(issue)return issue;
  if(!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || state.claims[`${x},${y}`]!==city.id)
    return ['请选择本城领地内的空地','Choose an empty tile in this city'];
  if(x===city.x && y===city.y || city.buildings.some(b=>b.x===x && b.y===y))return ['该地块已有建筑','Tile occupied'];
  const site=tileAt(state.world,x,y);
  if(!site || ['river','lake','ocean'].includes(site.terrain))return ['不能在水面建设','Cannot build on water'];
}

function add(target,values,factor=1) {
  for(const [key,n] of Object.entries(values)) target[key]=(target[key]||0)+n*factor;
}
export const isRemoval = item => item.kind==='demolish' || item.kind==='removeRail';
const cents = n => Math.round(n*100)/100;

// Both sides use the final warehouse capacity. Removing buildings one at a time
// would make salvage depend on whether warehouses came first or last.
function previewRemoval(state, city, items, known) {
  const {settings:s}=state, issues=[], targets=new Set(), selected=new Set();
  const structures=new Map(city.buildings.map(b=>[point(b),b]));
  const removal={rate:s.economy.demolishRefund,buildings:0,rails:0,refund:{},overflow:{},
    output:{},input:{},effects:{},capacity:s.rules.baseStorage,freed:0};
  const gross={}, deltas={};
  function include(item) {
    if(!isRemoval(item))return ['拆除与施工请分开提交','Submit removal separately from construction'];
    const key=planKey(item),pos=point(item);
    if(targets.has(key))return ['地块重复','Duplicate tile'];
    targets.add(key);
    if(state.claims[pos]!==city.id)return ['不在本城领地内','Outside city limits'];
    if(item.kind==='removeRail'){
      if(!state.rails[pos])return ['铁路已变化','Track changed'];
      removal.rails++;
      (removal.trackLevels ??= {})[pos]=state.rails[pos].level||1;
      return;
    }
    const b=structures.get(pos);
    if(!b || b.id!==item.buildingId || b.level!==item.level || b.type!==item.type)return ['建筑或等级已变化','Building or level changed'];
    if(financed(city,b.id,state))return ['请先结清融资','Settle financing first'];
    if(b.readyAt || b.upgrading)return ['建筑正在施工','Under construction'];
    selected.add(b.id);
    removal.buildings++;
    const base=s.buildings[b.type], def=buildingDefinition(base,b);
    for (const [k,price] of Object.entries(buildingCost(b.type,b.level,s,false))){
      gross[k]=(gross[k]||0)+cents(price*removal.rate);
    }
    if(def.storage)deltas[b.type]=(deltas[b.type]||0)-def.storage*b.level;
  }
  for(const item of items){const error=include(item);if(error)issues.push({item,error});}
  const active=b=>!s.buildings[b.type].military||state.military?.enabled;
  let demand=s.rules.civilWorkers*city.level;
  for(const b of city.buildings)if(!b.readyAt&&active(b)){
    const def=buildingDefinition(s.buildings[b.type],b);
    demand+=def.workers*b.level;
  }
  const busy=(city.buildings.filter(b=>b.readyAt&&active(b)).length+(city.upgradeAt?1:0))*s.rules.constructionWorkers;
  const mobilized=city.militaryWorkers ?? (state.military?.corps||[]).reduce((n,unit)=>n+(unit.cityId===city.id?unit.count:0),0);
  const crews=city.projectWorkers ?? (state.league?.projects||[]).filter(p=>['funding','building'].includes(p.status))
    .reduce((n,p)=>n+p.contributors.reduce((count,v)=>count+(v.cityId===city.id?v.workers:0),0),0);
  const labor=Math.max(0,Math.floor(city.population*s.rules.laborRatio)-mobilized-crews-Math.max(city.transportReserve??4,city.transportWorkers||0)-Math.max(city.constructionReserve??4,busy));
  const full=siteIndex(city), kept=new Map([...full].filter(([,b])=>!selected.has(b.id)));
  Object.assign(removal,layoutDelta(state,city,kept,full,known));
  const posts=removal.effects.workers||0;
  removal.freed=Math.min(demand,labor)-Math.min(demand-posts,labor);
  const remaining={...city,buildings:city.buildings.filter(b=>!selected.has(b.id))};
  removal.capacity=capacityFor(remaining,undefined,s);
  removal.storage=storageChanges(state,city,deltas);
  const inbound=inboundStock(state,city), allocated={};
  for(const key of Object.keys(gross).sort()){
    const value=gross[key], group=storageGroup(key);
    const room=key==='money'?Infinity:Math.max(0,capacityFor(remaining,key,s)-occupied(city.stock,key)-occupied(inbound,key)-(allocated[group]||0));
    const actual=cents(Math.min(room,value));
    if(actual)removal.refund[key]=actual;
    allocated[group]=(allocated[group]||0)+actual;
    const excess=cents(value-actual);
    if(excess>0)removal.overflow[key]=excess;
  }
  return {issues,cost:{},input:{},output:{},effects:{},workers:0,seconds:0,rails:0,shortfall:{},removal};
}
// Compare the same sites before and after the whole draft. A new station
// can change an existing factory even when that factory is not in the draft.
export function layoutDelta(state,city,before,after,known){
  const input={},output={},effects={},links=[];
  const changed=new Set();
  for(const [pos,b] of after)if(before.get(pos)!==b){
    changed.add(pos);
    for(const neighbor of adjacentSites(after,b))changed.add(point(neighbor));
  }
  let pollution=0;
  function include(index,b,sign){
    if(!b || (state.settings.buildings[b.type].military && !state.military?.enabled))return;
    const base=buildingDefinition(state.settings.buildings[b.type],b);
    const profile=productionProfile(city,b,base,known,index,city.scienceCycles>0);
    const scale=sign*terrainFactor(state,b.x,b.y,b.type,base);
    const {input:needs,output:yields,...stats}=buildingStats(profile.def,b.level);
    add(input,needs,scale);add(output,yields,scale);add(effects,stats,sign);
    pollution+=sign*profile.emission*b.level;
    return profile.links;
  }
  for(const key of changed){
    const old=include(before,before.get(key),-1);
    const b=after.get(key), current=include(after,b,1);
    if(current?.sources.length && (before.get(key)!==b || old.output!==current.output || old.comfort!==current.comfort)){
      links.push({type:b.type,x:b.x,y:b.y,sources:current.sources});
    }
  }
  for(const values of [input,output])for(const key of Object.keys(values))if(Math.abs(values[key])<1e-9)delete values[key];
  return {input,output,effects,links,pollution:cents(pollution)};
}

export function previewPlan(state,city,items) {
  const known=state.research?.known ?? state.research?.[city.owner]?.known ?? [];
  if(items.some(isRemoval))return previewRemoval(state,city,items,known);
  const {world,settings:s}=state, {rules}=s;
  const seen=new Set(), issues=[], cost={}, deltas={}, trackUpgrades={};
  const before=siteIndex(city), after=new Map(before);
  let seconds=0, workers=0, rails=0;
  const existing=new Map(city.buildings.map(b=>[point(b),b]));
  function include(item) {
    const {x,y,kind}=item, key=planKey(item);
    if (seen.has(key)) return ['地块重复','Duplicate tile'];
    seen.add(key);
    const site=tileAt(world,x,y);
    if (!site || state.claims[point(item)]!==city.id) return ['不在本城领地内','Outside city limits'];
    if (kind==='rail') {
      if (state.rails[point(item)]) return ['该格已有铁路','Already laid'];
      add(cost,s.transport.railCost); rails++; return;
    }
    if (kind==='railUpgrade') {
      const current=state.rails[point(item)]?.level||1, target=item.targetLevel;
      if (!state.rails[point(item)]) return ['该格没有铁路','No track on this tile'];
      if (!Number.isInteger(item.level) || item.level!==current || !Number.isInteger(target) || target!==current+1 || !TRACK[target])
        return ['铁路等级已变化','Track grade changed'];
      const tech=TRACK[target].tech;
      if (tech && !known.includes(tech)) return [`需先掌握${TECHS[tech].name[0]}`,`Requires ${TECHS[tech].name[1]}`];
      trackUpgrades[target]=(trackUpgrades[target]||0)+1;
      add(cost,trackCost(target,1)); return;
    }
    const b=existing.get(point(item));
    const type=kind==='upgrade'?b?.type:item.type;
    if(kind==='upgrade') {
      if (!b || item.buildingId!==b.id || item.level!==b.level) return ['建筑或等级已变化','Building or level changed'];
      if (b.readyAt) return ['建筑正在施工','Under construction'];
      if (b.level>=rules.maxBuildingLevel) return ['已达到最高等级','Maximum level'];
    } else if (b || (x===city.x && y===city.y)) return ['该地块已有建筑','Tile occupied'];
    if (typeof type!=='string' || !Object.hasOwn(s.buildings,type)) return ['未知建筑','Unknown building'];
    if (s.buildings[type].military && !state.military?.enabled) return ['请先开启合作世界','Enable co-op mode first'];
    const def=buildingDefinition(s.buildings[type],b);
    if (kind==='build') {
      if (def.legacy) return ['旧版建筑不能新建','Legacy buildings cannot be built'];
      const tech=REQUIRED_TECH[type];
      if(tech && !known.includes(tech))return [`需先掌握${TECHS[tech].name[0]}`,`Requires ${TECHS[tech].name[1]}`];
      if (['river','lake','ocean'].includes(site.terrain)) return ['不能在水面建设','Cannot build on water'];
      if (def.deposit && site.deposit!==def.deposit) return ['需要对应矿藏','Matching deposit required'];
      if (def.waterSource && !nearWater(world,x,y)) return ['须紧邻河流或湖泊','Needs adjacent fresh water'];
    }
    const level=(b?.level||0)+1;
    add(cost,buildingCost(type,level,s));
    seconds=Math.max(seconds,s.buildings[type].time*level);
    workers+=rules.constructionWorkers;
    after.set(point(item),{...b,x,y,type,level});
    if(def.storage)deltas[type]=(deltas[type]||0)+def.storage;
  }
  for (const item of items) {
    const error=include(item);
    if (error) issues.push({item,error});
  }
  const shortfall={};
  for(const [key,n] of Object.entries(cost)) {
    cost[key]=Math.round(n*100)/100;
    if (city.stock[key]<cost[key]) shortfall[key]=cost[key]-city.stock[key];
  }
  return {issues,cost,...layoutDelta(state,city,before,after,known),workers,seconds,rails,trackUpgrades,shortfall,storage:storageChanges(state,city,deltas)};
}
