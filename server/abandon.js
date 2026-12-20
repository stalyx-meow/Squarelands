import { releaseRailCity } from './rail.js';
import { assertMilitaryCityFree } from './military.js';
import { releaseResearchCity } from './research.js';
import { blockers, closurePreview, reasons } from '../shared/abandon.js';

export function abandonCity(game,user,p) {
  const city = game.city(user,p.cityId), state = game.state;
  if (typeof p.confirm !== 'string' || p.confirm !== city.name) throw new Error('请输入完整城名 / Enter the exact city name');
  assertMilitaryCityFree(game,city);
  const blocked = blockers(state,{...city,commitment:game.commitments(city)});
  if (blocked.length) throw new Error(blocked.map(key=>reasons[key].join(' / ')).join(' · '));
  const owned = state.cities.filter(c=>c.owner===user.id);
  const last = owned.length === 1;
  if (last ? p.mode !== 'relocate' : !['transfer','discard'].includes(p.mode)) throw new Error('请重新确认物资去向 / Review destination');
  let target;
  if (p.mode === 'transfer') {
    target = game.city(user,p.to);
    if (city.id === target.id) throw new Error('请选择其他城池 / Choose another city');
    game.ready(target);
  }
  const preview = closurePreview(state,city,target,last);
  if (preview.signature !== p.signature) throw new Error('城池已变化，请重新确认 / City changed. Review again.');
  if (p.mode === 'discard' && p.acceptLoss !== true) throw new Error('请确认放弃全部库存 / Confirm loss of stock');
  if (target) {
    for (const [key,n] of Object.entries(preview.lost)) {
      if (!p.acceptLoss || !Number.isFinite(p.lossLimit?.[key]) || p.lossLimit[key] < n) throw new Error('接收城容量已变化，请重新确认 / Review storage overflow');
    }
    for (const [key,n] of Object.entries(preview.saved)) game.credit(target,key,n,'transfer');
  }
  releaseRailCity(game,city);
  releaseResearchCity(game,city);
  const records = state.resettlements ??= {};
  const record = records[user.id] ??= { slots:0 };
  // Remember retired slots across saves so founding and abandoning colonies cannot mint starter packs.
  record.slots = Math.max(record.slots,owned.length);
  if (last) record.stock = {...city.stock};
  for (const key of preview.plots) { delete state.claims[key]; delete state.rails[key]; }
  delete state.bots?.stewards?.[city.id];
  state.cities = state.cities.filter(c=>c.id!==city.id);
  for (const c of state.cities) c.transferRules = c.transferRules.filter(r=>r.to!==city.id);
  if (state.cityBooks) delete state.cityBooks[`city:${city.id}`];
  for (const sh of state.shipments) {
    if (sh.from===city.id) sh.fromName=city.name;
    if (sh.to===city.id) sh.toName=city.name;
  }
  for (const ct of state.contracts) {
    if(ct.seller===city.id)ct.sellerName=city.name;
    if(ct.buyer===city.id)ct.buyerName=city.name;
  }
  game.log(`「${city.name}」已废弃，释放 ${preview.plots.length} 格领地${last?'，库存保留至重新选址':target?`，物资转入「${target.name}」`:'，库存已放弃'}`,user.id);
  return {last, saved:preview.saved, lost:preview.lost};
}
