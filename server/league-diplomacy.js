import { contact, relation } from './relations.js';
import {revenue} from './finance.js';
import {randomUUID} from 'node:crypto';
import {TREATIES,shortfall,staffing} from '../shared/league.js';
import {allianceOf,playerPolicy,treaty} from '../shared/politics.js';
import {entry,fail,integer,leagueFunds,manager,source} from './league-treasury.js';
import {projectDelivery} from './league-projects.js';
import {previewDispatch,commitDispatch} from './cargo.js';

const alliance=(game,id)=>game.state.alliances.find(a=>a.id===id);
const pair=(record,a,b)=>[record.from,record.to].includes(a)&&[record.from,record.to].includes(b);
const botActive=(g,f)=>g.state.bots?.enabled && f.trade && !f.paused;
function recordTreaty(game,t,playerId){
  const name=TREATIES[t.kind]?.name||['经济封锁','Blockade'];
  const stage={active:['生效','active'],ended:['终止','ended'],proposed:['提议','proposed'],expired:['到期','expired']}[t.status];
  for(const id of [t.from,t.to]){
    const other=alliance(game,id===t.from?t.to:t.from)?.name||'–';
    entry(game,id,[`${other} · ${name[0]}${stage[0]}`,`${other} · ${name[1]} ${stage[1]}`],playerId,{treatyId:t.id});
  }
}
function endTreaty(game,t,userId,status='ended'){
  t.status=status;
  recordTreaty(game,t,userId);
  if(t.kind==='supply')for(const order of game.state.league.tenders){
    if(order.status==='open'&&order.targetId && pair(t,order.allianceId,order.targetId))closeTender(game,order,userId,'canceled');
  }
}
function negotiate(game,user,own,action,p){
  manager(own,user.id);
  const {treaties}=game.state.league,now=game.now();
  if(action==='leagueTreaty'){
    const target=alliance(game,p.targetId),kind=p.kind;
    if(!target||own.id===target.id||typeof kind!=='string'||!(Object.hasOwn(TREATIES,kind)||kind==='blockade'))fail('请选择其他联盟和协议 / Select a partner and an agreement');
    const current=treaties.filter(t=>pair(t,own.id,target.id)&&['proposed','active'].includes(t.status));
    if(current.some(t=>t.kind===kind||t.kind==='blockade'))fail('已有协议、提案或封锁 / Existing pact or blockade');
    if(kind==='blockade')for(const t of current)endTreaty(game,t,user.id);
    const t={id:randomUUID(),kind,from:own.id,to:target.id,status:kind==='blockade'?'active':'proposed',createdAt:now,expiresAt:now+3600000};
    treaties.unshift(t);
    recordTreaty(game,t,user.id);
    return {treatyId:t.id};
  }
  const t=treaties.find(t=>t.id===p.treatyId&&[t.from,t.to].includes(own.id)&&['proposed','active'].includes(t.status));
  if(!t||t.expiresAt<=now)fail('提案已失效 / Agreement unavailable');
  if(action==='leagueRespond'){
    if(t.status!=='proposed'||t.to!==own.id||typeof p.approve!=='boolean')fail('仅受邀方可答复 / Recipient only');
    if(!p.approve)return endTreaty(game,t,user.id);
    t.expiresAt=now+3600000;
    t.status='active';
    return recordTreaty(game,t,user.id);
  }
  if(t.kind==='blockade'&&t.from!==own.id)fail('只有发起方可解除封锁 / Only the initiator can lift a blockade');
  endTreaty(game,t,user.id);
}
function site(game,t){
  const p=game.state.league.projects.find(p=>p.id===t.projectId&&p.allianceId===t.allianceId);
  if(!p||p.status!=='funding'||p.cityId!==t.cityId||!Object.hasOwn(p.cost,t.resource)||shortfall(p,t.resource)<t.amount)fail('工程剩余需求不足 / Project no longer needs this lot');
  return p;
}
function issue(game,user,own,{cityId,resource,amount,budget,projectId,targetId}){
  manager(own,user.id);
  if(!integer(budget)||typeof resource!=='string'||resource==='power'||!Object.hasOwn(game.config.prices,resource))fail('预算或物资无效 / Invalid tender terms');
  game.amount(amount);
  const city=game.state.cities.find(c=>c.id===cityId && own.members.includes(c.owner) && !c.salePrice && !c.readyAt);
  if(!city)fail('请选择盟城 / Select a member city');
  if(targetId&&!treaty(game.state,own,alliance(game,targetId),'supply'))fail('须先签订供应协议 / Supply agreement required');
  const orders=game.state.league.tenders;
  if(orders.filter(t=>t.allianceId===own.id&&t.status==='open').length>=12)fail('在招订单上限为 12 / Twelve open tenders allowed');
  const t={id:randomUUID(),allianceId:own.id,allianceName:own.name,cityId,cityName:city.name,resource,amount,budget,
    projectId:projectId||null,targetId:targetId||null,bids:[],status:'open',createdAt:game.now(),expiresAt:game.now()+900000};
  if(t.projectId)t.projectName=site(game,t).name;
  leagueFunds(game,own.id,-budget,[`招标托管 · ${city.name}`,`Tender escrow · ${city.name}`],user.id);
  entry(game,own.id,['发布招标','Tender opened'],user.id,{tenderId:t.id,cost:{[resource]:amount}});
  orders.unshift(t);
  return {tenderId:t.id};
}
function closeTender(game,t,userId,status){
  t.status=status;
  const release=t.budget-(t.price||0);
  leagueFunds(game,t.allianceId,release,[`招标结余 · ${t.cityName}`,`Tender refund · ${t.cityName}`],userId);
  const text={expired:['招标到期','Tender expired'],awarded:['授标','Awarded'],canceled:['撤销招标','Tender canceled']}[status];
  entry(game,t.allianceId,text,userId,{tenderId:t.id,cost:{[t.resource]:t.amount},memberId:t.winner,price:t.price});
}
function evaluate(game,t,from){
  const to=game.state.cities.find(c=>c.id===t.cityId),a=alliance(game,t.allianceId),b=allianceOf(game.state,from.owner);
  if(!to || !a?.members.includes(to.owner) || a.members.includes(from.owner) || (t.targetId&&(b?.id!==t.targetId||!treaty(game.state,a,b,'supply'))))fail('该订单只接受合资格的外部投标 / Ineligible supplier');
  if(playerPolicy(game.state,to,from.owner).embargo||playerPolicy(game.state,from,to.owner).embargo)fail('双方存在禁运 / Embargo in effect');
  const cargo={[t.resource]:t.amount};
  if(from.stock[t.resource]<t.amount)fail('供货库存不足 / Insufficient stock');
  if(t.projectId)return {cargo,to,project:site(game,t),fee:0};
  const prepared=previewDispatch(game,from,to,cargo);
  return {cargo,to,prepared,fee:prepared.quote.fee};
}
function auction(game,user,own,action,p){
  const t=game.state.league.tenders.find(t=>p.tenderId===t.id&&t.status==='open');
  if(!t || t.expiresAt<=game.now())fail('招标已结束 / Tender closed');
  if(action==='leagueWithdraw'){
    t.bids=t.bids.filter(b=>b.owner!==user.id);
    return;
  }
  if(action==='leagueBid'){
    if(!integer(p.price,1,t.budget))fail('报价超过预算 / Invalid bid price');
    const from=source(game,user,p.cityId),{fee}=evaluate(game,t,from);
    if(p.price<=fee)fail('总报价必须高于运费 / Bid must cover freight');
    t.bids=t.bids.filter(b=>b.owner!==user.id);
    const bid={id:randomUUID(),cityId:from.id,cityName:from.name,owner:from.owner,price:p.price,fee,at:game.now()};
    t.bids.push(bid);
    t.bids.sort((a,b)=>a.price-b.price);
    return {bidId:bid.id};
  }
  manager(own,user.id);
  if(t.allianceId!==own.id)fail('只能管理本盟订单 / Not your tender');
  if(action==='leagueCancelTender')return closeTender(game,t,user.id,'canceled');
  const bid=t.bids.find(b=>b.id===p.bidId);
  if(!bid)fail('报价已变化 / Bid changed');
  const from=source(game,{id:bid.owner},bid.cityId);
  const {cargo,to,project,prepared,fee}=evaluate(game,t,from);
  if(fee>bid.fee)fail('运费已上涨，请重新报价 / Freight increased. Request a new bid.');
  const bot=game.state.bots?.factions[bid.owner];
  if(bot){
    if(!botActive(game,bot)||!botStock(game,bot,from,t,fee))fail('人机已暂停或无法履约 / AI supplier unavailable');
    bot.plans[from.id].spent+=fee;
  }
  if(project){
    game.pay(from,cargo,'trade');
    projectDelivery(game,project,to,cargo,0,from);
    contact(game,from.owner,to.owner,t.amount);
  }else{
    const trip=commitDispatch(game,from,to,cargo,game.now(),'trade',prepared);
    trip.tenderId=t.id;
    t.shipmentId=trip.id;
  }
  game.credit(from,'money',bid.price,'trade');
  revenue(game,from,'factory',bid.price,t.resource);
  t.winner=bid.owner;t.price=bid.price;t.awardedAt=game.now();
  closeTender(game,t,user.id,'awarded');
  game.log(`${t.allianceName} · ${from.name} 中标，成交价 ${bid.price}`,bid.owner);
}
export function foreignAction(game,user,own,action,p){
  if(['leagueTreaty','leagueRespond','leagueRevoke'].includes(action))return negotiate(game,user,own,action,p);
  if(action==='leagueTender')return issue(game,user,own,p);
  if(['leagueBid','leagueWithdraw','leagueAward','leagueCancelTender'].includes(action))return auction(game,user,own,action,p);
  fail('未知外交操作 / Unknown diplomatic action');
}

function botStock(game,f,c,t,fee){
  const plan=f.plans[c.id];
  return plan && c.stock[t.resource]>=t.amount+Math.max(40,game.config.startStock[t.resource]||0) &&
    c.stock.money>=plan.reserve+fee && plan.limit>=plan.spent+fee;
}
function collaborate(game,f){
  const s=game.state,own=allianceOf(s,f.id),actor={id:f.id,username:f.username,role:'player'};
  const city=s.cities.find(c=>c.owner===f.id&&!c.readyAt&&!c.salePrice);
  if(!city)return;
  const act=(action,params)=>game.coreAction(actor,action,params);
  const invite=!own&&s.alliances.find(a=>a.invitations?.includes(f.id)&&a.members.length<100&&!a.external[f.id]?.embargo && relation(s,f.id,a.founder).trust>=30);
  if(invite)return act('allianceAcceptInvite',{allianceId:invite.id});
  const pending=s.railway.agreements.find(a=>a.operator===f.id&&!a.approved);
  if(pending){
    const other=allianceOf(s,pending.player);
    return act('railResponse',{requestId:pending.id,approve:!!(own && (other===own||treaty(s,own,other,'transit')))});
  }
  const ballot=own&&s.league.projects.find(p=>p.allianceId===own.id&&p.status==='voting'&&!p.votes[f.id]);
  if(ballot)return act('leagueVote',{projectId:ballot.id,choice:ballot.route||'yes'});
  const site=own&&s.league.projects.find(p=>p.allianceId===own.id&&p.status==='funding'&&!p.contributors.some(c=>c.owner===f.id));
  const plan=f.plans?.[city.id];
  if(!plan)return;
  if(site){
    const workers=game.constructionAvailable(city)>6&&staffing(site)<site.workers?1:0;
    const money=Math.floor(Math.min(40,shortfall(site,'money'),plan.limit-plan.spent,city.stock.money-plan.reserve-300));
    const cost=money>0?{money}:{};
    for(const key of Object.keys(site.cost)){
      if(key==='money')continue;
      const surplus=Math.floor(city.stock[key]-Math.max(40,game.config.startStock[key]||0));
      const n=Math.min(10,shortfall(site,key),surplus);
      if(n>0)cost[key]=n;
    }
    if(workers||Object.keys(cost).length){
      act('leagueContribute',{cityId:city.id,projectId:site.id,workers,cost});
      plan.spent+=cost.money||0;
      return;
    }
  }
  for(const t of s.league.tenders){
    if(t.status!=='open'||t.allianceId===own?.id||relation(s,f.id,alliance(game,t.allianceId)?.founder).trust<30||t.bids.some(b=>b.owner===f.id)||!botStock(game,f,city,t,0))continue;
    let fee;
    try{({fee}=evaluate(game,t,city));}catch{continue;}
    const price=Math.ceil(t.amount*game.config.prices[t.resource]+fee);
    if(price<=t.budget && botStock(game,f,city,t,fee))return act('leagueBid',{cityId:city.id,tenderId:t.id,price});
  }
}
export function advanceDiplomacy(game,now){
  const {league,bots}=game.state;
  for(const t of league.treaties)if(['active','proposed'].includes(t.status)&&t.expiresAt<=now)endTreaty(game,t,null,'expired');
  for(const t of league.tenders)if(t.status==='open'&&t.expiresAt<=now)closeTender(game,t,null,'expired');
  if(!bots?.enabled||!game.state.alliances.length||now<league.nextAt)return;
  league.nextAt=now+15000;
  for(const f of Object.values(bots.factions)){
    if(!botActive(game,f))continue;
    try{collaborate(game,f);}catch(error){f.issue=error.message;}
  }
}
