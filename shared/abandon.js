import { capacityFor, occupied, storageGroup } from './storage.js';

// Used by both the confirmation sheet and the authoritative transaction.
export const reasons = {
  finance: ['先结清本城贷款、债券或投资','Settle loans, bonds or investments first'],
  war: ['等待本城参战任务结束','Wait for the conflict to end'],
  league: ['先完成或取消联盟项目与投标','Complete or cancel alliance projects and bids first'],
  military: ['先召回并解散本城军团，等待护送任务结束','Recall and disband local corps and finish escorts'],
  building: ['等待本城和建筑施工、升级完成', 'Wait for construction and upgrades to finish'],
  founding: ['等待本城派出的建城队返回', 'Wait for the founding crew to return'],
  selling: ['先撤销城池出售挂牌', 'Cancel the city sale listing'],
  offers: ['先撤销本城的在售订单', 'Cancel open market orders'],
  contracts: ['等待本城的产能合约结束', 'Finish active supply contracts'],
  transit: ['等待发出、接收或承运的货物到达', 'Wait for inbound and outbound shipments to arrive'],
  pending: ['先处理或取消等待调配的操作', 'Complete or cancel queued supply requests']
};
export function blockers(state, city) {
  const id = city.id, result = [];
  if (city.readyAt || city.upgradeAt || city.buildings.some(b => b.readyAt)) result.push('building');
  if (state.cities.some(c => c.foundingSource === id && c.readyAt)) result.push('founding');
  if (city.commitment) result.push(city.commitment);
  if (city.militaryLocked) result.push('military');
  if (city.salePrice) result.push('selling');
  if (state.offers.some(o => o.cityId === id && o.status === 'open')) result.push('offers');
  if (state.contracts.some(c => c.status === 'active' && [c.seller, c.buyer].includes(id))) result.push('contracts');
  if (state.shipments.some(sh => sh.status === 'transit' && [sh.from, sh.to, sh.payer].includes(id))) result.push('transit');
  if (state.pendingActions.some(a => [a.cityId, a.params?.sourceCityId, a.params?.to, a.params?.cityId, a.params?.targetId].includes(id))) result.push('pending');
  return result;
}
export function closurePreview(state, city, destination, last) {
  const plots = Object.keys(state.claims).filter(key => state.claims[key] === city.id);
  const rails = plots.filter(key => state.rails[key]);
  const lines = (state.railway?.schedules || []).filter(s=>s.cityId===city.id || s.to===city.id).map(s=>s.id).sort();
  const routes = state.cities.reduce((count, c) => count + (c.transferRules || []).filter(r => c.id === city.id || r.to === city.id).length, 0);
  const inbound = {}, saved = {}, lost = {}, assigned = {};
  if (destination) for (const sh of state.shipments) {
    if (sh.military || sh.to !== destination.id || sh.status !== 'transit') continue;
    for (const [key,n] of Object.entries(sh.cargo || {[sh.resource]:sh.amount})) inbound[key] = (inbound[key] || 0) + n;
  }
  for (const [key,n] of Object.entries(city.stock)) {
    if (!n) continue;
    const group = storageGroup(key);
    const room = last ? Infinity : !destination || key === 'power' ? 0 : Math.max(0,
      capacityFor(destination,key,state.settings) - occupied(destination.stock,key) - occupied(inbound,key) - (assigned[group] || 0));
    const take = Math.round(Math.min(n,room)*100)/100;
    if (take) saved[key] = take;
    assigned[group] = (assigned[group] || 0) + take;
    const overflow = Math.round((n-take)*100)/100;
    if (overflow) lost[key] = overflow;
  }
  // The inventory changes on every tick. Bind confirmation to the permanent changes,
  // and check the accepted loss limit separately so new overflow cannot be silent.
  const signature = JSON.stringify([city.level,city.buildings.map(b=>[b.id,b.level,b.type]),plots.sort(),
    rails.sort().map(k=>[k,state.rails[k].level||1]),routes,lines,last]);
  return { plots, rails, routes, schedules:lines.length, saved, lost, signature };
}
