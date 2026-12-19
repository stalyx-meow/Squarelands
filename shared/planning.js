import { capacityFor, inboundStock, occupied, storageChanges, storageGroup } from './storage.js';
import { buildingDefinition, buildingStats } from './building-stats.js';

export const MAX_PLAN = 256;
const point = ({x,y}) => `${x},${y}`;
export const planKey = item => `${['rail','removeRail'].includes(item.kind) ? 'r' : 'b'}:${point(item)}`;

// Keep adjacent railway cells connected even if a pointer jumps diagonally.
export function railPath(a,b) {
  let {x,y}=a;
  const path=[{x,y}], dx=Math.abs(b.x-x), dy=Math.abs(b.y-y);
  while ((x!==b.x || y!==b.y) && path.length<=MAX_PLAN) {
    if (x!==b.x && (Math.abs(x-a.x)+.5)*dy <= (Math.abs(y-a.y)+.5)*dx) x+=Math.sign(b.x-x);
    else y+=Math.sign(b.y-y);
    path.push({x,y});
  }
  return path;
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
export function placeLayout(pieces,city,state) {
  return pieces.map(item=>({...item,x:city.x+item.x,y:city.y+item.y})).filter(item=>
    item.kind==='rail' ? !state.rails[point(item)] : !city.buildings.some(b=>b.x===item.x && b.y===item.y && b.type===item.type));
}

function add(target,values,factor=1) {
  for(const [key,n] of Object.entries(values)) target[key]=(target[key]||0)+n*factor;
}
export const isRemoval = item => item.kind==='demolish' || item.kind==='removeRail';
const cents = n => Math.round(n*100)/100;

// Both sides use the final warehouse capacity. Removing buildings one at a time
// would make salvage depend on whether warehouses came first or last.
function previewRemoval(state, city, items) {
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
      return;
    }
    const b=structures.get(pos);
    if(!b || b.id!==item.buildingId || b.level!==item.level || b.type!==item.type)return ['建筑或等级已变化','Building or level changed'];
    if(b.readyAt || b.upgrading)return ['建筑正在施工','Under construction'];
    selected.add(b.id);
    removal.buildings++;
    const base=s.buildings[b.type], def=buildingDefinition(base,b);
    for(const [k,v] of Object.entries(base.cost)){
      const price=Math.ceil(v*s.economy.buildingCostMultiplier**(b.level-1));
      gross[k]=(gross[k]||0)+cents(price*removal.rate);
    }
    const {input,output,...effects}=buildingStats(def,b.level);
    if(effects.storage)deltas[b.type]=(deltas[b.type]||0)-effects.storage;
    const factor=terrainFactor(state,b.x,b.y,b.type,def);
    add(removal.input,input,factor);add(removal.output,output,factor);add(removal.effects,effects);
  }
  for(const item of items){const error=include(item);if(error)issues.push({item,error});}
  let demand=s.rules.civilWorkers*city.level;
  for(const b of city.buildings)if(!b.readyAt){
    const def=buildingDefinition(s.buildings[b.type],b);
    demand+=def.workers*b.level;
  }
  const busy=(city.buildings.filter(b=>b.readyAt).length+(city.upgradeAt?1:0))*s.rules.constructionWorkers;
  const labor=Math.max(0,Math.floor(city.population*s.rules.laborRatio)-Math.max(city.transportReserve??4,city.transportWorkers||0)-Math.max(city.constructionReserve??4,busy));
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
function tileAt(world,x,y){
  const i=x-world.minX, j=y-world.minY;
  return i>=0 && j>=0 && i<world.width && j<world.height ? world.tiles[j*world.width+i] : null;
}
function nearWater(world,x,y){
  return [[x+1,y],[x-1,y],[x,y+1],[x,y-1]].some(([i,j])=>['river','lake'].includes(tileAt(world,i,j)?.terrain));
}
function terrainFactor({world,settings:s},x,y,type,def){
  const farm=['farm','vegetableFarm'].includes(type),bonus=s.terrains[tileAt(world,x,y).terrain].bonus;
  return (bonus[farm?'farm':type] || (def.mine && bonus.mine) || 1)*(farm && nearWater(world,x,y)?1+s.economy.waterFarmBonus:1);
}
export function previewPlan(state,city,items) {
  if(items.some(isRemoval))return previewRemoval(state,city,items);
  const {world,settings:s}=state, {rules}=s;
  const seen=new Set(), issues=[], cost={}, input={}, output={}, effects={}, deltas={};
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
    const b=existing.get(point(item));
    const type=kind==='upgrade'?b?.type:item.type;
    if(kind==='upgrade') {
      if (!b || item.buildingId!==b.id || item.level!==b.level) return ['建筑或等级已变化','Building or level changed'];
      if (b.readyAt) return ['建筑正在施工','Under construction'];
      if (b.level>=rules.maxBuildingLevel) return ['已达到最高等级','Maximum level'];
    } else if (b || (x===city.x && y===city.y)) return ['该地块已有建筑','Tile occupied'];
    if (typeof type!=='string' || !Object.hasOwn(s.buildings,type)) return ['未知建筑','Unknown building'];
    const def=buildingDefinition(s.buildings[type],b);
    if (kind==='build') {
      if (['river','lake','ocean'].includes(site.terrain)) return ['不能在水面建设','Cannot build on water'];
      if (def.deposit && site.deposit!==def.deposit) return ['需要对应矿藏','Matching deposit required'];
      if (def.waterSource && !nearWater(world,x,y)) return ['须紧邻河流或湖泊','Needs adjacent fresh water'];
    }
    const level=(b?.level||0)+1;
    for (const [k,v] of Object.entries(s.buildings[type].cost)) cost[k]=(cost[k]||0)+Math.ceil(v*s.economy.buildingCostMultiplier**(level-1));
    seconds=Math.max(seconds,s.buildings[type].time*level);
    workers+=rules.constructionWorkers;
    // Each order adds one level. Show potential deltas at full staffing and supply.
    const {input:needs,output:yields,...perLevel}=buildingStats(def);
    const scale=terrainFactor(state,x,y,type,def);
    if(perLevel.storage)deltas[type]=(deltas[type]||0)+perLevel.storage;
    add(input,needs,scale); add(output,yields,scale); add(effects,perLevel);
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
  return {issues,cost,input,output,effects,workers,seconds,rails,shortfall,storage:storageChanges(state,city,deltas)};
}
