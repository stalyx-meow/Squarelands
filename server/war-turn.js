import { foodCapacity, foodPerCycle, upkeep } from '../shared/military.js';
import { WAR_REWARD, warActive } from '../shared/war.js';
import { leagueFunds } from './league-treasury.js';
import { neutral } from './military-routes.js';
import { condition, move, withdraw } from './military-turn.js';

const outcome={capture:['取得据点控制权','Outpost secured'],loss:['对方取得据点控制权','Opponent secured outpost'],
  draw:['战事到期平局','Window expired in a draw'],truce:['协议停战','Negotiated truce'],
  moved:['据点迁移，撤回双方军团','Outpost relocated, both sides recalled']};
const assigned=(game,m)=>game.state.military.corps.filter(c=>c.mission?.warId===m.id && c.status!=='return');

// Complete every financial transfer, cancel all field orders and discard the
// grants together. Returning corps only receive a personal report at home.
export function conclude(game,m,wall,now,result,winner) {
  if (m.status==='ended') return;
  if (result==='truce') {
    const {from,amount}=m.offer;
    for (const s of m.sides) {
      s.compensation=s.allianceId===from ? amount : -amount;
      if (s.compensation<0) s.balance-=amount;
      if (s.compensation>0) leagueFunds(game,s.allianceId,amount,['停战赔款收入','Truce compensation']);
    }
    delete m.offer;
  }
  if (winner) {
    m.winner=winner.allianceId;
    m.payments=WAR_REWARD.payments;
    m.nextIncome=now+WAR_REWARD.interval*1000;
  }
  for (const unit of assigned(game,m)) {
    const won=!!winner && unit.mission.allianceId===winner.allianceId;
    withdraw(game,unit,now,outcome[winner && !won?'loss':result],won);
  }
  for (const s of m.sides) {
    if (!s.cityId) continue;
    s.refund=s.balance;
    leagueFunds(game,s.allianceId,s.balance,['未用军费退回','Unused war funds returned']);
    if (s.rations) game.credit(game.city({id:s.signer},s.cityId),'food',s.rations,'escrow');
    Object.assign(s,{balance:0,rations:0,pledges:[]});
  }
  Object.assign(m,{status:'ended',result,endedAt:wall});
  delete m.offer;
  if (result==='cancel') return;
  m.cooldownUntil=wall+m.rules.cooldown*1000;
  const [a,b]=m.sides, [zh,en]=outcome[result];
  const name=`${m.target.name} · ${winner?.name??''}${zh}`;
  const nameEn=`${m.target.nameEn} · ${en}${winner?' · '+winner.name:''}`;
  game.log(`${a.name} × ${b.name} · ${name}`);
  game.chronicle?.('war',{name,nameEn,x:m.target.x,y:m.target.y,description:`${a.name} × ${b.name}`,descriptionEn:`${a.name} × ${b.name}`});
}

export function payIncome(game,m,now) {
  const side=m.sides.find(s=>s.allianceId===m.winner);
  if (!neutral(game,m.target)) m.payments=0;
  while (m.payments && now>=m.nextIncome) {
    leagueFunds(game,m.winner,WAR_REWARD.amount,['据点收益','Outpost income']);
    side.income+=WAR_REWARD.amount;
    m.nextIncome+=WAR_REWARD.interval*1000;
    m.payments--;
  }
  if (!m.payments) delete m.nextIncome;
}

function upkeepWarning(unit,side) {
  const cost=upkeep(unit.count);
  if (cost>unit.policy.budget || cost>side.balance) return ['军费超过军团或联盟预算','Corps or alliance upkeep limit reached'];
  const conditionWarning=condition(unit);
  if (conditionWarning && !(unit.policy.autoSupply && side.rations)) return conditionWarning;
  if (unit.policy.autoSupply && side.rations) {
    const n=Math.min(side.rations,foodCapacity(unit.capacity)-unit.food);
    if (n>0) { unit.food+=n; side.rations-=n; }
  }
  const warning=condition(unit);
  if (warning) return warning;
  const food=foodPerCycle(unit.count);
  if (unit.food<food || !unit.equipment) return ['粮食或装备不足','Out of food or equipment'];
  side.balance-=cost;
  side.upkeep+=cost;
  unit.food-=food;
  unit.mission.used.food+=food;
}

// A round is simultaneous. Resolve policy retreats and upkeep first, then
// compute both armies' losses from the same battlefield snapshot.
function round(game,m,groups,now) {
  const ready=groups.map((group,index)=>group.filter(c=>{
    const reason=upkeepWarning(c,m.sides[index]);
    if (!reason) return true;
    withdraw(game,c,now,reason);
    return false;
  }));
  const force=ready.map(group=>group.reduce((n,c)=>n+c.count*c.morale/100,0));
  if (force.includes(0)) return;
  for (const [i,group] of ready.entries()) {
    const casualties=Math.max(1,Math.ceil(force[1-i]/(8*group.length)));
    for (const unit of group) {
      const warning=condition(unit,casualties);
      if (warning) { withdraw(game,unit,now,warning);continue; }
      m.sides[i].losses+=casualties;
      unit.count-=casualties;
      unit.morale=Math.max(0,unit.morale-casualties*8);
      unit.equipment--;
      unit.mission.used.equipment++;
      const exhausted=condition(unit) || (!unit.equipment && ['装备耗尽','Out of gear']);
      if (exhausted) withdraw(game,unit,now,exhausted);
    }
  }
}

export function settleFront(game,m,wall,now,elapsed) {
  if (!neutral(game,m.target)) return conclude(game,m,wall,now,'moved');
  const scale=game.state.clock.scale;
  const from=Math.max(m.startAt,wall-elapsed*1000/scale), to=Math.min(wall,m.endAt);
  const activeMs=Math.round(Math.max(0,to-from)*scale);
  const units=assigned(game,m), cycle=game.config.rules.cycleSeconds*1000;
  if (wall>=m.startAt) m.status='active';
  if (activeMs) {
    const groups=m.sides.map(s=>units.filter(c=>c.mission.allianceId===s.allianceId && c.status!=='march'));
    const both=groups.every(group=>group.length);
    for (const [i,group] of groups.entries()) {
      for (const unit of group) {
        unit.status=both?'fight':'guard';
        unit.mission.nextAt=now+cycle-((m.roundMs+activeMs)%cycle);
      }
      if (!both && group.length) {
        const side=m.sides[i];
        side.heldMs=Math.min(side.heldMs+activeMs,m.rules.capture*1000);
        if (side.heldMs>=m.rules.capture*1000) return conclude(game,m,to,now,'capture',side);
      }
    }
    m.roundMs+=activeMs;
    if (m.roundMs>=cycle) {
      m.roundMs%=cycle;
      round(game,m,groups,now);
    }
  }
  if (wall>=m.endAt) return conclude(game,m,m.endAt,now,'draw');
  // Arrivals can hold from the next interval onward. Staging during the real
  // preparation window neither fires nor charges garrison upkeep.
  for (const c of units) if (c.status==='march' && now>=c.mission.nextAt && warActive(m)) {
    const mission=c.mission, side=m.sides.find(s=>s.allianceId===mission.allianceId);
    const warning=upkeepWarning(c,side);
    if (warning) { withdraw(game,c,now,warning);continue; }
    move(c,1);
    mission.nextAt+=cycle;
    if (mission.step===mission.steps) c.status='guard';
  }
}
