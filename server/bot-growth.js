import { territoryCapacity } from './features.js';
import { payment } from '../shared/money.js';
import { shopCents } from './shop.js';

const terrain = new Set(['plain','hill','plateau','mountain']);
const has = (city,type) => city.buildings.some(b=>b.type===type && !b.readyAt);
const reserveFor = (game,c,key) => Math.max(c.supplyThresholds?.[key] || 0, game.config.needs[key]*c.population*3 || 0);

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
  const established = c.level>1 && c.buildings.length>=6 && c.stock.money>=task.reserve+upgrade.money+250;
  // A mature city can buy land ahead of demand, keeping its upgrade reserve.
  // Gradual acquisition also allows cities with spare plots to progress.
  const nextLevel = full || (established && c.level<game.config.rules.maxCityLevel && claimed.length>=Math.ceil(territoryCapacity(c)*.6));
  const water = has(c,'waterworks'), farm = has(c,'farm');
  const powered = c.buildings.some(b=>game.definition(b).output.power);
  if (nextLevel) {
    if (c.level>=game.config.rules.maxCityLevel || game.constructionAvailable(c)<game.config.rules.constructionWorkers) return;
    if (free.length && !(powered && farm && (water || c.stock.water>=reserveFor(game,c,'water')*2))) return;
    if (c.level>1 && free.length>1 && !established) return;
  } else if ((!established || c.level>=game.config.rules.maxCityLevel) && free.length>=2 && (water || free.some(k=>game.nearWater(...k.split(',').map(Number))))) return;
  const {unlockMoney,unlockWood,unlockStone}=game.config.territory;
  const cost = nextLevel ? upgrade : {money:unlockMoney,wood:unlockWood,stone:unlockStone};
  if (cost.money>budget) return;
  for (const [key,amount] of Object.entries(cost)) {
    const missing = Math.ceil(amount-c.stock[key]);
    if (key==='money'||missing<=0) continue;
    if (!f.trade || !Object.hasOwn(game.config.prices,key) || game.room(c,key)<missing) return;
    const cents=shopCents(game,key);
    const payable=Math.floor(Math.min(budget,c.stock.money-task.reserve-cost.money));
    const qty=Math.floor(Math.min(missing,game.config.trade.maxAmount,game.state.shop.stock[key]||0,
      cents ? payable*100/cents : missing));
    if (qty<1) return;
    const price=payment(qty,cents);
    if (price>budget || price+cost.money>c.stock.money-task.reserve) return;
    return {action:'shop',params:{resource:key,amount:qty,side:'buy',expectedCents:cents},cost:price,goal:'materials'};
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
