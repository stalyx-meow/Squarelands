import { territoryCapacity } from './features.js';
import { payment } from '../shared/money.js';
import { financed } from '../shared/finance.js';
import { shopCents } from './shop.js';
import { quoteMarket } from './market.js';
import { inboundAmount, previewDispatch } from './cargo.js';

const terrain = new Set(['plain','hill','plateau','mountain']);
const has = (city,type) => city.buildings.some(b=>b.type===type && !b.readyAt);
const reserveFor = (game,c,key) => Math.max(c.supplyThresholds?.[key] || 0, game.config.needs[key]*c.population*3 || 0);

// Compare executable quotes, including all freight and tariffs. The number
// of route searches is bounded even if many other players have listed goods.
export function tradeQuote(game,c,offer,amount) {
  const request = {cityId:c.id,resource:offer.resource,offerId:offer.id,amount};
  try {
    const [quote] = quoteMarket(game,{id:c.owner},request);
    if (!quote || quote.error) return;
    return {quote,params:{offerId:offer.id,amount,expectedTotal:quote.total,
      expectedCents:quote.priceCents,expectedRemaining:offer.amount}};
  } catch { return; } // No dispatchable route or warehouse room.
}

export function materialOrder(game,c,f,cost,budget,goal='materials') {
  if (!f.trade || budget<1) return;
  for (const [resource,n] of Object.entries(cost)) {
    if (!Object.hasOwn(game.config.prices,resource) || resource==='power') continue;
    const missing=Math.ceil(n-c.stock[resource]-inboundAmount(game,c,resource));
    if (missing<1 || game.room(c,resource)<missing) continue;
    // Let a local supplier finish a batch before importing its output.
    if (c.buildings.some(b=>!b.readyAt && game.definition(b).output[resource]) && c.rates[resource]>0) continue;
    const cents=shopCents(game,resource);
    const quantity=Math.min(missing,game.config.trade.maxAmount);
    const offers=game.state.offers.filter(o=>o.status==='open' && o.kind==='spot' && o.resource===resource && o.owner!==c.owner)
      .sort((a,b)=>a.priceCents-b.priceCents).slice(0,f.difficulty+1);
    let best;
    for (const offer of offers) {
      const amount=Math.min(offer.amount,quantity);
      const candidate=tradeQuote(game,c,offer,amount);
      if (!candidate || candidate.quote.total>budget || candidate.quote.total>payment(amount,cents)) continue;
      if (!best || candidate.quote.total/amount<best.cost/best.amount) {
        best={action:'buyOffer',params:candidate.params,cost:candidate.quote.total,resource,amount,goal};
      }
    }
    if (best) return best;
    // Wait for a whole batch instead of spending small tax receipts every
    // few seconds on inputs consumed before the planned project can start.
    if (payment(quantity,cents)>budget) continue;
    const amount=Math.min(quantity,game.state.shop.stock[resource]||0);
    if (amount>0) return {action:'shop',params:{resource,amount,side:'buy',expectedCents:cents},cost:payment(amount,cents),goal};
  }
}

const powered = (game,c) => c.buildings.some(b=>!b.readyAt&&game.definition(b).output.power);
const startup = 400, freightBuffer = 50;

// Upgrade a bottleneck facility before adding more plots or cities. The
// trigger is based on the city's real stock reserve and current production
// line, so a wealthy city cannot remain stuck on a level-one utility forever.
export function infrastructurePlan(game,c,f,budget) {
  if (!f || c.upgradeAt || c.buildings.some(b=>b.readyAt) ||
      game.constructionAvailable(c)<game.config.rules.constructionWorkers) return;
  for (const key of ['water','food','goods','meatProducts']) {
    if (c.stock[key]+inboundAmount(game,c,key)>=reserveFor(game,c,key) || c.rates?.[key]>0) continue;
    // Match each shortage to its own producer. Older combined food plants
    // still supply both products, so they can be upgraded in place.
    const b=c.buildings.find(v=>v.level<game.config.rules.maxBuildingLevel && game.definition(v).output[key]);
    if (!b) continue;
    const {type}=b;
    const def=game.definition(b);
    if (game.available(c)<def.workers || def.power && c.powerBalance?.shortfall>0 ||
        Object.entries(def.input).some(([k,n])=>c.stock[k]<n*b.level)) continue;
    const cost=game.buildingCost(type,b.level+1);
    if (cost.money>budget || Object.entries(cost).some(([k,n])=>c.stock[k]<n)) continue;
    return {action:'upgrade',params:{buildingId:b.id},cost:cost.money,goal:'infrastructure',type};
  }
}

// A single missed delivery or a busy freight crew is not a labor shortage.
// Shed optional work only when returning crews would still leave a deficit.
const optionalWork=['rare','silver','gold','copperSmelter','copper','mall','laboratory'];
export function recoveryPlan(game,c,f) {
  if (!f || c.readyAt || c.upgradeAt || c.buildings.some(b=>b.readyAt) || (c.basicSupply??1)>=.9) return;
  if (game.available(c)+Math.max(0,(c.transportWorkers||0)-(c.transportReserve??4))>=0) return;
  for (const type of optionalWork) {
    if (type==='laboratory' && game.state.research?.[c.owner]?.active?.cityId===c.id) continue;
    const b=c.buildings.find(v=>v.type===type && game.definition(v).workers>0 && !financed(c,v.id,game.state));
    if (b) return {action:'demolish',params:{buildingId:b.id,expectedLevel:b.level,expectedType:type},goal:'recoveryDemolish',type};
  }
}

export function canExpand(game,c,f,task,budget,now) {
  const {foundingCost,foundingWorkers,maxCityLevel}=game.config.rules;
  if (!f.expand || now<(f.expandAt||0) || c.upgradeAt || c.level<Math.min(3,maxCityLevel)) return false;
  if (!['lumber','quarry','waterworks','farm'].every(type=>has(c,type)) ||
      c.stock.water<=50 || c.stock.food<=50 || game.available(c)<foundingWorkers) return false;
  const cities=game.state.cities.filter(city=>city.owner===f.id);
  // Expansion is a reward for a stable network. Do not open another colony
  // while an existing city is starving, losing population or out of workers.
  if (cities.length>=game.cityLimit(f.id) || cities.some(city=>city.readyAt || !powered(game,city) ||
      !has(city,'waterworks') || !has(city,'farm') || (city.basicSupply??1)<.9 ||
      city.population<=game.config.rules.minPopulation+4 || game.available(city)<0 ||
      city.stock.food<reserveFor(game,city,'food') || city.stock.water<reserveFor(game,city,'water'))) return false;
  if (budget<foundingCost.money || Object.entries(foundingCost).some(([k,n])=>c.stock[k]<n)) return false;
  // Leave enough for a separate, paid delivery once the new site is ready.
  const home=cities[0];
  const available=home.stock.money-(home===c?foundingCost.money:0);
  if (available<(f.plans[home.id]?.reserve??task.reserve)+startup+freightBuffer) return false;
  return f.trade || home.stock.iron>=game.buildingCost('wind').iron || home.stock.copper>=game.buildingCost('solar').copper;
}

// Pay for a generator and the first utilities through a real delivery. A
// previously funded, stalled city may receive one additional recovery load.
export function colonySupply(game,c,f,budget) {
  if (!f.expand || budget<150 || game.state.cities.find(city=>city.owner===f.id)!==c) return;
  const to=game.state.cities.find(city=>{
    if (city.owner!==f.id || city===c || city.readyAt || city.level!==1 || inboundAmount(game,city,'money')) return false;
    if (!f.supported?.includes(city.id) && !powered(game,city)) return true;
    const reserve=f.plans[city.id]?.reserve??250;
    const utilities=!powered(game,city) || !has(city,'farm') || !has(city,'waterworks');
    const upgradeFund=!utilities && !city.upgradeAt && city.level<game.config.rules.maxCityLevel &&
      !f.rescued?.includes(city.id) && city.stock.money<reserve+game.cityCost(city.level).money;
    return budget>=startup+freightBuffer &&
      ((!f.rescued?.includes(city.id) && utilities && city.stock.money<reserve+game.buildingCost('waterworks').money) ||
       (upgradeFund && (!f.trade || (city.basicSupply??0)>=.9)));
  });
  if (!to) return;
  const max=game.config.trade.maxAmount;
  const material=c.stock.iron>=game.buildingCost('wind').iron?'iron':'copper';
  const needed=game.buildingCost(material==='iron'?'wind':'solar')[material];
  const missing=Math.ceil(needed-to.stock[material]-inboundAmount(game,to,material));
  const units=!powered(game,to) && missing>0 && missing<=Math.min(max,c.stock[material],game.room(to,material)) ? missing : 0;
  if (!f.trade && !powered(game,to) && missing>0 && !units) return;
  const money=Math.floor(Math.min(max,startup,budget-freightBuffer,game.transportAvailable(c)*game.config.economy.unitsPerWorker-units));
  if (money<100) return;
  const cargo=units ? {money,[material]:units} : {money};
  try {
    // Preview the same route that dispatchCargo will select, then check
    // the whole debit against the AI's stricter spending limit.
    const {quote}=previewDispatch(game,c,to,cargo);
    if (money+quote.fee>budget) return;
    const goal=f.supported?.includes(to.id) || powered(game,to)?'recovery':'support';
    return {action:'dispatchCargo',params:{to:to.id,cargo},cost:money+quote.fee,goal};
  } catch { return; } // No available route or insufficient budget this cycle.
}

// Service and production come first. Only autonomous factions can spend money
// on a city upgrade or claim land. A stewardship grant never grants these rights.
export function growthPlan(game,f,c,task,budget,now) {
  if (c.upgradeAt || c.buildings.some(b=>b.readyAt) || now<(task.growAt||0)) return;
  if (c.stock.food<reserveFor(game,c,'food') || c.stock.water<reserveFor(game,c,'water')) return;
  const claimed = Object.keys(game.state.claims).filter(k=>game.state.claims[k]===c.id);
  const free = claimed.filter(k=>{
    const [x,y]=k.split(',').map(Number);
    return !(x===c.x && y===c.y) && terrain.has(game.tile(x,y)?.terrain) && !c.buildings.some(b=>b.x===x && b.y===y);
  });
  const full = claimed.length>=territoryCapacity(c);
  const upgrade = game.cityCost(c.level);
  const established = c.level>1 && c.buildings.length>=6 && c.stock.money>=task.reserve+upgrade.money+(f.trade?250:0);
  // A mature city can buy land ahead of demand, keeping its upgrade reserve.
  // Gradual acquisition also allows cities with spare plots to progress.
  const nextLevel = full || (established && c.level<game.config.rules.maxCityLevel && claimed.length>=Math.ceil(territoryCapacity(c)*.6));
  const water = has(c,'waterworks'), farm = has(c,'farm');
  if (nextLevel) {
    if (c.level>=game.config.rules.maxCityLevel || game.constructionAvailable(c)<game.config.rules.constructionWorkers) return;
    if (game.available(c)<game.config.rules.civilWorkers) return;
    if (free.length && !(powered(game,c) && farm && (water || c.stock.water>=reserveFor(game,c,'water')*2))) return;
    if (c.level>1 && free.length>1 && !established) return;
  } else if ((!established || c.level>=game.config.rules.maxCityLevel) && free.length>=2 && (water || free.some(k=>game.nearWater(...k.split(',').map(Number))))) return;
  const {unlockMoney,unlockWood,unlockStone}=game.config.territory;
  const cost = nextLevel ? upgrade : {money:unlockMoney,wood:unlockWood,stone:unlockStone};
  if (cost.money>budget) return;
  if (Object.entries(cost).some(([key,amount])=>c.stock[key]<amount)) {
    return materialOrder(game,c,f,cost,Math.min(budget,c.stock.money-task.reserve-cost.money));
  }
  if (nextLevel) return {action:'upgrade',params:{},cost:cost.money,goal:'develop'};
  let best,high=-Infinity;
  for (const pos of claimed) {
    const [x,y]=pos.split(',').map(Number);
    for (const [a,b] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]) {
      if (game.state.claims[a+','+b]) continue;
      const tile=game.tile(a,b);
      if (!terrain.has(tile?.terrain)) continue;
      const score=(!water && game.nearWater(a,b)?20:0)+(tile.deposit?8:0)+(tile.terrain==='plain'?3:0)-Math.hypot(a-c.x,b-c.y);
      if (score>high) { high=score;best={x:a,y:b}; }
    }
  }
  if (best) return {action:'unlock',params:best,cost:cost.money,goal:'territory'};
}
