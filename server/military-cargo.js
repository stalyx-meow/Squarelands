import { ESCORT_CARGO, equipmentCapacity, foodCapacity } from '../shared/military.js';
import { RESOURCES } from '../shared/config.js';
import { allianceOf, playerPolicy } from '../shared/politics.js';
import { neutral } from './military-routes.js';
import { WAR_PRICE, WAR_RATIONS, warActive } from '../shared/war.js';

const fail = message => { throw new Error(message); };
export const supplierReward = 160;

export function accepting(game, unit) {
  return unit.status === 'waiting' && !unit.mission.partnerCity && neutral(game, unit.mission.target);
}

// These loads have a fixed receiver and size. They go into a deployed corps'
// pack or caravan manifest, never the public warehouse. Freight still competes
// for workers, train slots and access and pays the same fees as civilian cargo.
function plan(game, from, to, cargo, budget) {
  game.ready(from);
  game.ready(to);
  if (from.salePrice) fail('挂牌城市不能承接补给 / Supply city listed for sale');
  if (from.owner !== to.owner && (playerPolicy(game.state, from, to.owner).embargo ||
      playerPolicy(game.state, to, from.owner).embargo)) fail('双方存在禁运 / Embargo in effect');
  for (const [key,n] of Object.entries(cargo)) {
    game.amount(n);
    if (from.stock[key] < n) fail(`${from.name} ${RESOURCES[key][0]}不足 / Insufficient ${key} (${n})`);
  }
  const resource = Object.keys(cargo)[0], amount = Object.values(cargo).reduce((a,b) => a+b, 0);
  const workers = game.transportAvailable(from);
  // The supplier cannot spend fuel stored in another player's city.
  const origin = from.owner === to.owner ? from : { ...from, buildings: from.buildings.filter(b => b.type !== 'airport') };
  const quote = game.transportQuote(origin, to, resource, amount, Math.min(from.stock.money, budget), workers, cargo);
  if (quote.workers > workers) fail(`${from.name} 运输工人不足 / Freight workers needed: ${quote.workers}`);
  if (quote.fee > Math.min(from.stock.money, budget)) fail(`${from.name} 运费或军费预算不足 / Freight budget: ${quote.fee}`);
  return { from, to, cargo, resource, amount, quote };
}

function launch(game, unit, order, now) {
  const { from, to, cargo, resource, amount, quote } = order;
  const trip = game.transport(from, to, resource, amount, from, now, { ...quote, military:true, cargo });
  game.pay(from, cargo, 'military');
  Object.assign(trip, { military:true, corpsId:unit.id, cargo:{ ...cargo } });
  Object.assign(unit.mission, { shipmentId:trip.id, supplyAt:trip.arriveAt, supplyFrom:from.id, supplyTo:to.id, inbound:{ ...cargo } });
  return { id:unit.id, shipmentId:trip.id, fee:trip.fee, cargo:{ ...cargo } };
}

function offer(game, unit, from, budget) {
  if (!unit || unit.owner === from.owner || !accepting(game, unit)) fail('护送邀请已失效 / Escort invitation unavailable');
  const to = game.city({id:unit.owner}, unit.cityId);
  return plan(game, from, to, ESCORT_CARGO, budget);
}

function accept(game, unit, order, now) {
  const receipt = launch(game, unit, order, now);
  Object.assign(unit.mission, { partner:order.from.ownerName, partnerCity:order.from.id,
    partnerId:order.from.owner, fee:receipt.fee, partnerFood:0 });
  return receipt;
}

export function joinEscort(game, user, { corpsId, cityId, expectedFee, expectedService, expectedMode, missionId }, preview) {
  const unit = game.state.military.corps.find(c => c.id === corpsId);
  if (missionId !== undefined && missionId !== unit?.mission?.id) fail('护送任务已变化 / Escort changed');
  const from = game.city(user, cityId);
  const order = offer(game, unit, from, Infinity);
  const { mode, fee, workers, seconds, freight, serviceFee=0, path } = order.quote;
  if (preview) return { mode, fee, workers, freight, serviceFee, tariffs:fee-freight-serviceFee, path,
    seconds:Math.max(1, Math.ceil(seconds)), cargo:order.cargo, reward:supplierReward };
  if ((expectedFee !== undefined && expectedFee !== fee) || (expectedService !== undefined && expectedService !== serviceFee)
      || (expectedMode !== undefined && expectedMode !== mode)) fail('运费或路线已变化，请重新确认 / Freight or route changed');
  return accept(game, unit, order, game.now());
}

export function botMilitarySupply(game, user, city, now, budget=Infinity) {
  if (game.state.paused || !game.state.military.enabled || user.id !== city.owner || city.readyAt ||
      city.salePrice || !(budget >= 0)) return null;
  // Only participating AI factions may fill one profitable war contract per
  // match. This path is never used for civilian stewardship.
  const faction=game.state.bots?.factions[user.id];
  if (game.state.war?.enabled && game.state.bots?.enabled && faction?.trade && !faction.paused) {
    const id=allianceOf(game.state,user.id)?.id;
    const reserve=Math.max(city.supplyThresholds?.food||0,city.population*game.config.needs.food*4);
    const margin=WAR_PRICE-WAR_RATIONS.food*game.config.prices.food;
    if (id && city.stock.food-WAR_RATIONS.food>=reserve && margin>0) {
      for (const m of game.state.war.matches) {
        if (!warActive(m) || (game.settlementWallTime??game.state.lastTick)>=m.endAt) continue;
        const side=m.sides.find(s=>s.allianceId===id);
        if (!side || side.deliveries.some(d=>d.owner===user.id) || !neutral(game,m.target)) continue;
        const limit=Math.min(budget,margin-0.01);
        try { warSupply(game,city,m,side,{},true,limit); } catch { continue; }
        return warSupply(game,city,m,side,{},false,limit);
      }
    }
  }
  // Protect four civilian cycles and decline unprofitable routes.
  let value = 0;
  for (const [key,n] of Object.entries(ESCORT_CARGO)) {
    const reserve = Math.max(city.supplyThresholds?.[key] || 0, city.population * game.config.needs[key] * 4);
    if (city.stock[key] - n < reserve) return null;
    value += n * game.config.prices[key];
  }
  if (value >= supplierReward) return null;
  const { corps } = game.state.military;
  const start = city.escortCursor || 0;
  let checks = 0;
  for (let i=0; i<corps.length && checks<3; i++) {
    const index = (start+i)%corps.length, unit = corps[index];
    if (unit.owner === user.id || !accepting(game, unit)) continue;
    // Keep the work bounded without letting three unreachable escorts block
    // all other requests on every subsequent decision.
    city.escortCursor = (index+1)%corps.length;
    checks++;
    let order;
    try { order = offer(game, unit, city, Math.min(budget, supplierReward - value)); }
    catch { continue; }
    return accept(game, unit, order, now);
  }
  return null;
}

// Search own depots only after local reserves are exhausted. A manifest in
// transit already owns its requisition, so ticks and reconnects cannot resend it.
export function remoteSupply(game, unit, home, now, budget) {
  const m = unit.mission;
  if (m.shipmentId || !unit.policy.autoSupply) return;
  const cargo = {};
  if (unit.food < foodCapacity(unit.capacity) / 2) cargo.food = foodCapacity(unit.capacity) - unit.food;
  if (unit.policy.autoEquip && !unit.equipment) cargo.equipment = equipmentCapacity(unit.capacity);
  if (!Object.keys(cargo).length) return;
  for (const city of game.state.cities) {
    if (city.owner !== home.owner || city.id === home.id || city.readyAt || city.salePrice) continue;
    if (Object.entries(cargo).some(([k,n]) => city.stock[k] - n <
      Math.max(city.supplyThresholds?.[k] || 0, (game.config.needs[k] || 0) * city.population * 2))) continue;
    let order;
    try { order = plan(game, city, home, cargo, budget); }
    catch (error) { m.shortage = `${city.name} → ${home.name} · ${error.message}`; continue; }
    const receipt = launch(game, unit, order, now);
    m.spent += receipt.fee;
    m.shortage = '';
    return;
  }
}

export function settleMilitaryCargo(game, sh) {
  if (!sh.military) return false;
  if (sh.status !== 'transit') return true;
  if (sh.warId) {
    const m=game.state.war.matches.find(r=>r.id===sh.warId);
    const side=m?.sides.find(s=>s.cityId===sh.to);
    const from=game.state.cities.find(c=>c.id===sh.payer);
    const to=game.state.cities.find(c=>c.id===sh.to);
    if (side && warActive(m)) side.rations+=sh.amount;
    else game.credit(to,'food',sh.amount,'escrow');
    from.transportWorkers=Math.max(0,(from.transportWorkers||0)-sh.workers);
    Object.assign(sh,{status:'arrived',received:sh.amount,receipts:{...sh.cargo}});
    return true;
  }
  const unit = game.state.military.corps.find(c => c.id === sh.corpsId && c.mission?.shipmentId === sh.id);
  const from = game.state.cities.find(c => c.id === sh.payer);
  if (!unit || !from) throw new Error('军需运单缺少来源或接收方 / Missing military consignment');
  const m = unit.mission;
  if (from.id === m.partnerCity) {
    m.partnerFood = sh.cargo.food;
    if (unit.status === 'waiting') {
      unit.status = 'march';
    }
  } else {
    for (const [key,n] of Object.entries(sh.cargo)) unit[key] += n;
  }
  // Waiting is a hold, not a debt of turns to execute in a burst on arrival.
  if (unit.status !== 'return') m.nextAt = game.now() + game.config.rules.cycleSeconds * 1000;
  from.transportWorkers = Math.max(0, (from.transportWorkers || 0) - sh.workers);
  Object.assign(sh, { status:'arrived', received:sh.amount, receipts:{ ...sh.cargo } });
  delete m.shipmentId;
  delete m.supplyAt;
  delete m.supplyTo;
  delete m.supplyFrom;
  delete m.inbound;
  return true;
}

export function warSupply(game,from,match,side,p,preview,budget=Infinity) {
  if (side.balance<WAR_PRICE || side.supplies+WAR_PRICE>side.supplyBudget)
    fail('补给预算不足 / Supply budget exhausted');
  const to=game.city({id:side.signer},side.cityId);
  const local=from.id===to.id;
  const quote=local?{mode:'local',workers:0,fee:0,seconds:0}:plan(game,from,to,WAR_RATIONS,budget).quote;
  if (from.stock.food<WAR_RATIONS.food) fail('粮食不足 / Insufficient food');
  const {mode,workers,fee,seconds}=quote;
  const receipt={mode,workers,fee,seconds:Math.ceil(seconds),cargo:{...WAR_RATIONS},reward:WAR_PRICE};
  if (preview) return receipt;
  if (p.expectedFee!==undefined && (p.expectedFee!==fee || p.expectedMode!==mode)) fail('运费或路线已变化 / Freight or route changed');
  if (!local) {
    const trip=game.transport(from,to,'food',WAR_RATIONS.food,from,game.now(),{...quote,military:true,cargo:WAR_RATIONS});
    Object.assign(trip,{military:true,warId:match.id,cargo:{...WAR_RATIONS}});
    receipt.shipmentId=trip.id;
  } else side.rations+=WAR_RATIONS.food;
  game.pay(from,WAR_RATIONS,'military');
  game.credit(from,'money',WAR_PRICE,'military');
  side.balance-=WAR_PRICE;
  side.supplies+=WAR_PRICE;
  side.deliveries.push({owner:from.owner,city:from.name,at:game.now(),shipmentId:receipt.shipmentId});
  return receipt;
}
