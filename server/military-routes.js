import { foodPerCycle, upkeep } from '../shared/military.js';
import { warTargetBusy } from '../shared/war.js';

const camps = [
  ['北林营地', 'Pine Camp', .32, .29, 5, 150],
  ['东岭哨所', 'Ridge Post', .72, .47, 12, 265],
  ['南谷要塞', 'Valley Fort', .44, .77, 20, 410]
];

export function neutral(game, point) {
  const { x, y } = point;
  const tile = game.tile(x, y);
  return tile && !['lake', 'river', 'ocean'].includes(tile.terrain) && !game.state.claims[`${x},${y}`];
}

// A camp is never a claim. Settlement and territorial expansion have priority.
// Include coordinates in the id so an old order cannot select a relocated camp.
export function refreshTargets(game) {
  const m = game.state.military;
  const world = game.state.world;
  if (m.targets.length === camps.length && m.targets.every(t => neutral(game, t))) return;
  const placed = m.targets.filter(t => neutral(game, t));
  for (const [i, [name, nameEn, u, v, power, reward]] of camps.entries()) {
    if (placed.some(t => t.index === i)) continue;
    const x = world.minX + Math.floor(world.width * u);
    const y = world.minY + Math.floor(world.height * v);
    let best, distance = Infinity;
    for (const tile of world.tiles) {
      const d = (tile.x-x)**2 + (tile.y-y)**2;
      if (d >= distance || !neutral(game, tile) || placed.some(t => t.x === tile.x && t.y === tile.y)) continue;
      best = tile;
      distance = d;
      if (!d) break;
    }
    if (best) placed.push({ id: `camp:${i}:${best.x}:${best.y}`, index:i,
      name, nameEn, x:best.x, y:best.y, power, reward });
  }
  m.targets = placed.sort((a,b) => a.index-b.index);
}

export function missionQuote(game, user, unit, { kind, targetId }, match) {
  if (unit.status !== 'idle') throw new Error('军团已有任务 / Corps already deployed');
  const home = game.city(user, unit.cityId);
  let target;
  if (kind === 'guard') {
    const city = game.city(user, targetId);
    game.ready(city);
    if (city.salePrice) throw new Error('不能驻防挂牌城市 / City listed for sale');
    const { id, name, x, y } = city;
    target = { id, name, x, y, power:0, reward:0 };
  } else if (kind==='war' && match && match.target.id===targetId) {
    target=match.target;
  } else if (kind === 'attack' || kind === 'escort') {
    const camp = game.state.military.targets.find(t => t.id === targetId);
    if (!camp || !neutral(game, camp) || warTargetBusy(game.state,targetId)) throw new Error('只能选择未被占领的中立据点 / Choose a neutral camp');
    target = { ...camp };
    // Escorting a caravan only involves breaking through the outer patrol.
    if (kind === 'escort') target.power = Math.ceil(target.power * .65);
  } else throw new Error('只开放中立任务、护送与自有城市驻防 / Invalid mission');
  const route = game.route(home, { ...target, owner: user.id });
  const steps = Math.ceil(route.distance / 12);
  const cost = upkeep(unit.count);
  const rounds = kind === 'guard' ? 1 : Math.ceil(target.power / Math.max(1, unit.count * unit.morale / 100));
  return {
    path: route.path, target, steps, seconds: steps * game.config.rules.cycleSeconds,
    cycles: Math.floor(unit.food / foodPerCycle(unit.count)), upkeep:cost,
    expense: (steps + rounds) * cost, reward:target.reward
  };
}
