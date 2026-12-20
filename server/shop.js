import { payment, priceCents } from '../shared/money.js';
import { ensureRoom } from './storage.js';

const scarce = new Set(['gold', 'rare', 'fuel', 'machinery', 'chips', 'equipment']);
const essential = new Set(['food', 'water']);
const windows = {
  '1h': [3600000, 60000],
  '1d': [86400000, 900000],
  '1w': [604800000, 7200000]
};

export function shopTarget(resource, n) {
  return scarce.has(resource) ? Math.ceil(n / 4) : n;
}

export function shopCents(game, resource, side = 'buy') {
  const { prices, economy } = game.config;
  const base = prices[resource];
  const normal = shopTarget(resource, game.config.rules.shopStock);
  const stock = game.state.shop.stock[resource] ?? 0;
  const scarcity = Math.max(-1, Math.min(1, 1 - stock / Math.max(1, normal)));
  const ask = base * economy.buyMultiplier * (scarce.has(resource) ? 1.25 : 1);
  if (side === 'buy') return priceCents(ask * (1 + .18 * scarcity));
  // Even an order emptying the entire shop cannot be resold at a profit.
  return Math.min(priceCents(base * economy.sellMultiplier * (1 + .18 * scarcity)),
    Math.max(0, priceCents(ask * .82) - 1));
}

export function shopView(game) {
  const map = fn => Object.fromEntries(Object.keys(game.config.prices).map(k => [k, fn(k)]));
  return { ...game.state.shop, target:map(k => shopTarget(k, game.config.rules.shopStock)),
    buyCents:map(k => shopCents(game,k)), sellCents:map(k => shopCents(game,k,'sell')) };
}

// Three bounded resolutions. Store traded value in cents for volume-weighted
// player prices, and the closing quote for each official side. Never expose IDs.
export function recordPrice(game, resource, cents, amount, side, now = game.now()) {
  const book = game.state.priceHistory ??= {};
  const series = (book[resource] ??= {})[side] ??= {};
  for (const [key, [span, step]] of Object.entries(windows)) {
    const rows = series[key] ??= [];
    const last = rows.at(-1);
    if (last && Math.floor(last[0]/step) === Math.floor(now/step)) {
      last[0] = now;
      last[1] = side === 'player' ? last[1] + cents * amount : cents;
      last[2] += amount;
    } else {
      rows.push([now, side === 'player' ? cents * amount : cents, amount]);
    }
    while (rows[0][0] < now-span) rows.shift();
  }
}

export function priceHistory(game, {resource, range}) {
  if (typeof resource !== 'string' || !Object.hasOwn(game.config.prices,resource)) throw new Error('未知物资');
  if (typeof range !== 'string' || !Object.hasOwn(windows,range)) throw new Error('无效的行情时间范围');
  const now = game.now(), [span] = windows[range];
  const points = side => {
    const rows = game.state.priceHistory?.[resource]?.[side]?.[range] || [];
    const data = rows.filter(([at]) => at >= now-span && at <= now)
      .map(([at,value,amount]) => ({at, priceCents:side==='player'?Math.round(value/amount):value, amount}));
    if (side !== 'player' && game.state.shop.refreshAt && data.at(-1)?.at !== now) {
      data.push({at:now,priceCents:shopCents(game,resource,side),amount:0});
    }
    return data;
  };
  return {player:points('player'),buy:points('buy'),sell:points('sell')};
}

function noteQuote(game, key, now, side, volume) {
  for (const s of ['buy','sell']) {
    const cents = shopCents(game,key,s);
    const previous = game.state.priceHistory?.[key]?.[s]?.['1h']?.at(-1);
    if (s === side || !previous || previous[1] !== cents || now - previous[0] >= 900000) {
      recordPrice(game,key,cents,s===side?volume:0,s,now);
    }
  }
}

export function restock(game, now, reset = false) {
  const shop = game.state.shop;
  for (const key of Object.keys(game.config.prices)) {
    const normal = shopTarget(key,game.config.rules.shopStock), current = shop.stock[key];
    // Replenish shortages and absorb surpluses gradually. Manual refresh resets to target.
    const step = Math.max(1, Math.ceil(normal/5));
    shop.stock[key] = reset || !Number.isFinite(current) ? normal
      : current + Math.sign(normal-current)*Math.min(step, Math.abs(normal-current));
    noteQuote(game,key,now);
  }
  shop.refreshAt = now + game.config.rules.shopSeconds*1000;
}

export function checkShopStock(game, key, amount) {
  const {stock,refreshAt} = game.state.shop;
  if (stock[key] >= amount || (stock[key] === 0 && refreshAt && essential.has(key))) return;
  throw new Error('官方商城本期库存不足');
}

export function tradeShop(game, city, {resource:key, amount, side, expectedCents}, automatic = false) {
  if (typeof key !== 'string' || !Object.hasOwn(game.config.prices,key)) throw new Error('未知物资');
  if (!['buy','sell'].includes(side)) throw new Error('无效交易方向');
  if (!automatic) game.amount(amount);
  const cents = shopCents(game,key,side), shop = game.state.shop;
  if (expectedCents !== undefined && expectedCents !== cents) throw new Error('商城价格已变化，请重新确认');
  if (side === 'buy') {
    checkShopStock(game,key,amount);
    ensureRoom(game,city,{[key]:amount});
    game.pay(city,{money:payment(amount,cents)},'shop');
    game.credit(city,key,amount,'shop');
    shop.stock[key] = Math.max(0,shop.stock[key]-amount);
  } else {
    game.pay(city,{[key]:amount},automatic?'autoSale':'shop');
    game.credit(city,'money',Math.floor(amount*cents/100),'shop');
    shop.stock[key] = (shop.stock[key] || 0)+amount;
  }
  noteQuote(game,key,game.now(),side,amount);
}
