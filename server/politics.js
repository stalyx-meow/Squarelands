import {randomUUID} from 'node:crypto';
import {allianceOf} from '../shared/politics.js';
import {warAllianceLocked} from './war.js';
import {isOpen} from '../shared/league.js';
import {entry} from './league-treasury.js';
const fail=m=>{throw new Error(m);};
function removeMember(g,own,id,actor){
 const {projects,tenders}=g.state.league;
 if(warAllianceLocked(g,own.id,id))fail('请先结清战争职责 / Resolve military obligations first');
 const cities=new Set(g.state.cities.filter(c=>c.owner===id).map(c=>c.id));
 if(projects.some(p=>isOpen(p)&&p.allianceId===own.id&&(cities.has(p.cityId)||cities.has(p.to)))||
    tenders.some(t=>t.status==='open'&&t.allianceId===own.id&&cities.has(t.cityId)))fail('请先完成或取消该成员承办的工程与订单 / Close hosted projects and tenders first');
 for(const p of projects)if(p.allianceId===own.id && p.status==='voting')delete p.votes[id];
 own.members=own.members.filter(member=>member!==id);
 own.admins=own.admins.filter(member=>member!==id);
 entry(g,own.id,id===actor?['退出联盟','Left alliance']:['移出成员','Member removed'],actor,{memberId:id});
}
function disband(g,own){
 if(warAllianceLocked(g,own.id))fail('请先结清战争职责 / Resolve military obligations first');
 if(g.financeLeagueLocked?.(own.id))fail('请先结清工程债券 / Settle project bonds first');
 if(own.treasury)fail('请先分配金库余额 / Distribute the treasury first');
 const {projects,tenders,treaties}=g.state.league;
 if(projects.some(p=>p.allianceId===own.id&&isOpen(p)) || tenders.some(t=>t.status==='open'&&(t.allianceId===own.id||t.targetId===own.id)))fail('请先完成或取消工程与订单 / Close projects and tenders first');
 for(const t of treaties)if([t.from,t.to].includes(own.id)&&['active','proposed'].includes(t.status))t.status='ended';
 g.state.alliances=g.state.alliances.filter(a=>a.id!==own.id);
}
export function politicsAction(g,user,action,p){
 if(action==='playerColor'){if(typeof p.color!=='string'||!/^#[\da-f]{6}$/i.test(p.color))fail('颜色须为六位十六进制色值');g.state.profiles[user.id]={...g.state.profiles[user.id],color:p.color};return true;}
 if(!action.startsWith('alliance'))return false;
 const own=allianceOf(g.state,user.id);
 if(action==='allianceCreate'){
  if(own)fail('请先退出当前联盟');if(typeof p.name!=='string'||p.name.trim().length<2||p.name.trim().length>24)fail('联盟名称须为 2–24 字');
  if(g.state.alliances.some(a=>a.name.toLowerCase()===p.name.trim().toLowerCase()))fail('联盟名称已存在');
  g.state.alliances.push({id:randomUUID(),name:p.name.trim(),founder:user.id,treasury:0,admins:[],members:[user.id],internal:{tariff:0,discount:10},external:{}});return true;
 }
 const target=g.state.alliances.find(a=>a.id===p.allianceId);
 const join=a=>{if(own)fail('只能加入一个联盟');if(!a)fail('联盟不存在');if(a.members.length>=100)fail('联盟人数已满');a.members.push(user.id);delete a.external[user.id];for(const other of g.state.alliances){other.applications=(other.applications||[]).filter(id=>id!==user.id);other.invitations=(other.invitations||[]).filter(id=>id!==user.id);}};
 if(action==='allianceJoin'||action==='allianceApply'){if(own)fail('只能加入一个联盟');if(!target)fail('联盟不存在');target.applications=[...new Set([...(target.applications||[]),user.id])];return true;}
 if(action==='allianceCancelApplication'){if(!target)fail('联盟不存在');target.applications=(target.applications||[]).filter(id=>id!==user.id);return true;}
 if(action==='allianceAcceptInvite'){if(!target?.invitations?.includes(user.id))fail('邀请不存在或已撤回');join(target);return true;}
 if(action==='allianceDeclineInvite'){if(!target)fail('联盟不存在');target.invitations=(target.invitations||[]).filter(id=>id!==user.id);return true;}
 if(!own)fail('请先加入联盟');
 if(action==='allianceLeave'){if(own.founder===user.id)fail('创建者需先转让创建者身份或解散联盟');removeMember(g,own,user.id,user.id);return true;}
 if(action==='allianceDisband'){if(own.founder!==user.id)fail('只有创建者可以解散联盟');disband(g,own);return true;}
 if(action==='allianceAdmin'||action==='allianceFounder'){
  if(own.founder!==user.id)fail('只有创建者可以管理联盟管理员');if(!own.members.includes(p.playerId)||p.playerId===user.id)fail('请选择其他联盟成员');
  if(Object.hasOwn(g.state.bots?.factions||{},p.playerId))fail('人机不能担任联盟管理员 / AI cannot manage an alliance');
  entry(g,own.id,action==='allianceFounder'?['转让创建者','Leadership transferred']:p.value?['任命管理员','Manager appointed']:['撤销管理员','Manager demoted'],user.id,{memberId:p.playerId});
  if(action==='allianceFounder'){own.founder=p.playerId;own.admins=own.admins.filter(id=>id!==p.playerId);}
  else own.admins=p.value?[...new Set([...own.admins,p.playerId])]:own.admins.filter(id=>id!==p.playerId);return true;
 }
 if(![own.founder,...own.admins].includes(user.id))fail('需要联盟创建者或管理员权限');
 if(action==='allianceInvite'){if(!p.validPlayer&&!Object.hasOwn(g.state.bots?.factions||{},p.playerId))fail('目标玩家不存在');if(allianceOf(g.state,p.playerId))fail('目标玩家已有联盟');own.invitations=[...new Set([...(own.invitations||[]),p.playerId])];return true;}
 if(action==='allianceRevokeInvite'){own.invitations=(own.invitations||[]).filter(id=>id!==p.playerId);return true;}
 if(action==='allianceReview'){
  if(!own.applications?.includes(p.playerId))fail('申请不存在');
  if(p.accept){if(allianceOf(g.state,p.playerId))fail('目标玩家已有联盟');if(own.members.length>=100)fail('联盟人数已满');own.members.push(p.playerId);delete own.external[p.playerId];for(const a of g.state.alliances){a.applications=(a.applications||[]).filter(id=>id!==p.playerId);a.invitations=(a.invitations||[]).filter(id=>id!==p.playerId);}}
  else own.applications=own.applications.filter(id=>id!==p.playerId);return true;
 }
 if(action==='allianceKick'){if(!own.members.includes(p.playerId)||p.playerId===user.id||p.playerId===own.founder)fail('不能移除此成员');if(own.admins.includes(p.playerId)&&own.founder!==user.id)fail('只有创建者可以移出管理员');removeMember(g,own,p.playerId,user.id);return true;}
 if(action==='alliancePolicy'){
  if(!Number.isFinite(p.tariff)||p.tariff<0||p.tariff>g.config.trade.maxTariff)fail('税率超出服务器允许范围');
  if(p.playerId){if(own.members.includes(p.playerId))fail('联盟成员使用内部政策');if(!p.validPlayer&&!Object.hasOwn(g.state.bots?.factions||{},p.playerId))fail('目标玩家不存在');if(p.remove)delete own.external[p.playerId];else own.external[p.playerId]={embargo:!!p.embargo,tariff:p.tariff};}
  else {if(!Number.isFinite(p.discount)||p.discount<0||p.discount>50)fail('联盟交易优惠须为 0–50%');own.internal={tariff:p.tariff,discount:p.discount};}
  return true;
 }
 fail('未知联盟操作');
}
