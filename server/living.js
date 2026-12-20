import { QUARTER_SECONDS, EVENT_SECONDS, CENSUS_SECONDS, DEFAULT_CIVIC, CIVIC_CHOICES, POLICY_FEE, TAX, CALENDAR, EVENTS } from '../shared/living.js';
import { allianceOf } from '../shared/politics.js';
import { expandWorld } from './world.js';

const money = n=>Math.round(n*100)/100;
const clamp = n=>Math.max(0,Math.min(1,n));
const fail = message=>{throw new Error(message);};
const at = s=>s.lastTick + s.clock.offsetMs;
const agenda = index=>CALENDAR[index % CALENDAR.length];
const industrial = ['steelworks','machineFactory','chipFab'];

export function initLiving(game) {
  const s=game.state, now=at(s);
  s.living ??= {index:0,nextAt:now+(QUARTER_SECONDS-EVENT_SECONDS)*1000,censusAt:now+CENSUS_SECONDS*1000,
    active:null,history:[],cities:{},moves:[]};
}

function municipal(game,city) {
  const c=game.state.living?.cities[city.id];
  return c?.owner===city.owner?c:undefined;
}

function ensureCity(game,city) {
  return municipal(game,city) || (game.state.living.cities[city.id]={owner:city.owner,policy:{...DEFAULT_CIVIC},paid:{},version:0});
}

// A class is a subset of the population, not extra labor. Keep proportions
// between censuses so natural growth and migration do not create residents.
function distribution(city,c) {
  const size=Math.floor(city.population), shares=c?.shares || {};
  const counts={general:size};
  for(const k of ['skilled','commercial','academic']) {
    counts[k]=Math.floor(size*(shares[k]||0));
    counts.general-=counts[k];
  }
  return counts;
}

export function civicBudget(game,city) {
  const c=municipal(game,city), policy=c?.policy || DEFAULT_CIVIC;
  const merchants=distribution(city,c).commercial;
  return {tax:TAX[policy.tax],commerce:money(merchants*.18*(city.basicSupply??1)*(city.efficiency??1))};
}

export function livingEffects(game,city) {
  const c=municipal(game,city), policy=c?.policy || DEFAULT_CIVIC;
  const active=EVENTS[game.state.living?.active?.type];
  const output={...active?.output};
  const green=policy.green==='funded' && !!c.paid.green, relaxed=policy.green==='relaxed';
  const school=policy.education==='funded' && !!c.paid.education;
  const counts=distribution(city,c), size=Math.max(1,Math.floor(city.population));
  const boost=1+Math.min(.2,counts.skilled/size)+(relaxed ? .1 : 0);
  if(boost>1) for(const type of industrial) output[type]=boost;
  return {output,water:active?.water || 1,needs:active?.needs || {},
    comfort:({low:5,normal:0,high:-7}[policy.tax])+(green?3:relaxed?-4:0),
    education:school?1.5:1,emission:green ? .5 : relaxed?1.5:1,science:1+Math.min(.2,2*counts.academic/size)};
}

export function livingAction(game,user,action,p) {
  if(game.state.paused)fail('世界已暂停 / World paused');
  const city=game.city(user,p.cityId);
  game.ready(city);
  if(action==='livingPolicy')return changePolicy(game,city,p);
  if(action==='livingDeliver')return deliver(game,city,p);
  fail('未知民生指令 / Unknown civic action');
}

export function tickLiving(game,now,elapsed) {
  if(game.state.paused || !(elapsed>0))return;
  const s=game.state.living;
  if(now>=s.censusAt){
    s.censusAt+=(1+Math.floor((now-s.censusAt)/(CENSUS_SECONDS*1000)))*CENSUS_SECONDS*1000;
    census(game,now);
  }
  for(const city of game.state.cities){
    const c=municipal(game,city);
    if(city.readyAt)continue;
    if(c)fund(game,city,c,now);
    if(s.active)measure(s.active,city);
  }
  if(now>=s.nextAt)advanceSeason(game);
}

function changePolicy(game,city,{policy,version}) {
  const c=ensureCity(game,city);
  if(c.version!==version)fail('政策已变更，请重新查看 / Policy changed. Review the current settings.');
  if(!policy || Array.isArray(policy) || typeof policy!=='object' || Object.keys(policy).length!==4 ||
     Object.entries(CIVIC_CHOICES).some(([k,v])=>typeof policy[k]!=='string'||!Object.hasOwn(v.options,policy[k]))) {
    fail('城市政策无效 / Invalid city policy');
  }
  c.policy={...policy};
  c.version++;
  fund(game,city,c,game.now());
  return {version:c.version};
}

// Prepay rather than repeatedly rounding a tiny fraction on each tick. A
// player toggling a prepaid policy keeps its expiry, never a free renewal.
function fund(game,city,c,now) {
  for(const [key,reason] of [['education','educationBudget'],['green','greenPolicy']]) {
    if(c.paid[key]>now)continue;
    delete c.paid[key];
    if(c.policy[key]!=='funded' || city.stock.money<POLICY_FEE)continue;
    game.pay(city,{money:POLICY_FEE},reason);
    c.paid[key]=now+game.config.rules.cycleSeconds*1000;
  }
}

function prospects(game,city) {
  const levels={};
  for(const b of city.buildings) if(!b.readyAt)levels[b.type]=(levels[b.type]||0)+b.level;
  const school=Math.min(3,city.education || 0), hospital=Math.min(2,levels.hospital||0);
  const power=city.powerBalance?.shortfall>0 ? .4 : 1;
  const clean=clamp(1-(city.environment?.penalty||0)/15);
  const supplied=clamp(city.basicSupply??1)*clamp(city.efficiency??1);
  const freight=Math.min(2,(levels.station || 0)+(levels.airport || 0));
  const league=allianceOf(game.state,city.owner);
  const university=!!league&&game.state.league?.projects?.some(p=>p.type==='university'&&p.status==='complete'&&p.allianceId===league.id);
  const campus=Math.min(1,levels.laboratory||0);
  return {
    skilled:Math.min(.24,.07*school+.025*hospital)*power*supplied,
    commercial:Math.min(.2,.07*(levels.mall||0)+.03*freight)*supplied,
    academic:Math.min(.1,campus*(.02*school+.01*hospital)+(university ? .04 : 0))*clean*power*supplied
  };
}

function attraction(city) {
  const housing=city.housing || 0, jobs=city.budget?.employment || 0;
  return Math.round(city.comfort*.5+jobs*25+clamp((housing-city.population)/Math.max(1,housing)*4)*10+
    (city.basicSupply??1)*15);
}

function census(game,now) {
  const {living:s,cities}=game.state;
  const ids=new Set(cities.map(c=>c.id));
  for(const id of Object.keys(s.cities))if(!ids.has(id))delete s.cities[id];
  const pool=[];
  for(const city of cities){
    if(city.readyAt)continue;
    const c=ensureCity(game,city), next=prospects(game,city);
    const factor=c.policy.education==='funded'&&c.paid.education>=now ? .65 : .4;
    c.shares??={};
    for(const [k,goal] of Object.entries(next))c.shares[k]=(c.shares[k]||0)*(1-factor)+goal*factor;
    if(!city.salePrice&&c.policy.migration!=='closed')pool.push({city,score:attraction(city),mode:c.policy.migration});
  }
  pool.sort((a,b)=>b.score-a.score||a.city.id.localeCompare(b.city.id));
  const destinations=pool.filter(({city})=>city.housing-city.population>=1&&city.comfort>=60&&city.basicSupply>=.9);
  const moved=new Set();
  for(let i=pool.length-1;i>=0;i--){
    const {city:from,mode,score}=pool[i];
    if(moved.has(from.id)||from.population<=game.config.rules.minPopulation+1)continue;
    const recipient=destinations.find(({city:to,score:better,mode:other})=>!moved.has(to.id)&&better>=score+12&&
      (from.owner===to.owner||(mode==='open'&&other==='open')));
    if(!recipient) continue;
    const to=recipient.city;
    const {laborRatio,minPopulation}=game.config.rules, idle=game.available(from);
    if(idle<=0||!laborRatio)continue;
    const min=Math.max(minPopulation,(Math.floor(from.population*laborRatio)-idle)/laborRatio);
    const n=Math.floor(Math.min(3,from.population*.025,from.population-min,to.housing-to.population));
    if(n<=0)continue;
    from.population=money(from.population-n);
    to.population=money(to.population+n);
    moved.add(from.id);moved.add(to.id);
    s.moves.unshift({time:now,from:from.name,to:to.name,source:from.owner,destination:to.owner,fromId:from.id,toId:to.id,n});
  }
  s.moves.length=Math.min(160,s.moves.length);
}

// Expand at most one edge. At the world cap, survey an existing unclaimed
// area instead. A survey never changes occupied terrain or existing deposits.
function explore(game,index) {
  const {world,claims}=game.state, w=world.width,h=world.height, x=world.minX,y=world.minY;
  const edge=[{x:x+w-1,y:y+Math.floor(h/2)},{x:x+Math.floor(w/2),y:y+h-1},
    {x,y:y+Math.floor(h/2)},{x:x+Math.floor(w/2),y}][Math.floor(index/CALENDAR.length)%4];
  const policy=game.config.territory;
  const delta=(edge.x===x||edge.x===x+w-1)?h:w;
  if(w*h+delta*policy.expansion<=policy.maxTiles)expandWorld(world,[edge],{...policy,margin:1});
  const spare=world.tiles.filter(t=>!claims[t.x+','+t.y]&&!['ocean','river','lake'].includes(t.terrain));
  const distance=t=>(t.x-edge.x)**2+(t.y-edge.y)**2;
  const outside=t=>t.x<x||t.y<y||t.x>=x+w||t.y>=y+h;
  const site=spare.reduce((best,t)=>!best||Number(outside(t))>Number(outside(best))||
    (outside(t)===outside(best)&&distance(t)<distance(best))?t:best,null);
  if(!site)return {};
  const minerals=['rare','copper','iron'];
  const around=spare.filter(t=>Math.abs(t.x-site.x)<=2&&Math.abs(t.y-site.y)<=2&&!t.deposit);
  around.sort((a,b)=>Math.hypot(a.x-site.x,a.y-site.y)-Math.hypot(b.x-site.x,b.y-site.y));
  for(const [i,t] of around.slice(0,3).entries())t.deposit=minerals[i];
  if(around.length)world.revision++;
  return {x:site.x,y:site.y};
}

// Measure population while a city stays with its owner. A sale, demolition or
// newly founded city must not look like an event-driven exodus or growth.
function measure(event,city) {
  const previous=event.census[city.id];
  if(previous?.owner===city.owner){
    const item=event.impact[city.owner]??={population:0,minSupply:1};
    item.population=money(item.population+city.population-previous.population);
    item.minSupply=Math.min(item.minSupply,city.basicSupply??1);
  }
  event.census[city.id]={population:city.population,owner:city.owner};
}

function advanceSeason(game) {
  const s=game.state.living;
  if(s.active){
    const ended=s.active;
    delete ended.census;
    s.history.unshift({...ended,endedAt:ended.endsAt});
    s.history.length=Math.min(12,s.history.length);
    s.index++;
    s.active=null;
    s.nextAt=ended.endsAt+(QUARTER_SECONDS-EVENT_SECONDS)*1000;
    return;
  }
  const type=agenda(s.index), def=EVENTS[type];
  const site=type==='explore'?explore(game,s.index):{};
  const orders=Object.entries(def.orders).map(([resource,limit])=>({resource,limit,left:limit,
    price:Math.max(.01,money(game.config.prices[resource]*1.15)),version:0}));
  s.active={id:`${game.state.world.seed}/${s.index}`,type,startedAt:s.nextAt,endsAt:s.nextAt+EVENT_SECONDS*1000,
    orders,sales:{},impact:{},census:{},...site};
  for(const city of game.state.cities)if(!city.readyAt)measure(s.active,city);
  s.nextAt=s.active.endsAt;
  game.chronicle?.('event',{name:def.name[0],nameEn:def.name[1],description:def.summary[0],descriptionEn:def.summary[1],...site});
}

function deliver(game,city,{eventId,resource,amount,version}) {
  const event=game.state.living.active;
  if(!event||event.id!==eventId||event.endsAt<=game.now())fail('采购已结束 / Procurement closed');
  const order=event.orders.find(o=>o.resource===resource);
  if(!order||version!==order.version)fail('订单已变化，请重新确认 / Order changed. Please review again.');
  game.amount(amount);
  if(amount>order.left||amount>Math.floor(city.stock[resource]))fail('库存或订单余量不足 / Insufficient stock or order balance');
  const income=money(order.price*amount);
  game.pay(city,{[resource]:amount},'eventOrder');
  game.credit(city,'money',income,'eventOrder');
  order.left-=amount;
  order.version++;
  const sale=event.sales[city.owner]??={units:0,earnings:0,receipts:[]};
  sale.receipts.push({time:game.now(),income});
  sale.units+=amount;
  sale.earnings=money(sale.earnings+income);
  return {amount,income};
}

const publicEvent=(event,user)=>{
  const {id,type,startedAt,endsAt,endedAt,x,y,orders}=event;
  const def=EVENTS[type], impact=event.impact[user.id], sale=event.sales[user.id];
  const change=impact&&(impact.population>0?'+':'')+impact.population;
  const supply=impact&&Math.round(impact.minSupply*100);
  return {id,type,startedAt,endsAt,endedAt,x,y,orders,name:def.name[0],nameEn:def.name[1],
    summary:def.summary[0]+(impact?` 期间人口 ${change} · 最低民生供应 ${supply}%。`:''),
    summaryEn:def.summary[1]+(impact?` Population change ${change} · Lowest needs met ${supply}%.`:''),
    units:sale?.units||0,earnings:sale?.earnings||0};
};
export function livingView(game,user) {
  const s=game.state.living;
  const cities={};
  for(const city of game.state.cities)if(city.owner===user.id){
    const c=municipal(game,city);
    cities[city.id]={policy:c?.policy||DEFAULT_CIVIC,paid:c?.paid||{},version:c?.version||0,
      distribution:distribution(city,c),attraction:attraction(city),effects:livingEffects(game,city),
      commerce:civicBudget(game,city).commerce};
  }
  const nextIndex=s.index+(s.active?1:0);
  const nextAt=s.active?s.nextAt+(QUARTER_SECONDS-EVENT_SECONDS)*1000:s.nextAt;
  const moves=s.moves.filter(m=>m.source===user.id||m.destination===user.id).slice(0,8);
  return {index:s.index,seasonEnds:s.active?s.nextAt:s.nextAt+EVENT_SECONDS*1000,censusAt:s.censusAt,
    next:{type:agenda(nextIndex),at:nextAt},active:s.active&&publicEvent(s.active,user),cities,moves,
    history:s.history.map(e=>publicEvent(e,user))};
}

export function livingReport(game,user,afterSimTime) {
  if(!Number.isFinite(afterSimTime)||!game.state.living)return;
  const s=game.state.living;
  const events=s.history.filter(e=>e.endedAt>afterSimTime).map(e=>publicEvent(e,user));
  const migration=s.moves.reduce((n,m)=>m.time<=afterSimTime?n:
    n+(Number(m.destination===user.id)-Number(m.source===user.id))*m.n,0);
  let earnings=0;
  for(const e of [s.active,...s.history]){
    if(!e||e.endsAt<=afterSimTime)continue;
    for(const order of e.sales[user.id]?.receipts||[])if(order.time>afterSimTime)earnings+=order.income;
  }
  if(events.length||migration||earnings)return {events,migration,earnings:money(earnings)};
}
