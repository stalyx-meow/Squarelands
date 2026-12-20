import { livingReport } from './living.js';
import { seasonReport } from './seasons.js';
import { randomUUID } from 'node:crypto';
import { RESOURCES } from '../shared/config.js';

// Amounts in the books are integer cents. Only record the funds that actually
// changed hands, after rounding. The entire book rolls back with the game state.
function book(game, city) {
  const books = game.state.cityBooks ??= {};
  const key = `city:${city.id}`;
  if (books[key]?.owner !== city.owner) {
    books[key] = { owner: city.owner, total: {}, current: {}, recent: [], elapsed: 0, deliveries: 0 };
  }
  return books[key];
}

export function recordFunds(game, city, change, reason = 'other') {
  const cents = Math.round(change * 100);
  if (!cents) return;
  const ledger = book(game, city);
  for (const period of [ledger.total, ledger.current]) {
    const key = `${cents > 0 ? '+' : '-'}${reason}`;
    period[key] = (period[key] || 0) + Math.abs(cents);
  }
}

// Inventory entries are separate from the cash book and use signed units.
export function recordStock(game, city, key, delta, reason = 'other') {
  if (!delta || key === 'money') return;
  const ledger = book(game, city);
  const row = (ledger.flows ??= {})[key] ??= {};
  row[reason] = (row[reason] || 0) + delta;
}

export function recordDelivery(game, city) {
  if (city) book(game, city).deliveries++;
}

export function closePeriods(game, elapsed) {
  for (const city of game.state.cities) {
    if (city.readyAt) continue;
    const ledger = book(game, city);
    ledger.elapsed += elapsed;
    const seconds = game.config.rules.cycleSeconds;
    while (ledger.elapsed >= seconds) {
      ledger.elapsed -= seconds;
      ledger.recent.unshift(ledger.current);
      ledger.recent.length = Math.min(ledger.recent.length, 12);
      ledger.current = {};
      ledger.lastFlows = ledger.flows || {};
      ledger.flows = {};
    }
  }
}

function account(game, user) {
  const accounts = game.state.cityManagers ??= {};
  return accounts[`user:${user.id}`] ??= { templates: [] };
}

function snapshot(game, cities, time, lastMission) {
  return { time, simulationTime:game.now(), lastMission, cities: cities.map(c => ({
    id: c.id, name: c.name, level: c.level, ready: !c.readyAt, population: c.population,
    stock: { ...c.stock }, deliveries: book(game, c).deliveries,
    built: c.buildings.reduce((n,b) => n + (b.readyAt && !b.upgrading ? 0 : b.level), 0)
  })) };
}

function changes(old, next) {
  const cities = next.cities.map(c => {
    const before = old.cities.find(prior => prior.id === c.id);
    if (!before) return { name: c.name, acquired: true };
    const stock = {};
    for (const [key, amount] of Object.entries(c.stock)) {
      const delta = Math.round((amount - before.stock[key]) * 100) / 100;
      if (delta) stock[key] = delta;
    }
    return {
      name: c.name, stock, completed: c.ready && !before.ready, levels: c.level - before.level,
      buildings: c.built - before.built, deliveries: c.deliveries - before.deliveries,
      population: Math.round((c.population - before.population) * 100) / 100
    };
  });
  for (const prior of old.cities) {
    if (!next.cities.some(c => c.id === prior.id)) cities.push({ name: prior.name, sold: true });
  }
  return { from: old.time, to: next.time, cities };
}

// Polling also covers reconnects from another device. Both sides of this
// comparison are real saved city states, so stopped servers award no growth.
export function economyView(game, user, now = Date.now()) {
  const cities = game.state.cities.filter(c => c.owner === user.id);
  const manager = account(game, user);
  const previous = manager.seen;
  if (!previous || now - previous.time >= 5000 || cities.length !== previous.cities.length) {
    const reports = game.state.military.reports.filter(r => r.owner === user.id);
    const current = snapshot(game, cities, now, reports[0]?.id);
    if (previous && now - previous.time >= 60000 && (previous.cities.length || cities.length)) {
      manager.report = changes(previous, current);
      const living=livingReport(game,user,previous.simulationTime),seasons=seasonReport(game,user,previous.simulationTime);
      if(living)manager.report.living=living;
      if(seasons)manager.report.seasons=seasons;
      // A report ID also separates missions resolved on the same simulation tick.
      const boundary = reports.findIndex(r => r.id === previous.lastMission);
      const recent = boundary < 0 ? reports : reports.slice(0, boundary);
      if (recent.length) manager.report.military = {
        completed:recent.length,
        success:recent.filter(r => r.success).length,
        supplied:recent.filter(r => r.role === 'supplier').length,
        losses:recent.reduce((n,r) => n + (r.role === 'guard' ? r.before + r.reinforcements - r.after : 0),0),
        net:recent.reduce((n,r) => n + r.reward - r.spent,0)
      };
    }
    manager.seen = current;
  }
  const books = Object.fromEntries(cities.map(c => {
    const { total, current, recent, flows, lastFlows } = book(game, c);
    return [c.id, { total, current, recent, flows, lastFlows }];
  }));
  return { books, templates: manager.templates, report: manager.report };
}

function checkRules(game, city, settings) {
  for (const key of ['transportReserve', 'constructionReserve']) {
    const value = settings[key];
    if (!Number.isSafeInteger(value) || value < 0 || value > 100000) throw new Error('工人预留无效 / Invalid worker reserve');
  }
  delete settings.thresholds.power;
  delete settings.supplyThresholds.power;
  for (const [table, keys] of [[settings.thresholds, game.config.prices], [settings.supplyThresholds, RESOURCES]]) {
    for (const [key, value] of Object.entries(table)) {
      if (!Object.hasOwn(keys, key) || !(value === null || Number.isFinite(value) && value >= 0 && value <= 1e6)) {
        throw new Error('模板含无效物资或阈值 / Invalid resource or threshold');
      }
    }
  }
  for (const key of Object.keys(game.config.prices)) {
    if (key === 'power') continue;
    const cap = game.capacity(city, key);
    const floor = Object.hasOwn(settings.supplyThresholds, key) ? settings.supplyThresholds[key] : cap * game.config.automation.supplyRatio;
    const limit = Object.hasOwn(settings.thresholds, key) ? settings.thresholds[key] : cap * game.config.automation.saleRatio;
    if (floor !== null && limit !== null && floor > limit) throw new Error(`${RESOURCES[key][0]}补货下限超过出售阈值 / Restock exceeds sale limit (${key})`);
  }
}

export function templateAction(game, user, action, p) {
  const { templates } = account(game, user);
  if (action === 'saveAutomationTemplate') {
    const city = game.city(user, p.cityId);
    game.ready(city);
    const name = typeof p.name === 'string' && p.name.trim();
    if (!name || [...name].length > 24) throw new Error('模板名限 1–24 字 / Use 1–24 characters');
    if (templates.some(t => t.name === name)) throw new Error('模板名已存在 / Template name already used');
    if (templates.length >= 20) throw new Error('最多保存 20 个模板 / Limit of 20 templates');
    const { constructionReserve, transportReserve, autoSupply, thresholds, supplyThresholds } = city;
    const rules = structuredClone({ constructionReserve, transportReserve, autoSupply, thresholds, supplyThresholds });
    checkRules(game, city, rules);
    templates.push({ id: randomUUID(), name, rules });
    return;
  }
  const index = templates.findIndex(t => t.id === p.templateId);
  if (index < 0) throw new Error('模板不存在 / Template not found');
  if (action === 'deleteAutomationTemplate') {
    templates.splice(index, 1);
    return;
  }
  const city = game.city(user, p.cityId);
  game.ready(city);
  const { rules } = templates[index];
  checkRules(game, city, rules);
  // Transfer destinations, timers, tariffs and inventories stay with the target.
  Object.assign(city, structuredClone(rules));
}
