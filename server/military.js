import { randomUUID } from 'node:crypto';
import { warLease, warTargetBusy } from '../shared/war.js';
import { DEFAULT_POLICY, ESCORT_CARGO, equipmentCapacity, foodCapacity, upkeep } from '../shared/military.js';
import { accepting, joinEscort, supplierReward } from './military-cargo.js';
import { missionQuote, neutral, refreshTargets } from './military-routes.js';
import { recall, restoreCorps, tickCorps } from './military-turn.js';
export { botMilitarySupply, settleMilitaryCargo } from './military-cargo.js';

const fail = message => { throw new Error(message); };
const int = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
const mine = user => row => row.owner === user.id;

export function initMilitary(game) {
  game.state.military ??= { enabled:false, corps:[], targets:[], templates:[], reports:[] };
  const state = game.state.military;
  if (typeof state.enabled !== 'boolean' || !['corps','targets','templates','reports'].every(k => Array.isArray(state[k])) ||
      (!state.enabled && state.corps.length)) fail('存档损坏：军团状态无效 / Invalid corps state');
  for (const unit of state.corps) {
    game.city({id:unit.owner}, unit.cityId);
    if (!int(unit.capacity,4,40) || !int(unit.count,1,unit.capacity) || !int(unit.food,0,foodCapacity(unit.capacity)) ||
        !int(unit.equipment,0,equipmentCapacity(unit.capacity)) || !int(unit.morale,0,100) ||
        !['idle','waiting','march','guard','fight','return'].includes(unit.status) ||
        (!!unit.mission !== (unit.status !== 'idle'))) fail('存档损坏：军团编制无效 / Invalid corps data');
    unit.policy = checkPolicy(unit.policy);
  }
}

export function militaryWorkers(game, city) {
  const state = game.state.military;
  return state.enabled ? state.corps.reduce((total,c) => total + (c.cityId === city.id ? c.count : 0), 0) : 0;
}

export function militaryCityLocked(game, city) {
  const state = game.state.military;
  return state.enabled && state.corps.some(c => c.cityId === city.id || c.mission?.partnerCity === city.id ||
    (c.mission?.shipmentId && c.mission.supplyFrom === city.id) ||
    (c.mission?.kind === 'guard' && c.mission.target.id === city.id));
}

export function assertMilitaryCityFree(game, city) {
  if (militaryCityLocked(game, city)) fail('城池有军团或护送任务，请先召回、解散或等待结算 / Corps or escort still assigned');
}

export function militaryView(game, user) {
  const state = game.state.military;
  const escorts = state.enabled ? state.corps.filter(c => !mine(user)(c) && accepting(game, c)).map(c => ({
    corpsId:c.id, missionId:c.mission.id, name:c.name, cityId:c.cityId, ownerName:c.ownerName,
    target:c.mission.target, reward:supplierReward, cargo:ESCORT_CARGO
  })) : [];
  return {
    ...(user.role === 'root' && { worldCorpsCount:state.corps.length }),
    enabled:state.enabled, targets:state.enabled ? state.targets.filter(t => neutral(game,t) && !warTargetBusy(game.state,t.id)) : [],
    escorts, corps:state.corps.filter(mine(user)), templates:state.templates.filter(mine(user)),
    reports:state.reports.filter(mine(user))
  };
}

function checkPolicy(input={}, initial=DEFAULT_POLICY) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !Object.hasOwn(DEFAULT_POLICY,k))) fail('军团方针无效 / Invalid corps policy');
  const policy = { ...initial, ...input };
  for (const [k,v] of Object.entries(policy)) {
    if (typeof DEFAULT_POLICY[k] === 'boolean' ? typeof v !== 'boolean' : !int(v,0,k === 'budget' ? 10000 : 100)) {
      fail('军团方针超出范围 / Invalid policy value');
    }
  }
  return policy;
}

function checkedName(name) {
  if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 16) fail('名称须为 1–16 字 / Name must have 1–16 characters');
  return name.trim();
}

function recruitment(game, user, p, preview) {
  const city = game.city(user,p.cityId);
  game.ready(city);
  const count = p.count;
  if (!int(count,4,40)) fail('步兵为 4–40 人 / Recruit 4–40 infantry');
  const workers = game.workers(city), available = Math.max(0,game.available(city));
  const operating = game.operatingWorkers(city), demand = Math.max(1,game.operatingDemand(city));
  const before = Math.min(1,operating/demand), after = Math.max(0,Math.min(1,(operating-count)/demand));
  const cost = { money:count*4, equipment:equipmentCapacity(count), food:foodCapacity(count) };
  const limit = Math.max(0,operating-game.config.rules.civilWorkers*city.level);
  if (preview) return { workers, available, limit, shortage:Math.max(0,demand-operating+count),
    loss:Math.round((before-after)*1000)/10, cost, upkeep:upkeep(count) };
  if (city.salePrice) fail('挂牌城市不能征兵 / City listed for sale');
  if (!city.buildings.some(b => b.type === 'barracks' && !b.readyAt)) fail('请先建成兵营 / Complete a barracks first');
  if (count > limit) fail('需保留公务、施工和运输工人 / Not enough unreserved workers');
  const own = game.state.military.corps.filter(mine(user));
  if (own.length >= 8) fail('每人最多 8 个军团 / Maximum 8 corps');
  const name = checkedName(p.name || [...city.name].slice(0,13).join('') + '卫队');
  if (own.some(c => c.name === name)) fail('已有同名军团 / Corps name already in use');
  const policy = checkPolicy(p.policy);
  game.pay(city,cost,'military');
  const unit = { id:randomUUID(), owner:user.id, ownerName:city.ownerName, name, cityId:city.id,
    status:'idle', x:city.x, y:city.y, count, capacity:count, food:cost.food, equipment:cost.equipment,
    morale:100, policy, mission:null };
  game.state.military.corps.push(unit);
  return { id:unit.id };
}

function order(game, user, unit, p, preview) {
  const policy = checkPolicy(p.policy,unit.policy);
  const quote = missionQuote(game,user,unit,p);
  if (preview) return quote;
  const now = game.now(), cycle = game.config.rules.cycleSeconds*1000;
  const { path, steps, target } = quote;
  unit.policy = policy;
  unit.status = p.kind === 'escort' ? 'waiting' : steps ? 'march' : 'guard';
  unit.mission = {
    id:randomUUID(), kind:p.kind, target, path, step:0, steps, opposition:target.power, nextAt:now + cycle,
    spent:0, before:unit.count, used:{food:0,equipment:0}, reinforcements:0, reason:'', success:false
  };
  return { id:unit.id };
}

export function militaryAction(game, user, action, p) {
  const state = game.state.military;
  if (action === 'militaryMode') {
    if (user.role !== 'root') fail('需要 root 权限 / Root only');
    if (typeof p.enabled !== 'boolean') fail('世界模式无效 / Invalid world mode');
    if (!p.enabled && game.state.war?.enabled) fail('请先关闭联盟战争 / Disable alliance wars first');
    if (!p.enabled && state.corps.length) fail(`请先由各玩家解散全服剩余 ${state.corps.length} 支军团 / Players must disband ${state.corps.length} remaining corps first`);
    state.enabled = p.enabled;
    if (state.enabled) refreshTargets(game);
    return;
  }
  if (!state.enabled) fail('和平世界未开放军团 / Cooperative mode is disabled');
  const preview = action === 'militaryPreview';
  if (game.state.paused && !preview) fail('世界已暂停 / World paused');
  if (action === 'militaryRecruit' || (preview && Object.hasOwn(p,'count'))) return recruitment(game,user,p,preview);
  if (action === 'militarySupply' || (preview && !p.kind)) return joinEscort(game,user,p,preview);
  if (action === 'militaryTemplate') {
    const name = checkedName(p.name), policy = checkPolicy(p.policy);
    const owned = state.templates.filter(mine(user));
    const old = owned.find(t => t.name === name);
    if (old) old.policy = policy;
    else {
      if (owned.length >= 8) fail('最多 8 个方针模板 / Maximum 8 templates');
      state.templates.push({ owner:user.id, name, policy });
    }
    return;
  }
  const unit = state.corps.find(c => c.owner === user.id && c.id === p.corpsId);
  if (!unit) fail('找不到自己的军团 / Corps not found');
  if ((action==='militaryOrder'||preview||action==='militaryDisband') && warLease(game.state,unit.id))
    fail('请先撤销参战授权 / Withdraw the war pledge first');
  if (action === 'militaryOrder' || preview) return order(game,user,unit,p,preview);
  if (action === 'militaryPolicy') {
    unit.policy = checkPolicy(p.policy,unit.policy);
    return;
  }
  if (action === 'militaryRecall') return recall(game,unit);
  if (unit.status !== 'idle') fail('请先召回军团 / Recall the corps first');
  const city = game.city(user,unit.cityId);
  if (action === 'militaryResupply') return restoreCorps(game,unit,city);
  if (action === 'militaryDisband') {
    for (const key of ['equipment','food']) game.credit(city,key,unit[key],'escrow');
    state.corps.splice(state.corps.indexOf(unit),1);
    return;
  }
  fail('未知军团指令 / Invalid corps command');
}

export function tickMilitary(game, now) {
  const state = game.state.military;
  if (!state.enabled || game.state.paused) return;
  refreshTargets(game);
  for (const unit of state.corps) tickCorps(game,unit,now);
}
