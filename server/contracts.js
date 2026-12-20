import { revenue } from './finance.js';
import { recordContract } from './seasons.js';
import { randomUUID } from 'node:crypto';
import { orderPayment } from '../shared/money.js';
import { playerPolicy } from '../shared/politics.js';
import { dispatchCargo, previewDispatch } from './cargo.js';
import { recordPrice } from './shop.js';

const round = value => Math.round(value * 100) / 100;
const period = game => game.config.rules.cycleSeconds * 1000;
const involvement = (ct, id) => ct.sellerOwner === id || ct.buyerOwner === id;
const cyclesOf = ct => ct.totalCycles ?? ct.remaining + (ct.delivered || 0) + (ct.partial || 0) + (ct.defaults || 0);

// Work in cents. Divide first to keep the intermediate product within safe
// integer range even at the largest configured quantity and unit price.
function prorate(value, units, total) {
  const cents = Math.round(value * 100);
  return (Math.floor(cents / total) * units + Math.round((cents % total) * units / total)) / 100;
}

// Disclose the cause to both parties, but not either city's private balances or storage levels.
function reasonFor(message) {
  if (message.includes('库存')) return ['卖方库存不足', 'Insufficient seller stock'];
  if (message.includes('仓储')) return ['收货城仓储空间不足', 'Insufficient destination storage'];
  if (message.includes('工人')) return ['运输工人不足', 'Not enough freight workers'];
  if (message.includes('运费')) return ['运费不足', 'Insufficient freight funds'];
  if (message.includes('燃油')) return ['机场燃油不足', 'Insufficient airport fuel'];
  if (message.includes('禁运') || message.includes('禁止')) return ['运输路线被禁运封锁', 'Route blocked by embargo'];
  if (message.includes('数量')) return ['超出单次运输上限', 'Shipment exceeds the quantity limit'];
  if (message.includes('电力')) return ['电力不能货运', 'Electricity cannot be shipped'];
  return ['无法发货', 'Dispatch unavailable'];
}

function dispatchCycle(game, ct, from, to, now, routes) {
  if (!from || !to) return {reason:'合约城市不存在', reasonEn:'Contract city unavailable'};
  const ship = n => dispatchCargo(game, from, to, {[ct.resource]:n}, now, 0, 'trade', routes);
  try {
    return {shipment:ship(ct.amount)};
  } catch (error) {
    const [reason, reasonEn] = reasonFor(error.message);
    if (!ct.allowPartial || ct.amount < 2) return {reason, reasonEn};

    // For fixed endpoints a smaller shipment never requires more money, workers
    // or fuel. Search with dry runs only, including the cost of the fuel payload.
    let high = Math.floor(Math.min(ct.amount - 1, game.config.trade.maxAmount,
      from.stock[ct.resource], game.room(to, ct.resource)));
    let low = 0, first = true;
    while (low < high) {
      const n = first ? high : Math.ceil((low + high) / 2);
      first = false;
      try {
        previewDispatch(game, from, to, {[ct.resource]:n}, 0, routes);
        low = n;
      } catch {
        high = n - 1;
      }
    }
    return {shipment:low ? ship(low) : undefined, reason, reasonEn};
  }
}

function settleCycle(game, ct, from, to, now, routes) {
  const {shipment, reason, reasonEn} = dispatchCycle(game, ct, from, to, now, routes);
  const amount = shipment?.amount ?? 0;
  const status = amount === ct.amount ? 'full' : amount ? 'partial' : 'default';
  const due = Math.min(ct.escrow, orderPayment(ct));
  // Split the already rounded payment. Rounding each portion independently
  // would overcharge the buyer for small deliveries at fractional unit prices.
  const paid = prorate(due, amount, ct.amount);
  const refund = round(due - paid);
  const maxPenalty = ct.penaltyPerCycle ?? round(orderPayment(ct) * game.config.economy.collateralRate);
  const penalty = Math.min(ct.collateral, prorate(maxPenalty, ct.amount - amount, ct.amount));
  if (shipment) {
    shipment.contractId = ct.id;
    game.credit(from, 'money', paid, 'trade');
    revenue(game,from,'factory',paid,ct.resource);
    recordPrice(game, ct.resource, ct.priceCents, amount, 'player', now);
  }
  if (reason) {
    ct.lastFailure = reason;
    if (to) game.credit(to, 'money', round(refund + penalty), 'escrow');
    if (from) game.log(`产能合约${amount ? '部分履约' : '违约'}，退款 ${refund}，赔付 ${penalty}`, from.owner);
  } else delete ct.lastFailure;

  recordContract(game,ct,status);
  const credit = (game.state.tradeCredit ??= {})[ct.sellerOwner] ??= {full:0, partial:0, defaults:0};
  credit[status === 'default' ? 'defaults' : status]++;
  const cycle = cyclesOf(ct) - ct.remaining + 1;
  if (status === 'full') ct.delivered = (ct.delivered || 0) + 1;
  else if (status === 'partial') ct.partial = (ct.partial || 0) + 1;
  else ct.defaults = (ct.defaults || 0) + 1;
  ct.escrow = round(ct.escrow - due);
  ct.collateral = round(ct.collateral - penalty);
  ct.nextAt += period(game);
  ct.remaining--;
  const released = ct.remaining ? 0 : ct.collateral;
  if (!ct.remaining) {
    ct.status = 'completed';
    if (from) game.credit(from, 'money', released, 'escrow');
    ct.collateral = 0;
  }
  (ct.history ??= []).push({
    cycle, at:now, status, amount, paid, refund, penalty, freight:shipment?.freight ?? 0, serviceFee:shipment?.serviceFee ?? 0, tariff:shipment?.tariffs ?? 0,
    escrow:ct.escrow, collateral:ct.collateral, released, ...(reason && {reason, reasonEn})
  });
}

export function settleContracts(game, now) {
  const {contracts, cities} = game.state;
  const routes = new Map();
  for (const ct of contracts) {
    if (ct.status !== 'active') continue;
    if (ct.waitingFor) {
      // Renewals are appended after their parent. Respect cycle-length changes
      // until the parent settles its last period, including after restarts.
      const parent = contracts.find(c => c.id === ct.waitingFor);
      if (parent?.status === 'active') {
        ct.nextAt = parent.nextAt + parent.remaining * period(game);
        continue;
      }
      if (parent?.status === 'completed') ct.nextAt = parent.nextAt;
      delete ct.waitingFor;
    }
    if (!(now >= ct.nextAt)) continue;
    const from = cities.find(c => c.id === ct.seller && c.owner === ct.sellerOwner);
    const to = cities.find(c => c.id === ct.buyer && c.owner === ct.buyerOwner);
    settleCycle(game, ct, from, to, now, routes);
  }
}

function renewalTerms(game, ct, from, to) {
  if (!['active', 'completed'].includes(ct.status) || ct.renewedId || ct.waitingFor) return;
  if (!from || !to || from.readyAt || to.readyAt || from.owner === to.owner ||
      from.owner !== ct.sellerOwner || to.owner !== ct.buyerOwner) return;
  const {trade, prices} = game.config, cycles = cyclesOf(ct);
  if (ct.resource === 'power' || !Object.hasOwn(prices,ct.resource) ||
      !Number.isInteger(cycles) || cycles < 1 || cycles > trade.maxCycles ||
      !Number.isInteger(ct.amount) || ct.amount < 1 || ct.amount > trade.maxAmount ||
      !(ct.price >= trade.minUnitPrice && ct.price <= trade.maxUnitPrice)) return;
  if ([from, to].some(c => game.state.bots?.factions?.[c.owner])) return;
  const escrow = orderPayment(ct) * cycles;
  const collateral = ct.initialCollateral ?? Math.ceil(escrow * game.config.economy.collateralRate);
  return {escrow, collateral, cycles};
}

export function renewContract(game, user, {cityId, contractId, decision, renewalId}) {
  const {cities, contracts} = game.state;
  const ct = contracts.find(c => c.id === contractId);
  if (!ct || !involvement(ct,user.id) || cityId !== (user.id === ct.sellerOwner ? ct.seller : ct.buyer)) {
    throw new Error('无权操作此合约 / Not a party to this contract');
  }
  const from = cities.find(c => c.id === ct.seller), to = cities.find(c => c.id === ct.buyer);
  const proposal = ct.renewal;
  if (decision !== 'propose') {
    if (!proposal || renewalId !== proposal.id) throw new Error('续约申请已失效 / Renewal no longer available');
    if ((decision === 'withdraw') !== (proposal.by === user.id)) throw new Error('无权处理此续约申请 / Unauthorized renewal response');
    if (decision === 'decline' || decision === 'withdraw') {
      delete ct.renewal;
      return;
    }
    if (decision !== 'accept') throw new Error('无效续约操作 / Invalid renewal action');
  } else if (proposal) throw new Error('已有续约申请 / Renewal already pending');

  const terms = renewalTerms(game,ct,from,to);
  if (!terms) throw new Error('合约或城市状态已变化，无法续约 / Contract cannot be renewed');
  if (playerPolicy(game.state,from,to.owner).embargo || playerPolicy(game.state,to,from.owner).embargo) {
    throw new Error('禁运期间无法续约 / Renewal blocked by embargo');
  }
  for (const c of [from,to]) {
    if (contracts.filter(v => v.status === 'active' && involvement(v,c.owner)).length >= game.config.trade.maxContracts) {
      throw new Error('活跃产能合约数量已达上限 / Active contract limit reached');
    }
  }
  if (decision === 'propose') {
    ct.renewal = {id:randomUUID(), by:user.id, ...terms};
    return;
  }

  // Recheck both cities before either debit. Never trigger the generic
  // shortage handler on behalf of another player's city.
  const {escrow, collateral, cycles} = terms;
  if (proposal.escrow !== escrow || proposal.collateral !== collateral || proposal.cycles !== cycles) {
    throw new Error('续约条件已变化，请重新申请 / Renewal terms changed');
  }
  if (from.stock.money < collateral || to.stock.money < escrow) {
    throw new Error('买方预付款或卖方保证金不足 / Insufficient buyer funds or seller collateral');
  }
  game.pay(from,{money:collateral},'escrow');
  game.pay(to,{money:escrow},'escrow');
  const next = {
    id:randomUUID(), renewedFrom:ct.id, seller:from.id, buyer:to.id, sellerOwner:from.owner, buyerOwner:to.owner,
    resource:ct.resource, amount:ct.amount, price:ct.price, priceCents:ct.priceCents, allowPartial:ct.allowPartial === true,
    paymentPerCycle:orderPayment(ct), penaltyPerCycle:ct.penaltyPerCycle ?? Math.ceil(orderPayment(ct)*game.config.economy.collateralRate),
    totalCycles:cycles, remaining:cycles, escrow, initialCollateral:collateral, collateral,
    status:'active', delivered:0, partial:0, defaults:0, history:[], nextAt:game.now()+period(game)
  };
  if (ct.status === 'active') {
    next.waitingFor = ct.id;
    next.nextAt = ct.nextAt + ct.remaining * period(game);
  }
  contracts.push(next);
  ct.renewedId = next.id;
  delete ct.renewal;
  return next.id;
}

function warning(game, ct, from, to, routes) {
  const gap = Math.ceil(ct.amount - from.stock[ct.resource]);
  if (gap > 0) return [`库存还缺 ${gap}`, `Stock short by ${gap}`];
  try {
    previewDispatch(game, from, to, {[ct.resource]:ct.amount}, 0, routes);
  } catch (error) {
    const workers = error.message.match(/运输需要 (\d+)/);
    if (workers) {
      const shortage = Number(workers[1]) - game.transportAvailable(from);
      return [`还缺 ${shortage} 名运输工人`, `Short by ${shortage} freight workers`];
    }
    return reasonFor(error.message);
  }
  return [];
}

export function contractView(game, user) {
  const {cities, contracts} = game.state;
  const routes = new Map();
  return contracts.filter(ct => user.role === 'root' || involvement(ct,user.id)).map(ct => {
    const result = {...ct};
    const from = cities.find(c => c.id === ct.seller), to = cities.find(c => c.id === ct.buyer);
    const terms = renewalTerms(game,ct,from,to);
    if (!terms || !involvement(ct,user.id)) delete result.renewal;
    else if (!ct.renewal) result.renewalTerms = terms;
    if (ct.status === 'active' && !ct.waitingFor && from?.owner === user.id && ct.sellerOwner === user.id && to) {
      [result.warning, result.warningEn] = warning(game,ct,from,to,routes);
    }
    return result;
  });
}
