import {randomUUID} from 'node:crypto';
import {PROGRAMS,RESEARCH_GOAL,LANDMARKS,LAUNCH_COST,projectTerms,isOpen,staffing,shortfall} from '../shared/league.js';
import {entry,fail,integer,leagueFunds,manager,source} from './league-treasury.js';
import {techIds} from './research.js';

const money=n=>Math.round(n*100)/100;
const reason=(p,zh,en)=>[`${p.name} · ${zh}`,`${LANDMARKS[p.type].name[1]} · ${en}`];
function audit(g,p,userId,zh,en,detail={}){
  entry(g,p.allianceId,reason(p,zh,en),userId,{projectId:p.id,...detail});
}

// Every source of funding, including proceeds of a bond, uses the same cap.
function readyToBuild(game,p) {
  if(staffing(p)!==p.workers || Object.keys(p.cost).some(k=>shortfall(p,k)>0))return;
  p.status='building';
  p.startedAt=game.now();
  audit(game,p,null,'开始施工','Construction started');
}
function fund(game,p,n,userId) {
  if(p.status!=='funding'||!Number.isFinite(n)||n<=0||money(n)!==n||n>shortfall(p,'money'))fail('工程资金超过预算 / Project budget exceeded');
  leagueFunds(game,p.allianceId,-n,reason(p,'金库拨款','Treasury funding'),userId);
  p.treasury=money(p.treasury+n);
  p.paid.money=money((p.paid.money||0)+n);
}
export function leagueBondPayment(game,p,n){
  fund(game,p,n,null);
  readyToBuild(game,p);
}

function ballot(game,own,p,userId,choice){
  if(p.status!=='voting'||!(p.type==='rail'?['valley','tunnel','no']:['yes','no']).includes(choice))fail('无法投票 / Invalid vote');
  p.votes[userId]=choice;
  audit(game,p,userId,'投票','Vote',{choice});
  const count=own.members.filter(id=>p.votes[id]===choice).length;
  if(count<=own.members.length/2)return;
  p.voters=[...own.members];
  p.decidedAt=game.now();
  if(choice==='no'){
    p.status='canceled';
    audit(game,p,null,'未通过表决','Rejected');
  }else{
    p.status='funding';
    if(p.type==='rail')p.route=choice;
    Object.assign(p,projectTerms(p.type,p.route,p.compact));
    audit(game,p,null,'表决通过','Vote passed');
  }
}

function propose(game,user,own,args){
  const {type,cityId,route='valley'}=args;
  if(typeof type!=='string'||!Object.hasOwn(LANDMARKS,type))fail('请选择工程 / Select a project');
  const c=source(game,user,cityId),x=args.x??c.x,y=args.y??c.y;
  if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||game.state.claims[`${x},${y}`]!==c.id)fail('请选择本城地块 / Choose a tile in the host city');
  const projects=game.state.league.projects;
  const existing=projects.filter(p=>p.status!=='canceled');
  if(existing.some(p=>p.x===x&&p.y===y))fail('此地已有工程，请另选地块 / Site occupied');
  if(existing.some(p=>p.type===type && (['university','expo','space'].includes(type)?p.allianceId===own.id:type==='rail'?([p.to,p.cityId].includes(cityId)&&[p.to,p.cityId].includes(args.to)):p.cityId===cityId)))fail('该工程已有立项 / Project already exists');
  if(existing.filter(p=>isOpen(p)&&p.allianceId===own.id).length>=8)fail('最多同时建设 8 项工程 / Eight active projects allowed');
  let to;
  if(type==='rail'){
    to=game.state.cities.find(other=>other.id===args.to && other.id!==c.id && !other.readyAt && !other.salePrice && own.members.includes(other.owner));
    if(!to||!['valley','tunnel'].includes(route))fail('请指定另一座盟城和线路 / Choose another member city and a route');
  }
  if(type==='university'&&!c.buildings.some(b=>b.type==='school'&&!b.readyAt))fail('此城需要一所建成的学校 / School required at host');
  if(type==='space'&&!['automation','aviation'].every(t=>techIds(game,user.id).includes(t)))fail('需要自动化生产和航空科技 / Automation and Aviation required');
  const compact=own.members.length<=2;
  const p={id:randomUUID(),name:LANDMARKS[type].name[0],type,allianceId:own.id,allianceName:own.name,host:c.name,cityId,x,y,
    ...(to?{to:to.id,destination:to.name,route}:{}),compact,...projectTerms(type,route,compact),proposer:user.id,
    createdAt:game.now(),dueAt:game.now()+3600000,status:'voting',votes:{},contributors:[],paid:{},treasury:0,progress:0};
  projects.unshift(p);
  audit(game,p,user.id,'提案','Proposed',{cityId,x,y});
  ballot(game,own,p,user.id,to?route:'yes');
  return {projectId:p.id};
}

// An awarded lot belongs to its buyer. On cancellation its materials go back to
// the host, while the builder keeps payment and the authorship of the work.
export function projectDelivery(game,p,c,cost,workers=0,contractor){
  if(p.status!=='funding')fail('该工程未开放捐助 / Funding closed');
  for(const [k,n] of Object.entries(cost)){
    if(!Object.hasOwn(p.cost,k)||!integer(n)||n>shortfall(p,k))fail('捐助超出剩余预算 / Contribution exceeds remaining budget');
  }
  const owner=contractor?.owner??c.owner;
  if(!contractor)game.pay(c,cost,'league');
  let item=p.contributors.find(d=>d.cityId===c.id && d.owner===owner && !!d.contract===!!contractor);
  if(!item){
    item={owner,name:contractor?.ownerName??c.ownerName,cityId:c.id,cityName:c.name,cost:{},workers:0,...(contractor?{contract:true}:{})};
    p.contributors.push(item);
  }
  for(const [k,n] of Object.entries(cost)){
    item.cost[k]=(item.cost[k]||0)+n;
    p.paid[k]=money((p.paid[k]||0)+n);
  }
  item.workers+=workers;
  audit(game,p,owner,contractor?'承包交付':'投入工程',contractor?'Contract delivery':'Contribution',{cost:{...cost},workers,cityId:c.id});
  readyToBuild(game,p);
}
function contribute(game,user,own,p,args){
  if(p.status!=='funding')fail('该工程未开放捐助 / Funding closed');
  const {workers=0,cost={},treasury=0}=args;
  if(!integer(workers,0)||!cost||typeof cost!=='object'||Array.isArray(cost)||!Number.isFinite(treasury)||treasury<0)fail('投入无效 / Invalid contribution');
  if(!workers&&!Object.keys(cost).length&&!treasury)fail('请填写投入数量 / Enter a contribution');
  if(treasury){manager(own,user.id);fund(game,p,treasury,user.id);}
  if(!workers&&!Object.keys(cost).length){readyToBuild(game,p);return;}
  const c=source(game,user,args.cityId);
  if(staffing(p)+workers>p.workers||workers>game.constructionAvailable(c))fail('超出工程需求或可用工人数 / Insufficient workers or labor cap exceeded');
  projectDelivery(game,p,c,cost,workers);
}

function cancel(game,user,own,p){
  if(!isOpen(p))fail('工程已结束 / Project closed');
  const sites=game.state.cities.filter(c=>c.id===p.cityId||c.id===p.to);
  if(!sites.some(c=>c.owner===user.id))manager(own,user.id);
  if(game.state.league.tenders.some(t=>t.projectId===p.id&&t.status==='open'))fail('请先撤销未完成的工程招标 / Close outstanding tenders first');
  for(const d of p.contributors){
    const c=game.state.cities.find(c=>c.id===d.cityId);
    if(!c||(!d.contract&&d.owner!==c.owner))fail('退款城市已变化 / Refund city changed');
    for(const [k,n] of Object.entries(d.cost))game.credit(c,k,n,'escrow');
    audit(game,p,c.owner,'退回投入','Contribution returned',{cityId:c.id,cost:{...d.cost},workers:d.workers});
  }
  if(p.treasury)leagueFunds(game,own.id,p.treasury,reason(p,'退回拨款','Funding returned'),user.id);
  p.status='canceled';p.canceledAt=game.now();
  audit(game,p,user.id,'取消工程','Canceled');
}
export function projectsAction(game,user,own,action,args){
  if(!own)fail('请先加入联盟 / Join an alliance first');
  if(action==='leagueProject')return propose(game,user,own,args);
  const p=game.state.league.projects.find(p=>p.allianceId===own.id && p.id===args.projectId);
  if(!p)fail('找不到本联盟的工程 / Project unavailable');
  if(action==='leagueVote')return ballot(game,own,p,user.id,args.choice);
  if(action==='leagueContribute')return contribute(game,user,own,p,args);
  if(action==='leagueCancel')return cancel(game,user,own,p);
  if(action==='leagueStudy'&&p.type==='university'&&p.status==='complete'){
    const {topic,cityId}=args, city=source(game,user,cityId);
    if(typeof topic!=='string'||!Object.hasOwn(PROGRAMS,topic))fail('课题无效 / Invalid research program');
    if(!city.buildings.some(b=>b.type==='laboratory'&&!b.readyAt))fail('需要实验室 / Laboratory required');
    const programs=p.programs??={};
    if(programs[topic]?.completedAt)fail('联合研究已完成 / Program completed');
    if(Object.values(programs).some(v=>!v.completedAt&&v.teams[cityId]))fail('本城已参与联合研究 / City already participating');
    game.pay(city,{money:60,chips:1},'research');
    const study=programs[topic]??={progress:0,teams:{}};
    study.teams[cityId]={owner:user.id,name:user.username,at:game.now(),work:0};
    audit(game,p,user.id,'参与联合研究','Joined research',{cityId,topic});
    return;
  }
  if(action==='leagueLaunch'&&p.type==='space'&&p.status==='complete'){
    if((p.launchAt||0)>game.now())fail('发射台冷却中 / Launch pad cooling down');
    const city=source(game,user,args.cityId);
    game.pay(city,LAUNCH_COST,'league');
    leagueFunds(game,own.id,1400,reason(p,'卫星发射','Satellite launch'),user.id);
    p.launchAt=game.now()+600000;
    p.launches=(p.launches||0)+1;
    game.log(`${own.name} · ${city.name} 完成第 ${p.launches} 次卫星发射`);
    return;
  }
  fail('无效的工程操作 / Invalid project action');
}
// Only operating labs contribute. A city can work on a single joint topic at once.
export function advanceUniversity(game,now,elapsed,labs){
  for(const p of game.state.league.projects){
    if(!p.programs)continue;
    const a=game.state.alliances.find(a=>a.id===p.allianceId);
    if(!a)continue;
    for(const [topic,study] of Object.entries(p.programs)){
      if(study.completedAt)continue;
      for(const [cityId,team] of Object.entries(study.teams)){
        const campus=labs.get(cityId);
        if(!campus||campus.owner!==team.owner||!a.members.includes(team.owner)){delete study.teams[cityId];continue;}
        const amount=Math.min(RESEARCH_GOAL-study.progress,Math.min(3,campus.lab)*Math.min(elapsed,Math.max(0,(now-team.at)/1000)));
        team.work+=amount;
        study.progress+=amount;
      }
      if(study.progress>=RESEARCH_GOAL){
        study.completedAt=now;
        audit(game,p,null,'完成联合研究','Joint research completed',{topic});
        const [name,nameEn]=PROGRAMS[topic].name;
        game.chronicle('milestone',{name,nameEn,allianceId:a.id,x:p.x,y:p.y});
      }
    }
  }
}
export function advanceProjects(game,now,elapsed){
  for(const p of game.state.league.projects){
    if(p.status!=='building')continue;
    p.progress=Math.min(p.required,p.progress+Math.max(0,Math.min(elapsed,(now-p.startedAt)/1000)));
    if(p.progress<p.required)continue;
    p.status='complete';p.completedAt=now;
    audit(game,p,null,'竣工','Completed');
    game.log(`${p.allianceName} · ${p.host} 建成${p.name}`);
    game.chronicle?.('project',{projectId:p.id,id:p.id,name:p.name,x:p.x,y:p.y,allianceId:p.allianceId,contributors:p.contributors});
    for(const c of p.contributors){
      const credits=Object.entries(c.cost).reduce((sum,[k,n])=>sum+n*(game.config.prices[k]||1),c.workers*50);
      game.merit?.(c.owner,'builder',credits/100);
    }
  }
}
