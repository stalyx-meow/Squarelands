import { isDeepStrictEqual } from 'node:util';
import { MAX_PLAN, previewPlan } from '../shared/planning.js';
import { railAction } from './infrastructure.js';
import { foundingNeeds, planSources, supplyPlan } from './plan-supply.js';

// Inventory can fall as residents consume it during confirmation. Existing stock is
// always retained. Require a new review for any increase in projected cargo loss.
function sameRemoval(expected, actual) {
  if (!Array.isArray(expected?.storage) || expected.storage.length !== actual.storage.length) return false;
  const storage=[];
  for (const [i,row] of actual.storage.entries()) {
    const accepted=expected.storage[i];
    if (!accepted || !accepted.loss || !accepted.excess) return false;
    for (const [key,amount] of Object.entries(row.loss)) {
      if (!Number.isFinite(accepted.loss[key]) || amount > accepted.loss[key]) return false;
    }
    storage.push({...accepted,excess:row.excess,loss:row.loss});
  }
  return isDeepStrictEqual({...expected,storage},actual);
}

function checkPlan(game,user,{cityId,items,expectedCost}) {
  const city=game.city(user,cityId);
  game.ready(city);
  if (!Array.isArray(items) || !items.length || items.length>MAX_PLAN || items.some(item=>
    !item || !Number.isSafeInteger(item.x) || !Number.isSafeInteger(item.y) ||
    !['build','upgrade','rail','railUpgrade','demolish','removeRail'].includes(item.kind))) throw new Error('无效施工计划 / Invalid plan');
  const quote=previewPlan(game.state,city,items);
  if (quote.issues.length) {
    const {item,error}=quote.issues[0];
    throw new Error(`(${item.x}, ${item.y}) ${error.join(' / ')}`);
  }
  if (!expectedCost || Object.keys(expectedCost).length!==Object.keys(quote.cost).length ||
    Object.entries(quote.cost).some(([resource,n])=>expectedCost[resource]!==n)) {
    throw new Error('造价已变化，请重新确认 / Review the new cost');
  }
  if (quote.workers>game.constructionAvailable(city)) throw new Error('建筑工人不足 / Not enough builders');
  return {city,quote};
}

export function quotePlanSupply(game,user,params) {
  if (game.state.paused) throw new Error('世界已暂停 / World paused');
  const {city,quote}=checkPlan(game,user,params);
  if (!Object.keys(quote.shortfall).length) throw new Error('当前计划无需补货 / No supplies needed');
  return planSources(game,city,quote);
}

export function quoteFoundingSupply(game,user,{sourceCityId}) {
  const city=game.city(user,sourceCityId);
  game.ready(city);
  const quote=foundingNeeds(game,city);
  return Object.keys(quote.shortfall).length ? planSources(game,city,quote) : {shortfall:{}};
}

// Game.action owns the transaction. Validate the complete draft before starting any work.
export function applyPlan(game,user,params) {
  const {cityId,items,expectedRemoval,shortageMode}=params;
  const {city,quote}=checkPlan(game,user,params);
  if (quote.removal) {
    const removal=quote.removal;
    if(!sameRemoval(expectedRemoval,removal))throw new Error('拆除影响已变化，请重新确认 / Review the updated removal');
    const ids=new Set(items.filter(i=>i.kind==='demolish').map(i=>i.buildingId));
    city.buildings=city.buildings.filter(b=>!ids.has(b.id));
    for(const item of items)if(item.kind==='removeRail')railAction(game,user,'removeRail',{cityId,x:item.x,y:item.y});
    for(const [key,n] of Object.entries(removal.refund))game.credit(city,key,n,'construction');
    game.log(`${city.name}：拆除 ${removal.buildings} 栋建筑、${removal.rails} 格铁路`,user.id);
    return {count:items.length,removal};
  }
  if (Object.keys(quote.shortfall).length) {
    if (!shortageMode) throw new Error('施工物资不足 / Insufficient materials');
    const queued=supplyPlan(game,user,city,params,quote);
    if (queued) return queued;
  } else if (shortageMode) throw new Error('物资需求已变化，请重新确认 / Review the new requirements');
  for (const item of items) {
    const {kind,x,y,type,buildingId}=item;
    if (kind==='build') game.build(user,{cityId,x,y,type});
    if (kind==='upgrade') game.upgrade(user,{cityId,buildingId});
    if (kind==='rail') railAction(game,user,'rail',{cityId,x,y});
    if (kind==='railUpgrade') railAction(game,user,'railUpgrade',{cityId,x,y,level:item.targetLevel,expectedCount:1});
  }
  return {count:items.length,cost:quote.cost};
}
