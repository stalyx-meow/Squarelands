import { randomUUID } from 'node:crypto';
import { FINANCE as F, funds, financed } from '../shared/finance.js';
import { shortfall } from '../shared/league.js';
import { allianceOf, tradingBlocked, playerPolicy } from '../shared/politics.js';
import { leagueBondPayment } from './league-projects.js';
import { fail, integer, manager, source, official, leagueFunds } from './league-treasury.js';

export function initFinance(game) {
  game.state.finance ??= {loans:[],bonds:[],investments:[]};
}
const byId=(game,id)=>game.state.cities.find(c=>c.id===id);
const project=(game,id)=>game.state.league.projects.find(p=>p.id===id);
const outstanding=b=>b.notes.some(n=>n.remaining>0);
const active=i=>i.status==='open'||i.status==='active';
const blocked=(game,a,b)=>tradingBlocked(game.state,a.owner,b.owner)||playerPolicy(game.state,a,b.owner).embargo||playerPolicy(game.state,b,a.owner).embargo;
const limit=c=>Math.max(0,Math.min(3000,Math.floor(c.population*2+Math.max(0,c.budget?.tax||0)*12)));
const ceiling=(game,b)=>{
  const p=project(game,b.projectId);
  return !b.closed && p?.status==='funding'?Math.max(0,Math.min(b.amount-b.raised,Math.floor(shortfall(p,'money')))):0;
};
export function financeLeagueLocked(game,id) {
  return game.state.finance.bonds.some(b=>b.allianceId===id && (ceiling(game,b)||outstanding(b)));
}
export function financeCityLocked(game,c) {
  const {loans,bonds,investments}=game.state.finance;
  return loans.some(l=>l.cityId===c.id&&l.remaining) || bonds.some(b=>b.notes.some(n=>n.cityId===c.id&&n.remaining)) ||
    investments.some(i=>active(i)&&(i.cityId===c.id||i.investorCity===c.id));
}
export function financedBuildings(game,c) {
  return c.buildings.filter(b=>financed(c,b.id,game.state)).map(b=>b.id);
}
function upgradeCost(game,c,b) {
  return b?game.buildingCost(b.type,b.level+1):game.cityCost(c.level);
}
function loan(game,user,c,{amount,buildingId,level,expectedCost}) {
  const {loans}=game.state.finance;
  if(loans.some(l=>l.cityId===c.id&&l.remaining))fail('本城尚有贷款 / Existing loan');
  const b=buildingId&&c.buildings.find(v=>v.id===buildingId);
  if((buildingId&&!b)||level!==(b||c).level)fail('升级目标已变化 / Upgrade target changed');
  const cost=upgradeCost(game,c,b);
  if(expectedCost!==cost.money || !integer(amount,1,Math.min(cost.money,limit(c))))fail('超出造价或授信上限 / Check cost and credit limit');
  const at=game.now(),total=funds(amount*(1+F.loanRate));
  // No unallocated principal. The upgrade, including material checks, is part of this transaction.
  game.credit(c,'money',amount,'loan');
  game.upgrade(user,{cityId:c.id,buildingId});
  const l={id:randomUUID(),at,owner:c.owner,cityId:c.id,city:c.name,buildingId: b?.id,type:b?.type,level:level+1,
    amount,total,remaining:total,due:at+F.loanTerm*1000,extensions:0,tax:0};
  loans.unshift(l);
  return l.id;
}
function repay(game,c,l,n) {
  game.pay(c,{money:n},'loanPayment');
  l.remaining=funds(l.remaining-n);
  if(!l.remaining)l.settledAt=game.now();
}
function issue(game,user,own,{projectId,amount}) {
  manager(own,user.id);
  const p=project(game,projectId), {bonds}=game.state.finance;
  if(!p || p.allianceId!==own.id || p.status!=='funding'||!integer(amount,1,Math.floor(shortfall(p,'money'))))fail('工程不可发债或超过缺口 / Check project funding gap');
  if(bonds.some(b=>b.projectId===p.id&&!b.closed))fail('已有在售债券 / Bond already open');
  const bond={id:randomUUID(),allianceId:own.id,issuer:own.name,projectId,type:p.type,host:p.host,at:game.now(),amount,raised:0,notes:[]};
  bonds.unshift(bond);
  return bond.id;
}
function subscribe(game,c,b,amount) {
  if(!b||!integer(amount,1,ceiling(game,b)))fail('认购超过剩余额度 / Insufficient offering');
  const p=project(game,b.projectId), host=byId(game,p.cityId);
  if(!host||blocked(game,c,host))fail('贸易政策禁止认购 / Trade restricted');
  game.pay(c,{money:amount},'bond');
  leagueFunds(game,b.allianceId,amount,['工程债券认购','Bond subscription'],c.owner);
  leagueBondPayment(game,p,amount);
  const at=game.now(),total=funds(amount*(1+F.bondRate));
  b.notes.push({cityId:c.id,owner:c.owner,amount,total,remaining:total,at,due:at+F.bondTerm*1000,next:at+F.interval*1000});
  b.raised+=amount;
  if(!ceiling(game,b))b.closed=true;
}
function bondPayments(game,b,now) {
  const p=project(game,b.projectId);
  if(!ceiling(game,b))b.closed=true;
  if(!outstanding(b))return;
  const a=game.state.alliances.find(v=>v.id===b.allianceId);
  for(const n of b.notes) {
    if(!n.remaining || !a)continue;
    const canceled=p?.status==='canceled';
    if(canceled&&!n.canceled) {
      // Returned construction funds redeem remaining principal immediately. Past coupons stand.
      const paid=funds(n.total-n.remaining);
      n.total=Math.max(n.amount,paid);
      n.remaining=funds(n.total-paid);
      n.canceled=true;
      if(!n.remaining){n.settledAt=now;continue;}
    }
    if(!canceled && n.next>now)continue;
    const c=byId(game,n.cityId);
    if(!c)continue;
    const due=canceled||now>=n.due?n.remaining:Math.min(n.remaining,funds(n.total*F.interval/F.bondTerm));
    const payment=Math.min(due,a.treasury||0);
    if(payment>0) {
      leagueFunds(game,a.id,-payment,['债券兑付','Bond redemption'],n.owner);
      game.credit(c,'money',payment,'bond');
      n.remaining=funds(n.remaining-payment);
    }
    n.next=now+F.interval*1000;
    if(!n.remaining)n.settledAt=now;
    else if(now>=n.due)n.overdue=true;
  }
}
export function cancelProjectBonds(game,id) {
  for(const b of game.state.finance.bonds)if(b.projectId===id)bondPayments(game,b,game.now());
}
function facilities(game,c) {
  const list=[];
  for(const b of c.buildings) {
    if(b.readyAt)continue;
    if(game.config.buildings[b.type]?.category==='工业')list.push({kind:'factory',buildingId:b.id,type:b.type});
    if(b.type==='station')list.push({kind:'rail',buildingId:b.id,type:b.type});
  }
  if(game.state.league.projects.some(p=>p.cityId===c.id&&p.type==='port'&&p.status==='complete'&&p.allianceId===allianceOf(game.state,c.owner)?.id))list.push({kind:'port'});
  return list;
}
function publish(game,c,{kind,buildingId,amount}) {
  const asset=facilities(game,c).find(v=>v.kind===kind&&v.buildingId===buildingId);
  const {investments}=game.state.finance;
  if(!asset||!integer(amount,F.minInvestment,F.maxInvestment))fail('项目或金额无效 / Invalid listing');
  if(investments.some(i=>i.cityId===c.id && i.kind===kind && active(i)))fail('本城此类项目已在融资 / Already financed');
  const i={id:randomUUID(),cityId:c.id,city:c.name,owner:c.owner,name:c.ownerName,...asset,at:game.now(),status:'open',amount,paid:0,revenue:0,cap:funds(amount*F.cap)};
  investments.unshift(i);
  return i.id;
}
function invest(game,c,i,amount) {
  if(!i||i.owner===c.owner||i.status!=='open'||i.amount!==amount)fail('不能投资此项目 / Unavailable investment');
  const host=byId(game,i.cityId);
  if(!host||host.salePrice||blocked(game,c,host)||!facilities(game,host).some(v=>v.kind===i.kind&&v.buildingId===i.buildingId))fail('项目停运或存在禁运 / Offline or embargoed');
  game.pay(c,{money:i.amount},'investment');
  game.credit(host,'money',i.amount,'investment');
  const at=game.now();
  Object.assign(i,{status:'active',investor:c.owner,investorCity:c.id,startedAt:at,ends:at+F.investmentTerm*1000});
}
export function revenue(game,c,kind,amount,resource) {
  if(!(amount>0))return;
  const f=game.state.finance;
  if(kind==='tax') {
    const l=f.loans.find(l=>l.cityId===c.id&&l.remaining);
    if(l)l.tax=funds(l.tax+amount);
    return;
  }
  const i=f.investments.find(i=>i.status==='active'&&i.cityId===c.id&&i.kind===kind);
  if(!i||game.now()>=i.ends)return;
  if(kind==='factory') {
    const factory=c.buildings.find(b=>b.id===i.buildingId);
    if(!factory||factory.readyAt||!game.definition(factory).output[resource])return;
  }
  const recipient=byId(game,i.investorCity);
  if(!recipient)return;
  i.revenue=funds(i.revenue+amount);
  const payment=funds(Math.min(i.cap,funds(i.revenue*F.share))-i.paid);
  if(payment<=0)return;
  game.pay(c,{money:payment},'dividend');
  game.credit(recipient,'money',payment,'dividend');
  i.paid=funds(i.paid+payment);
  if(i.paid>=i.cap)i.status='settled';
}
export function tickFinance(game,now) {
  const f=game.state.finance;
  for(const l of f.loans) {
    if(!l.remaining)continue;
    const c=byId(game,l.cityId);
    if(!c)continue;
    const payment=funds(Math.min(l.remaining,Math.max(0,c.stock.money-F.reserve),Math.floor(Math.round(l.tax*100)*F.taxShare)/100));
    if(payment>0)repay(game,c,l,payment);
    // Do not accumulate claims on taxes needed for basic services.
    l.tax=funds((Math.round(l.tax*100)%(1/F.taxShare))/100);
    if(l.remaining&&now>=l.due){l.due=now+F.loanTerm*1000;l.extensions++;}
  }
  for(const b of f.bonds)bondPayments(game,b,now);
  for(const i of f.investments)if(i.status==='active'&&now>=i.ends)i.status='expired';
}
export function financeAction(game,user,action,p) {
  const own=allianceOf(game.state,user.id), f=game.state.finance;
  if(action==='financeIssue')return issue(game,user,own,p);
  const b=f.bonds.find(b=>b.id===p.bondId);
  if(action==='financeClose') {
    manager(own,user.id);
    if(!b||b.allianceId!==own.id||b.closed)fail('债券已关闭 / Bond unavailable');
    b.closed=true;
    return;
  }
  const c=source(game,user,p.cityId);
  if(action==='financeLoan')return loan(game,user,c,p);
  if(action==='financeRepay') {
    const l=f.loans.find(l=>l.cityId===c.id&&l.id===p.loanId&&l.remaining);
    if(!l)fail('贷款已结清 / Loan settled');
    return repay(game,c,l,l.remaining);
  }
  if(action==='financeSubscribe')return subscribe(game,c,b,p.amount);
  if(action==='financeList')return publish(game,c,p);
  const i=f.investments.find(i=>i.id===p.investmentId);
  if(action==='financeInvest')return invest(game,c,i,p.amount);
  if(action==='financeCancel'&&i?.cityId===c.id&&i.status==='open'){i.status='withdrawn';return;}
  fail('无效的银行指令 / Invalid finance action');
}
export function financeView(game,user) {
  const {loans,bonds,investments}=game.state.finance, own=allianceOf(game.state,user.id);
  const cities={};
  for(const c of game.state.cities.filter(v=>v.owner===user.id&&!v.readyAt)) {
    const max=game.config.rules;
    const targets=[...(!c.upgradeAt&&c.level<max.maxCityLevel?[null]:[]),...c.buildings.filter(b=>!b.readyAt&&b.level<max.maxBuildingLevel&&game.activeBuilding(b))];
    cities[c.id]={limit:limit(c),assets:facilities(game,c),upgrades:targets.map(b=>({buildingId:b?.id,type:b?.type,level:(b||c).level,cost:upgradeCost(game,c,b)}))};
  }
  return {cities,manager:!!official(own,user.id),loans:loans.filter(l=>l.owner===user.id),
    bonds:bonds.filter(b=>b.allianceId===own?.id||ceiling(game,b)||b.notes.some(n=>n.owner===user.id)).map(b=>({
      ...b,available:ceiling(game,b),ours:b.allianceId===own?.id,notes:b.notes.filter(n=>n.owner===user.id||own?.id===b.allianceId)})),
    investments:investments.filter(i=>i.owner===user.id||i.investor===user.id||i.status==='open')};
}
