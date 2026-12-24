import { releaseRailCity } from './rail.js';
import { assertMilitaryCityFree } from './military.js';
import { releaseResearchCity } from './research.js';
import { tradeShop } from './shop.js';
import { cancelOrder } from './market.js';
import { storageGroup, occupied } from '../shared/storage.js';
import { foodSplitIssue } from '../shared/planning.js';
import { dispatchCargo, inboundAmount, previewDispatch, commitDispatch } from './cargo.js';
import { botLoadLimit, freightReserve, needsRestock } from './bot-rail.js';
import { randomUUID } from 'node:crypto';
import {allianceOf} from '../shared/politics.js';
import { expandWorld } from './world.js';
const fail=message=>{throw new Error(message);};
const neighbors=(x,y)=>[[x+1,y],[x-1,y],[x,y+1],[x,y-1]];
export function territoryCapacity(c){return (2*c.level+1)**2;}
function settleOwnership(game,c,owner){
  assertMilitaryCityFree(game,c);
  releaseRailCity(game,c);
  releaseResearchCity(game,c);
  for (const [key,rail] of Object.entries(game.state.rails)) if (game.state.claims[key]===c.id) rail.owner=owner.id;
  for(const o of game.state.offers.filter(o=>o.cityId===c.id&&o.status==='open'))cancelOrder(game,c,o);
  for(const ct of game.state.contracts.filter(ct=>ct.status==='active'&&(ct.seller===c.id||ct.buyer===c.id))){const seller=game.state.cities.find(c=>c.id===ct.seller),buyer=game.state.cities.find(c=>c.id===ct.buyer);if(buyer)game.credit(buyer,'money',ct.escrow);if(seller)game.credit(seller,'money',ct.collateral);ct.escrow=ct.collateral=0;ct.remaining=0;ct.status='cancelled';}
  game.state.pendingActions=game.state.pendingActions.filter(a=>a.cityId!==c.id);
  delete game.state.bots?.stewards?.[c.id];
  delete c.dispatchPolicy; delete c.dispatchWait; delete c.dispatchStatus;
  c.owner=owner.id;c.ownerName=owner.username;c.salePrice=null;c.policy={embargo:false,tariff:0,players:{}};c.thresholds={};c.supplyThresholds={};c.transferRules=[];c.constructionReserve=game.config.rules.defaultConstructionReserve;c.transportReserve=game.config.rules.defaultTransportReserve;c.autoSupply=true;
  for(const other of game.state.cities)other.transferRules=(other.transferRules||[]).filter(r=>r.to!==c.id);
}
export function featureAction(game,user,action,p){
  if(action==='message'){
    const alliance=p.channel==='alliance'?allianceOf(game.state,user.id):null;if(p.channel==='alliance'&&!alliance)fail('请先加入联盟');if(alliance&&p.toUser)fail('联盟消息不能同时是私信');
    const text=typeof p.text==='string'?p.text.trim():'';if(!text||[...text].length>500)fail('消息长度须为 1–500 字');if(p.toUser&&(!p.recipient||p.recipient.id===user.id))fail('请选择其他玩家');
    if(game.state.messages.some(m=>m.from===user.id&&Date.now()-m.time<2000))fail('发送消息需间隔 2 秒');
    game.state.messages.push({id:randomUUID(),from:user.id,name:user.username,allianceId:alliance?.id??null,to:p.recipient?.id??null,toName:p.recipient?.username??null,text,time:Date.now()});game.state.messages=game.state.messages.slice(-500);return true;
  }
  const actions=['unlock','threshold','autoSupply','convertFarm','splitFoodworks','sellCity','buyCity','cancelPending','constructionReserve','transportReserve','supplyThreshold','transferRule','removeTransferRule','dispatchPolicy'];if(!actions.includes(action))return false;
  if(action==='buyCity'){
    const target=game.state.cities.find(c=>c.id===p.targetId),buyer=game.city(user,p.cityId);game.ready(buyer);
    if(!target||target.owner===user.id||!target.salePrice)fail('城池不在出售中');if(p.expectedPrice!==undefined&&p.expectedPrice!==target.salePrice)fail('售价已变更，请重新确认');if(game.state.cities.filter(c=>c.owner===user.id).length>=game.cityLimit(user.id))fail('城池数量已达到服务器上限');
    assertMilitaryCityFree(game,target);
    if(game.commitments(target))fail('请先结清联盟工程、战争或金融合约 / Settle alliance, war or financial obligations first');
    if(target.readyAt||target.upgradeAt||target.buildings.some(b=>b.readyAt))fail('施工中的城池暂不能收购');
    if(game.state.pendingActions.some(p=>p.cityId===target.id)||game.state.shipments.some(s=>s.status==='transit'&&(s.to===target.id||s.from===target.id||s.payer===target.id))||game.state.contracts.some(ct=>ct.status==='active'&&(ct.seller===target.id||ct.buyer===target.id))||game.state.offers.some(o=>o.cityId===target.id&&o.status==='open'))fail('城池有未结运输或订单，请结清后再收购');
    game.pay(buyer,{money:target.salePrice},'property');const seller=game.state.cities.find(c=>c.owner===target.owner&&c.id!==target.id&&!c.readyAt);if(!seller)fail('卖家需保留另一座已建成城池收款');game.credit(seller,'money',target.salePrice,'property');settleOwnership(game,target,user);game.log(`${user.username} 收购了「${target.name}」`);return true;
  }
  const c=game.city(user,p.cityId);game.ready(c);
  if(action==='splitFoodworks'){
    const index=c.buildings.findIndex(b=>b.id===p.buildingId),plant=c.buildings[index];
    const issue=foodSplitIssue(game.state,c,plant,p);
    if(issue)fail(issue.join(' / '));
    // Carry over identity and level only. Power use and emissions belong to the old recipe.
    const {id,x,y,level}=plant;
    c.buildings[index]={id,type:'stapleMill',x,y,level,readyAt:null};
    c.buildings.push({id:randomUUID(),type:'meatPlant',x:p.x,y:p.y,level,readyAt:null});
    game.log(`${c.name}：已将 ${level} 级旧式食品加工厂拆分为原址的主食加工厂和 (${p.x}, ${p.y}) 的肉制品加工厂`,c.owner);
    return true;
  }
  if(action==='unlock'){
    const {x,y}=p;if(!Number.isInteger(x)||!Number.isInteger(y)||!game.inBounds(x,y))fail('请选择有效地块');
    if(game.state.claims[`${x},${y}`])fail('地块已有归属');if(Object.values(game.state.claims).filter(v=>v===c.id).length>=territoryCapacity(c))fail('领地数量达到上限，请升级城池');
    if(!neighbors(x,y).some(([xx,yy])=>game.state.claims[`${xx},${yy}`]===c.id))fail('只能解锁紧邻本城领地的地块');
    game.pay(c,{money:game.config.territory.unlockMoney,wood:game.config.territory.unlockWood,stone:game.config.territory.unlockStone},'construction');game.state.claims[`${x},${y}`]=c.id;expandWorld(game.state.world,[{x,y}],game.config.territory);
  }
  if (action==='dispatchPolicy') {
    const {minLoad, maxWait, priority} = p;
    if(!Number.isSafeInteger(minLoad)||minLoad<1||minLoad>game.config.trade.maxAmount||!Number.isSafeInteger(maxWait)||maxWait<0||maxWait>3600)fail('装载量或等待时间无效');
    if(priority!==''&&(typeof priority!=='string'||!Object.hasOwn(c.stock,priority)||priority==='power'))fail('优先物资无效');
    c.dispatchPolicy={minLoad,maxWait,priority};
    delete c.dispatchWait;
  }
  if(['threshold','supplyThreshold','transferRule'].includes(action)&&p.resource==='power')fail('电力不参与货运和自动买卖');
  if(action==='threshold'||action==='supplyThreshold'){if(p.mode==='default')p.value=limitBase(game,c,p.resource)*(action==='threshold'?game.config.automation.saleRatio:game.config.automation.supplyRatio);else if(p.mode==='disabled')p.value=null;}
  if(action==='threshold'){if(typeof p.resource!=='string'||!Object.hasOwn(game.config.prices,p.resource))fail('未知物资');if(p.value!==null&&(!Number.isFinite(p.value)||p.value<0||p.value>1000000))fail('阈值须为 0–1000000，留空关闭');if(p.value!==null&&(supplyLimit(game,c,p.resource)??0)>p.value)fail('自动出售阈值不能低于补货下限');if(p.mode==='default')delete c.thresholds[p.resource];else c.thresholds[p.resource]=p.value;}
  if(action==='constructionReserve'||action==='transportReserve'){
    if(!Number.isSafeInteger(p.value)||p.value<0||p.value>100000)fail('预留建筑工人数须为 0–100000 的整数');
    c[action]=p.value;
  }
  if(action==='supplyThreshold'){
    if(typeof p.resource!=='string'||!Object.hasOwn(c.stock,p.resource))fail('未知物资');
    if(p.value!==null&&(!Number.isFinite(p.value)||p.value<0||p.value>1000000))fail('补货下限须为 0–1000000，留空关闭');
    if(p.value!==null&&saleLimit(game,c,p.resource)!==null&&p.value>saleLimit(game,c,p.resource))fail('补货下限不能高于自动出售阈值');
    if(p.mode==='default')delete c.supplyThresholds[p.resource];else c.supplyThresholds[p.resource]=p.value;
  }
  if(action==='transferRule'){
    const to=game.city(user,p.to);game.ready(to);if(to.id===c.id)fail('请选择另一座城池');
    if(typeof p.resource!=='string'||!Object.hasOwn(c.stock,p.resource))fail('未知物资');game.amount(p.amount);
    const old=c.transferRules.find(r=>r.to===to.id&&r.resource===p.resource);
    if(old){old.amount=p.amount;delete old.queued;delete old.retryAt;}else{if(c.transferRules.length>=game.config.trade.maxTransferRules)fail('周期调配规则数量已达服务器上限');c.transferRules.push({id:randomUUID(),to:to.id,resource:p.resource,amount:p.amount,nextAt:game.now()+game.config.rules.cycleSeconds*1000,status:'waiting'});}
  }
  if(action==='removeTransferRule'){
    if(!c.transferRules.some(r=>r.id===p.ruleId))fail('周期调配规则不存在');c.transferRules=c.transferRules.filter(r=>r.id!==p.ruleId);
  }
  if(action==='autoSupply')c.autoSupply=!!p.value;
  if(action==='cancelPending')game.state.pendingActions=game.state.pendingActions.filter(a=>a.cityId!==c.id);
  if(action==='convertFarm'){const b=c.buildings.find(b=>b.id===p.buildingId);if(!b||b.readyAt||!['farm','vegetableFarm'].includes(b.type))fail('只能转换已完工的粮田或蔬菜田');b.type=b.type==='farm'?'vegetableFarm':'farm';}
  if(action==='sellCity'){if(p.price!==null){assertMilitaryCityFree(game,c);if(game.commitments(c))fail('请先结清联盟工程、战争或金融合约 / Settle alliance, war or financial obligations first');}if(p.price!==null&&(!Number.isSafeInteger(p.price)||p.price<1||p.price>100000000))fail('售价须为 1–100000000 的整数');if(c.readyAt||c.upgradeAt||c.buildings.some(b=>b.readyAt))fail('施工中的城池暂不能出售');if(p.price!==null&&!game.state.cities.some(v=>v.id!==c.id&&v.owner===user.id&&!v.readyAt))fail('需要保留另一座已建成城池收取售款');c.salePrice=p.price;}

  return true;
}
const limitBase=(g,c,k)=>g.capacity(c,k==='money'?undefined:k);
export const supplyLimit=(g,c,k)=>{if(k==='power'||(k==='equipment'&&!g.state.military.enabled))return null;const value=Object.hasOwn(c.supplyThresholds,k)?c.supplyThresholds[k]:limitBase(g,c,k)*g.config.automation.supplyRatio;if(value===null)return null;const sale=k==='money'?null:saleLimit(g,c,k);return Math.min(value,sale===null?Infinity:sale);};
export const saleLimit=(g,c,k)=>k==='power'||(k==='equipment'&&!g.state.military.enabled)?null:Object.hasOwn(c.thresholds,k)?c.thresholds[k]:limitBase(g,c,k)*g.config.automation.saleRatio;
function donorReserve(game,c,resource){return Math.max(supplyLimit(game,c,resource)||0,resource==='money'?100:Math.ceil(c.population*(game.config.needs[resource]||0)*2));}
export function sendSupply(game,from,to,resource,requested,now=game.now()){
  const spare = Math.floor(from.stock[resource] - donorReserve(game,from,resource));
  if (resource==='power') return {sent:0,reason:'capacity'};
  const room = Math.floor(game.room(to,resource));
  const workers = game.transportAvailable(from);
  let whole = Math.floor(Math.min(requested, game.config.trade.maxAmount, spare, room));
  if (whole < 1 || !workers) return {sent:0,reason:!workers?'workers':room<1?'capacity':'stock'};
  const reserve = supplyLimit(game,from,'money') || 0;
  try {
    const budget = from.stock.money - reserve - (resource==='money'?whole:0);
    const quote = game.transportQuote(from,to,resource,whole,budget,workers,{[resource]:whole});
    if (quote.workers>workers) whole = Math.min(whole,Math.floor(workers*quote.unitsPerWorker));
    const shipment = dispatchCargo(game,from,to,{[resource]:whole},now,reserve);
    return {sent:whole,shipment:shipment.id};
  } catch (error) {
    return {sent:0,reason:error.message.includes('运费')?'funds':error.message.includes('工人')?'workers':'route-workers'};
  }
}

// Minimums apply to automatic trips only. Time spent waiting is stored in simulation time.
function sendBatch(game, from, to, requests, now, kind) {
  const load = {}, assigned = {}, policy = from.dispatchPolicy;
  const priority = policy?.priority;
  const keys = Object.keys(requests).sort((a,b)=>Number(b===priority)-Number(a===priority));
  for (const key of keys) {
    if (key==='power') continue;
    const group=storageGroup(key);
    const room=game.room(to,key)-(assigned[group]||0);
    const spare=from.stock[key]-donorReserve(game,from,key);
    const amount=Math.floor(Math.min(requests[key],room,spare,game.config.trade.maxAmount));
    if(amount>0){load[key]=amount;assigned[group]=(assigned[group]||0)+amount;}
  }
  const total=Object.values(load).reduce((sum,n)=>sum+n,0);
  const route=`${kind}:${to.id}`;
  if(kind!=='manual' && policy?.maxWait && total>0 && total<policy.minLoad && !load[priority]) {
    const since=(from.dispatchWait??={})[route]??=now;
    const until=since+policy.maxWait*1000;
    if(now<until){
      from.dispatchStatus={to:to.id,total,until,reason:'waiting-load'};
      return Object.fromEntries(keys.map(key=>[key,{sent:0,reason:'waiting-load',until}]));
    }
  }
  delete from.dispatchWait?.[route];
  let results;
  if(Object.keys(load).length>1){
    try {
      dispatchCargo(game,from,to,load,now,supplyLimit(game,from,'money')||0);
      results=Object.fromEntries(keys.map(key=>[key,{sent:load[key]||0,reason:game.room(to,key)<1?'capacity':'stock'}]));
    } catch { /* Fall back to individual partial loads in priority order. */ }
  }
  results??=Object.fromEntries(keys.map(key=>[key,sendSupply(game,from,to,key,requests[key],now)]));
  const sent=Object.values(results).reduce((n,r)=>n+r.sent,0);
  if(kind==='periodic'||(kind==='supply' && (sent || total)))from.dispatchStatus={to:to.id,total:sent,reason:sent?'sent':results[keys[0]].reason};
  return results;
}
export function requestSupply(game, c, cost, now = game.now(), manual = false) {
  if (!manual && c.autoSupply === false) return false;
  const requests = {};
  for (const [key, need] of Object.entries(cost)) {
    if (key==='power') continue;
    const missing = Math.ceil(need - c.stock[key] - inboundAmount(game, c, key));
    if (missing > 0) requests[key] = missing;
  }
  if (!Object.keys(requests).length) return false;
  const distance = city => Math.abs(city.x - c.x) + Math.abs(city.y - c.y);
  const donors = game.state.cities.filter(v => v.owner === c.owner && v.id !== c.id && !v.readyAt);
  let sent = false;
  for (const from of donors.sort((a, b) => distance(a) - distance(b))) {
    const results = sendBatch(game, from, c, requests, now, manual?'manual':'supply');
    for (const [key, result] of Object.entries(results)) {
      sent ||= result.sent > 0;
      requests[key] -= result.sent;
      if (requests[key] <= 0) delete requests[key];
    }
    if (!Object.keys(requests).length) break;
  }
  return sent;
}
// Independent factions pay for internal freight from the same city budget as
// their rail schedules and purchases. Only a smelter can share excess iron,
// so founding stock is never pulled away from the next city upgrade.
function restockFaction(game,to,bot,now) {
  if(!game.state.bots.enabled || bot.paused || !to.autoSupply || now<to.nextRestock) return;
  const keys=['water','food','goods','vegetables','clothing','meatProducts','wood','stone','iron','coal']
    .filter(k=>needsRestock(game,to,k,supplyLimit(game,to,k)));
  if(!keys.length)return;
  const distance=c=>Math.abs(c.x-to.x)+Math.abs(c.y-to.y);
  const donors=game.state.cities.filter(c=>c.owner===to.owner && c!==to && !c.readyAt && bot.plans[c.id]);
  for(const from of donors.sort((a,b)=>distance(a)-distance(b))){
    const task=bot.plans[from.id],reserve=freightReserve(game,from,task,now);
    if(from.stock.money<=reserve) continue;
    let space=game.transportAvailable(from)*game.config.economy.unitsPerWorker;
    const cargo={},assigned={};
    for(const k of keys){
      if((k==='iron'||k==='coal')&&!from.buildings.some(b=>!b.readyAt&&game.definition(b).output[k]))continue;
      const group=storageGroup(k);
      const n=Math.floor(Math.min(space,game.config.trade.maxAmount,game.room(to,k)-(assigned[group]||0),botLoadLimit(game,from,to,k,true)));
      if(n<1)continue;
      cargo[k]=n;
      assigned[group]=(assigned[group]||0)+n;
      space-=n;
    }
    if(!Object.keys(cargo).length)continue;
    let prepared;
    try {prepared=previewDispatch(game,from,to,cargo,reserve);} catch {continue;}
    const trip=commitDispatch(game,from,to,cargo,now,'transfer',prepared);
    task.spent=Math.round((task.spent+trip.fee)*100)/100;
    to.nextRestock=now+game.config.rules.cycleSeconds*1000;
    break;
  }
}
export function tickFeatures(game,now,dt){
  // A player already paid to bring these supplies here. Execute their queued action
  // before auto-selling them or spending the newly arrived funds on another trip.
  for(const pending of [...game.state.pendingActions]){
    const c=game.state.cities.find(c=>c.id===pending.cityId);if(!c||c.owner!==pending.user.id){game.state.pendingActions=game.state.pendingActions.filter(p=>p.id!==pending.id);continue;}
    if(pending.deliveryIds){
      // Plans and new cities wait for their specific deliveries, then recheck
      // once. Local production or consumption must not trigger extra trips.
      if(game.state.shipments.some(s=>s.status==='transit'&&s.to===c.id&&pending.deliveryIds?.includes(s.id)))continue;
    }else if(pending.cost&&Object.entries(pending.cost).some(([k,v])=>c.stock[k]<v)){
      requestSupply(game,c,pending.cost,now,true);continue;
    }
    if(!pending.cost&&game.state.shipments.some(s=>s.to===c.id&&s.status==='transit'))continue;
    game.state.pendingActions=game.state.pendingActions.filter(p=>p.id!==pending.id);
    const snapshot=structuredClone(game.state);try{game.coreAction(pending.user,pending.action,pending.params);game.log(`${c.name}：调配完成，已执行等待中的操作`,c.owner);}catch(error){game.state=snapshot;game.log(`${c.name}：等待操作已取消：${error.message}`,c.owner);}
  }
  for (const c of game.state.cities.filter(c => !c.readyAt)) {
    c.transferRules = c.transferRules.filter(r => game.state.cities.some(to => to.id === r.to && to.owner === c.owner));
    const due = c.transferRules.filter(r => now >= r.nextAt || now >= r.retryAt);
    for (const [id, rules] of Map.groupBy(due, rule => rule.to)) {
      const to = game.state.cities.find(city => city.id === id);
      const interval = game.config.rules.cycleSeconds * 1000;
      for (const rule of rules) {
        if (now >= rule.nextAt) {
          rule.queued = Math.min((rule.queued || 0) + rule.amount, game.config.trade.maxAmount);
          rule.nextAt = now + interval;
        }
      }
      const requests = Object.fromEntries(rules.map(rule => [rule.resource, rule.queued]));
      const results = to.readyAt ? {} : sendBatch(game, c, to, requests, now, 'periodic');
      for (const rule of rules) {
        const retry = results[rule.resource]?.until;
        if (retry) rule.retryAt = retry;
        else { delete rule.queued; delete rule.retryAt; }
        const { sent, reason } = results[rule.resource] || { sent: 0, reason: 'target-building' };
        rule.lastAt = now;
        rule.lastAmount = sent;
        rule.status = sent === requests[rule.resource] ? 'sent' : sent ? 'partial' : reason;
      }
    }
  }
  for(const c of game.state.cities.filter(c=>!c.readyAt)){
    const bot=game.state.bots?.factions?.[c.owner];
    if(bot)restockFaction(game,c,bot,now);
    else {
      const targets=Object.fromEntries(Object.keys(c.stock).map(k=>[k,supplyLimit(game,c,k)]).filter(([k,value])=>value!==null&&c.stock[k]<value));
      requestSupply(game,c,targets,now);
    }
    // The faction's trade switch also governs automatic sales to the shop.
    if (bot?.trade === false) continue;
    for (const resource of Object.keys(game.config.prices)) {
      const limit = saleLimit(game,c,resource);
      if (limit===null || occupied(c.stock,resource)>game.capacity(c,resource)) continue;
      const amount = Math.floor(c.stock[resource]-limit);
      if (amount>0) tradeShop(game,c,{resource,amount,side:'sell'},true);
    }
  }
}
