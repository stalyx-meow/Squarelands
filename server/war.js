import { randomUUID } from 'node:crypto';
import { allianceOf } from '../shared/politics.js';
import { WAR_LIMITS, WAR_RULES, WAR_PRICE, WAR_REWARD, warOfficer, warActive, warTargetBusy, warLease, unpledge } from '../shared/war.js';
import { leagueFunds, integer, fail, manager, source } from './league-treasury.js';
import { missionQuote, neutral } from './military-routes.js';
import { withdraw } from './military-turn.js';
import { warSupply } from './military-cargo.js';
import { settleFront, conclude, payIncome } from './war-turn.js';

const wallTime=game=>game.settlementWallTime ?? Math.max(game.state.lastTick,Date.now());
const signed=(m,id)=>m.sides.find(s=>s.allianceId===id && s.cityId);
const eligible=city=>city.level>=2 && !city.readyAt && !city.salePrice;
const canSign=(game,alliance)=>game.state.cities.some(c=>eligible(c) && warOfficer(alliance,c.owner) && !game.state.bots?.factions[c.owner]);
const readyUnit=(game,id)=>game.state.military.corps.find(c=>c.id===id && c.status==='idle');
const permitted=(game,alliance)=>[...new Set(game.state.cities.filter(c=>eligible(c) && alliance.members.includes(c.owner)
  && !game.state.bots?.factions[c.owner]).map(c=>c.owner))];

function rules(values) {
  if (!values || typeof values!=='object' || Array.isArray(values)) fail('战争规则无效 / Invalid war rules');
  for (const [k,v] of Object.entries(values)) if (!Object.hasOwn(WAR_LIMITS,k) || !integer(v,...WAR_LIMITS[k]))
    fail('战争时限超出范围 / Duration outside limits');
  return values;
}

export function initWar(game) {
  const w=game.state.war ??= {enabled:false,rules:{...WAR_RULES},matches:[]};
  w.rules={...WAR_RULES,...rules(w.rules)};
  if (typeof w.enabled!=='boolean' || (w.enabled && !game.state.military.enabled) || !Array.isArray(w.matches))
    fail('存档损坏：战争状态无效 / Invalid war state');
  for (const m of w.matches) {
    if (!['proposed','preparing','active','ended'].includes(m.status) || m.sides?.length!==2 ||
        m.sides[0].allianceId===m.sides[1].allianceId || m.sides.some(s=>s.cityId &&
        (!integer(s.balance,0,s.budget) || (m.status!=='ended' && !game.state.alliances.some(a=>a.id===s.allianceId)))))
      fail('存档损坏：交战记录无效 / Invalid war record');
  }
}

export function warAllianceLocked(game,allianceId,memberId) {
  return !!game.state.war?.matches.some(m=>{
    const s=signed(m,allianceId);
    if (!s) return false;
    if (!memberId) return m.status!=='ended' || (m.payments && m.winner===allianceId);
    return m.status!=='ended' && (s.signer===memberId || s.pledges.some(p=>p.owner===memberId));
  });
}
export function warCityLocked(game,city) {
  return !!game.state.war?.matches.some(m=>m.status!=='ended' && m.sides.some(s=>s.cityId===city.id));
}

// Proposals do not reserve a neutral camp. Ordinary operations retain priority
// until both alliances sign. Check the camp and participants again at signing.
function checkTarget(game,id) {
  const camp=game.state.military.targets.find(t=>t.id===id);
  if (!camp || !neutral(game,camp) || warTargetBusy(game.state,id) ||
      game.state.military.corps.some(c=>c.mission?.target.id===id && c.status!=='return'))
    fail('须选择没有其他任务的中立据点 / Select a free neutral camp');
  return camp;
}
function idle(game,alliance) {
  if (game.state.war.matches.some(m=>m.status!=='ended' && signed(m,alliance.id)))
    fail('本盟已有战争或待确认的提案 / Your alliance already has a proposal or war');
}
function sign(game,user,alliance,p) {
  const city=source(game,user,p.cityId);
  if (!eligible(city)) fail('军事协议须由二级以上城市签署 / A level 2+ city is required');
  const {budget,autoTruce=null,supplyBudget=Math.floor(budget/(3*WAR_PRICE))*WAR_PRICE}=p;
  if (!integer(budget) || !integer(supplyBudget,0,budget) || supplyBudget%WAR_PRICE ||
      (autoTruce!==null && !integer(autoTruce,0,budget))) fail('军费、补给预算或赔款上限无效 / Invalid budget or truce limit');
  const members=permitted(game,alliance), roster=p.roster??members;
  if (!Array.isArray(roster) || roster.length>members.length || roster.some(id=>!members.includes(id)))
    fail('仅可批准有二级城市的本盟成员 / Eligible alliance members only');
  leagueFunds(game,alliance.id,-budget,['战争预算冻结','War funds reserved'],user.id);
  return {allianceId:alliance.id,name:alliance.name,signer:user.id,cityId:city.id,cityName:city.name,
    roster:[...new Set(roster)],pledges:[],budget,supplyBudget,autoTruce,balance:budget,heldMs:0,
    upkeep:0,supplies:0,rations:0,losses:0,deliveries:[],income:0,compensation:0};
}
function propose(game,user,own,p,wall) {
  const opponent=game.state.alliances.find(a=>a.id===p.opponentId);
  if (!opponent || opponent===own || !canSign(game,opponent)) fail('目标联盟须有二级城市的管理者 / Opponent needs an eligible officer');
  idle(game,own);
  const w=game.state.war;
  if (w.matches.some(m=>wall<m.cooldownUntil && signed(m,own.id) && signed(m,opponent.id)))
    fail('双方仍在停战冷却期 / Ceasefire cooldown in effect');
  const target=checkTarget(game,p.targetId);
  const first=sign(game,user,own,p);
  const id=randomUUID();
  w.matches.unshift({id,status:'proposed',proposedAt:wall,expiresAt:wall+3600000,rules:{...w.rules},target:{...target,reward:0},
    sides:[first,{allianceId:opponent.id,name:opponent.name,pledges:[]}],payments:0});
  return {id};
}
function accept(game,user,own,p,m,wall) {
  if (m.sides[1].allianceId!==own.id || wall>=m.expiresAt) fail('仅受邀联盟可在有效期内确认 / Only the invited alliance may accept');
  idle(game,own);
  checkTarget(game,m.target.id);
  const initiator=game.state.alliances.find(a=>a.id===m.sides[0].allianceId);
  if (!warOfficer(initiator,m.sides[0].signer)) fail('提案人已无权限 / Proposer is no longer an officer');
  m.sides[1]=sign(game,user,own,p);
  m.status='preparing';
  m.startAt=wall+m.rules.preparation*1000;
  m.endAt=m.startAt+m.rules.window*1000;
  m.roundMs=0;
  game.log(`${m.sides[0].name} 与 ${own.name} 签署 ${m.target.name} 争夺协议`);
  return {id:m.id};
}
function mobilize(game,user,own,side,match,action,{corpsId,delegate=false}) {
  const existing=side.pledges.find(p=>p.corpsId===corpsId);
  const officer=warOfficer(own,user.id);
  if (action==='warRevoke') {
    if (!existing || (!officer && existing.owner!==user.id)) fail('无权撤销此授权 / Cannot revoke this pledge');
    const unit=game.state.military.corps.find(c=>c.id===corpsId);
    if (unit?.mission?.warId===match.id && unit.status!=='return') withdraw(game,unit,game.now(),['参战授权撤销','Pledge revoked']);
    unpledge(match,corpsId);
    return;
  }
  const unit=readyUnit(game,corpsId);
  if (!unit || !side.roster.includes(unit.owner) || !own.members.includes(unit.owner) || !eligible(game.city({id:unit.owner},unit.cityId)))
    fail('仅批准名单内的二级城市待命军团可参战 / Approved idle corps from level 2+ cities only');
  if (action==='warPledge') {
    if (user.id!==unit.owner || typeof delegate!=='boolean' || warLease(game.state,corpsId))
      fail('仅所有者可授权未参战的军团 / Only the owner can pledge an unassigned corps');
    side.pledges.push({corpsId,name:unit.name,owner:user.id,ownerName:unit.ownerName,delegate});
    return;
  }
  if (!existing || !(user.id===unit.owner || (officer && existing.delegate))) fail('尚未获得此军团的调兵授权 / No command grant');
  const {steps,path,upkeep}=missionQuote(game,{id:unit.owner},unit,{kind:'war',targetId:match.target.id},match);
  if (Math.min(side.balance,unit.policy.budget)<upkeep) fail('军费不足 / Insufficient upkeep budget');
  unit.status=steps?'march':'guard';
  unit.mission={id:randomUUID(),kind:'war',warId:match.id,allianceId:own.id,target:match.target,
    step:0,steps,path,spent:0,before:unit.count,used:{food:0,equipment:0},reinforcements:0,
    reason:'',success:false,nextAt:game.now()+game.config.rules.cycleSeconds*1000};
}

export function warAction(game,user,action,p={}) {
  if (game.state.paused) fail('世界已暂停 / World paused');
  const w=game.state.war, wall=wallTime(game);
  if (action==='warMode') {
    if (user.role!=='root') fail('需要 root 权限 / Root only');
    if (typeof p.enabled!=='boolean' || (p.enabled && !game.state.military.enabled)) fail('请先开启合作模式 / Enable co-op first');
    if (!p.enabled && w.matches.some(m=>m.status!=='ended'||m.payments)) fail('请先结束战争、提案与收益期 / Wait for wars, proposals and income terms to end');
    w.rules={...w.rules,...rules(p.rules??{})};
    w.enabled=p.enabled;
    game.log(`${user.username} ${p.enabled?'开启或更新':'关闭'}有限联盟战争`);
    return;
  }
  if (!w.enabled) fail('世界未开启联盟战争 / Alliance wars disabled');
  const own=allianceOf(game.state,user.id);
  if (!own || game.state.bots?.factions[user.id]) fail('仅联盟玩家可操作 / Alliance players only');
  if (action==='warPropose') {manager(own,user.id);return propose(game,user,own,p,wall);}
  const m=w.matches.find(row=>row.id===p.warId);
  const side=m?.sides.find(s=>s.allianceId===own.id);
  if (!side || m.status==='ended') fail('找不到本盟进行中的战事 / No current war for your alliance');
  if (m.status==='proposed') {
    manager(own,user.id);
    if (action==='warAccept') return accept(game,user,own,p,m,wall);
    if (action==='warCancel') return conclude(game,m,wall,game.now(),'cancel');
    fail('等待对方确认参战 / Awaiting opponent confirmation');
  }
  if (wall>=m.endAt || !neutral(game,m.target)) fail('战事已截止或据点已迁移 / War closed or outpost moved');
  if (['warPledge','warDeploy','warRevoke'].includes(action)) return mobilize(game,user,own,side,m,action,p);
  if (action==='warSupply' || action==='warSupplyQuote')
    return warSupply(game,source(game,user,p.cityId),m,side,p,action==='warSupplyQuote');
  manager(own,user.id);
  const other=m.sides.find(s=>s!==side);
  if (action==='warTruce') {
    if (!integer(p.amount,0,other.budget) || m.offer) fail('赔款无效或已有待答复提案 / Invalid amount or pending offer');
    m.offer={id:randomUUID(),from:own.id,amount:p.amount};
    if (other.autoTruce!==null && p.amount<=other.autoTruce && p.amount<=other.balance)
      return conclude(game,m,wall,game.now(),'truce');
    return {id:m.offer.id};
  }
  if (!m.offer || m.offer.id!==p.offerId) fail('停战提案已变更 / Truce offer changed');
  if (action==='warTruceCancel') {delete m.offer;return;}
  if (action==='warTruceAccept' && m.offer.from!==own.id && m.offer.amount<=side.balance)
    return conclude(game,m,wall,game.now(),'truce');
  fail('须由对方确认且预算充足 / Counterparty approval and sufficient funds required');
}

export function tickWar(game,now,elapsed) {
  const {war}=game.state;
  if (!war.enabled || game.state.paused) return;
  const wall=wallTime(game);
  for (const m of war.matches) {
    if (m.status==='proposed') {
      if (wall>=m.expiresAt || !neutral(game,m.target) || !game.state.alliances.some(a=>a.id===m.sides[1].allianceId))
        conclude(game,m,wall,now,'cancel');
    } else if (warActive(m)) settleFront(game,m,wall,now,elapsed);
    else if (m.payments) payIncome(game,m,now);
  }
  // Keep all unresolved financial terms and cooldowns across restarts.
  if (war.matches.length>40) war.matches=war.matches.filter((m,i)=>i<40 || m.status!=='ended' || m.payments || m.cooldownUntil>wall);
}

export function warView(game,user) {
  const {war,military,alliances}=game.state;
  const own=allianceOf(game.state,user.id);
  const officer=warOfficer(own,user.id);
  const matches=war.matches.filter(m=>m.status!=='proposed' || m.sides.some(s=>s.allianceId===own?.id)).map(m=>{
    const member=m.sides.some(s=>s.allianceId===own?.id);
    const {offer,...publicData}=m;
    return {...publicData,...(member && offer && {offer}),sides:m.sides.map(s=>{
      if (s.allianceId===own?.id) return {...s,pledges:s.pledges.map(p=>({ ...p,
        status:military.corps.find(c=>c.id===p.corpsId)?.status }))};
      const {allianceId,name,heldMs,budget,upkeep,supplies,losses,income,compensation,refund}=s;
      return {allianceId,name,heldMs,budget,upkeep,supplies,losses,income,compensation,refund};
    })};
  });
  const result={enabled:war.enabled,rules:war.rules,matches,officer,allianceId:own?.id,wallTime:wallTime(game)};
  if (war.enabled && officer) {
    result.roster=permitted(game,own);
    result.opponents=alliances.filter(a=>a!==own && canSign(game,a)).map(a=>a.id);
    result.targets=military.targets.filter(t=>neutral(game,t) && !warTargetBusy(game.state,t.id) &&
      !military.corps.some(c=>c.mission?.target.id===t.id && c.status!=='return'));
  }
  return result;
}
