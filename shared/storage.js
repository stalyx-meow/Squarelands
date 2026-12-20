import { BUILDINGS, RESOURCES, RULES } from './config.js';

export const COLD_GOODS = ['vegetables', 'meat', 'meatProducts'];
const facilities = {
  power: 'battery', oil: 'oilTank', fuel: 'fuelTank', food: 'granary',
  cold: 'coldStorage', goods: 'foodStorage'
};
const starter = { granary: 'baseGranary', coldStorage: 'baseColdStorage', foodStorage: 'baseFoodStorage', warehouse: 'baseStorage' };

// Ordinary goods retain a separate limit for each resource. Only fresh goods share a pool.
export const storageGroup = key => COLD_GOODS.includes(key) ? 'cold' : key;
export const storageBuilding = key => facilities[storageGroup(key)] ?? 'warehouse';
export const storageKeys = key => storageGroup(key) === 'cold' ? COLD_GOODS : [key];
export const occupied = (stock, key) => storageKeys(key).reduce((sum, k) => sum + (stock[k] || 0), 0);

export function capacityFor(city, key, settings) {
  if (key === 'money') return Infinity;
  const type = storageBuilding(key), base = starter[type];
  let capacity = base ? settings?.rules?.[base] ?? RULES[base] : 0;
  for (const b of city.buildings || []) {
    if (b.type !== type || (b.readyAt && !b.upgrading)) continue;
    capacity += (b.overrides?.storage ?? settings?.buildings?.[type]?.storage ?? BUILDINGS[type].storage) * b.level;
  }
  return capacity;
}

export function inboundStock(state, city) {
  const inbound = {};
  for (const sh of state.shipments || []) {
    if (sh.military || sh.status !== 'transit' || sh.to !== city.id) continue;
    for (const [key, amount] of Object.entries(sh.cargo || { [sh.resource]: sh.amount })) {
      inbound[key] = (inbound[key] || 0) + amount;
    }
  }
  return inbound;
}

export const storageResources = type => Object.keys(RESOURCES).filter(k => k !== 'money' && storageBuilding(k) === type);

// Each row represents one facility type. Ordinary resources have separate limits,
// so only combine their names, never their used capacity or free space.
export function storageChanges(state, city, deltas) {
  if (!Object.keys(deltas).length) return [];
  const inbound = inboundStock(state, city);
  const rows = [];
  const shipments = (state.shipments || []).filter(s => !s.military && s.status === 'transit' && s.to === city.id);
  shipments.sort((a,b) => a.arriveAt - b.arriveAt);
  for (const type of Object.keys(deltas).sort()) {
    const delta = deltas[type], keys = storageResources(type);
    if (!delta || !keys.length) continue;
    const before = capacityFor(city, keys[0], state.settings), after = before + delta;
    const reserved = {}, excess = {}, loss = {};
    const remaining = {};
    for (const key of keys) {
      const group = storageGroup(key);
      remaining[group] = Math.max(0, after - occupied(city.stock, key));
      if (inbound[key]) reserved[key] = inbound[key];
      const over = Math.round((occupied(city.stock, key) - after) * 100) / 100;
      if (over > 0) excess[group] = over;
    }
    // Legacy deliveries are guaranteed and can themselves push inventory over the limit.
    for (const sh of shipments) {
      for (const [key, n] of Object.entries(sh.cargo || { [sh.resource]: sh.amount })) {
        if (!keys.includes(key)) continue;
        const group = storageGroup(key), space = remaining[group];
        const missed = Math.round((n - space) * 100) / 100;
        if (!sh.legacyDelivery && missed > 0) loss[key] = (loss[key] || 0) + missed;
        remaining[group] = Math.max(0, space - n);
      }
    }
    rows.push({type, keys, before, after, delta, reserved, excess, loss});
  }
  return rows;
}
