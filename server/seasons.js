import { contact } from './relations.js';
import { randomUUID } from 'node:crypto';
import { GOALS, HONORS, SEASON_MS } from '../shared/seasons.js';
import { LANDMARKS } from '../shared/league.js';

const round = n => Math.round(n*100)/100;
const start = (number,at) => ({number,startAt:at,endAt:at+SEASON_MS,entries:{},links:{}});
export function initSeasons(game) {
  const s=game.state;
  s.seasons ??= {...start(1,s.lastTick+s.clock.offsetMs),goal:null,archives:[],history:[],badges:{},carriers:{},trends:{},hubs:{}};
}

// Allow-list public facts. Never copy proposals, balances or private messages into the timeline.
export function chronicle(game,kind,{name,nameEn,description,descriptionEn,x,y,owner,allianceId,projectId}) {
  const s=game.state, project=projectId&&s.league.projects.find(p=>p.id===projectId);
  const participant=s.alliances.find(a=>a.id===allianceId)?.name || s.cities.find(c=>c.owner===owner)?.ownerName;
  s.seasons.history.unshift({id:randomUUID(),kind,at:game.now(),season:s.seasons.number,name,
    nameEn:nameEn||LANDMARKS[project?.type]?.name[1]||name,participant,description,descriptionEn,x,y,projectId});
  // Keep unique landmarks and major achievements across seasons. Recurrent weather has its own archive.
  if(kind==='event') {
    let n=0;
    s.seasons.history=s.seasons.history.filter(e=>e.kind!=='event'||++n<=60);
  }
}
function entry(game,owner) {
  const s=game.state.seasons;
  if(s.entries[owner])return s.entries[owner];
  const cities=game.state.cities.filter(c=>c.owner===owner);
  return s.entries[owner]={owner,name:cities[0]?.ownerName||game.state.bots?.factions?.[owner]?.username||'—',
    grain:0,industry:0,builder:0,rail:0,links:0,partners:{},contracts:0,fulfilled:0,
    population:0,comfort:0,efficiency:0,seconds:0,goodLife:0,initial:cities.reduce((n,c)=>n+c.level,0),growth:0};
}
export function merit(game,owner,key,amount) {
  if(amount>0) {
    const e=entry(game,owner);
    e[key]=round(e[key]+amount);
  }
}
export function recordContract(game,ct,status) {
  if(ct.sellerOwner===ct.buyerOwner)return;
  contact(game,ct.sellerOwner,ct.buyerOwner,0,status);
  const e=entry(game,ct.sellerOwner);
  e.contracts++;
  if(status==='full')e.fulfilled++;
}
export function registerCarriers(game,sh,quote) {
  if(quote.mode!=='rail'||quote.military)return;
  const cities=game.state.cities, endpoints=[sh.from,sh.to].map(id=>cities.find(c=>c.id===id)?.owner);
  const owners=Object.keys(quote.service||{}).map(id=>cities.find(c=>c.id===id)?.owner).filter(id=>id&&!endpoints.includes(id));
  if(owners.length)game.state.seasons.carriers[sh.id]=[...new Set(owners)];
}
export function recordArrival(game,sh,to) {
  const s=game.state.seasons, carriers=s.carriers[sh.id]||[];
  delete s.carriers[sh.id];
  if(!to||!sh.received||(!sh.contractId&&!sh.offerId&&!sh.tenderId))return;
  const from=game.state.cities.find(c=>c.id===sh.from);
  if(!from||from.owner===to.owner)return;
  contact(game,from.owner,to.owner,sh.received);
  // First actual delivery only, across all cities, both directions and order types.
  const key=JSON.stringify([[from.owner,to.owner].sort(),sh.resource]);
  if(s.links[key])return;
  s.links[key]=true;
  if(['food','vegetables','meat'].includes(sh.resource))merit(game,from.owner,'grain',sh.received);
  for(const owner of carriers)merit(game,owner,'rail',sh.received);
  for(const [city,partner] of [[from,to],[to,from]]) {
    const e=entry(game,city.owner);
    e.links++;
    e.partners[partner.owner]=(e.partners[partner.owner]||0)+1;
    const hub=s.hubs[city.id]??={partners:{}};
    hub.partners[partner.owner]=true;
    if(!hub.announced && Object.keys(hub.partners).length>=3) {
      hub.announced=true;
      chronicle(game,'hub',city);
    }
  }
}
function result(e) {
  const efficiency=e.seconds?e.efficiency/e.seconds:0, partners=Object.values(e.partners);
  const commerce=partners.reduce((sum,count)=>sum+Math.min(2,count),0)*(e.contracts?e.fulfilled/e.contracts:1);
  const values={grain:e.grain,rail:e.rail,industry:e.industry,livable:e.population?e.comfort/e.population:0,commerce,builder:e.builder};
  return {values,efficiency,progress:{industry:round(e.industry*efficiency),livable:round(e.goodLife/60),commerce:e.links}};
}
function standings(s) {
  const boards=Object.fromEntries(Object.keys(HONORS).map(k=>[k,[]]));
  for(const e of Object.values(s.entries)) {
    const {values,efficiency}=result(e);
    for(const [key,value] of Object.entries(values)) {
      if(!value||(key==='livable'&&e.seconds<60))continue;
      const score=round(value*(.8+.15*efficiency+.05*e.growth));
      boards[key].push({owner:e.owner,name:e.name,score,value:round(value),efficiency:round(efficiency),growth:round(e.growth)});
    }
  }
  for(const list of Object.values(boards))list.sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)||a.owner.localeCompare(b.owner));
  return boards;
}
function close(game) {
  const s=game.state.seasons, boards=standings(s);
  // All players tied for first receive the title. Rewards are cosmetic only.
  const awards=Object.fromEntries(Object.entries(boards).map(([k,list])=>[k,list.filter(v=>v.score===list[0].score)]));
  const achievements={};
  if(s.goal)for(const e of Object.values(s.entries)) {
    const n=result(e).progress[s.goal];
    achievements[e.owner]=GOALS[s.goal].steps.filter(step=>n>=step).length;
  }
  s.archives.unshift({number:s.number,at:s.endAt,awards,goal:s.goal,achievements});
  chronicle(game,'season',{name:`第 ${s.number} 季`,nameEn:`Season ${s.number}`});
  Object.assign(s,start(s.number+1,s.endAt));
}
function factionTrend(game,city,level,comfort,now) {
  const s=game.state.seasons;
  const f=s.trends[city.owner]??={level,at:now};
  if(now-f.at<300000)return;
  const decline=level<f.level||comfort<35;
  const label=decline?'decline':level>f.level?'growth':comfort>=65?'stable':'steady';
  if(label!==f.label && (decline||label==='growth'||f.label==='decline')) {
    chronicle(game,'ai',{...city,description:decline?'经营承压':label==='growth'?'版图扩张':'逐步恢复',
      descriptionEn:decline?'In decline':label==='growth'?'Expanded':'Recovering'});
  }
  Object.assign(f,{level,label,at:now});
}
export function tickSeasons(game,now,elapsed) {
  const s=game.state.seasons, totals=new Map();
  for(const c of game.state.cities) {
    if(c.readyAt)continue;
    const total=totals.get(c.owner)||{city:c,population:0,comfort:0,efficiency:0,level:0};
    total.population+=c.population;
    total.comfort+=c.comfort*c.population;
    total.efficiency+=(c.efficiency||0)*c.population;
    total.level+=c.level;
    totals.set(c.owner,total);
  }
  for(const [owner,t] of totals) {
    const e=entry(game,owner);
    e.seconds+=elapsed;
    e.comfort+=t.comfort*elapsed;
    e.population+=t.population*elapsed;
    e.efficiency+=t.efficiency/Math.max(1,t.population)*elapsed;
    e.growth=Math.min(1,Math.max(0,t.level-e.initial)/Math.max(1,e.initial));
    const comfort=t.comfort/Math.max(1,t.population);
    if(comfort>=70)e.goodLife+=elapsed;
    if(game.state.bots?.factions?.[owner])factionTrend(game,t.city,t.level,comfort,now);
  }
  while(now>=s.endAt)close(game);
}
export function seasonAction(game,user,action,{goal,badge,before}) {
  const s=game.state.seasons;
  if(action==='seasonHistory') {
    const index=s.history.findIndex(e=>e.id===before);
    return index<0?[]:s.history.slice(index+1,index+51);
  }
  if(action==='seasonGoal' && user.role==='root' && (goal===null||typeof goal==='string'&&Object.hasOwn(GOALS,goal))) {
    s.goal=goal;
    game.log(`世界目标：${GOALS[goal]?.name[0]||'关闭'}`);
    return;
  }
  if(action==='seasonWear') {
    if(badge===null){delete s.badges[user.id];return;}
    if(typeof badge==='string' && Object.hasOwn(HONORS,badge) && s.archives.some(a=>a.awards[badge].some(v=>v.owner===user.id))) {
      s.badges[user.id]=badge;
      return;
    }
  }
  throw new Error('无权操作或荣誉未解锁 / Unauthorized or title unavailable');
}
const archiveView=({achievements,...a},id)=>({...a,stage:achievements[id]||0});
export function seasonReport(game,user,after) {
  if(!Number.isFinite(after))return;
  const s=game.state.seasons;
  const results=s.archives.filter(a=>a.at>after).map(a=>archiveView(a,user.id));
  const news=s.history.filter(e=>e.at>after&&e.kind!=='event'&&e.kind!=='season').slice(0,5);
  if(results.length||news.length)return {results,news};
}
export function seasonView(game,user) {
  const s=game.state.seasons, me=s.entries[user.id];
  const boards=standings(s);
  for(const [k,list] of Object.entries(boards))boards[k]=list.slice(0,5).concat(list.slice(5).filter(v=>v.owner===user.id));
  const titles=Object.keys(HONORS).filter(k=>s.archives.some(a=>a.awards[k].some(v=>v.owner===user.id)));
  return {number:s.number,startAt:s.startAt,endAt:s.endAt,goal:s.goal,boards,badges:s.badges,titles,
    progress:me?result(me).progress:{},history:s.history.slice(0,30),older:s.history.length>30,
    archives:s.archives.slice(0,12).map(a=>archiveView(a,user.id))};
}
