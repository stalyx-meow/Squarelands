import { MIN_INTERVAL, MAX_RAIL_ITEMS } from '../shared/rail.js';
import { inboundAmount } from './cargo.js';
import { Heap } from './routing.js';

const key = p => `${p.x},${p.y}`;
const station = city => city.buildings.find(b => b.type === 'station' && !b.readyAt);
const distance = (a,b) => Math.abs(a.x-b.x) + Math.abs(a.y-b.y);
const buffers = {water:40,food:36,goods:24,vegetables:24,clothing:16,meatProducts:12,
  wood:100,stone:100,iron:40,coal:20,steel:12,machinery:6,copper:12};

function stockTarget(game,c,k) {
  const domestic = c.population * (game.config.needs[k] || 0);
  const industrial = c.buildings.reduce((n,b) => b.readyAt || !game.activeBuilding(b) ? n :
    n + (game.definition(b).input[k] || 0) * b.level,0);
  const threshold = Object.hasOwn(c.supplyThresholds,k) ? c.supplyThresholds[k] : game.capacity(c,k)*game.config.automation.supplyRatio;
  return Math.ceil(Math.max(buffers[k],threshold || 0,6 * (domestic + industrial)));
}

// Recheck every departure. The destination's target is also the stock it must
// keep before exporting, so two routes cannot simply shuttle a load back.
export function botLoadLimit(game,from,to,k) {
  if (!Object.hasOwn(buffers,k) || from.salePrice || to.salePrice ||
      game.state.contracts.some(ct=>ct.seller===from.id && ct.resource===k && ct.status==='active')) return 0;
  const spare = from.stock[k] - stockTarget(game,from,k);
  const missing = stockTarget(game,to,k) - to.stock[k] - inboundAmount(game,to,k);
  return Math.max(0,Math.floor(Math.min(spare,missing)));
}

// Prefer built track to new work. Link cities in a stable direction so both
// ends choose the same crossing. Foreign stock and private routes are never read.
function corridor(game,from,to,allowLand) {
  const {claims,rails,railway} = game.state;
  const queue = new Heap(), best = new Map(), previous = new Map();
  const start = station(from), end = station(to);
  const push = (point,cost,parent) => {
    const k = key(point);
    if ((best.get(k) ?? Infinity) <= cost) return;
    best.set(k,cost);
    previous.set(k,parent);
    queue.push([cost+distance(point,end),point]);
  };
  push(start,0,null);
  while (queue.values.length && best.size < 600) {
    const [estimate,p] = queue.pop(), k = key(p), cost = best.get(k);
    if (estimate > cost+distance(p,end)) continue;
    if (k===key(end)) {
      const path = [];
      for (let pos=p;pos;pos=previous.get(key(pos))) path.push(pos);
      return path.reverse();
    }
    for (const [dx,dy] of [[1,0],[0,1],[-1,0],[0,-1]]) {
      const next = {x:p.x+dx,y:p.y+dy}, id = claims[key(next)], track = rails[key(next)];
      if (!id) {
        if (!allowLand || !game.inBounds(next.x,next.y)) continue;
      } else if (id!==from.id && id!==to.id &&
        !(track && (track.owner===from.owner || railway.policies[id]?.access==='public'))) continue;
      push(next,cost+(track?1:id?3:12),p);
    }
  }
}

function timetable(game,city,to,hub,target) {
  const {trade,rules} = game.config;
  const lines = game.state.railway.schedules.filter(s => s.cityId===city.id);
  const previous = lines.find(s=>s.to===to.id);
  if (!previous && lines.length>=Math.min(trade.maxTransferRules,32)) return;
  const capacity = Math.min(60,trade.maxAmount);
  const candidates = Object.keys(buffers).map(resource=>({resource,need:botLoadLimit(game,city,to,resource)}))
    .filter(row=>row.need>0 || city.stock[row.resource]>stockTarget(game,city,row.resource) &&
      city.buildings.some(b=>!b.readyAt && game.definition(b).output[row.resource]))
    .sort((a,b)=>b.need-a.need).slice(0,MAX_RAIL_ITEMS);
  if (!candidates.length || previous && !candidates.some(row=>row.need>=5 &&
      !previous.items.some(item=>item.resource===row.resource))) return;
  const items = candidates.map(({resource})=>({resource,amount:capacity}));
  return {action:'railSchedule',goal:'route',params:{to:to.id,fromStation:hub.id,toStation:target.id,
    interval:Math.max(MIN_INTERVAL,rules.cycleSeconds),minLoad:Math.min(5,capacity),capacity,feeCap:25,items}};
}

export function railPlan(game,f,city) {
  const hub = station(city);
  if (!hub || !f.trade) return;
  const {cities,railway,rails,claims} = game.state;
  const lay = ({x,y}) => ({action:'rail',goal:'track',params:{x,y},materials:game.config.transport.railCost});
  if (!rails[key(hub)]) return lay(hub);
  if (railway.policies[city.id]?.access !== 'public') {
    return {action:'railPolicy',goal:'publicRail',params:{access:'public',fee:f.profile==='transport'?2:3}};
  }
  const peers = cities.filter(to=>to!==city && !to.readyAt && !to.salePrice &&
    distance(city,to)<=12+2*f.difficulty && (to.owner===f.id || railway.policies[to.id]?.access==='public') && station(to));
  peers.sort((a,b)=>Number(b.owner===f.id)-Number(a.owner===f.id) || distance(city,a)-distance(city,b));
  for (const to of peers.slice(0,f.difficulty+1)) {
    const own = to.owner===f.id, target = station(to);
    const path = key(hub)>key(target) ? corridor(game,to,city,own)?.reverse() : corridor(game,city,to,own);
    if (!path) continue;
    const i = path.findIndex(p=>!rails[key(p)]);
    if (i<0) {
      const line = own && timetable(game,city,to,hub,target);
      if (line) return line;
      continue;
    }
    const {x,y} = path[i], id = claims[key(path[i])];
    if (id===city.id) return lay(path[i]);
    if (!id && claims[key(path[i-1])]===city.id &&
        Object.values(claims).filter(v=>v===city.id).length < (2*city.level+1)**2) {
      const {unlockMoney,unlockWood,unlockStone} = game.config.territory;
      return {action:'unlock',params:{x,y},goal:'railLand',materials:{money:unlockMoney,wood:unlockWood,stone:unlockStone}};
    }
  }
}
