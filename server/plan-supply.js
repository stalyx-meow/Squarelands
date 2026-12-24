import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { payment } from '../shared/money.js';
import { requestSupply } from './features.js';
import { checkShopStock, shopCents, tradeShop } from './shop.js';
import { ensureRoom } from './storage.js';
import { inboundAmount } from './cargo.js';

function marketQuote(game,city,{cost,shortfall}) {
  const market={cost:0,items:{},unitCents:{}};
  try {
    if (shortfall.money) throw new Error('资金不足，官方商城不能购买资金 / Funds cannot be purchased');
    // Shop orders start construction immediately. Existing deliveries still
    // reserve their space, but goods on the road cannot be spent now.
    for (const [resource,missing] of Object.entries(shortfall)) {
      const amount=Math.ceil(missing);
      if (!Object.hasOwn(game.config.prices,resource) || resource==='power') throw new Error('物资无法购买 / Goods unavailable');
      game.amount(amount);
      checkShopStock(game,resource,amount);
      market.items[resource]=amount;
      market.unitCents[resource]=shopCents(game,resource);
      market.cost+=payment(amount,market.unitCents[resource]);
    }
    ensureRoom(game,city,market.items);
    if (market.cost+(cost.money||0)>city.stock.money) throw new Error('资金不足以同时采购和施工 / Insufficient funds for purchases and construction');
  } catch(error){ market.error=error.message; }
  return market;
}

// Called on a trial state or inside Game.action's transaction. A partial
// dispatch must be rolled back if the whole cost cannot be covered.
function dispatchRequired(game,city,{cost,shortfall},now) {
  if(game.state.pendingActions.some(p=>p.cityId===city.id)) throw new Error('本城已有等待中的操作 / This city already has a pending action');
  const remaining={...shortfall},required=[];
  const missing=Object.fromEntries(Object.entries(shortfall).map(([k,n])=>[k,Math.max(0,Math.ceil(n-inboundAmount(game,city,k)))]));
  ensureRoom(game,city,missing);
  requestSupply(game,city,cost,now,true);
  // Include existing cargo, but don't wait for later unrelated shipments.
  const inbound=game.state.shipments.filter(s=>s.to===city.id && s.status==='transit' && !s.military)
    .sort((a,b)=>a.arriveAt-b.arriveAt);
  for (const trip of inbound) {
    const cargo=trip.cargo||{[trip.resource]:trip.amount};
    if (!Object.keys(remaining).some(k=>cargo[k]>0)) continue;
    required.push(trip);
    for (const key of Object.keys(remaining)) {
      remaining[key]-=cargo[key]||0;
      if (remaining[key]<=0) delete remaining[key];
    }
    if (!Object.keys(remaining).length) return required;
  }
  const error=new Error('自有城池无法补齐缺口，请检查发货城的补货下限、运力和运费 / Check donor stock limits, transport capacity and freight funds');
  error.missing=Object.fromEntries(Object.entries(remaining).map(([k,n])=>[k,Math.ceil(n)]));
  throw error;
}

function dispatched(game,start) {
  return game.state.shipments.slice(start).map(trip=>{
    const from=game.state.cities.find(c=>c.id===trip.from);
    const cargo=trip.cargo||{[trip.resource]:trip.amount};
    return {from:from.name,fromId:from.id,cargo,fee:trip.fee,mode:trip.mode,workers:trip.workers,
      fuel:trip.mode==='air'?game.config.transport.airFuel:0};
  });
}

function supplyQuote(game,city,quote) {
  const supply={fee:0,seconds:0,loads:[]};
  try {
    // Simulate the real dispatch on an isolated state so each donor sees the
    // workers, train slots and warehouse space already used by earlier loads.
    const trial=Object.create(game);
    trial.state=structuredClone(game.state);
    const target=trial.state.cities.find(c=>c.id===city.id), now=game.now();
    const trips=dispatchRequired(trial,target,quote,now);
    supply.seconds=Math.max(0,Math.ceil((trips.at(-1).arriveAt-now)/1000));
    supply.loads=dispatched(trial,game.state.shipments.length);
    supply.fee=supply.loads.reduce((sum,load)=>sum+load.fee,0);
  } catch(error){
    supply.error=error.message;
    if (error.missing) supply.missing=error.missing;
  }
  return supply;
}

export function planSources(game,city,quote) {
  return {shortfall:quote.shortfall,supply:supplyQuote(game,city,quote),market:marketQuote(game,city,quote)};
}

export function foundingNeeds(game,city) {
  const cost=game.config.rules.foundingCost,shortfall={};
  for(const [key,need] of Object.entries(cost))if(need>city.stock[key])shortfall[key]=need-city.stock[key];
  return {cost,shortfall};
}

const approved=(actual,limit)=>Number.isFinite(limit) && actual<=limit;
const changed=()=>{throw new Error('补货报价已变化，请重新确认 / Supply quote changed. Review before confirming.');};
function supplyConstruction(game,user,city,{shortageMode,expectedSupply:expected},quote,action,params) {
  if (expected!==undefined && (!expected || expected.error)) changed();
  if (shortageMode==='market') {
    const market=marketQuote(game,city,quote);
    if (market.error) throw new Error(market.error);
    if (expected && (!approved(market.cost,expected.cost) || !isDeepStrictEqual(market.items,expected.items) ||
        Object.entries(market.unitCents).some(([k,cents])=>!approved(cents,expected.unitCents?.[k])))) changed();
    for (const [resource,amount] of Object.entries(market.items)) {
      tradeShop(game,city,{resource,amount,side:'buy',expectedCents:market.unitCents[resource]});
    }
    return;
  }
  if (shortageMode!=='supply') changed();
  const now=game.now(),start=game.state.shipments.length;
  const deliveryIds=dispatchRequired(game,city,quote,now).map(trip=>trip.id);
  const loads=dispatched(game,start),fee=loads.reduce((sum,load)=>sum+load.fee,0);
  if (expected && (!approved(fee,expected.fee) || !Array.isArray(expected.loads) || loads.length!==expected.loads.length ||
      loads.some(({fee,...load},i)=>{
        const {fee:limit,...accepted}=expected.loads[i]||{};
        return !approved(fee,limit) || !isDeepStrictEqual(load,accepted);
      }))) changed();
  game.state.pendingActions.push({id:randomUUID(),cityId:city.id,user:{id:user.id,username:user.username,role:user.role},
    action,params,cost:quote.cost,deliveryIds,createdAt:now});
  const task=action==='plan'?` ${params.items.length} 项施工计划`:'建城条件';
  game.log(`${city.name}：等待物资到达后复核${task}`,city.owner);
  return {pending:true};
}

export function supplyPlan(game,user,city,params,quote) {
  if (!params.expectedSupply) changed();
  return supplyConstruction(game,user,city,params,quote,'plan',{
    cityId:city.id,items:structuredClone(params.items),expectedCost:quote.cost
  });
}

export function supplyFounding(game,user,city,params) {
  const quote=foundingNeeds(game,city);
  if (!Object.keys(quote.shortfall).length) {
    if (params.expectedSupply!==undefined) changed();
    return;
  }
  const {x,y,name}=params;
  return supplyConstruction(game,user,city,params,quote,'found',{
    x,y,name,sourceCityId:city.id,expectedCost:{...quote.cost}
  });
}
