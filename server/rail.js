import { randomUUID } from 'node:crypto';
import { RESOURCES } from '../shared/config.js';
import { storageGroup } from '../shared/storage.js';
import { TRACK, trackCost, MAX_RAIL_ITEMS, MAX_RAIL_FEE, MIN_INTERVAL, MAX_INTERVAL } from '../shared/rail.js';
import { commitDispatch, previewDispatch } from './cargo.js';
import { botLoadLimit } from './bot-rail.js';
import { techIds } from './research.js';
import { allianceOf, treaty } from '../shared/politics.js';

const fail = message => { throw new Error(message); };
const integer = (n, low, high) => Number.isSafeInteger(n) && n >= low && n <= high;
const position = ({x,y}) => x + ',' + y;
const station = b => b.type === 'station' && !b.readyAt;
const defaultPolicy = { access:'permit', fee:0 };
const policy = (state, city) => {
  const saved = state.railway.policies[city.id];
  return saved?.owner === city.owner ? saved : defaultPolicy;
};

export function initRail(state) {
  state.railway ??= { policies:{}, agreements:[], schedules:[] };
}

export function releaseRailCity(game, city) {
  const network = game.state.railway;
  delete network.policies[city.id];
  network.agreements = network.agreements.filter(a => a.cityId !== city.id);
  network.schedules = network.schedules.filter(line => line.cityId !== city.id && line.to !== city.id);
}

// Fees apply once per third-party city, even if a line crosses it more than
// once. Both trading parties must have access. A negotiated rate stays fixed.
export function railFee(state, city, owners) {
  const {access, fee} = policy(state,city);
  if (access === 'public') return fee;
  if (access !== 'permit') return null;
  let price = 0;
  for (const owner of owners) {
    const pass = state.railway.agreements.find(a => a.cityId === city.id && a.operator === city.owner &&
      a.player === owner && a.approved);
    if (!pass && !treaty(state,allianceOf(state,city.owner),allianceOf(state,owner),'transit')) return null;
    price = Math.max(price,pass?.fee??fee);
  }
  return price;
}

export function usedSlots(game) {
  const occupied = new Map();
  for (const trip of game.state.shipments) {
    if (trip.mode !== 'rail' || trip.status !== 'transit') continue;
    for (const k of new Set(trip.path.map(position))) occupied.set(k, (occupied.get(k) || 0) + 1);
  }
  return occupied;
}

// All routes, including civilian and cooperative supplies, use the same slots.
// A quote alone never holds capacity. Delivery frees slots without a second ledger.
export function validateRail(game, quote) {
  if (quote.mode !== 'rail') return;
  const used = usedSlots(game);
  for (const p of quote.path) {
    const k = position(p), track = game.state.rails[k];
    if (!track || (used.get(k) || 0) >= (track.level || 1))
      fail('铁路已中断或运力已满，请重新报价 / Track unavailable. Request a new quote.');
  }
}

export function settleRail(game, quote) {
  for (const [cityId, fee] of Object.entries(quote.service || {})) {
    if (fee) game.credit(game.state.cities.find(c => c.id === cityId), 'money', fee, quote.mode==='sea'?'portService':'railService');
  }
}

function manageAccess(game, user, action, p) {
  const {state} = game, network = state.railway;
  if (action === 'railPolicy') {
    const c = game.city(user,p.cityId);
    game.ready(c);
    if (!['private','permit','public'].includes(p.access) || !integer(p.fee,0,MAX_RAIL_FEE))
      fail('通行方式或服务费无效 / Invalid access policy or fee');
    network.policies[c.id] = { owner:user.id, access:p.access, fee:p.fee };
    if (p.access !== 'permit') network.agreements = network.agreements.filter(a => a.cityId !== c.id);
    return;
  }
  if (action === 'railRequest') {
    const c = state.cities.find(c => c.id === p.targetId);
    if (!c || c.owner === user.id || c.readyAt || !state.cities.some(v => v.owner === user.id && !v.readyAt))
      fail('请选择其他玩家的已建成城市 / Select a completed city of another player');
    const terms = policy(state,c);
    if (terms.access !== 'permit' || !integer(p.fee,0,terms.fee))
      fail('线路条款已变，请重新确认 / Check the current terms');
    if (network.agreements.some(a => a.cityId === c.id && a.player === user.id))
      fail('已申请或已获准 / Request or permit already exists');
    if (network.agreements.filter(a => a.player === user.id && !a.approved).length >= 32)
      fail('待处理申请过多 / Too many pending requests');
    network.agreements.push({id:randomUUID(),cityId:c.id,operator:c.owner,player:user.id,fee:p.fee,approved:false});
    return;
  }
  const request = network.agreements.find(a => a.id === p.requestId);
  const c = request && state.cities.find(c => c.id === request.cityId);
  if (!c || c.owner !== request.operator || ![c.owner,request.player].includes(user.id))
    fail('没有可操作的通行请求 / Permit not found');
  if (action === 'railResponse') {
    if (c.owner !== user.id || request.approved || typeof p.approve !== 'boolean')
      fail('只有运营方能处理未决申请 / Only the operator may process pending requests');
    if (p.approve) { request.approved = true; return; }
  }
  network.agreements = network.agreements.filter(a => a.id !== request.id);
}

function upgrade(game, user, city, {x,y,level,expectedCount}) {
  if (!integer(level,2,4)) fail('无效的轨道等级 / Invalid track grade');
  const tech = TRACK[level].tech;
  if (tech && !techIds(game,user.id).includes(tech))
    fail('请先完成前置交通科技 / Research the required transport technology first');
  const {claims,rails} = game.state;
  let keys;
  if (x == null && y == null) keys = Object.keys(rails);
  else {
    if (!Number.isInteger(x) || !Number.isInteger(y)) fail('无效的地块 / Invalid tile');
    keys = [position({x,y})];
  }
  keys = keys.filter(k => claims[k] === city.id && rails[k] && (rails[k].level || 1) === level - 1);
  if (!keys.length || (expectedCount !== undefined && keys.length !== expectedCount))
    fail('可升级的轨道已变化 / No matching track or track count changed');
  game.pay(city,trackCost(level,keys.length),'construction');
  for (const k of keys) rails[k].level = level;
}

function timetable(game, user, city, p) {
  const {schedules} = game.state.railway;
  const to = game.city(user,p.to);
  game.ready(to);
  if (to.id === city.id) fail('请选择另一座城市 / Pick another city');
  const platform = (c,id) => c.buildings.find(b => station(b) && (id === undefined || id === b.id) &&
    game.state.rails[position(b)])?.id;
  const fromStation = platform(city,p.fromStation), toStation = platform(to,p.toStation);
  if (!fromStation || !toStation) fail('两端需有建成且已铺轨的车站 / Both stations must be complete and on track');
  const {interval,minLoad,capacity,feeCap=100} = p;
  if (!integer(interval,MIN_INTERVAL,MAX_INTERVAL) || !integer(capacity,1,game.config.trade.maxAmount) ||
    !integer(minLoad,1,capacity) || !integer(feeCap,0,1000000))
    fail('发车间隔、装载量或费用上限无效 / Invalid interval, load or fee limit');
  if (!Array.isArray(p.items) || !integer(p.items.length,1,MAX_RAIL_ITEMS))
    fail('请检查货物种类 / Check the cargo list');
  const keys = new Set();
  const items = p.items.map(item => {
    const {resource,amount} = item || {};
    if (typeof resource !== 'string' || !Object.hasOwn(RESOURCES,resource) ||
      ['money','power'].includes(resource) || keys.has(resource))
      fail('物资须可运输且不重复，不能选资金 / Use unique physical goods');
    game.amount(amount);
    keys.add(resource);
    return {resource,amount};
  });
  if (items.reduce((n,v)=>n+v.amount,0) < minLoad)
    fail('计划货量不足最低装载量 / Planned load below the minimum');
  const previous = schedules.find(line => line.owner === user.id && line.cityId === city.id &&
    line.to === to.id && line.fromStation === fromStation && line.toStation === toStation);
  if (p.lineId !== undefined && previous?.id !== p.lineId)
    fail('原班次已失效，请新建线路 / Schedule changed. Create a new line.');
  const settings = {interval,minLoad,capacity,feeCap,items};
  if (previous) {
    if (previous.interval !== interval) previous.nextAt = game.now()+interval*1000;
    Object.assign(previous,settings);
    return;
  }
  if (schedules.filter(line => line.cityId === city.id).length >= Math.min(game.config.trade.maxTransferRules,32))
    fail('本站班次已满 / Schedule limit reached');
  schedules.push({id:randomUUID(),owner:user.id,cityId:city.id,to:to.id,fromStation,toStation,
    ...settings,nextAt:game.now()+interval*1000,enabled:true});
}

export function railManagement(game, user, action, p) {
  if (['railPolicy','railRequest','railResponse','railRevoke'].includes(action)) {
    manageAccess(game,user,action,p);
    return true;
  }
  if (!['railUpgrade','railSchedule','railToggle','railDelete'].includes(action)) return false;
  const city = game.city(user,p.cityId);
  game.ready(city);
  if (action === 'railUpgrade') upgrade(game,user,city,p);
  else if (action === 'railSchedule') timetable(game,user,city,p);
  else {
    const network = game.state.railway;
    const line = network.schedules.find(v => v.id === p.lineId && v.owner === user.id && v.cityId === city.id);
    if (!line) fail('班次不存在 / Schedule not found');
    if (action === 'railDelete') network.schedules = network.schedules.filter(v => v !== line);
    else {
      if (typeof p.enabled !== 'boolean') fail('无效的班次状态 / Invalid schedule status');
      if (p.enabled && !line.enabled) line.nextAt = game.now() + line.interval*1000;
      line.enabled = p.enabled;
    }
  }
  return true;
}

function loadManifest(game, line, from, to, managed) {
  const cargo = {}, assigned = {};
  let room = Math.min(line.capacity,game.config.trade.maxAmount);
  for (const {resource,amount} of line.items) {
    const group = storageGroup(resource);
    const available = managed ? botLoadLimit(game,from,to,resource) : from.stock[resource];
    const n = Math.floor(Math.min(amount,available,room,game.room(to,resource)-(assigned[group] || 0)));
    if (n < 1) continue;
    cargo[resource] = n;
    assigned[group] = (assigned[group] || 0)+n;
    room -= n;
    if (!room) break;
  }
  return cargo;
}

export function tickRail(game, now) {
  const {state} = game;
  if (state.paused || !state.railway.schedules.length) return;
  const cities = new Map(state.cities.map(c => [c.id,c]));
  state.railway.schedules = state.railway.schedules.filter(line =>
    cities.get(line.cityId)?.owner === line.owner && cities.get(line.to)?.owner === line.owner);
  for (const line of state.railway.schedules) {
    if (!line.enabled || now < line.nextAt) continue;
    const from = cities.get(line.cityId), to = cities.get(line.to);
    // Advance to the next clock slot. Missed or empty departures incur no debt.
    const interval = line.interval*1000;
    line.nextAt += (Math.floor((now-line.nextAt)/interval)+1)*interval;
    const bot = state.bots?.factions[line.owner], task = bot?.plans[from.id];
    if (bot && (!state.bots.enabled || bot.paused || bot.trade===false || !task)) continue;
    if (task && now >= task.periodAt + game.config.rules.cycleSeconds*1000) {
      task.spent = 0;
      task.periodAt = now;
    }
    const reserve = task ? Math.max(task.reserve, from.stock.money-(task.limit-task.spent)) : 0;
    const cargo = loadManifest(game,line,from,to,bot?.trade);
    const amount = Object.values(cargo).reduce((a,b)=>a+b,0);
    if (amount < line.minLoad) { line.last = {at:now,status:'low',amount}; continue; }
    let prepared;
    try {
      prepared = previewDispatch(game,from,to,cargo,reserve,null,line);
    } catch (err) {
      const status = err.message.includes('工人') ? 'crew' : err.message.includes('运费') ? 'funds'
        : err.message.includes('禁运') ? 'embargo' : 'blocked';
      line.last = {at:now,status,amount:0};
      continue;
    }
    // Only preflight failures may skip a slot. Actual settlement errors must
    // reach the simulation transaction so its rollback restores every account.
    const sh = commitDispatch(game,from,to,cargo,now,'transfer',prepared);
    if (task) task.spent = Math.round((task.spent+sh.fee)*100)/100;
    sh.lineId = line.id;
    line.last = {at:now,status:sh.mode,amount,fee:sh.fee};
  }
}

export function railView(game,user) {
  const {railway,rails,claims,cities} = game.state;
  const counts = new Map(), hubs = [], policies = {};
  for (const [key,track] of Object.entries(rails)) {
    const id = claims[key];
    if (!counts.has(id)) counts.set(id,[0,0,0,0]);
    counts.get(id)[(track.level || 1)-1]++;
  }
  for (const city of cities) {
    const {access,fee} = policy(game.state,city);
    const tracks = counts.get(city.id) || [0,0,0,0];
    const platforms = city.buildings.filter(b => station(b) && rails[position(b)]);
    if (!tracks.some(Boolean) && city.owner !== user.id && !railway.policies[city.id]) continue;
    policies[city.id] = {access,fee,tracks};
    for (const b of platforms) {
      const {x,y} = b;
      const adjacent = [[x+1,y],[x-1,y],[x,y+1],[x,y-1]].filter(([xx,yy])=>rails[position({x:xx,y:yy})]).length;
      if (platforms.length > 1 || adjacent > 1) hubs.push({cityId:city.id,x,y});
    }
  }
  return {
    policies,hubs,
    schedules:railway.schedules.filter(line => line.owner === user.id),
    agreements:railway.agreements.filter(a => a.operator === user.id || a.player === user.id)
  };
}
