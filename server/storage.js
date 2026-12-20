import { recordStock } from './economy.js';
import { RESOURCES } from '../shared/config.js';
import { capacityFor, occupied, storageBuilding, storageGroup, inboundStock } from '../shared/storage.js';

const round = n => Math.round(n * 100) / 100;

export function migrateStorage(state) {
  if (state.storageVersion) return;
  // Only shipments already committed under the old limits can bypass capacity on delivery.
  for (const sh of state.shipments) if (sh.status === 'transit') sh.legacyDelivery = true;
  for (const city of state.cities) {
    delete city.thresholds.power;
    delete city.supplyThresholds.power;
    city.transferRules = city.transferRules.filter(rule => rule.resource !== 'power');
  }
  for (const account of Object.values(state.cityManagers || {})) {
    for (const template of account.templates || []) {
      delete template.rules?.thresholds?.power;
      delete template.rules?.supplyThresholds?.power;
    }
  }
  for (const stock of [state.settings.startStock, state.settings.colonyStock]) stock.power = 0;
  state.storageVersion = 1;
}

export { inboundStock };

export function roomFor(city, key, settings, inbound) {
  const free = capacityFor(city, key, settings) - occupied(city.stock, key) - occupied(inbound, key);
  return Math.max(0, key === 'power' ? Math.round(free * 1e6) / 1e6 : round(free));
}

export function storageView(game, city) {
  const inbound = inboundStock(game.state, city), capacities = {}, rooms = {};
  for (const key of Object.keys(RESOURCES)) {
    if (key === 'money') continue;
    capacities[key] = game.capacity(city, key);
    rooms[key] = roomFor(city, key, game.config, inbound);
  }
  return { capacities, rooms, inbound };
}

export function ensureRoom(game, city, cargo) {
  const requested = {};
  for (const [key, amount] of Object.entries(cargo)) {
    if (key === 'money') continue;
    const group = storageGroup(key);
    requested[group] = (requested[group] || 0) + amount;
    const missing = Math.ceil((requested[group] - game.room(city, key) - 1e-9) * 100) / 100;
    if (missing > 0) {
      const facility = game.config.buildings[storageBuilding(key)].name;
      throw new Error(`${RESOURCES[key][0]}仓储空间不足，还缺 ${missing}，请扩建${facility}`);
    }
  }
}

// A dispatch interval is a fraction of a production cycle. Use generated power first,
// drawing from the battery only as each eligible consumer requests a shortfall.
export function startPower(game, city, dt, speed = 1) {
  const battery = game.config.buildings.battery;
  const levels = city.buildings.reduce((sum, b) => sum + (b.type === 'battery' && (!b.readyAt || b.upgrading) ? b.level : 0), 0);
  const capacity = game.capacity(city, 'power'), stored = city.stock.power;
  // Existing excess (including saves predating batteries) is spendable, never replenished.
  const excess = Math.max(0, stored - capacity);
  const drawable = Math.min(stored, excess + battery.dischargeRate * speed * levels * dt);
  const available = excess + (drawable - excess) * battery.dischargeEfficiency;
  let generated = 0, demand = 0, supplied = 0, discharged = 0;
  return {
    generate(amount) { generated += amount; },
    supply(amount) {
      demand += amount;
      const direct = Math.min(amount, Math.max(0, generated - (supplied - discharged)));
      const draw = Math.min(amount - direct, Math.max(0, available - discharged));
      discharged += draw;
      supplied += direct + draw;
      return direct + draw;
    },
    settle() {
      if (!dt) return;
      const surplus = Math.max(0, generated - supplied);
      const charge = discharged > 0 ? 0 : Math.min(surplus, battery.chargeRate * speed * levels * dt, game.room(city, 'power') / battery.chargeEfficiency);
      const charged = charge * battery.chargeEfficiency;
      const draw = Math.min(excess, discharged) + Math.max(0, discharged - excess) / battery.dischargeEfficiency;
      city.stock.power = Math.max(0, Math.round((stored + charged - draw) * 1e6) / 1e6);
      const totals = { generated, demand, supplied, charged, discharged, curtailed: surplus - charge, shortfall: demand - supplied, loss: charge - charged + draw - discharged };
      recordStock(game, city, 'power', generated, 'output');
      recordStock(game, city, 'power', -(totals.curtailed + totals.loss), 'loss');
      city.powerBalance = Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, round(Math.max(0,v) / dt)]));
    }
  };
}
