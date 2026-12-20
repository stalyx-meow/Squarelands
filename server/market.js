import { revenue } from './finance.js';
import { randomUUID } from 'node:crypto';
import { alliancePrice, tradingBlocked } from '../shared/politics.js';
import { priceCents, payment, orderPayment } from '../shared/money.js';
import { cargoToll } from './cargo.js';
import { ensureRoom } from './storage.js';
import { checkShopStock, shopCents, recordPrice } from './shop.js';

export { recordPrice, shopCents };
const fail = message => { throw new Error(message); };
const rounded = n => Math.round(n*100)/100;
const verify = (expected, actual) => {
  if (expected !== undefined && expected !== actual) fail('订单余量或报价已变化，请重新确认');
};

function checkResource(game, resource) {
  if (typeof resource !== 'string' || !Object.hasOwn(game.config.prices,resource)) fail('未知物资');
  if (resource === 'power') fail('电力不能货运或挂单');
}

function post(game, user, city, {resource, amount, price, kind, cycles, allowPartial}) {
  const {trade, economy} = game.config;
  checkResource(game,resource);
  game.amount(amount);
  if (!Number.isFinite(price) || price < trade.minUnitPrice || price > trade.maxUnitPrice ||
      priceCents(price) < 1 || Math.abs(price * 100-priceCents(price)) > 1e-6) fail('单价超出服务器允许范围或超过两位小数');
  if (!['spot','bid','capacity'].includes(kind)) fail('未知订单类型');
  if (game.state.offers.filter(o => o.owner===user.id && o.status==='open').length >= trade.maxOffers + (city.specialization==='commerce'?5:0)) fail('在售挂单数量已达上限');
  cycles = kind === 'capacity' ? Number(cycles) : 1;
  if (!Number.isInteger(cycles) || cycles < 1 || cycles > trade.maxCycles) fail('合约期数超出服务器允许范围');
  const cents = priceCents(price), perCycle = payment(amount,cents);
  const collateral = kind==='capacity' ? Math.ceil(perCycle*cycles*economy.collateralRate) : 0;
  // A bid pays an exact number of cents per unit, independent of the number of fills.
  const escrow = kind==='bid' ? amount*cents/100 : 0;
  game.pay(city,kind==='spot'?{[resource]:amount}:{money:collateral+escrow},'escrow');
  const order = {
    id:randomUUID(), owner:user.id, seller:user.username, cityId:city.id, resource, amount, originalAmount:amount,
    price:cents/100, priceCents:cents, kind, cycles, collateral, escrow, status:'open', createdAt:game.now()
  };
  if (kind==='capacity') Object.assign(order, {
    paymentPerCycle:perCycle, penaltyPerCycle:Math.ceil(perCycle*economy.collateralRate), allowPartial:allowPartial===true
  });
  game.state.offers.push(order);
  return order.id;
}

export function cancelOrder(game,city,order) {
  if (order.kind==='spot') game.credit(city,order.resource,order.amount,'escrow');
  else {
    game.credit(city,'money',order.kind==='bid'?order.escrow:order.collateral,'escrow');
    order.escrow = order.collateral = 0;
  }
  order.status = 'cancelled';
}

function counterparty(game, user, order) {
  if (!order || order.status!=='open') fail('挂单已被成交或撤回');
  if (order.expiresAt <= game.now()) fail('该求购已到期');
  if (order.owner === user.id) fail('不能购买自己的挂单');
  checkResource(game,order.resource);
  if (tradingBlocked(game.state,order.owner,user.id)) fail('联盟政策禁止与该玩家运输或贸易');
  const other = game.state.cities.find(c => c.id===order.cityId);
  if (!other || other.owner!==order.owner) fail('挂单城池已变更');
  game.ready(other);
  return other;
}

// The taker always pays for the trip. Spot goods are already in escrow, while
// filling a bid consumes the supplier's stock, including any outbound air fuel.
function prepare(game, user, city, order, amount, routeCache) {
  const other = counterparty(game,user,order);
  const {resource,kind} = order, bid = kind==='bid';
  game.amount(amount);
  if (!['spot','bid'].includes(kind) || amount > order.amount) fail('订单剩余数量不足');
  const from = bid?city:other, to = bid?other:city;
  const cents = bid?order.priceCents:alliancePrice(game.state,order,user.id);
  const goods = bid ? amount*cents/100 : payment(amount,cents);
  if (bid && (city.stock[resource]<amount || order.escrow<goods)) fail('供货库存或求购托管余额不足');
  const cargo = {[resource]:amount};
  if (bid && game.room(to,resource)<amount) fail('求购城仓储空间不足');
  ensureRoom(game,to,cargo);
  const budget = city.stock.money - (bid?0:goods), available = game.transportAvailable(city);
  const route = game.transportQuote(from,to,resource,amount,budget,available,bid?cargo:null,null,routeCache);
  const tariff = Object.values(route.tolls).reduce((sum,rate)=>sum+cargoToll(game,cargo,rate),0);
  const quote = {
    offerId:order.id, kind, cityId:other.id, amount, priceCents:cents, goods,
    freight:route.freight, serviceFee:route.serviceFee||0, tariff, total:rounded(goods+(bid?-route.fee:route.fee)),
    seconds:Math.max(1,Math.ceil(route.seconds)), workers:route.workers, mode:route.mode
  };
  if (budget < route.fee) quote.error = '资金不足，需预留运费和关税';
  else if (route.workers > available) quote.error = '运输工人不足';
  else if (route.fuel && from.stock.fuel < route.fuel + (bid && resource==='fuel'?amount:0)) quote.error = '机场燃油不足';
  return {from,to,quote,route};
}

export function quoteMarket(game,user,{cityId,resource,amount,offerId}) {
  const city = game.city(user,cityId);
  game.ready(city);
  game.amount(amount);
  if (typeof resource!=='string' || !Object.hasOwn(game.config.prices,resource)) fail('未知物资');
  const rows = [], routeCache = new Map();
  if (offerId == null) {
    const cents = shopCents(game,resource), total = payment(amount,cents);
    const shop = {kind:'shop',offerId:null,cityId:null,amount,priceCents:cents,goods:total,
      freight:0,serviceFee:0,tariff:0,total,seconds:0,workers:0,mode:'instant'};
    try {
      checkShopStock(game,resource,amount);
      ensureRoom(game,city,{[resource]:amount});
      if (city.stock.money<total) shop.error='资金不足';
    } catch (error) { shop.error=error.message; }
    rows.push(shop);
  }
  for (const o of game.state.offers) {
    if (o.status!=='open' || o.resource!==resource || o.owner===user.id) continue;
    if (offerId!=null ? o.id!==offerId : o.kind!=='spot' || o.amount<amount) continue;
    try { rows.push(prepare(game,user,city,o,amount,routeCache).quote); }
    catch (error) { rows.push({offerId:o.id,kind:o.kind,cityId:o.cityId,amount,error:error.message}); }
  }
  if (!rows.length) fail('挂单已被成交或撤回');
  return rows.sort((a,b)=>Number(!!a.error)-Number(!!b.error) || a.total-b.total || a.seconds-b.seconds);
}

function sign(game,user,city,o,p) {
  const from = counterparty(game,user,o);
  const active = game.state.contracts.filter(ct => ct.status==='active');
  for (const owner of [user.id,from.owner]) {
    if (active.filter(ct => ct.sellerOwner===owner || ct.buyerOwner===owner).length>=game.config.trade.maxContracts)
      fail(owner===user.id?'活跃产能合约数量已达上限':'卖家活跃合约已达上限');
  }
  const cents = alliancePrice(game.state,o,user.id), perCycle = payment(o.amount,cents), total=perCycle*o.cycles;
  verify(p.expectedCents,cents);
  verify(p.expectedTotal,total);
  verify(p.amount,o.amount);
  const penalty = o.penaltyPerCycle ?? Math.ceil(orderPayment(o)*game.config.economy.collateralRate);
  game.pay(city,{money:total},'escrow');
  const contract = {
    id:randomUUID(),offerId:o.id,seller:from.id,buyer:city.id,resource:o.resource,amount:o.amount,
    price:cents/100,priceCents:cents,paymentPerCycle:perCycle,penaltyPerCycle:Math.ceil(perCycle*penalty/orderPayment(o)),
    sellerOwner:from.owner,buyerOwner:city.owner,remaining:o.cycles,totalCycles:o.cycles,escrow:total,
    initialCollateral:o.collateral,collateral:o.collateral,nextAt:game.now()+game.config.rules.cycleSeconds*1000,
    status:'active',delivered:0,defaults:0,partial:0,history:[],allowPartial:o.allowPartial===true
  };
  game.state.contracts.push(contract);
  o.status = 'sold';
  game.log(`${user.username} 与 ${o.seller} 达成产能交易`);
  return contract.id;
}

export function marketAction(game,user,city,action,p) {
  if (action==='offer') return post(game,user,city,p);
  const o = game.state.offers.find(v=>v.id===p.offerId && v.status==='open');
  if (action==='cancelOffer') {
    if (!o || o.cityId!==city.id || o.owner!==user.id) fail('挂单不可撤销');
    verify(p.expectedRemaining,o.amount);
    return cancelOrder(game,city,o);
  }
  if (!o) fail('挂单已被成交或撤回');
  verify(p.expectedRemaining,o.amount);
  if (o.kind==='capacity') return sign(game,user,city,o,p);
  const n = p.amount===undefined ? o.amount : p.amount;
  const {from,to,quote:q,route} = prepare(game,user,city,o,n);
  verify(p.expectedCents,q.priceCents);
  verify(p.expectedTotal,q.total);
  verify(p.expectedMode,q.mode);
  verify(p.expectedService,q.serviceFee);
  verify(p.expectedTariff,q.tariff);
  verify(p.expectedSeconds,q.seconds);
  verify(p.expectedWorkers,q.workers);
  if (q.error) fail(q.error);
  const now = game.now(), bid = o.kind==='bid';
  if (bid) game.pay(from,{[o.resource]:n},'trade');
  else game.pay(to,{money:q.goods},'trade');
  const sh = game.transport(from,to,o.resource,n,city,now,route);
  game.credit(from,'money',q.goods,'trade');
  revenue(game,from,'factory',q.goods,o.resource);
  o.originalAmount ??= o.amount;
  o.amount -= n;
  if (bid) o.escrow = o.amount*o.priceCents/100;
  if (!o.amount) o.status='sold';
  o.shipmentId=sh.id;
  sh.offerId=o.id;
  const trades = game.state.trades ??= [];
  trades.unshift({at:now,resource:o.resource,amount:n,goods:q.goods,freight:q.freight,serviceFee:q.serviceFee,tariff:q.tariff,
    seller:from.id,buyer:to.id,sellerName:from.name,buyerName:to.name,sellerOwner:from.owner,buyerOwner:to.owner,kind:o.kind,offerId:o.id,shipmentId:sh.id});
  trades.length=Math.min(trades.length,game.config.trade.history);
  recordPrice(game,o.resource,q.priceCents,n,'player',now);
  game.log(`${user.username} 与 ${o.seller} 达成现货交易`);
  return sh.id;
}
