import { initRail, railView, tickRail, validateRail, settleRail } from './rail.js';
import { initMilitary, militaryWorkers, militaryCityLocked, tickMilitary, militaryView, militaryAction, settleMilitaryCargo } from './military.js';
import { advanceClock, clockView, initClock, simulationTime } from './clock.js';
import { capacityFor, occupied } from '../shared/storage.js';
import { migrateStorage, roomFor, inboundStock, storageView, startPower, ensureRoom } from './storage.js';
import { botAction, botView, tickBots } from './bots.js';
import { restoreClosedOrders } from './bot-orders.js';
import { settleBudget } from './balance.js';
import { abandonCity } from './abandon.js';
import {VERSION} from '../shared/release.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { REQUIRED_TECH, TECHS } from '../shared/research.js';
import { researchAction, researchView, techIds, tickResearch } from './research.js';
import { productionProfile, siteIndex, routeFactors } from '../shared/industry.js';
import { specialize, settleTransition, livingConditions, scienceFunding, touristCity } from './industry.js';
import { RESOURCES, buildingCost } from '../shared/config.js';
import { makeWorld, expandWorld } from './world.js';
import { migrateState, restoreState } from './state.js';
import { configured } from './settings.js';
import { marketAction, quoteMarket } from './market.js';
import { priceHistory, restock, shopView, tradeShop } from './shop.js';
import { contractView, renewContract, settleContracts } from './contracts.js';
import { featureAction, requestSupply, tickFeatures, territoryCapacity, supplyLimit, saleLimit } from './features.js';
import { supplyFounding } from './plan-supply.js';
import {buildingDefinition} from '../shared/building-stats.js';
import {terrainFactor,nearWater} from '../shared/geography.js';
import {territoryAction} from './territory.js';
import {politicsAction} from './politics.js';
import {railAction,fastRoutes} from './infrastructure.js';
import {allianceOf,tradingBlocked} from '../shared/politics.js';
import { findRoute } from './routing.js';
import { closePeriods, economyView, recordDelivery, recordFunds, recordStock, templateAction } from './economy.js';
import { expansionAction } from './expansion.js';
import { settleCargo, cargoToll, quoteCargo } from './cargo.js';
import { initLeague, leagueEffects, leagueAction, leagueView, leagueCityLocked, tickLeague } from './league.js';
import { initWar, warAction, warView, warCityLocked, tickWar } from './war.js';
import { initLiving, livingEffects, livingAction, livingView, tickLiving } from './living.js';
import { initSeasons, seasonAction, seasonView, chronicle, merit, registerCarriers, tickSeasons } from './seasons.js';
import { initFinance, financeAction, financeView, financeLeagueLocked, financeCityLocked, financedBuildings, tickFinance, revenue, cancelProjectBonds } from './finance.js';
import { advanceUniversity } from './league-projects.js';
import { financed } from '../shared/finance.js';
const id = () => randomUUID();
const fail = message => { throw new Error(message); };
const round = n => Math.round(n * 100) / 100;
export function createState(seed,settings) { return { schemaVersion:2,world: makeWorld(seed,settings?.rules), cities: [], claims: {}, offers: [], contracts: [], shipments: [], events: [], shop: { refreshAt: 0, stock: {} }, paused: false, lastTick: Date.now() }; }
export class Game {
  constructor(state = createState()) { this.state = migrateState(state); initClock(this.state); this.state.settings=configured(state.settings); migrateStorage(this.state);
    this.state.tradeCredit ??= {};
    this.state.marketVersion = 1;
    this.state.industryVersion = 1;
    this.state.continentVersion = 1;
    initRail(this.state);
    initMilitary(this);
    initLeague(this);
    initWar(this);
    initLiving(this);
    initSeasons(this);
    initFinance(this);
    this.state.livingVersion=1;
    restoreClosedOrders(this);
  }
  now() { return simulationTime(this); }
  get config(){return this.state.settings;}
  buildingCost(type,level=1){return buildingCost(type,level,this.config);}
  cityCost(level){return Object.fromEntries(Object.entries(this.config.rules.cityUpgradeCost??{money:450,wood:80,stone:90,iron:15}).map(([k,v])=>[k,v*level]));}
  inBounds(x,y){const {width,height,minX=0,minY=0}=this.state.world;return x>=minX&&y>=minY&&x<minX+width&&y<minY+height;}
  tile(x,y) { const {width,minX=0,minY=0}=this.state.world; return this.inBounds(x,y)?this.state.world.tiles[(y-minY)*width+x-minX]:undefined; }
  log(message, owner = null) { this.state.events.unshift({id:id(),time:Date.now(),message,owner}); this.state.events.length=Math.min(150,this.state.events.length); }
  city(user, cityId) { const c=this.state.cities.find(c=>c.id===cityId); if(!c || c.owner!==user.id) fail('找不到属于你的城市'); return c; }
  cityLimit(owner) {
    const faction=this.state.bots?.factions?.[owner];
    if (!faction) return this.config.rules.maxCities;
    return faction.expand ? faction.maxCities??Infinity : 1;
  }
  chronicle(kind,info) { chronicle(this,kind,info); }
  merit(owner,key,amount) { merit(this,owner,key,amount); }
  financeLeagueLocked(id) { return financeLeagueLocked(this,id); }
  commitments(c) {
    return leagueCityLocked(this,c)?'league':warCityLocked(this,c)?'war':financeCityLocked(this,c)?'finance':null;
  }
  ready(c) { if(c.readyAt) fail('城市正在建设中'); }
  pay(c,cost,reason){
    for(const [k,v] of Object.entries(cost))if(!Object.hasOwn(RESOURCES,k)||!Number.isFinite(v)||v<0||!Number.isFinite(c.stock[k]))fail('资源或金额无效');
    for(const [k,v] of Object.entries(cost))if(c.stock[k]<v){const error=new Error(`${RESOURCES[k][0]}不足（需要 ${v}）`);error.supply={cityId:c.id,cost};throw error;}
    for(const [k,v] of Object.entries(cost)) {
      const before=c.stock[k];c.stock[k]=k==='power'?Math.round((before-v)*1e6)/1e6:round(before-v);
      if(k==='money')recordFunds(this,c,c.stock[k]-before,reason);
      else recordStock(this,c,k,c.stock[k]-before,reason);
    }
  }
  credit(c,resource,amount,reason){
    if(!Object.hasOwn(RESOURCES,resource)||!Number.isFinite(amount)||amount<0||!Number.isFinite(c.stock[resource]))fail('资源或金额无效');
    const before=c.stock[resource];
    // Shipments already own their reservation. A committed legacy shipment or escrow return must not be lost.
    let available;
    if(reason==='legacyDelivery'||reason==='escrow')available=Infinity;
    else if(reason==='delivery')available=Math.max(0,this.capacity(c,resource)-occupied(c.stock,resource));
    else available=this.room(c,resource);
    const added=Math.min(amount,available);
    if(added>0)c.stock[resource]=resource==='power'?Math.round((before+added)*1e6)/1e6:round(before+added);
    const delta=c.stock[resource]-before;
    if(resource==='money')recordFunds(this,c,delta,reason==='delivery'||reason==='legacyDelivery'?'transfer':reason);
    else if(reason==='output'){
      const lost=round(amount-added);
      recordStock(this,c,resource,delta+lost,'output');
      if(lost)recordStock(this,c,resource,-lost,'loss');
    }else if(delta)recordStock(this,c,resource,delta,reason==='delivery'||reason==='legacyDelivery'?'transfer':reason);
    if(reason==='output'&&['steel','machinery','chips'].includes(resource))this.merit(c.owner,'industry',delta);
    if(resource==='money'&&['railService','portService','tax'].includes(reason))revenue(this,c,reason.replace('Service',''),delta);
    return added;
  }
  definition(b) { return buildingDefinition(this.config.buildings[b.type],b); }
  capacity(c,key) { return capacityFor(c,key,this.config); }
  room(c,key) { return key==='money'?Infinity:roomFor(c,key,this.config,inboundStock(this.state,c)); }
  area(x,y,level) { const a=[]; for(let yy=y-level;yy<=y+level;yy++) for(let xx=x-level;xx<=x+level;xx++) if(this.inBounds(xx,yy)) a.push(`${xx},${yy}`); return a; }
  claim(c) { for(const key of this.area(c.x,c.y,c.level)) if(!this.state.claims[key]) this.state.claims[key]=c.id; }
  workers(c) { return Math.max(0, Math.floor(c.population*this.config.rules.laborRatio) - militaryWorkers(this,c) - leagueEffects(this,c).workers); }
  activeBuilding(b) { return !this.config.buildings[b.type].military || this.state.military.enabled; }
  demand(c) { return this.config.rules.civilWorkers*c.level + c.buildings.filter(b=>this.activeBuilding(b)).reduce((s,b)=>s+(b.readyAt?this.config.rules.constructionWorkers:this.definition(b).workers*b.level),0); }
  constructionBusy(c) { return (c.buildings.filter(b=>b.readyAt&&this.activeBuilding(b)).length+(c.upgradeAt?1:0))*this.config.rules.constructionWorkers; }
  operatingDemand(c) { return this.config.rules.civilWorkers*c.level+c.buildings.filter(b=>!b.readyAt&&this.activeBuilding(b)).reduce((n,b)=>n+this.definition(b).workers*b.level,0); }
  operatingWorkers(c) { return Math.max(0,this.workers(c)-Math.max(c.transportReserve??4,c.transportWorkers||0)-Math.max(c.constructionReserve??4,this.constructionBusy(c))); }
  transportAvailable(c) { return Math.max(0,this.workers(c)-Math.max(c.constructionReserve??4,this.constructionBusy(c))-(c.transportWorkers||0)-Math.min(this.operatingDemand(c),this.operatingWorkers(c))); }
  available(c) { return this.operatingWorkers(c)-this.operatingDemand(c); }
  constructionAvailable(c) { return Math.max(0,this.workers(c)-Math.max(c.transportReserve??4,c.transportWorkers||0)-this.constructionBusy(c)-Math.min(this.operatingDemand(c),this.operatingWorkers(c))); }
  nearWater(x,y) { return nearWater(this.state.world,x,y); }
  found(user, params) {
    const {x,y,name,sourceCityId,shortageMode}=params;
    if(!Number.isInteger(x)||!Number.isInteger(y)||!this.inBounds(x,y)) fail('请选择有效地块');
    if(!['plain','hill','plateau'].includes(this.tile(x,y).terrain)) fail('城池只能建在平原、丘陵或高原');
    if(this.state.claims[`${x},${y}`]) fail('此地已属于其他城市');
    if(this.state.pendingActions.some(a=>a.action==='found'&&a.user.id===user.id&&a.params.x===x&&a.params.y===y))fail('此处已有等待中的建城任务，请先取消等待 / This site is already awaiting founding supplies');
    if(this.state.cities.some(c=>Math.max(Math.abs(c.x-x),Math.abs(c.y-y))<=2)) fail('城池之间至少间隔三个单元格');
    const owned=this.state.cities.filter(c=>c.owner===user.id);
    if(owned.length>=this.cityLimit(user.id)) fail('城池数量已达到服务器上限');
    if(owned.length) {
      const source=this.city(user,sourceCityId);
      this.ready(source);
      if(this.available(source)<this.config.rules.foundingWorkers) fail('建立新城所需空闲工人不足');
      const cost=this.config.rules.foundingCost;
      if(params.expectedCost!==undefined && !isDeepStrictEqual(cost,params.expectedCost))fail('建城费用已变化，请重新确认 / Founding cost changed. Please review.');
      if(shortageMode){
        const queued=supplyFounding(this,user,source,params);
        if(queued)return queued;
      }
      this.pay(source,cost,'construction');
      source.transportWorkers=(source.transportWorkers||0)+this.config.rules.foundingWorkers;
    }
    const c={id:id(),owner:user.id,ownerName:user.username,name:String(name||'新城').trim().slice(0,18)||'新城',x,y,level:1,population:this.config.rules.startPopulation,comfort:65,education:0,stock:{...this.config.startStock},buildings:[],policy:{embargo:false,tariff:0},readyAt:this.now()+this.config.rules.foundingSeconds*1000,rates:{},efficiency:1};
    if(owned.length) { c.stock={...this.config.colonyStock};c.foundingSource=sourceCityId;c.foundingWorkers=this.config.rules.foundingWorkers; }
    // New stock must fit the city centre. Relocations restore saved stock verbatim below.
    const starter=c.stock;
    c.stock=Object.fromEntries(Object.keys(starter).map(k=>[k,0]));
    for(const [key,amount] of Object.entries(starter))c.stock[key]=Math.min(amount,this.room(c,key));
    const record = this.state.resettlements?.[user.id];
    if (!owned.length && record?.stock) {
      c.stock = {...record.stock};
      delete record.stock;
    }
    if (owned.length) {
      // The founding fee includes the materials carried to the new site. No starter grants for colonies.
      for (const key of Object.keys(c.stock)) c.stock[key] = Math.min(c.stock[key], this.config.rules.foundingCost[key] || 0);
    }
    c.transportReserve=this.config.rules.defaultTransportReserve;c.constructionReserve=this.config.rules.defaultConstructionReserve;c.supplyThresholds={};c.transferRules=[];c.thresholds={};c.autoSupply=true;c.policy.players={};this.state.cities.push(c); this.claim(c);expandWorld(this.state.world,this.area(c.x,c.y,c.level).map(key=>{const [x,y]=key.split(',').map(Number);return {x,y};}),this.config.territory); this.chronicle('city',c); this.log(`${user.username} 正在建立「${c.name}」`); return c.id;
  }
  build(user, {cityId,type,x,y}) {
    const c=this.city(user,cityId); this.ready(c); const def=Object.hasOwn(this.config.buildings,type)?this.config.buildings[type]:null; if(!def || typeof type!=='string') fail('未知建筑');
    if(def.legacy)fail('旧版建筑不能新建');
    if(def.military && !this.state.military.enabled)fail('请先开启合作世界');
    const tech=REQUIRED_TECH[type];
    if(tech && !techIds(this,user.id).includes(tech))fail(`需先掌握${TECHS[tech].name[0]} / Requires ${TECHS[tech].name[1]}`);
    if(!Number.isInteger(x)||!Number.isInteger(y)||this.state.claims[`${x},${y}`]!==c.id) fail('建筑必须位于本城的势力范围');
    if(c.x===x&&c.y===y || c.buildings.some(b=>b.x===x&&b.y===y)) fail('该地块已有建筑');
    const tile=this.tile(x,y); if(['ocean','river','lake'].includes(tile.terrain)) fail('不能在水面建设');
    if(def.deposit&&tile.deposit!==def.deposit) fail(`此建筑需要${RESOURCES[def.deposit][0]}矿藏`);
    if(def.waterSource&&!this.nearWater(x,y)) fail('自来水厂必须紧邻河流或湖泊');
    if(this.constructionAvailable(c)<this.config.rules.constructionWorkers) fail('建造所需空闲工人不足');
    this.pay(c,this.buildingCost(type),'construction'); c.buildings.push({id:id(),type,x,y,level:1,readyAt:this.now()+def.time*1000}); this.log(`${c.name}：开始建造${def.name}`,user.id);
  }
  upgrade(user, {cityId,buildingId}) {
    const c=this.city(user,cityId); this.ready(c);
    if(buildingId) {
      const b=c.buildings.find(b=>b.id===buildingId); if(!b) fail('建筑不存在'); if(!this.activeBuilding(b))fail('请先开启合作世界'); if(b.readyAt) fail('建筑正在施工'); if(b.level>=this.config.rules.maxBuildingLevel) fail('已达到最高等级');
      if(this.constructionAvailable(c)<this.config.rules.constructionWorkers) fail('升级所需空闲工人不足');
      this.pay(c,this.buildingCost(b.type,b.level+1),'construction'); b.readyAt=this.now()+this.config.buildings[b.type].time*(b.level+1)*1000; b.upgrading=true;
    } else {
      if(c.upgradeAt) fail('城池正在升级'); if(c.level>=this.config.rules.maxCityLevel) fail('已达到最高等级');
      if(this.constructionAvailable(c)<this.config.rules.constructionWorkers) fail('城池升级所需建筑工人不足');
      this.pay(c,this.cityCost(c.level),'construction'); c.upgradeAt=this.now()+30000*c.level;
    }
  }
  demolish(user,{cityId,buildingId,expectedLevel,expectedType}) {
    const c=this.city(user,cityId), b=c.buildings.find(b=>b.id===buildingId);
    if(!b) fail('建筑不存在');
    if ((expectedLevel!==undefined && expectedLevel!==b.level) || (expectedType!==undefined && expectedType!==b.type)) fail('建筑已变化，请重新确认 / Building changed');
    if(financed(c,b.id,this.state))fail('请先结清融资 / Settle financing first');
    const rate=this.config.economy.demolishRefund;
    c.buildings=c.buildings.filter(v=>v.id!==b.id);
    for(const [k,v] of Object.entries(buildingCost(b.type,b.level,this.config,false))) this.credit(c,k,v*rate,'construction');
    this.log(`${c.name}：拆除${this.config.buildings[b.type].name}，返还比例 ${round(rate*100)}%`,user.id);
  }
  route(from,to){return findRoute(this,from,to);}
  transportQuote(from,to,resource,amount,budget=Infinity,workerBudget=Infinity,cargo=null,comparison=null,routeCache=null,railPlan=null){
    if(tradingBlocked(this.state,from.owner,to.owner))fail('联盟政策禁止与该玩家运输或贸易');
    const diagnostics={rail:[],air:[]},options=fastRoutes(this,from,to,diagnostics,amount,railPlan);
    // A cache belongs to one preview or settlement pass. Reevaluate workers,
    // fuel and fast routes for each load, even between the same two cities.
    const key = from.id + '>' + to.id;
    let route = routeCache?.get(key);
    if (route===undefined) {
      try { route = this.route(from,to); } catch { route = null; }
      routeCache?.set(key,route);
    }
    if (route) options.push({...route,mode:'road',seconds:this.config.economy.freightBaseSeconds+route.distance*this.config.economy.freightSeconds,feeMultiplier:1});
    if (!options.length) fail('运输路线被禁运封锁');
    const known=techIds(this,from.owner);
    for(const r of options){
      const factors=routeFactors(from,r.mode,known);
      r.seconds*=factors.time;
      const fast=r.mode!=='road',t=this.config.transport;r.unitsPerWorker=this.config.economy.unitsPerWorker*(r.mode==='sea'?10:fast?t[`${r.mode}LoadMultiplier`]:1)*(r.loadFactor||1);r.workers=Math.max(1,Math.ceil(amount/r.unitsPerWorker));
      r.freight=Math.ceil(factors.fee*(r.distance*this.config.economy.freightDistance*r.feeMultiplier+amount*this.config.economy.freightAmount*(fast?t.fastCargoFeeMultiplier:1)+(r.mode==='sea'?4:fast?t[`${r.mode}BaseFee`]:0)));
      r.fee=r.freight+(r.serviceFee||0)+Object.values(r.tolls).reduce((n,rate)=>n+(cargo?cargoToll(this,cargo,rate):Math.ceil(amount*(this.config.prices[resource]??1)*rate/100)),0);
    }
    options.sort((a,b)=>(a.mode==='road')-(b.mode==='road')||a.seconds-b.seconds||a.fee-b.fee||a.workers-b.workers);
    for(const r of options){
      const reasons=diagnostics[r.mode]??=[];
      if(r.fee>budget)reasons.push({zh:'运费不足',en:'Insufficient freight funds'});
      if(r.workers>workerBudget)reasons.push({zh:'运输工人不足',en:'Insufficient freight workers'});
      if(r.fuel && from.stock.fuel < r.fuel + (cargo?.fuel || 0))reasons.push({zh:'扣除货物后机场燃油不足',en:'Insufficient airport fuel after reserving cargo'});
    }
    const selected=options.find(r=>!diagnostics[r.mode].length)||options[0];
    if(comparison) Object.assign(comparison, {diagnostics, routes:options.map(({mode,seconds,distance,fee,workers,fuel=0,tolls,freight,serviceFee=0,hubs=[]})=>({
      freight,serviceFee,hubs,
      mode,seconds:Math.max(1,Math.ceil(seconds)),distance:round(distance),fee,workers,fuel,
      tariffs:Object.values(tolls).reduce((sum,rate)=>sum+cargoToll(this,cargo,rate),0),
      selected:mode===selected.mode&&!diagnostics[mode].length
    }))});
    if(selected.mode==='road')selected.fallbackReasons=diagnostics;
    return selected;
  }

  transport(from,to,resource,amount,payer,now=this.now(),preflightQuote=null) {
    if(from.id===to.id)fail('请选择另一座城市');this.ready(from);this.ready(to);
    const load=preflightQuote?.cargo||{[resource]:amount};
    if(Object.hasOwn(load,'power'))fail('电力不能货运，请在本城发电或使用储能电站');
    if (!preflightQuote?.military) ensureRoom(this,to,load);
    const quote=preflightQuote||this.transportQuote(from,to,resource,amount,payer.stock.money,this.transportAvailable(payer)),workers=quote.workers;
    if(this.transportAvailable(payer)<workers)fail(`运输需要 ${workers} 名可用运输工人`);
    // Preflight fuel and the fee before any mutation (also used by scheduled dispatch).
    if(quote.fuel&&(from.stock.fuel<quote.fuel||to.stock.fuel<quote.fuel))fail('机场燃油不足');
    validateRail(this,quote);
    this.pay(payer,{money:quote.fee},'freight');if(quote.fuel){this.pay(from,{fuel:quote.fuel},'freight');this.pay(to,{fuel:quote.fuel},'freight');}
    for(const [cityId,rate] of Object.entries(quote.tolls)){const c=this.state.cities.find(c=>c.id===cityId);if(c)this.credit(c,'money',quote.cargo?cargoToll(this,quote.cargo,rate):Math.ceil(amount*(this.config.prices[resource]??1)*rate/100),'toll');}
    settleRail(this,quote);
    payer.transportWorkers=(payer.transportWorkers||0)+workers;
    const shipment={id:id(),from:from.id,to:to.id,owner:payer.owner,payer:payer.id,resource,amount,workers,fee:quote.fee,freight:quote.freight,
      serviceFee:quote.serviceFee||0,hubs:quote.hubs||[],tariffs:round(quote.fee-quote.freight-(quote.serviceFee||0)),
      mode:quote.mode,fallbackReasons:quote.fallbackReasons,path:quote.path,departAt:now,arriveAt:now+Math.max(1,Math.ceil(quote.seconds))*1000,status:'transit'};this.state.shipments.push(shipment);registerCarriers(this,shipment,quote);return shipment;
  }
  amount(n) { if(!Number.isFinite(n)||n<1||n>this.config.trade.maxAmount||!Number.isInteger(n)) fail('数量须为服务器范围内的正整数'); }
  action(user,action,p={}) {
    const snapshot=structuredClone(this.state);
    try{return this.coreAction(user,action,p);}catch(error){if(error.supply){const before=snapshot.cities.find(c=>c.id===error.supply.cityId),after=this.state.cities.find(c=>c.id===error.supply.cityId);if(before&&after)error.supply.cost=Object.fromEntries(Object.entries(error.supply.cost).map(([k,v])=>[k,v+Math.max(0,before.stock[k]-after.stock[k])]));}restoreState(this.state,snapshot);
      // Plans and city founding handle their own reviewed supply quotes.
      // A failed job must not fall back to the generic purchase or dispatch path.
      if(action==='plan'||action==='found')throw error;
      if(error.supply&&p.shortageMode==='supply'&&!this.state.paused&&!this.state.pendingActions.some(a=>a.cityId===error.supply.cityId)){
        const c=this.city(user,error.supply.cityId);
        if(requestSupply(this,c,error.supply.cost,this.now(),true)){
          this.state.pendingActions.push({id:id(),cityId:c.id,user:{id:user.id,username:user.username,role:user.role},action,params:p,cost:error.supply.cost,createdAt:this.now()});
          this.log(`${c.name}：库存不足，已自动发车调配，抵达后执行操作`,user.id);return {pending:true};
        }
      }
      if(error.supply&&p.shortageMode==='market'){
        try{const c=this.city(user,error.supply.cityId),cost=error.supply.cost;
          if((cost.money||0)>c.stock.money)fail('资金不足，官方市场不能购买资金');
          const needed=Object.entries(cost).filter(([k,v])=>k!=='money'&&v>c.stock[k]).map(([k,v])=>[k,Math.ceil(v-c.stock[k])]);
          ensureRoom(this,c,Object.fromEntries(needed));
          for(const [resource,amount] of needed) tradeShop(this,c,{resource,amount,side:'buy'});
          if(c.stock.money<(cost.money||0))fail('资金不足');
          return this.coreAction(user,action,p);
        }catch(marketError){restoreState(this.state,snapshot);throw marketError;}
      }
      restoreState(this.state,snapshot);throw error;
    }
  }
  coreAction(user, action, p = {}) {
    if(typeof action==='string' && action.startsWith('military'))return militaryAction(this,user,action,p);
    if(action==='seasonHistory')return seasonAction(this,user,action,p);
    if(action==='quoteMarket')return quoteMarket(this,user,p);
    if(action==='priceHistory')return priceHistory(this,p);
    if(action==='quoteCargo')return quoteCargo(this,user,p);
    if(this.state.paused && !['message','botSettings','botPause','botEdit','botAdd','botSteward'].includes(action)) fail('世界已暂停，请等待管理员恢复');
    if(typeof action==='string') {
      if(action.startsWith('league')) {
        const result=leagueAction(this,user,action,p);
        if(action==='leagueCancel')cancelProjectBonds(this,p.projectId);
        return result;
      }
      if(action.startsWith('finance'))return financeAction(this,user,action,p);
      if(action.startsWith('season'))return seasonAction(this,user,action,p);
      if(action.startsWith('war'))return warAction(this,user,action,p);
      if(action.startsWith('living'))return livingAction(this,user,action,p);
    }
    if (typeof action === 'string' && action.startsWith('bot')) return botAction(this,user,action,p);
    if(action==='specialize')return specialize(this,user,p);
    if(researchAction(this,user,action,p))return;
    if(['plan','dispatchCargo','flag'].includes(action))return expansionAction(this,user,action,p);
    if(['saveAutomationTemplate','applyAutomationTemplate','deleteAutomationTemplate'].includes(action))return templateAction(this,user,action,p);
    if(territoryAction(this,user,action,p))return;
    if(politicsAction(this,user,action,p)) {
      if(action==='allianceCreate') {
        const a=allianceOf(this.state,user.id),city=this.state.cities.find(c=>c.owner===user.id);
        this.chronicle('alliance',{name:a.name,owner:user.id,x:city?.x,y:city?.y});
      }
      return;
    }
    if(railAction(this,user,action,p)||featureAction(this,user,action,p))return;
    if(action==='found') return this.found(user,p);
    if(action==='build') return this.build(user,p);
    if(action==='upgrade') return this.upgrade(user,p);
    if(action==='demolish') return this.demolish(user,p);
    if(action==='abandonCity') return abandonCity(this,user,p);
    const c=this.city(user,p.cityId); this.ready(c);
    if(action==='policy') { if(!Number.isFinite(p.tariff)||p.tariff<0||p.tariff>this.config.trade.maxTariff)fail('税率超出服务器允许范围'); const policy={embargo:!!p.embargo,tariff:Math.round(p.tariff)};if(p.playerId){if(typeof p.playerId!=='string'||!p.policyPlayer)fail('目标玩家不存在');c.policy.players??={};if(p.remove)delete c.policy.players[p.playerId];else c.policy.players[p.playerId]=policy;}else Object.assign(c.policy,policy);return; }
    if(action==='shop')return tradeShop(this,c,p);
    if(action==='renewContract')return renewContract(this,user,p);
    if(['offer','cancelOffer','buyOffer'].includes(action))return marketAction(this,user,c,action,p);
    if(action==='transfer'&&p.resource==='power')fail('电力不能货运或挂单');
    if(action==='transfer') { this.amount(p.amount); if(p.resource!=='money'&&(typeof p.resource!=='string'||!Object.hasOwn(this.config.prices,p.resource)))fail('未知物资'); const to=this.city(user,p.to); this.pay(c,{[p.resource]:p.amount},'transfer');const shipment=this.transport(c,to,p.resource,p.amount,c);return shipment; }
    fail('未知操作');
  }
  tick(wallTime=Date.now(), flush=true) {
    advanceClock(this,wallTime,flush);
  }
  refreshShop(now=this.now()) {
    restock(this,now,true);
  }
  simulate(now,elapsed) {
    const s=this.state,dt=elapsed/this.config.rules.cycleSeconds;
    const campuses=[],labs=new Map();
    const openingStocks=new Map(s.cities.map(c=>[c.id,{...c.stock}]));
    if(now>=s.shop.refreshAt)restock(this,now);
    // Resolve simultaneous tick completions by their actual completion time.
    for(const c of s.cities.filter(c=>c.upgradeAt&&now>=c.upgradeAt).sort((a,b)=>a.upgradeAt-b.upgradeAt)){
      c.level++;c.upgradeAt=null;
      if(c.level===3||c.level===this.config.rules.maxCityLevel)this.chronicle('milestone',{...c,description:'升至 '+c.level+' 级',descriptionEn:'Reached level '+c.level});
      this.log(`${c.name} 升至 ${c.level} 级，领地容量增加，请手动解锁地块`,c.owner);
    }
    for(const c of s.cities){
      if(c.readyAt){if(now>=c.readyAt){c.readyAt=null;if(c.foundingSource){const source=s.cities.find(v=>v.id===c.foundingSource);if(source)source.transportWorkers=Math.max(0,(source.transportWorkers||0)-(c.foundingWorkers??this.config.rules.foundingWorkers));delete c.foundingSource;}this.log(`「${c.name}」建成`,c.owner);}else continue;}
      for(const b of c.buildings)if(b.readyAt&&now>=b.readyAt){b.readyAt=null;if(b.upgrading){b.level++;b.upgrading=false;}this.log(`${c.name}：${this.config.buildings[b.type].name}施工完成`,c.owner);}

      const before={...c.stock}, labor=Math.min(1,Math.max(0,this.operatingWorkers(c) / Math.max(1,this.operatingDemand(c))));c.efficiency=labor;
      settleTransition(this,c,now);
      const life=livingEffects(this,c),works=leagueEffects(this,c);
      if(works.programs?.agronomy?.completedAt){
        for(const type of ['farm','vegetableFarm'])life.output[type]=(life.output[type]||1)*1.1;
      }
      if(works.tourism)for(const key of ['goods','clothing'])life.needs[key]=(life.needs[key]||1)*1.1;
      const known=techIds(this,c.owner),index=siteIndex(c),operations=new Map();
      const grid=startPower(this,c,dt,known.includes('nuclear')?1.25:1);
      if(works.power)grid.generate(works.power*dt);
      if(works.water)this.credit(c,'water',works.water*dt,'output');
      if(works.tourism)this.credit(c,'money',works.tourism*dt,'tourism');
      let school=0,lab=0;
      const active=c.buildings.filter(b=>!b.readyAt&&this.activeBuilding(b)).map(building=>({building,def:this.definition(building)}));
      active.sort((a,b)=>Number(!!b.def.output.power)-Number(!!a.def.output.power));
      let comfort=this.config.economy.baseComfort,education=0,housing=this.config.economy.housing;
      for(const {building:b,def:base} of active){
        const {def,emission}=productionProfile(c,b,base,known,index);
        let scale=b.level*labor*terrainFactor(this.state,b.x,b.y,b.type,def);
        const input={...def.input};
        if(input.water && ['farm','vegetableFarm','ranch'].includes(b.type))input.water*=life.water;
        const efficient=def.category==='工业'&&works.programs?.efficiency?.completedAt;
        const watts=((def.power||0)+(input.power||0))*(efficient ? .9 : 1);delete input.power;
        for(const [k,v]of Object.entries(input))if(v*scale*dt>0)scale=Math.min(scale,(c.stock[k]||0)/(v*dt));
        if(watts*scale*dt>0){
          const supplied=grid.supply(watts*scale*dt);
          scale=Math.min(scale,supplied/(watts*dt));
          recordStock(this,c,'power',-supplied,'input');
        }
        for(const [k,v]of Object.entries(input)){
          if(k==='money'){
            this.pay(c,{money:Math.min(c.stock.money,v*scale*dt)},'nuclearFuel');
            continue;
          }
          const opening=c.stock[k];c.stock[k]=round(Math.max(0,opening-v*scale*dt));
          recordStock(this,c,k,c.stock[k]-opening,'input');
        }
        for(const [k,v]of Object.entries(def.output)){
          const qty=v*scale*dt*(life.output[b.type]||1);
          if(k==='power')grid.generate(qty);
          else this.credit(c,k,qty,'output');
        }
        const powerDemand=((base.power||0)+(base.input?.power||0))*b.level;if(powerDemand>0&&scale>0&&dt>0){b.poweredAt=now;b.poweredLevel=b.level;b.poweredDemand=powerDemand;}else delete b.poweredAt;
        const operation=Math.min(1,scale/b.level);
        operations.set(b,operation);
        if(emission && dt>0)b.emission=round(emission*b.level*operation*life.emission);
        if(b.type==='school')school+=b.level*operation;
        if(b.type==='laboratory')lab+=b.level*operation;
        comfort+=def.comfort*b.level*operation;
        education+=def.education*b.level*operation;
        housing+=def.housing*b.level;
      }
      labs.set(c.id,{owner:c.owner,lab});
      const funded=scienceFunding(this,c,dt,school);
      education*=life.education*(funded?1.2:1);
      if(s.research?.[c.owner]?.active?.cityId===c.id)campuses.push({city:c,school,lab,multiplier:(funded?1.3:1)*life.science*works.science});
      comfort+=life.comfort+livingConditions(c,index,operations);
      let fulfilled=0,classes=0;
      for(const [k,rate]of Object.entries(this.config.needs)){
        const need=c.population*rate*dt*(life.needs[k]||1),available=k==='power'?grid.supply(need):c.stock[k]||0;
        if(need>0){fulfilled+=Math.min(1,available/need);classes++;}
        if(need>0&&available<need)comfort-=this.config.economy.shortagePenalty*(1-available/need);
        if(k!=='power')c.stock[k]=round(Math.max(0,available-need));
        recordStock(this,c,k,k==='power'?-available:c.stock[k]-available,'consume');
      }
      if(dt)c.basicSupply=classes?fulfilled/classes:1;
      grid.settle();
      const meatNeed=c.population*this.config.economy.meatRate*dt,meat=Math.min(c.stock.meat,meatNeed);const previousMeat=c.stock.meat;c.stock.meat=round(c.stock.meat-meat);recordStock(this,c,'meat',c.stock.meat-previousMeat,'consume');if(meatNeed>0)comfort+=this.config.economy.meatComfort*meat/meatNeed;
      comfort-=Math.max(0,c.population-housing)*this.config.economy.overcrowdingPenalty; c.comfort=round(Math.max(0,Math.min(100,comfort)));c.education=round(education);c.housing=housing;
      const growth=c.comfort>=this.config.economy.comfortGrowth&&c.population<housing?Math.min(housing-c.population,c.population*this.config.economy.growthRate*(c.comfort/70)*dt*(touristCity(c)?1.25:1)):c.comfort<this.config.economy.comfortDecline?-c.population*this.config.economy.declineRate*((this.config.economy.comfortDecline-c.comfort)/this.config.economy.comfortDecline)*dt:0;
      c.population=Math.max(this.config.rules.minPopulation,round(c.population+growth));settleBudget(this,c,dt);
      c.rates=Object.fromEntries(Object.keys(RESOURCES).map(k=>[k,dt?round(((c.stock[k]||0)-(before[k]||0))/dt):0]));
    }
    // Apply discoveries together after production. City order must not decide
    // which factories get an extra tick of a newly discovered technology.
    for(const {city,school,lab,multiplier} of campuses)tickResearch(this,city,elapsed,school,lab,multiplier);
    advanceUniversity(this,now,elapsed,labs);
    tickLiving(this,now,elapsed);
    for(const sh of s.shipments)if(sh.status==='transit'&&now>=sh.arriveAt){
      if (!settleMilitaryCargo(this,sh)) settleCargo(this,sh);
      recordDelivery(this,s.cities.find(c=>c.id===sh.to));
    }
    settleContracts(this,now);
    tickMilitary(this,now);
    tickWar(this,now,elapsed);
    tickLeague(this,now,elapsed);
    tickRail(this,now);
    tickFeatures(this,now,dt);
    tickBots(this,now);
    tickFinance(this,now);
    tickSeasons(this,now,elapsed);
    closePeriods(this,elapsed);
    this.state.contracts=this.state.contracts.filter((ct,i,a)=>ct.status==='active'||i>=a.length-this.config.trade.history);
    for(const c of this.state.cities){const before=openingStocks.get(c.id)||c.stock;c.rates=Object.fromEntries(Object.keys(RESOURCES).map(k=>[k,dt?round((c.stock[k]-before[k])/dt):0]));}
    // Bound historical records while retaining active operations.
    this.state.shipments=this.state.shipments.filter((sh,i,a)=>sh.status==='transit'||i>=a.length-this.config.trade.history);
    this.state.offers=this.state.offers.filter((o,i,a)=>o.status==='open'||i>=a.length-this.config.trade.history);
  }
  view(user,worldToken) {
    return { version:VERSION,seasons:seasonView(this,user),finance:financeView(this,user),league:leagueView(this,user),war:warView(this,user),living:livingView(this,user),
      railway:railView(this,user),military:militaryView(this,user),research:researchView(this,user),bots:botView(this,user),resettlement:this.state.resettlements?.[user.id],economy:economyView(this,user),settings:this.config,players:[],pendingActions:this.state.pendingActions.filter(p=>p.user.id===user.id),messages:this.state.messages.filter(m=>m.allianceId?allianceOf(this.state,user.id)?.id===m.allianceId:!m.to||m.to===user.id||m.from===user.id).slice(-100),alliances:this.state.alliances.map(a=>({id:a.id,name:a.name,founder:a.founder,flag:a.flag,admins:a.admins,members:a.members,internal:a.internal,external:a.external,...(a.members.includes(user.id)&&{treasury:a.treasury??0}),applications:[a.founder,...a.admins].includes(user.id)?(a.applications||[]):(a.applications||[]).filter(id=>id===user.id),invitations:[a.founder,...a.admins].includes(user.id)?(a.invitations||[]):(a.invitations||[]).filter(id=>id===user.id)})),profiles:this.state.profiles,rails:this.state.rails,world:worldToken===`${this.state.world.seed}:${this.state.world.revision}`?{...this.state.world,tiles:undefined}:this.state.world,claims:this.state.claims,...clockView(this,user),shop:shopView(this),
      trades:(this.state.trades||[]).filter(t=>t.sellerOwner===user.id||t.buyerOwner===user.id),tradeCredit:this.state.tradeCredit,
      cities:this.state.cities.map(c=>c.owner===user.id||user.role==='root'?{...c,financedBuildings:financedBuildings(this,c),commitment:this.commitments(c),projectWorkers:leagueEffects(this,c).workers,militaryWorkers:militaryWorkers(this,c),militaryLocked:militaryCityLocked(this,c),territoryCapacity:territoryCapacity(c),territoryUsed:Object.values(this.state.claims).filter(v=>v===c.id).length,capacity:this.capacity(c),...storageView(this,c),workers:this.workers(c),workerDemand:this.demand(c),operatingDemand:this.operatingDemand(c),constructionBusy:this.constructionBusy(c),constructionAvailable:this.constructionAvailable(c),availableWorkers:Math.max(0,this.available(c)),transportAvailable:this.transportAvailable(c),supplyLimits:Object.fromEntries(Object.keys(c.stock).map(k=>[k,supplyLimit(this,c,k)])),saleLimits:Object.fromEntries(Object.keys(this.config.prices).map(k=>[k,saleLimit(this,c,k)]))}:{id:c.id,owner:c.owner,ownerName:c.ownerName,name:c.name,x:c.x,y:c.y,level:c.level,specialization:c.specialization,population:c.population,policy:c.policy,salePrice:c.salePrice,readyAt:c.readyAt,buildings:c.buildings.map(({id,type,x,y,level,readyAt})=>({id,type,x,y,level,readyAt}))}),
      offers:this.state.offers.filter(o=>o.status==='open'),contracts:contractView(this,user),
      shipments:this.state.shipments.filter(sh=>sh.owner===user.id||this.state.cities.some(c=>(c.id===sh.to||c.id===sh.from)&&c.owner===user.id)),events:this.state.events.filter(e=>!e.owner||e.owner===user.id||user.role==='root').slice(0,40) };
  }
}
