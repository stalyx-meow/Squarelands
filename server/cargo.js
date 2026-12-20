import { recordArrival } from './seasons.js';
import { ensureRoom } from './storage.js';
import { RESOURCES } from '../shared/config.js';

export const cargoToll = (game, cargo, rate) => Object.entries(cargo).reduce((sum, [key, amount]) =>
  sum + Math.ceil(amount * (game.config.prices[key] ?? 1) * rate / 100), 0);

export function inboundAmount(game, city, resource) {
  let total = 0;
  for (const sh of game.state.shipments) {
    if (sh.status === 'transit' && !sh.military && sh.to === city.id) {
      total += sh.cargo ? sh.cargo[resource] || 0 : sh.resource === resource ? sh.amount : 0;
    }
  }
  return total;
}

// Reject the whole load before any debit. Scheduled dispatch has no surrounding player transaction.
function prepare(game, from, to, cargo, reserve, comparison, routeCache, railPlan) {
  game.ready(from);
  game.ready(to);
  if (from.id === to.id) throw new Error('请选择另一座城市');
  if (!cargo || typeof cargo !== 'object' || Array.isArray(cargo)) throw new Error('无效的货物清单');
  const keys = Object.keys(cargo);
  if (!keys.length) throw new Error('请添加物资');
  let total = 0;
  for (const key of keys) {
    if (!Object.hasOwn(RESOURCES, key)) throw new Error('未知物资');
    game.amount(cargo[key]);
    if (cargo[key] > from.stock[key]) throw new Error(`${RESOURCES[key][0]}库存不足`);
    if (key === 'power') throw new Error('电力不能货运 / Power cannot be shipped');
    total += cargo[key];
  }
  ensureRoom(game, to, cargo);
  const budget = from.stock.money - (cargo.money || 0) - reserve;
  const quote = game.transportQuote(from, to, keys[0], total, budget, game.transportAvailable(from), cargo, comparison, routeCache, railPlan);
  return { quote, budget, total, keys };
}

export function quoteCargo(game, user, { cityId, to, cargo, fromStation, toStation }) {
  const comparison = {};
  const plan = fromStation && toStation ? {fromStation,toStation} : null;
  prepare(game, game.city(user, cityId), game.city(user, to), cargo, 0, comparison, null, plan);
  return comparison;
}

// Contracts use this read-only preflight to size a partial load before dispatch.
export function previewDispatch(game, from, to, cargo, reserve = 0, routeCache, railPlan) {
  const { quote, budget, total, keys } = prepare(game, from, to, cargo, reserve, null, routeCache, railPlan);
  if (quote.fee > budget) throw new Error('运费不足');
  if (railPlan && quote.fee > railPlan.feeCap) throw new Error('超出班次运费上限');
  if (quote.fuel && (from.stock.fuel < quote.fuel + (cargo.fuel || 0) || to.stock.fuel < quote.fuel)) throw new Error('机场燃油不足');
  if (quote.workers > game.transportAvailable(from)) throw new Error(`运输需要 ${quote.workers} 名可用运输工人`);
  return {quote, total, keys};
}

export function dispatchCargo(game, from, to, cargo, now = game.now(), reserve = 0, reason = 'transfer', routeCache, railPlan) {
  const prepared = previewDispatch(game, from, to, cargo, reserve, routeCache, railPlan);
  return commitDispatch(game, from, to, cargo, now, reason, prepared);
}

export function commitDispatch(game, from, to, cargo, now, reason, {quote, total, keys}) {
  quote.cargo = cargo;
  const sh = game.transport(from, to, keys[0], total, from, now, quote);
  game.pay(from, cargo, reason);
  if (keys.length > 1) sh.cargo = { ...cargo };
  return sh;
}

export function settleCargo(game, sh) {
  const to = game.state.cities.find(city => city.id === sh.to);
  const payer = game.state.cities.find(city => city.id === sh.payer);
  const receipts = {}, lines = [];
  for (const [key, amount] of Object.entries(sh.cargo || { [sh.resource]: sh.amount })) {
    const received = to ? game.credit(to, key, amount, sh.legacyDelivery ? 'legacyDelivery' : 'delivery') : 0;
    receipts[key] = received;
    lines.push(`${RESOURCES[key][0]} ${received}${received < amount ? '（超出仓储部分损耗）' : ''}`);
  }
  sh.status = 'arrived';
  sh.received = Object.values(receipts).reduce((sum, n) => sum + n, 0);
  // A city may earn a share of actual base freight, never of duties or
  // the player-chosen price. Local transfers and lost goods pay nothing.
  if (to?.specialization==='commerce' && (sh.offerId || sh.contractId) && sh.freight>0 && sh.received>0) {
    game.credit(to,'money',sh.freight*.2*Math.min(1,sh.received/sh.amount),'commerce');
  }
  recordArrival(game,sh,to);
  if (sh.cargo) sh.receipts = receipts;
  if (payer) payer.transportWorkers = Math.max(0, (payer.transportWorkers || 0) - sh.workers);
  game.log(`运输抵达${to?.name || '目的地'}：${lines.join('、')}`, to?.owner);
}
