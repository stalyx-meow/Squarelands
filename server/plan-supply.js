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

// Include only the deliveries needed to cover the shortfall, in arrival
// order. A later unrelated shipment must not delay an already funded plan.
function deliveries(game,city,{shortfall}) {
  const remaining={...shortfall},required=[];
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
    if(game.state.pendingActions.some(p=>p.cityId===city.id)) throw new Error('本城已有等待中的操作 / This city already has a pending action');
    const missing=Object.fromEntries(Object.entries(quote.shortfall).map(([k,n])=>[k,Math.max(0,Math.ceil(n-inboundAmount(game,city,k)))]));
    ensureRoom(game,city,missing);
    // Simulate the real dispatch on an isolated state so each donor sees the
    // workers, train slots and warehouse space already used by earlier loads.
    const trial=Object.create(game);
    trial.state=structuredClone(game.state);
    const target=trial.state.cities.find(c=>c.id===city.id), now=game.now();
    requestSupply(trial,target,quote.cost,now,true);
    const trips=deliveries(trial,target,quote);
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

const approved=(actual,limit)=>Number.isFinite(limit) && actual<=limit;
const changed=()=>{throw new Error('补货报价已变化，请重新确认 / Supply quote changed. Review before confirming.');};
export function supplyPlan(game,user,city,{shortageMode,expectedSupply:expected,items},quote) {
  if (!expected || expected.error) changed();
  if (shortageMode==='market') {
    const market=marketQuote(game,city,quote);
    if (market.error) throw new Error(market.error);
    if (!approved(market.cost,expected.cost) || !isDeepStrictEqual(market.items,expected.items) ||
        Object.entries(market.unitCents).some(([k,cents])=>!approved(cents,expected.unitCents?.[k]))) changed();
    for (const [resource,amount] of Object.entries(market.items)) {
      tradeShop(game,city,{resource,amount,side:'buy',expectedCents:market.unitCents[resource]});
    }
    return;
  }
  if (shortageMode!=='supply') changed();
  const supply=supplyQuote(game,city,quote);
  if (supply.error) throw new Error(supply.error);
  if (!approved(supply.fee,expected.fee) || !Array.isArray(expected.loads) || supply.loads.length!==expected.loads.length ||
      supply.loads.some(({fee,...load},i)=>{
        const {fee:limit,...accepted}=expected.loads[i]||{};
        return !approved(fee,limit) || !isDeepStrictEqual(load,accepted);
      })) changed();
  const now=game.now(),start=game.state.shipments.length;
  requestSupply(game,city,quote.cost,now,true);
  if (!isDeepStrictEqual(dispatched(game,start),supply.loads)) changed();
  const deliveryIds=deliveries(game,city,quote).map(trip=>trip.id);
  game.state.pendingActions.push({id:randomUUID(),cityId:city.id,user:{id:user.id,username:user.username,role:user.role},
    action:'plan',params:{cityId:city.id,items:structuredClone(items),expectedCost:quote.cost},cost:quote.cost,deliveryIds,createdAt:now});
  game.log(`${city.name}：等待物资到达后复核 ${items.length} 项施工计划`,city.owner);
  return {pending:true};
}
