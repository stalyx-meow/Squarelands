import {relation} from './relations.js';
import { canExpand, colonySupply, growthPlan, infrastructurePlan, materialOrder, recoveryPlan, tradeQuote } from './bot-growth.js';
import { railPlan } from './bot-rail.js';
import { botMilitarySupply, militaryCityLocked } from './military.js';
import { focuses, focusOf, industrialBuildings, industrialSupply, researchPlan, siteValue } from './bot-industry.js';
import { randomUUID } from 'node:crypto';
import { blockers, closurePreview } from '../shared/abandon.js';
import { payment, priceCents } from '../shared/money.js';
import { alliancePrice } from '../shared/politics.js';
import { inboundAmount } from './cargo.js';
import { shopCents } from './market.js';
import { closeFactionOrders, purchaseNeeds, recallSale } from './bot-orders.js';
import { terrainFactor } from '../shared/geography.js';

// These players exist only in the simulation. No password, session or elevated role.
// Limit the work of one simulation step, not the number of factions. The
// scheduler visits the oldest deadlines first, including overdue stewards.
const MAX_DECISIONS = 4;
const DECISION_INTERVAL = 10000;
const profiles = Object.keys(focuses);
const grants = ['care', 'buy', 'sell', 'production'];
const empty = () => ({ enabled:false, stewardship:false, factions:{}, stewards:{} });
const clock = game => game.now?.() ?? Date.now();
const requireValue = (valid, message) => { if (!valid) throw new Error(message); };
const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const owned = (game, id) => game.state.cities.filter(c => c.owner === id);
const actor = f => ({id:f.id, username:f.username, role:'player'});
const stagger = id => parseInt(id.slice(-4),16) % 8000;
const treasury = (g, task, now) => {
  const end = task.periodAt + g.config.rules.cycleSeconds * 1000;
  return now >= end ? {periodAt:now, spent:0} : {periodAt:task.periodAt, spent:task.spent};
};

function review(game, f, now) {
  const s = game.state, cities = owned(game, f.id), ids = new Set(cities.map(c => c.id));
  const research=s.research?.[f.id];
  const offers = s.offers.filter(o => o.owner === f.id && o.status === 'open');
  const contracts = s.contracts.filter(o => o.status === 'active' && (ids.has(o.buyer) || ids.has(o.seller)));
  const obligations = [...new Set(cities.flatMap(c => blockers(s, c)))];
  for(const c of cities){const key=game.commitments(c);if(key&&!obligations.includes(key))obligations.push(key);}
  if (cities.some(c=>militaryCityLocked(game,c)) && !obligations.includes('military')) obligations.push('military');
  const alliances = s.alliances.filter(a => a.founder === f.id || a.admins.includes(f.id) || a.members.includes(f.id));
  const plots = Object.keys(s.claims).filter(k => ids.has(s.claims[k]));
  return {
    cities:cities.length, plots:plots.length, rails:plots.filter(k => s.rails[k]).length,
    schedules:s.railway.schedules.filter(v=>v.owner===f.id).length,
    budgets:cities.map(c=>{
      const plan=f.plans[c.id];
      const row={cityId:c.id,name:c.name,cash:c.stock.money};
      if (!plan) return row;
      const {spent,periodAt}=treasury(game,plan,now);
      return {...row,reserve:plan.reserve,remaining:Math.max(0,Math.round((plan.limit-spent)*100)/100),
        limit:plan.limit,resetAt:periodAt+game.config.rules.cycleSeconds*1000};
    }),
    specializations:cities.map(c=>({name:c.name,direction:c.specialization})),
    known:research?.known||[],project:research?.active?.techId,
    offers:offers.length, contracts:contracts.length, alliances:alliances.length, obligations,
    shipments:s.shipments.filter(t => t.status === 'transit' && [t.from,t.to,t.payer].some(id => ids.has(id))).length,
    escrow:contracts.reduce((sum,c) => sum + (ids.has(c.seller) ? c.collateral : c.escrow),0) +
      offers.reduce((sum,o) => sum + (o.kind==='bid' ? o.escrow : o.collateral ?? 0),0),
    clear:!alliances.length && !obligations.length && !offers.length && !contracts.length
  };
}

export function botView(game, user) {
  const b = game.state.bots || empty(), now = clock(game);
  const stewards = {};
  for (const c of owned(game, user.id)) {
    const task = b.stewards[c.id];
    if (task?.owner === user.id) stewards[c.id] = {...task, ...treasury(game,task,now)};
  }
  return {
    enabled:b.enabled, stewardship:b.stewardship, stewards,
    factions:Object.values(b.factions).map(f => user.role === 'root'
      ? {...f, review:review(game,f,now)} : {id:f.id, username:f.username})
  };
}

function changeSteward(game, user, b, p, now) {
  const c = game.city(user,p.cityId);
  const old = b.stewards[c.id]?.owner === user.id ? b.stewards[c.id] : null;
  if (['revoke','pause','resume'].includes(p.op)) {
    requireValue(old && !old.revoked, '本城未授权托管');
    if (p.op === 'resume') requireValue(b.stewardship, '世界未开放城市托管');
    old.paused = p.op !== 'resume';
    if (p.op === 'revoke') {
      old.revoked = true;
      for (const k of grants) old[k] = false;
    }
    return;
  }
  requireValue(p.op === 'save' && b.stewardship, '世界未开放城市托管');
  requireValue(grants.every(k => typeof p[k] === 'boolean') && grants.some(k => p[k]), '请选择授权范围');
  requireValue(integer(p.reserve,0,100000000) && integer(p.limit,0,100000000), '储备与预算须为 0 至 1 亿的整数');
  // Keep both expenditure and cooldowns even across a revoke/re-authorize cycle.
  b.stewards[c.id] = {
    history:[], nextAt:now+stagger(c.id), periodAt:now, spent:0, ...old,
    owner:user.id, cityId:c.id, paused:false, revoked:false, reserve:p.reserve, limit:p.limit,
    ...Object.fromEntries(grants.map(k => [k,p[k]]))
  };
}

function settings(p,previous) {
  requireValue(profiles.includes(p.profile) && integer(p.difficulty,1,5), '请选择有效的性格与难度');
  const {profile,difficulty,maxCities=previous?.maxCities??null,trade,expand} = p;
  requireValue(maxCities===null || Number.isSafeInteger(maxCities) && maxCities>0, '城池上限请填写正整数或留空');
  requireValue(typeof p.trade === 'boolean' && typeof p.expand === 'boolean', '请明确交易与扩张权限');
  return {profile,difficulty,maxCities,trade,expand};
}

export function botAction(game, user, action, p = {}) {
  const now = clock(game);
  if (action !== 'botSteward') requireValue(user.role === 'root', '需要 root 权限');
  const b = game.state.bots ??= empty();
  if (action === 'botSteward') return changeSteward(game,user,b,p,now);
  if (action === 'botSettings') {
    requireValue(typeof p.enabled === 'boolean' && typeof p.stewardship === 'boolean', '请明确人机与托管开关');
    b.enabled = p.enabled;
    b.stewardship = p.stewardship;
    game.log(`人机势力已${b.enabled?'开启':'关闭'}，城市托管已${b.stewardship?'开放':'关闭'}`);
    return;
  }
  if (action === 'botAdd') {
    requireValue(b.enabled, '请先开启人机势力');
    const all = Object.values(b.factions);
    requireValue(typeof p.name === 'string' && /^[\p{L}\p{N}_-]{1,12}$/u.test(p.name), '势力名限 1–12 位文字、数字、下划线或短横线');
    const username = `[AI] ${p.name}`, id = `bot-${randomUUID()}`;
    requireValue(!all.some(f => f.username === username), 'AI 势力名重复');
    b.factions[id] = {id,username,...settings(p),paused:false,history:[],nextAt:now + stagger(id),goal:'found',plans:{}};
    game.log(`${username} 加入世界`);
    return id;
  }
  requireValue(typeof p.id === 'string' && Object.hasOwn(b.factions,p.id), 'AI 势力不存在');
  const f = b.factions[p.id];
  if (action === 'botEdit') {
    const next = settings(p,f);
    requireValue(next.maxCities===null || next.maxCities >= owned(game,f.id).length, '上限不能低于已拥有的城池数量');
    if (!next.trade && f.trade) {
      closeFactionOrders(game,f);
      for (const city of owned(game,f.id)) {
        const policy=game.state.railway.policies[city.id];
        if (policy?.owner===f.id) Object.assign(policy,{access:'private',fee:0});
      }
    }
    Object.assign(f,next);
    return;
  }
  if (action === 'botPause') {
    requireValue(typeof p.paused === 'boolean', '请指定暂停状态');
    f.paused = p.paused;
    return;
  }
  requireValue(f.paused, '请先暂停该势力');
  if (action === 'botCancelOffers') {
    for (const o of game.state.offers.filter(o => o.owner === f.id && o.status === 'open')) {
      game.coreAction(actor(f),'cancelOffer',{cityId:o.cityId,offerId:o.id});
    }
    return;
  }
  requireValue(action === 'botRemove' && p.confirm === f.username, '请输入完整势力名确认移除');
  const report = review(game,f,now);
  requireValue(report.clear, '仍有未结订单、运输、施工或联盟职责，暂不可移除');
  for (const city of owned(game,f.id)) {
    const last = owned(game,f.id).length === 1;
    const {signature} = closurePreview(game.state,city,null,last);
    game.coreAction(actor(f),'abandonCity',{cityId:city.id,confirm:city.name,mode:last?'relocate':'discard',signature,acceptLoss:true});
  }
  delete game.state.resettlements?.[f.id];
  delete game.state.cityManagers?.[f.id];
  delete game.state.research?.[f.id];
  delete game.state.profiles[f.id];
  for (const c of game.state.cities) delete c.policy.players[f.id];
  for (const a of game.state.alliances) delete a.external[f.id];
  delete b.factions[f.id];
  game.log(`${f.username} 已移除，释放 ${report.plots} 格领地`);
}

// Only public terrain, claims and city coordinates enter site selection. Bound the
// scan on expanded worlds and rotate the window if the first area is occupied.
function settlement(game, f, source) {
  const {world,claims,cities} = game.state;
  const {minX,minY,width,height,tiles} = world;
  const margin = game.config.territory.margin + 1;
  const count = Math.min(tiles.length, 400 + f.difficulty * 300);
  const start = f.scan ?? Math.floor(tiles.length/2 - count/2);
  f.scan = (start+count)%tiles.length;
  let best, high = -Infinity;
  for (let i=0;i<count;i++) {
    const {x,y,terrain} = tiles[(start+i)%tiles.length];
    if (!['plain','plateau','hill'].includes(terrain) || claims[`${x},${y}`]) continue;
    const nearEdge = x<minX+margin || x>=minX+width-margin || y<minY+margin || y>=minY+height-margin;
    if (cities.some(c => Math.max(Math.abs(c.x-x),Math.abs(c.y-y))<=2)) continue;
    let score = nearEdge ? -40 : 0, water = false;
    for (const key of game.area(x,y,1)) {
      if (claims[key]) continue;
      const [a,b] = key.split(',').map(Number);
      if (a === x && b === y) continue;
      const tile = game.tile(a,b);
      if (['ocean','lake','river'].includes(tile.terrain)) continue;
      water ||= game.nearWater(a,b);
      score += 3 + (tile.deposit ? f.profile==='mining'?8:1 : 0) + (tile.terrain==='plain' && f.profile==='farming'?2:0);
      if (!f.trade && tile.deposit==='iron') score+=12;
    }
    if (water) score += 30;
    if (source) score -= (Math.abs(x-source.x)+Math.abs(y-source.y))/4;
    if (score > high) { high=score; best={x,y}; }
  }
  return best;
}

const has = (c,type) => c.buildings.some(b => b.type === type);
const demand = (game,c,k) => c.population*(game.config.needs[k]||0) + c.buildings.reduce((n,b) => n+(game.definition(b).input[k]||0)*b.level,0);
const affordable = (c,cost,budget) => (cost.money||0)<=budget && Object.entries(cost).every(([k,v]) => c.stock[k]>=v);

function construction(game,c,f,budget) {
  if (c.buildings.some(b => b.readyAt) || game.constructionAvailable(c)<game.config.rules.constructionWorkers) return;
  const plots = Object.entries(game.state.claims).filter(([,id]) => id===c.id).map(([key]) => {
    const [x,y] = key.split(',').map(Number);
    return game.tile(x,y);
  }).filter(t => !(t.x===c.x && t.y===c.y) && !['ocean','lake','river'].includes(t.terrain) && !c.buildings.some(b => b.x===t.x && b.y===t.y));
  const options = [];
  const generates = c.buildings.some(b => game.definition(b).output.power);
  // Without imports, keep the initial 45 iron for the first two city upgrades.
  if (!generates) {
    if (f && !f.trade) options.push('solar','wind');
    else options.push('wind','solar');
  }
  // Leave a margin for the next workshop. Do not spend the last workers on
  // another factory if a growing population already needs a second generator.
  const lowPower=f && c.powerBalance && c.powerBalance.generated<c.powerBalance.demand+2;
  if (generates && lowPower) options.push('solar','wind');
  options.push('waterworks','farm');
  // Reserve plots for local food processing before adding housing. Produce
  // vegetables before livestock can fill the shared cold store.
  const needsProcessing=f && !f.trade && owned(game,f.id)[0]!==c && !has(c,'foodworks');
  const needsStaples=needsProcessing && !has(c,'stapleMill');
  const needsMeat=needsProcessing && !has(c,'meatPlant');
  if (needsMeat && has(c,'ranch')) options.push('meatPlant');
  if (!needsStaples && !needsMeat && c.population >= (c.housing ?? game.config.economy.housing)*.9 && (!has(c,'housing') || f && game.available(c)<20)) options.push('housing');
  if (!f || !has(c,'ranch') || c.stock.vegetables<4*demand(game,c,'vegetables')) options.push('vegetableFarm');
  if (f && generates) {
    options.push(...industrialBuildings(game,c,f,plots));
    if (c.level>=3 && f.trade && f.profile==='expansion') options.push('station');
  }
  for (const type of options) {
    const def = game.config.buildings[type];
    if (type==='station' && !f?.trade) continue;
    // A new ranch also needs a free plot for its meat plant.
    if (needsMeat && type==='ranch' && plots.length<2) continue;
    // Reserving the first two jobs is critical in a shrinking colony. Even
    // a fully funded city cannot restore power if every worker is occupied.
    if (f && !generates && !def?.output.power) continue;
    const repeat=f && (type==='housing' || def?.output.power && lowPower);
    const margin=f && def?.workers && !def.output.power ? 2 : 0;
    if (!def || !repeat && has(c,type) || game.available(c)<def.workers+margin) continue;
    const suitable = plots.filter(t => (!def.deposit || t.deposit===def.deposit) && (!def.waterSource || game.nearWater(t.x,t.y)));
    if (!suitable.length) continue;
    const cost=game.buildingCost(type);
    if (!affordable(c,cost,budget)) {
      // Save scarce plots for the mill and for processing local livestock.
      if (needsStaples && type==='stapleMill' || needsMeat && type==='meatPlant') return;
      if (f && (c.level>=2 || !generates && def.output.power)) {
        const order=materialOrder(game,c,f,cost,budget-cost.money);
        if (order) return order;
      }
      continue;
    }
    const score = t => terrainFactor(game.state,t.x,t.y,type,def) - (t.deposit ? 1 : 0) -
      (f && !f.trade && ['iron','coal'].includes(t.deposit) && !def.deposit && !has(c,t.deposit)?30:0) -
      (!def.waterSource && !has(c,'waterworks') && game.nearWater(t.x,t.y)?3:0) + (f?siteValue(c,type,t):0);
    const {tile} = suitable.map(tile=>({tile,score:score(tile)})).sort((a,b)=>b.score-a.score)[0];
    return {action:'build', params:{type,x:tile.x,y:tile.y}, cost:cost.money||0,goal:'construction'};
  }
}

function conversion(game,c,f) {
  // Vegetables share cold storage with both inputs and outputs of the
  // meat plant. Rotate a field before a full harvest crowds out all meat.
  if (f && has(c,'ranch') && c.stock.vegetables>game.capacity(c,'vegetables')*.4 &&
      game.room(c,'vegetables')<game.capacity(c,'vegetables')*.1 && c.stock.vegetables>=8*demand(game,c,'vegetables')) {
    const field=c.buildings.find(b=>b.type==='vegetableFarm' && !b.readyAt);
    if (field) return {action:'convertFarm',params:{buildingId:field.id},resource:'food'};
  }
  for (const [need,spare] of [['food','vegetables'],['vegetables','food']]) {
    if (c.stock[need] >= 2*demand(game,c,need) || c.stock[spare] < Math.max(30,8*demand(game,c,spare))) continue;
    const b = c.buildings.find(b => !b.readyAt && b.type===(spare==='food'?'farm':'vegetableFarm'));
    // Keep grain available for residents and the food production chain.
    if (f && need==='vegetables' && c.buildings.filter(v=>!v.readyAt&&v.type==='farm').length<=1) continue;
    if (b) return {action:'convertFarm',params:{buildingId:b.id},resource:need};
  }
}

// Only independent factions may commit to future deliveries. Favor suppliers
// with a public track record; cap exposure to an unknown supplier at three cycles.
function contractPlan(game,c,offer,need,budget) {
  const {state,config} = game, {resource,amount,cycles,owner} = offer;
  if (need.cycles<2 || cycles<2 || amount*cycles>need.target || amount>Math.ceil(need.rate)) return;
  const {full=0,partial=0,defaults=0} = state.tradeCredit?.[owner] || {};
  if (full < 2*defaults+partial || (!full && cycles>3)) return;
  if(relation(state,c.owner,owner).trust<30)return;
  const cents = alliancePrice(state,offer,c.owner), cost = payment(amount,cents)*cycles;
  if (cost>budget) return;
  const seller = state.cities.find(v => v.id===offer.cityId);
  if (!seller || seller.readyAt) return;
  // The supplier pays freight. The first shipment must still arrive before
  // our projected stockout, including the wait for the first contract period.
  try {
    const quote = game.transportQuote(seller,c,resource,amount);
    if (quote.seconds>(need.cycles-1)*config.rules.cycleSeconds) return;
  } catch { return; }
  const risk = (defaults+partial*.5+1)/(full+partial+defaults+5);
  return {action:'buyOffer',params:{offerId:offer.id,expectedCents:cents,expectedTotal:cost},cost,resource,amount,
    cycles,goal:'contract',score:cost/(amount*cycles)*(1+risk)};
}

function bidPlan(game,c,task,need,budget,cents,now) {
  const {trade,rules} = game.config, {resource,cycles,target} = need;
  // Leave at least one cycle for emergency restocking if no supplier responds.
  const wait = Math.min(90000, Math.floor((cycles-1)*rules.cycleSeconds*1000));
  if (wait<30000 || now<task.bidAt?.[resource]) return;
  if (game.state.offers.filter(o=>o.owner===c.owner && o.status==='open').length>=trade.maxOffers) return;
  const limit = Math.min(Math.floor(trade.maxUnitPrice*100),Math.floor(cents*.9));
  if (limit<1 || limit/100<trade.minUnitPrice) return;
  const amount = Math.min(target,Math.floor(budget*100/limit));
  if (amount<1) return;
  return {action:'offer',params:{kind:'bid',resource,amount,price:limit/100},
    cost:amount*limit/100,goal:'bid',expiresAt:now+wait};
}

function purchase(game,c,task,budget,f,now) {
  const {prices,trade,rules} = game.config, state = game.state, difficulty = f?.difficulty ?? 3;
  const needs = purchaseNeeds(game,c,difficulty);
  let searches = difficulty+1;
  for (const need of needs) {
    const {resource:k,cycles,target} = need;
    if (target<1 || cycles>=difficulty+1 || now<task.sold?.[k] || !Object.hasOwn(prices,k)) continue;
    if (state.offers.some(o => o.cityId===c.id && o.status==='open' && o.resource===k)) continue;
    const cents = shopCents(game,k,'buy');
    const canContract = f && !need.contract && cycles>=2 &&
      state.contracts.filter(ct=>ct.status==='active' && [ct.sellerOwner,ct.buyerOwner].includes(c.owner)).length<trade.maxContracts;
    const offers = state.offers.filter(o=>o.status==='open' && o.owner!==c.owner && o.resource===k &&
      (o.kind==='spot' || (canContract && o.kind==='capacity')))
      .sort((a,b)=>alliancePrice(state,a,c.owner)-alliancePrice(state,b,c.owner));
    let best;
    for (const o of offers) {
      if (searches<=0) break;
      searches--;
      if (o.kind==='capacity') {
        const plan = contractPlan(game,c,o,need,budget);
        if (plan && plan.score<cents/100 && (!best || plan.score<best.score)) best=plan;
        continue;
      }
      const amount = Math.min(o.amount,target);
      const candidate = tradeQuote(game,c,o,amount);
      if (!candidate) continue;
      const {quote,params} = candidate;
      if (quote.total>budget || quote.total>payment(amount,cents) || quote.seconds>(cycles+1)*rules.cycleSeconds) continue;
      const score = quote.total/amount;
      if (!best || score<best.score || (score===best.score && quote.seconds<best.seconds)) {
        best = {score,seconds:quote.seconds,action:'buyOffer',params,cost:quote.total,resource:k,amount,goal:'shortage'};
      }
    }
    if (best) return best;
    if (f && !need.contract) {
      const bid = bidPlan(game,c,task,need,budget,cents,now);
      if (bid) return bid;
    }
    const stock = state.shop.stock[k] ?? 0;
    const emergency = state.shop.stock[k]===0 && state.shop.refreshAt>0 && (k==='water'||k==='food');
    const amount = Math.floor(Math.min(target,emergency?target:stock,Math.floor(budget)*100/Math.max(1,cents)));
    if (amount>0 && cents>0) return {action:'shop',params:{resource:k,side:'buy',amount,expectedCents:cents},
      cost:payment(amount,cents),goal:'shortage'};
  }
}

function surplus(game,c,task,now,budget,f,raiseCash=false) {
  const {prices,trade} = game.config, state = game.state;
  const difficulty=f?.difficulty??3;
  const open = state.offers.filter(o => o.owner===c.owner && o.status==='open');
  // Sell only local output. Keep stock for our own needs and seller commitments.
  const products = new Set(c.buildings.filter(b => !b.readyAt).flatMap(b => Object.keys(game.definition(b).output)));
  let best, sale, cash, searches = difficulty+1;
  for (const k of products) {
    if (k==='power' || !Object.hasOwn(prices,k) || now<task.bought?.[k] || inboundAmount(game,c,k)>0) continue;
    if (state.contracts.some(ct=>ct.status==='active' && ct.seller===c.id && ct.resource===k)) continue;
    const listings = open.filter(o => o.resource===k && o.cityId===c.id);
    if (listings.some(o=>o.kind!=='spot')) continue;
    const buffer=f && {steel:12,machinery:6,chips:2}[k];
    const reserve = Math.max(buffer??60,(buffer?3:12)*demand(game,c,k),c.supplyThresholds[k]||0, ['wood','stone'].includes(k)?140:0);
    const spare = Math.floor(c.stock[k]-reserve);
    if (spare<1) continue;
    const bids = state.offers.filter(o=>o.kind==='bid' && o.status==='open' && o.owner!==c.owner && o.resource===k)
      .sort((a,b)=>b.priceCents-a.priceCents);
    for (const bid of bids) {
      if (searches<=0) break;
      searches--;
      const amount = Math.floor(Math.min(spare,bid.amount,trade.maxAmount));
      const candidate = tradeQuote(game,c,bid,amount);
      if (!candidate) continue;
      const {quote,params} = candidate, cost = quote.freight+quote.tariff+(quote.serviceFee||0);
      if (cost>budget || quote.total<=0 || quote.total<amount*shopCents(game,k,'sell')/100) continue;
      if (!sale || quote.total/amount>sale.score) sale = {action:'buyOffer',params,cost,resource:k,amount,
        income:quote.goods,score:quote.total/amount,goal:'supply'};
    }
    if (raiseCash) {
      const cents=shopCents(game,k,'sell');
      if (cents>0) {
        const amount=Math.min(spare,trade.maxAmount,Math.ceil((task.reserve+250-c.stock.money)*100/cents));
        const income=Math.floor(amount*cents/100);
        if (income>0 && (!cash || income>cash.income)) cash={action:'shop',params:{resource:k,side:'sell',amount,expectedCents:cents},income,goal:'cashSale'};
      }
      continue;
    }
    if (listings.length || open.length>=trade.maxOffers || spare<8 || best && spare<=best.spare) continue;
    const amount = Math.floor(Math.min(20,spare,trade.maxAmount));
    const cents = Math.max(1, Math.ceil(trade.minUnitPrice*100), Math.min(Math.floor(trade.maxUnitPrice*100),priceCents(prices[k]*.95)));
    if (amount>0 && cents/100<=trade.maxUnitPrice) {
      best = {spare,action:'offer',params:{resource:k,amount,price:cents/100,kind:'spot'},goal:'surplus'};
    }
  }
  return sale || cash || best;
}

function choose(game,f,c,task,now) {
  if (c.readyAt) return {goal:'building'};
  if (c.salePrice || game.state.pendingActions.some(a => a.cityId===c.id)) return {goal:'committed'};
  const budget = Math.max(0,Math.min(task.limit-task.spent,c.stock.money-task.reserve));
  const build = f || task.care;
  const buy = f ? f.trade : task.buy, sell = f ? f.trade : task.sell;
  if (f?.trade && game.state.military.enabled && now >= (task.escortAt||0)) {
    task.escortAt=now+30000;
    const receipt=botMilitarySupply(game,actor(f),c,now,budget);
    if (receipt) return {action:'militarySupply',goal:'escortSupply',result:receipt,params:{},
      cost:receipt.fee,amount:Object.values(receipt.cargo).reduce((n,v)=>n+v,0)};
  }
  if (now >= (task.adjustAt||0) && (f || task.production)) {
    task.adjustAt = now+30000;
    const plan = conversion(game,c,f);
    if (plan) return {...plan,goal:'crop'};
  }
  if (now >= (task.tradeAt||0) && (buy || sell)) {
    // With three or more cities a faction's next visit can be 30+ seconds
    // away. Leave a turn for construction between routine purchases.
    const cities=f && owned(game,f.id);
    task.tradeAt = now+(f ? Math.max(30000,(cities.length+1)*DECISION_INTERVAL) : 30000);
    // Internal deliveries cover a colony while it builds its basic utilities.
    const startup=f && cities[0]!==c && (!has(c,'waterworks') || !has(c,'farm'));
    if (f && buy) {
      const recalled=recallSale(game,c,f.difficulty);
      if (recalled) return recalled;
    }
    if (f && sell && c.stock.money<task.reserve+200) {
      const sale=surplus(game,c,task,now,budget,f,true);
      if (sale) return sale;
    }
    const plan = buy && !startup && purchase(game,c,task,budget,f,now);
    if (plan) return plan;
    const listing = sell && surplus(game,c,task,now,budget,f);
    if (listing) return listing;
  }
  if (f) {
    if (c.level>=3 && !c.specialization) {
      return {action:'specialize',params:{direction:focusOf(game,f,c).direction},goal:'specialize'};
    }
    const recovery=recoveryPlan(game,c,f);
    if (recovery) return recovery;
    const support=colonySupply(game,c,f,budget);
    if (support) return support;
    const infrastructure=infrastructurePlan(game,c,f,budget);
    if (infrastructure) return infrastructure;
    if (f.trade && now>=(task.railAt||0)) {
      task.railAt=now+30000;
      const plan=railPlan(game,f,c);
      if (plan && !plan.materials) return plan;
      if (plan && affordable(c,plan.materials,budget)) return {...plan,cost:plan.materials.money};
      if (plan) {
        const order=materialOrder(game,c,f,plan.materials,budget-plan.materials.money);
        if (order) return order;
      }
    }
    if (now>=(task.studyAt||0)) {
      task.studyAt=now+30000;
      const study=researchPlan(game,c,f,budget);
      if (study) return study;
    }
    const growth = growthPlan(game,f,c,task,budget,now);
    if (growth) return growth;
  }
  if (build && now >= (task.buildAt||0)) {
    const plan = construction(game,c,f,budget);
    if (plan) {
      task.buildAt = now+(plan.action==='build'?60000:10000);
      return plan;
    }
  }
  if (f && now>=(task.inputsAt||0)) {
    task.inputsAt=now+30000;
    const supply=industrialSupply(game,c,f,budget-150);
    if (supply) return supply;
  }
  if (f && canExpand(game,c,f,task,budget,now)) {
    f.expandAt = now+(f.profile==='expansion'?180000:300000);
    const pos = settlement(game,f,c);
    if (pos) return {action:'found',params:{...pos,sourceCityId:c.id,name:`${f.username} ${owned(game,f.id).length+1}`},cost:game.config.rules.foundingCost.money||0,goal:'expand'};
  }
  if (budget<1 && (build || buy)) return {goal:c.stock.money-task.reserve<1?'reserve':'budget'};
  return {goal:'monitor'};
}

function decide(game,entry,now) {
  const f = entry.cityId ? null : entry;
  const user = f ? actor(f) : {id:entry.owner,role:'player'};
  const cities = owned(game,user.id);
  let c, task, plan;
  if (f && !cities.length) {
    const pos = settlement(game,f);
    if (!pos) { f.goal='land'; return; }
    plan = {action:'found',params:{...pos,name:`${f.username} 1`},goal:'found'};
  } else {
    if (f) {
      f.cursor = ((f.cursor??-1)+1)%cities.length;
      c = cities[f.cursor];
      task = f.plans[c.id] ??= {limit:900,reserve:250,periodAt:now,spent:0};
    } else {
      c = game.city(user,entry.cityId);
      user.username = c.ownerName;
      task = entry;
    }
    if (f) task.limit = Math.max(900,game.cityCost(c.level).money);
    Object.assign(task,treasury(game,task,now));
    plan = choose(game,f,c,task,now);
  }
  entry.goal = plan.goal;
  delete entry.issue;
  if (!plan.action) return;
  const {action,params,cost=0} = plan;
  const resource = plan.resource || params.resource;
  // The escort helper accepts the first eligible invitation atomically. It
  // already holds its cargo and transport workers when it returns a receipt.
  const result = plan.result ?? game.action(user,action,{...params,cityId:c?.id});
  const posted = action==='offer' && game.state.offers.find(o=>o.id===result);
  if (task) {
    task.spent = Math.round((task.spent+cost)*100)/100;
    if (action==='upgrade' || action==='unlock') task.growAt=now+30000;
    if (plan.goal==='support') (f.supported??=[]).push(params.to);
    if (plan.goal==='recovery' && !f.rescued?.includes(params.to)) (f.rescued??=[]).push(params.to);
    if (plan.goal==='bid') {
      posted.expiresAt = plan.expiresAt;
      (task.bidAt ??= {})[resource] = now+300000;
    }
    if (['shortage','bid','contract','materials','inputs','researchSupply'].includes(plan.goal)) (task.bought ??= {})[resource] = now+300000;
    if (['surplus','supply','cashSale'].includes(plan.goal)) (task.sold ??= {})[resource] = now+300000;
    if (plan.goal==='recall') {
      delete task.sold?.[resource];
      (task.bought ??= {})[resource]=now+Math.max(60000,game.config.rules.cycleSeconds*3000);
      task.tradeAt=now;
    }
  }
  entry.history.unshift({at:now,action,reason:plan.goal,cityId:c?.id || result,city:c?.name || params.name,
    type:plan.type||params.type,direction:params.direction,techId:params.techId,resource,amount:plan.amount || params.amount,cost,income:plan.income,cycles:plan.cycles,
    offerId:params.offerId || posted?.id});
  entry.history.length = Math.min(12,entry.history.length);
}

export function tickBots(game, now = clock(game)) {
  const b = game.state.bots;
  if (!b || game.state.paused) return;
  // Expiry is part of a bid's terms. A paused faction stops making decisions
  // but still receives the unused escrow after its offer times out.
  for (const o of game.state.offers) {
    if (o.kind!=='bid' || o.status!=='open' || !o.expiresAt || o.expiresAt>now) continue;
    const f = b.factions[o.owner];
    if (!f || !game.state.cities.some(c=>c.id===o.cityId && c.owner===f.id)) continue;
    const refund = o.escrow;
    game.coreAction(actor(f),'cancelOffer',{cityId:o.cityId,offerId:o.id});
    f.history.unshift({at:now,action:'cancelOffer',reason:'expiry',cityId:o.cityId,
      resource:o.resource,amount:o.amount,income:refund,offerId:o.id});
    f.history.length = Math.min(f.history.length,12);
  }
  if (!b.enabled && !b.stewardship) return;
  const due = [];
  if (b.enabled) for (const f of Object.values(b.factions)) if (!f.paused && now>=f.nextAt) due.push(f);
  if (b.stewardship) for (const task of Object.values(b.stewards)) {
    if (task.paused || task.revoked || now<task.nextAt) continue;
    if (!game.state.cities.some(c => c.id===task.cityId && c.owner===task.owner)) {delete b.stewards[task.cityId]; continue;}
    due.push(task);
  }
  for (const entry of due.sort((a,b) => a.nextAt-b.nextAt).slice(0,MAX_DECISIONS)) {
    entry.nextAt = now+DECISION_INTERVAL;
    try { decide(game,entry,now); } catch (error) {
      // A rejected regular action rolls back its own changes. Do not block the
      // rest of the simulation, or retry a failed order in a tight loop.
      entry.issue = error.message;
      entry.history.unshift({at:now,reason:entry.goal,error:error.message,cost:0});
      entry.history.length = Math.min(12,entry.history.length);
    }
  }
}
