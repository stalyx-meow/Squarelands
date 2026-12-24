import { adjacency, adjacentSites, EMISSIONS, siteIndex } from '../shared/industry.js';
import { learningBlock, missingFacilities, REQUIRED_TECH } from '../shared/research.js';
import { researchView, techIds } from './research.js';
import { materialOrder } from './bot-growth.js';

const foodChain=['stapleMill','ranch','meatPlant'];

// These preferences guide independent factions only. A colony with a different
// local resource base can complement its capital instead of copying it.
export const focuses = {
  farming: { direction:'agriculture', projects:['irrigation','greenhouse','agronomy'], works:foodChain },
  mining: { direction:'mining', projects:['smelting','mechanics','thermal','grid'], works:['iron','coal','blastFurnace','copper','copperSmelter'] },
  industry: { direction:'industry', projects:['smelting','mechanics','automation','thermal','grid'], works:['steelworks','machineFactory','chipFab','station'] },
  commercial: { direction:'commerce', projects:['railway','education','aviation','highSpeedRail'], works:['mall','station'] },
  transport: { direction:'transport', projects:['railway','aviation','highSpeedRail'], works:['station','airport'] },
  science: { direction:'science', projects:['education','smelting','mechanics','automation','thermal','grid','nuclear'], works:['steelworks','machineFactory','chipFab'] },
  peaceful: { direction:'residential', projects:['education','medicine','governance'], works:['park','hospital'] },
  expansion: { direction:'transport', projects:['irrigation','railway','education','medicine','governance'], works:['station'] }
};

const has = (c,type) => c.buildings.some(b=>b.type===type);
const capital = (game,f) => game.state.cities.find(city=>city.owner===f.id);

export function focusOf(game,f,c) {
  if (f.profile!=='expansion' || c===capital(game,f)) return focuses[f.profile];
  const rich = c.buildings.some(b=>game.definition(b).mine) || Object.entries(game.state.claims).some(([key,id])=>
    id===c.id && game.tile(...key.split(',').map(Number))?.deposit);
  return rich ? focuses.mining : focuses.farming;
}

// Evaluate the real neighbour rules on the candidate tile. Avoid residential
// pollution, favour services and reserve untapped deposits for the extractor.
export function siteValue(c,type,tile) {
  const index=siteIndex(c), proposal={type,x:tile.x,y:tile.y,level:1};
  const value=b=>{
    const effect=adjacency(c,b,index);
    return (effect.output-1)*10 + effect.comfort*.5 - effect.pollution*.15;
  };
  const near=adjacentSites(index,proposal);
  const original=near.reduce((sum,b)=>sum+value(b),0);
  const pollution=near.reduce((sum,b)=>sum+(b.type==='housing' ? EMISSIONS[type]||0 : type==='housing' ? EMISSIONS[b.type]||0 : 0),0);
  index.set(`${tile.x},${tile.y}`,proposal);
  return value(proposal) + near.reduce((sum,b)=>sum+value(b),0) - original - pollution;
}

export function industrialBuildings(game,c,f,plots) {
  const focus=focusOf(game,f,c), known=techIds(game,f.id);
  const deferServices=!f.trade && game.cityLimit(f.id)>1 && !game.state.cities.some(city=>city.owner===f.id && city!==c && !city.readyAt);
  const deposits=plots.map(t=>t.deposit).filter(k=>k && k!=='oil');
  const options=['lumber','quarry'];
  const candidates=()=>[...new Set(options)].filter(type=>{
    if (type==='stapleMill') return has(c,'farm') && !has(c,'foodworks');
    if (type==='meatPlant') return has(c,'ranch') && !has(c,'foodworks');
    return true;
  });
  // Staple food and clothing must be sustainable before the starter stocks
  // run out. Waiting for level three can leave a closed city with no tax base.
  if (!f.trade || f.profile==='farming' || c.level>=2 && (f.profile==='peaceful' || f.expand)) {
    options.push(...foodChain,'textile');
  }
  // Another city can fuel a furnace that has no local coal deposit.
  if (!f.trade && deposits.includes('coal') && !has(c,'coal')) {
    const network=game.state.cities.filter(city=>city.owner===f.id);
    if (has(c,'blastFurnace') || network.some(city=>has(city,'blastFurnace')) && !network.some(city=>has(city,'coal')))
      options.unshift('coal');
  }
  if (!f.trade && c.level<3 && c.level<game.config.rules.maxCityLevel) return candidates();
  if (!f.trade && c.level>=2) {
    options.push('iron');
    if (has(c,'iron')) options.push('blastFurnace');
  }
  // A closed expansion faction must fund its next colony before comfort and
  // research buildings. These facilities remain available after the network
  // has two viable cities, or immediately for a trading faction.
  if (f.profile==='peaceful' && !deferServices) options.push('park');
  if (!deferServices && c===capital(game,f) && (c.level>=3 || f.profile==='science' && c.level>=2)) options.push('school','laboratory');
  options.push('textile');
  if (c.level>=3) {
    for (const type of focus.works) {
      if (deferServices && ['park','hospital'].includes(type)) continue;
      if (REQUIRED_TECH[type] && !known.includes(REQUIRED_TECH[type])) continue;
      if (type==='blastFurnace' && !has(c,'iron') || type==='copperSmelter' && !has(c,'copper')) continue;
      // Airports require a real fuel chain. Building one without a tank
      // creates an expensive decorative facility that can never dispatch.
      if (type==='airport') {
        if (!f.trade) continue;
        if (game.capacity(c,'fuel')<game.config.transport.airFuel*2) { options.push('fuelTank'); continue; }
      }
      options.push(type);
    }
    if (focus.direction==='mining') options.push(...deposits);
    if (!deferServices) options.push('park');
    options.push(...foodChain);
  } else if (f.profile==='mining') options.push(...deposits);
  return candidates();
}

export function researchPlan(game,c,f,budget) {
  if (missingFacilities(c).length || c.powerBalance?.shortfall>0 || game.available(c)<0) return;
  const view=researchView(game,f);
  if (view.active) return;
  // A science capital can begin early. Keep its level-three savings intact
  // rather than financing a whole branch before specialization unlocks.
  const priorities=c.level<3 ? ['education'] : [...focuses[f.profile].projects,'education','irrigation','thermal','grid'];
  for (const techId of priorities) {
    if (learningBlock(view,techId)) continue;
    const cost=view.costs[techId];
    if (cost.money>budget) continue;
    if (Object.entries(cost).every(([key,value])=>c.stock[key]>=value)) {
      return {action:'startResearch',params:{techId},cost:cost.money,goal:'research'};
    }
    const order=materialOrder(game,c,f,cost,budget-cost.money,'researchSupply');
    if (order) return order;
  }
}

// Buy small batches for installed lines only. Stop when the output buffer
// is full, even if the faction could afford to run the factory indefinitely.
export function industrialSupply(game,c,f,budget) {
  if (!f.trade || c.powerBalance?.shortfall>0) return;
  if (has(c,'airport') && has(c,'fuelTank') && c.stock.fuel < game.config.transport.airFuel*2) {
    const fuel=materialOrder(game,c,f,{fuel:2*game.config.transport.airFuel},budget,'inputs');
    if (fuel) return fuel;
  }
  if (c.specialization==='science' && has(c,'school') && !c.stock.chips) {
    const chip=materialOrder(game,c,f,{chips:1},budget,'inputs');
    if (chip) return chip;
  }
  const batches={chipFab:12,machineFactory:16,steelworks:36,blastFurnace:40,copperSmelter:24};
  for (const [type,cap] of Object.entries(batches)) {
    const building=c.buildings.find(b=>b.type===type && !b.readyAt);
    if (!building) continue;
    const {input,output}=game.definition(building);
    const product=Object.keys(output)[0];
    if (c.stock[product]>=cap || game.room(c,product)<1) continue;
    const needed=Object.fromEntries(Object.entries(input).filter(([key,n])=>c.stock[key]<n && key!=='power')
      .map(([key,n])=>[key,n*3]));
    const order=materialOrder(game,c,f,needed,budget,'inputs');
    if (order) return order;
  }
}
