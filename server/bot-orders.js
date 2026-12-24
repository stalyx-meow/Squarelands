import { cancelOrder } from './market.js';

const basic=['water','food','goods','vegetables','clothing','meatProducts'];
const demand=(game,c,k)=>c.population*(game.config.needs[k]||0)+c.buildings.reduce((n,b)=>
  b.readyAt||!game.activeBuilding(b)?n:n+(game.definition(b).input[k]||0)*b.level,0);

// Count only undelivered periods and keep a two-cycle buffer against delays.
function contracted(contracts,cycles,rate) {
  if (cycles<=2 || !contracts.length) return 0;
  const ordered=contracts.reduce((n,ct)=>n+Math.min(ct.remaining,Math.floor(cycles))*ct.amount,0);
  return Math.min(ordered,(cycles-2)*rate);
}

// Keep procurement forecasting in one place so a stale sale listing and a
// normal shortage decision use exactly the same horizon and in-transit stock.
export function purchaseNeeds(game,c,difficulty=3) {
  const active=game.state.contracts.filter(ct=>ct.status==='active'&&ct.buyer===c.id);
  const incoming=game.state.shipments.filter(sh=>sh.status==='transit'&&!sh.military&&sh.to===c.id)
    .sort((a,b)=>(a.arriveAt??0)-(b.arriveAt??0));
  const horizon=difficulty+5,now=game.now(),period=game.config.rules.cycleSeconds*1000;
  return basic.map(resource=>{
    const rate=demand(game,c,resource);
    const contracts=active.filter(ct=>ct.resource===resource);
    // Cover the largest deficit before a delivery, without ordering the same
    // cargo again. Already dispatched contract periods appear in incoming.
    let have=c.stock[resource],gap=0,coverage=Infinity;
    for (const sh of incoming) {
      const amount=sh.cargo?sh.cargo[resource]:sh.resource===resource?sh.amount:0;
      if (!amount) continue;
      const wait=Math.min(horizon,((sh.arriveAt??now)-now)/period);
      const available=have+contracted(contracts,wait,rate);
      if (wait*rate>available) {
        coverage=Math.min(coverage,available/rate);
        gap=Math.max(gap,wait*rate-available);
      }
      have+=amount;
    }
    const forecast=have+contracted(contracts,horizon,rate);
    const units=Math.ceil(Math.max(gap,horizon*rate-forecast));
    const target=Math.floor(Math.min(units,game.room(c,resource),game.config.trade.maxAmount));
    const cycles=rate>0?Math.min(coverage,(have<2*rate?have:forecast)/rate):Infinity;
    return {resource,rate,target,cycles,contract:contracts.length>0};
  }).sort((a,b)=>a.cycles-b.cycles);
}

// A recall returns stock already owned by the city. The cooldown on buying
// back sold goods and the free space required for new shipments do not apply.
export function recallSale(game,c,difficulty=3) {
  const sales=game.state.offers.filter(o=>o.owner===c.owner&&o.cityId===c.id&&o.status==='open'&&o.kind==='spot');
  if (!sales.length) return;
  for (const need of purchaseNeeds(game,c,difficulty)) {
    if (need.cycles>=difficulty+1) break;
    const offer=sales.find(o=>o.resource===need.resource);
    if (!offer) continue;
    return {action:'cancelOffer',params:{offerId:offer.id,expectedRemaining:offer.amount},resource:need.resource,amount:offer.amount,goal:'recall'};
  }
}

export function closeFactionOrders(game,f) {
  let count=0;
  for (const offer of game.state.offers.filter(o=>o.owner===f.id&&o.status==='open')) {
    const city=game.state.cities.find(c=>c.id===offer.cityId&&c.owner===f.id);
    if (!city) continue;
    cancelOrder(game,city,offer);count++;
  }
  return count;
}

// Compatibility migration for saves that were created before trade-off
// cleanup existed. It is intentionally limited to independent AI orders.
export function restoreClosedOrders(game) {
  const factions=game.state.bots?.factions||{};
  for (const f of Object.values(factions)) if (f.trade===false) closeFactionOrders(game,f);
}
