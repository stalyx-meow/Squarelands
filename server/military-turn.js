import { ESCORT_CARGO, equipmentCapacity, foodCapacity, foodPerCycle, upkeep, replenishmentCost } from '../shared/military.js';
import { remoteSupply, supplierReward } from './military-cargo.js';
import { neutral } from './military-routes.js';
import { unpledge, warLease } from '../shared/war.js';

const cycle = game => game.config.rules.cycleSeconds * 1000;
const barracks = city => city.buildings.some(b => b.type === 'barracks' && !b.readyAt);

export function restoreCorps(game, unit, home) {
  const recruits = unit.capacity - unit.count;
  if (recruits && (!barracks(home) || game.operatingWorkers(home) - recruits < game.config.rules.civilWorkers * home.level)) {
    throw new Error('补员需兵营和足够工人 / Barracks and workers required');
  }
  const food = foodCapacity(unit.capacity), equipment = equipmentCapacity(unit.capacity);
  const cost = replenishmentCost(unit);
  if (!Object.values(cost).some(Boolean)) throw new Error('军团已满编且补给充足 / Already at full strength');
  game.pay(home,cost,'military');
  Object.assign(unit,{ food, equipment, morale:100, count:unit.capacity });
  return { id:unit.id, cost };
}

function addReport(game, city, details) {
  const state = game.state.military;
  const report = { ...details, owner:city.owner, cityId:city.id };
  if (report.reward) game.credit(city,'money',report.reward,'military');
  state.reports.unshift(report);
  let n = 0;
  state.reports = state.reports.filter(r => r.owner !== city.owner || ++n <= 40);
  game.log(`${report.name} · ${report.target.name} · ${report.reason[0]}`, city.owner);
}

// Single point of reward issuance. No views, policy changes or transit updates
// can deliver the same reward a second time.
function finish(game, unit, now) {
  const m = unit.mission;
  const home = game.city({id:unit.owner},unit.cityId);
  const common = { id:m.id, kind:m.kind, target:m.target, name:unit.name, time:now,
    success:m.success, reason:m.reason };
  if (m.partnerCity) {
    const source = game.city({id:m.partnerId},m.partnerCity);
    common.cargo = { ...ESCORT_CARGO };
    common.fee = m.fee;
    if (!m.success) {
      common.refunded = { goods:ESCORT_CARGO.goods, food:m.partnerFood };
      for (const [key,n] of Object.entries(common.refunded)) game.credit(source,key,n,'escrow');
    }
    addReport(game,source,{ ...common, role:'supplier', partner:unit.ownerName, spent:m.fee,
      reward:m.success ? supplierReward : 0 });
  }
  addReport(game,home,{ ...common, role:'guard', partner:m.partner, before:m.before, after:unit.count,
    spent:m.spent, used:m.used, reinforcements:m.reinforcements, reward:m.success ? m.target.reward : 0 });
  Object.assign(unit,{ status:'idle', mission:null, x:home.x, y:home.y });
}

export function withdraw(game, unit, now, reason, success=false) {
  const m = unit.mission;
  if (m.kind==='war') {
    const match=warLease(game.state,unit.id);
    if (match) unpledge(match,unit.id);
  }
  unit.status = 'return';
  Object.assign(m,{ reason, success, nextAt:now+cycle(game) });
  if (!m.step && !m.shipmentId) finish(game,unit,now);
}

export function recall(game,unit) {
  if (unit.status === 'idle' || unit.status === 'return') throw new Error('军团未出动或已在返程 / Already home or returning');
  withdraw(game,unit,game.now(),['主动撤回','Recalled']);
}

export function move(unit, direction) {
  const m = unit.mission;
  m.step += direction;
  const point = m.path[Math.round(m.step / m.steps * (m.path.length-1))];
  unit.x = point.x;
  unit.y = point.y;
}

export function condition(unit, projectedLoss=0) {
  const { policy, count, capacity, morale, food, mission } = unit;
  if (count-projectedLoss < Math.max(1,capacity*policy.minStrength/100)) return ['兵力将低于下限','Strength limit reached'];
  if (morale < policy.minMorale || !morale) return ['士气低于下限','Morale below limit'];
  if ((food+(mission.partnerFood || 0))*100 < foodCapacity(capacity)*policy.minSupply)
    return ['粮食低于补给下限','Rations below limit'];
}

function refill(game, unit, home, now, budget) {
  const { policy, capacity } = unit;
  const missing = {
    food:policy.autoSupply && unit.food <= foodCapacity(capacity)/2 ? foodCapacity(capacity)-unit.food : 0,
    equipment:policy.autoEquip ? equipmentCapacity(capacity)-unit.equipment : 0
  };
  for (const [key,amount] of Object.entries(missing)) {
    const n = Math.min(amount, Math.floor(home.stock[key]));
    if (!n) continue;
    game.pay(home,{[key]:n},'military');
    unit[key] += n;
  }
  if (policy.autoSupply && (unit.food < foodCapacity(capacity)/2 || (!unit.equipment && policy.autoEquip))) {
    remoteSupply(game,unit,home,now,budget);
  }
}

function reinforce(game, unit, home, budget) {
  if (!unit.policy.autoReinforce || unit.count === unit.capacity || !barracks(home)) return;
  const n = Math.min(unit.capacity-unit.count, Math.max(0,game.available(home)), Math.floor(Math.min(home.stock.money,budget)/4));
  if (!n) return;
  game.pay(home,{money:n*4},'military');
  unit.count += n;
  unit.mission.spent += n*4;
  unit.mission.reinforcements += n;
}

function clash(game,unit,now) {
  const m = unit.mission;
  const casualties = Math.max(1,Math.ceil(m.opposition/8));
  const warning = condition(unit,casualties);
  if (warning) return withdraw(game,unit,now,warning);
  // Deterministic combat: no random draws from map, view or network calls.
  m.opposition -= Math.max(1,Math.floor(unit.count * unit.morale / 100));
  unit.count -= casualties;
  unit.equipment--;
  m.used.equipment++;
  unit.morale = Math.max(0,unit.morale - casualties*8);
  if (m.opposition <= 0) {
    withdraw(game,unit,now,m.kind === 'escort' ? ['商队平安抵达','Caravan delivered'] : ['中立据点挑战成功','Neutral outpost secured'],true);
  }
}

export function tickCorps(game, unit, now) {
  const m = unit.mission;
  if (!m || (m.kind==='war' && unit.status!=='return') || now < m.nextAt || m.shipmentId) return;
  m.nextAt += cycle(game);
  if (unit.status === 'return') {
    // The return leg is included in the outbound cost. A penniless corps
    // can always get home and release the city lock.
    if (m.step > 0) move(unit,-1);
    if (!m.step) finish(game,unit,now);
    return;
  }
  if (m.kind !== 'guard' && !neutral(game,m.target)) {
    return withdraw(game,unit,now,['目标已不再中立','Target no longer neutral']);
  }
  if (unit.status === 'waiting') return;

  const home = game.city({id:unit.owner},unit.cityId);
  const cost = upkeep(unit.count), available = unit.policy.budget-cost;
  if (available < 0) return withdraw(game,unit,now,['军费超过每周期预算','Upkeep exceeds budget']);
  if (home.stock.money < cost) return withdraw(game,unit,now,[`${home.name} 军费不足`,`Insufficient funds at ${home.name}`]);
  const warning = condition(unit);
  if (warning) return withdraw(game,unit,now,warning);

  // Never debit upkeep while waiting for a military consignment. Its freight
  // was paid at dispatch and competes with reinforcements for this cycle.
  // A deployed garrison draws from the host city's stores. Payroll and
  // personnel remain assigned to the city where the corps was raised.
  const base = unit.status === 'guard' ? game.city({id:unit.owner},m.target.id) : home;
  delete m.shortage;
  refill(game,unit,base,now,available);
  if (m.shipmentId) return;
  const ration = foodPerCycle(unit.count);
  const partner = Math.min(m.partnerFood || 0,ration);
  if (unit.food < ration-partner || !unit.equipment) {
    const shortage = !unit.equipment ? ['装备','gear'] : ['粮食','food'];
    return withdraw(game,unit,now,[`${base.name} ${shortage[0]}不足 ${m.shortage || ''}`,`Insufficient ${shortage[1]} at ${base.name} ${m.shortage || ''}`]);
  }
  game.pay(home,{money:cost},'military');
  m.spent += cost;
  if (partner) m.partnerFood -= partner;
  unit.food -= ration-partner;
  m.used.food += ration-partner;
  if (unit.status === 'march') {
    move(unit,1);
    if (m.step === m.steps) unit.status = m.kind === 'guard' ? 'guard' : 'fight';
  } else if (unit.status === 'fight') {
    clash(game,unit,now);
  }
  // A successful final clash may replace losses. A retreat must stop spending.
  if (unit.mission && (unit.status !== 'return' || m.success)) reinforce(game,unit,home,available);
}
