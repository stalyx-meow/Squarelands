import { TRACK } from '../shared/rail.js';
import { Heap, transitPolicy } from './routing.js';
import { railFee, usedSlots } from './rail.js';
import { allianceOf, treaty } from '../shared/politics.js';

const key = (x,y) => x+','+y;
const at = p => key(p.x,p.y);

// Search the physical network, not the road grid. A city's staffed stations
// connect via its common warehouse, with a separate handling leg between them.
export function railRoute(game, from, to, starts, ends, stations, diagnostics, plan) {
  if (plan) {
    starts = starts.filter(b => b.id === plan.fromStation);
    ends = ends.filter(b => b.id === plan.toStation);
  }
  if (!starts.length || !ends.length) {
    if (plan && !diagnostics.length) diagnostics.push({zh:'指定车站未运营或未铺轨', en:'Selected station offline or off track'});
    return;
  }
  const {state, config:{transport}} = game;
  const cities = new Map(state.cities.map(c => [c.id,c]));
  const endpoints = new Set([from.owner, to.owner]);
  const target = new Set(ends.map(at)), used = usedSlots(game);
  const queue = new Heap(), previous = new Map(), times = new Map();
  const serviced = new Map(), transfers = new Map(), stops = new Set();
  let busy = false, denied = false;

  // A completed line joins the two station groups, including intermediate
  // interchanges. Both terminals still require service and a free track slot.
  const links = new Map();
  for (const p of state.league?.projects||[]) {
    if(p.status!=='complete'||p.type!=='rail')continue;
    const owner=state.alliances.find(a=>a.id===p.allianceId);
    const start=cities.get(p.cityId), end=cities.get(p.to);
    if(!start || !end || !owner?.members.includes(start.owner) || !owner.members.includes(end.owner))continue;
    if([...endpoints].some(id=>!owner.members.includes(id)&&!treaty(state,owner,allianceOf(state,id),'transit')))continue;
    for(const a of stations(start))for(const b of stations(end)){
      const length=Math.hypot(a.x-b.x,a.y-b.y)*(p.route==='tunnel'?1:1.5);
      for(const [u,v] of [[a,b],[b,a]]){
        if(!links.has(at(u)))links.set(at(u),[]);
        links.get(at(u)).push({v,length});
      }
    }
  }

  function terms(city) {
    if (!serviced.has(city.id)) {
      const policy = transitPolicy(city, from, to, state);
      const fee = endpoints.has(city.owner) ? 0 : railFee(state, city, endpoints);
      if (policy.embargo || fee == null) denied = true;
      serviced.set(city.id, {allowed: !policy.embargo && fee != null, fee, tariff:policy.tariff});
    }
    return serviced.get(city.id);
  }
  function visit(x, y, time, prev, transfer = false, corridor = 0) {
    const k = key(x,y), track = state.rails[k];
    if (!track || (times.get(k) ?? Infinity) <= time) return;
    const city = cities.get(state.claims[k]);
    if (city ? !terms(city).allowed : !endpoints.has(track.owner)) return;
    if ((used.get(k) || 0) >= (track.level || 1)) { busy = true; return; }
    previous.set(k, {x,y,prev,transfer,corridor});
    times.set(k,time);
    queue.push([time,k]);
  }
  for (const b of starts) visit(b.x,b.y,0,null);
  let goal;
  while (queue.values.length) {
    const [time,k] = queue.pop();
    if (time !== times.get(k)) continue;
    if (target.has(k)) { goal=k; break; }
    const {x,y} = previous.get(k);
    const level = state.rails[k].level || 1;
    for (const [xx,yy] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]) {
      const n = state.rails[key(xx,yy)];
      if (!n) continue;
      const edge = TRACK[Math.min(level, n.level || 1)];
      visit(xx,yy,time + transport.railSeconds*edge.time,k);
    }
    for (const {v,length} of links.get(k)||[]) visit(v.x,v.y,time+transport.railSeconds*length*.6,k,false,length);
    const city = cities.get(state.claims[k]);
    if (!city || city.id === from.id || city.id === to.id) continue;
    if (!transfers.has(city.id)) {
      const platforms = stations(city);
      for (const b of platforms) stops.add(at(b));
      transfers.set(city.id,platforms);
    }
    // Only the first reached platform needs to expand this same-cost shortcut.
    if (stops.has(k)) {
      for (const b of transfers.get(city.id)) visit(b.x,b.y,time+2,k,true);
      transfers.set(city.id,[]);
    }
  }
  if (!goal) {
    if (busy) diagnostics.push({zh:'铁路运力已满',en:'All train slots occupied'});
    if (denied) diagnostics.push({zh:'沿线缺少通行许可或有禁运',en:'Transit permit missing or embargo in effect'});
    if (!busy && !denied) diagnostics.push({zh:'铁路线路不连通',en:'Railway disconnected'});
    return;
  }
  const path = [], tolls = {}, service = {}, hubs = [];
  let weighted = 0, distance = 0, loadFactor = Infinity;
  for (let k=goal; k; ) {
    const {x,y,prev,transfer,corridor} = previous.get(k);
    const level = state.rails[k].level || 1;
    loadFactor = Math.min(loadFactor,TRACK[level].load);
    if (prev) {
      weighted += corridor ? corridor*.6 : transfer ? 1 : TRACK[Math.min(level,state.rails[prev].level || 1)].fare;
      distance+=corridor||1;
    }
    const city = cities.get(state.claims[k]);
    if (city && !endpoints.has(city.owner)) {
      tolls[city.id] = terms(city).tariff;
      service[city.id] = terms(city).fee;
    }
    if (stops.has(k)) hubs.push({cityId:city.id,x,y});
    path.push(transfer ? {x,y,transfer:true} : {x,y});
    k = prev;
  }
  path.reverse();
  hubs.reverse();
  return {
    mode:'rail',path,distance,tolls,service,hubs,loadFactor,
    serviceFee:Object.values(service).reduce((total,n) => total+n,0),
    seconds:transport.railBaseSeconds + times.get(goal),
    feeMultiplier:transport.railFeeMultiplier * (weighted / Math.max(1,distance))
  };
}
