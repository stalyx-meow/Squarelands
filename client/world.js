import { installLiving } from './living.js';
import { installBank } from './bank.js';
import { HONORS, GOALS, CHRONICLES } from '/shared/seasons.js';
import { LANDMARKS, CHOICES } from '/shared/league.js';
import { RESOURCES } from '/shared/config.js';

export function installAlmanac(ui) {
  const {$,getState,act,api,openDialog,closeDialog,language,locate,now,toast,escape:esc}=ui;
  const number=n=>Number(n).toLocaleString(language(),{maximumFractionDigits:2});
  const living=installLiving(ui), bank=installBank(ui);
  const t=(zh,en)=>language()==='en'?en:zh;
  const label=k=>globalThis.SquarelandsI18n.translate(RESOURCES[k][0],language());
  const time=at=>new Date(at).toLocaleString(language(),{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const sections={living:['季节与民生','City life'],bank:['银行与投资','Bank'],honors:['赛季荣誉','Honors'],history:['世界历史','History']};
  let section='living', older=[], more=true, seed, user, loading=false;
  function render(){
    const panel=$('#atlas-panel'),state=getState();
    if(seed!==state.world.seed||user!==state.user.id){older=[];more=true;seed=state.world.seed;user=state.user.id;}
    panel.innerHTML=`<div class="tabs">${Object.entries(sections).map(([key,name])=>`<button class="${section===key?'active':''}" data-world-section="${key}">${t(...name)}</button>`).join('')}</div><div id="world-content"></div>`;
    for(const button of panel.querySelectorAll('[data-world-section]'))button.onclick=()=>ui.openWorld(button.dataset.worldSection);
    const content=$('#world-content');
    if(section==='living')living.render(content);
    if(section==='bank')bank.render(content);
    if(section==='honors')honors(content,state);
    if(section==='history')history(content,state.seasons);
  }
  function honors(panel,state) {
    const s=state.seasons, goal=GOALS[s.goal], progress=s.progress[s.goal]||0;
    const mins=Math.max(0,Math.ceil((s.endAt-now())/60000));
    const left=mins>=1440?`${Math.floor(mins/1440)} ${t('天','d')} ${Math.floor(mins%1440/60)} h`:mins>1?`${mins} min`:`${Math.max(0,Math.ceil((s.endAt-now())/1000))} s`;
    const pct=n=>Math.round(100*n)+'%';
    const wins=a=>Object.entries(a.awards).filter(([,list])=>list.length).map(([k,list])=>`${t(...HONORS[k])} · ${list.map(v=>esc(v.name)).join(', ')}`).join('　/　');
    panel.innerHTML=`<div class="world-banner"><div><small>${t('经济赛季','Economic season')} · ${t('距结算','Ends in')} ${left}</small><h2>${t(`第 ${s.number} 季`,`Season ${s.number}`)}</h2>
      ${t('每 30 个模拟日结算。城市与资产跨季保留。','Every 30 simulation days. Cities and assets carry over.')}</div>
      <div>${s.titles.length?`<button id="wear-title" class="outline">${s.badges[user]?t(...HONORS[s.badges[user]]):t('佩戴称号','Equip title')}</button>`:''}
      ${state.user.role==='root'?`<button id="world-goal" class="outline">${t('设置世界目标','Set world goal')}</button>`:''}</div></div>
      ${goal?`<article class="world-goal"><b>${t(...goal.name)}</b> · ${number(progress)} ${t(...goal.unit)}<div>${goal.steps.map(n=>`<span class="${n<=progress?'reached':''}">${n<=progress?'✓ ':''}${n}</span>`).join('')}</div></article>`:''}
      <p class="muted">${t('得分 = 贡献 ×（80% + 15% × 用工效率 + 5% × 城市总等级增长率）。同一对玩家、同一物资每季只认首次交付，双向合算。宜居榜至少观察 1 分钟。','Score = contribution × (80% + 15% × labor efficiency + 5% × growth in total city levels). Only the first delivery per player pair and good counts, in either direction. Livability needs a minute of observations.')}</p>
      <div class="honor-grid">${Object.entries(HONORS).map(([k,title])=>`<article class="info-card"><h3><span class="medallion ${k}">◆</span>${t(...title)}</h3><small>${t(title[2],title[3])}</small>
      ${s.boards[k].map(v=>`<div class="world-ranking${v.owner===user?' mine':''}"><b>${esc(v.name)}</b><strong>${number(v.score)}</strong><small>${t('贡献','Base')} ${number(v.value)} · ${t('效率','Efficiency')} ${pct(v.efficiency)} · ${t('成长','Growth')} ${pct(v.growth)}</small></div>`).join('')||`<p class="muted">${t('本季暂无记录','No entries yet')}</p>`}</article>`).join('')}</div>
      ${s.archives.length?`<h2 class="panel-title spaced">${t('历季荣誉','Past winners')}</h2>`:''}
      ${s.archives.map(a=>`<div class="world-entry"><b>${t(`第 ${a.number} 季`,`Season ${a.number}`)}</b><div>${wins(a)||t('空缺','No awards')}${a.goal?`<br>${t(...GOALS[a.goal].name)} · ${t('达成阶段','Stages reached')} ${a.stage}/3`:''}</div></div>`).join('')}`;
    if($('#world-goal'))$('#world-goal').onclick=()=>{
      openDialog(`<section data-no-i18n><h2>${t('世界目标','World goal')}</h2><p>${t('每位玩家按本季个人进度完成三个阶段。更换目标保留所有进度，不影响城市和资产。','Each player has three milestones. Switching goals preserves progress, cities and assets.')}</p>
        ${Object.entries(GOALS).map(([k,g])=>`<button class="outline full spaced" data-goal="${k}">${t(...g.name)} · ${g.steps.join(' / ')} ${t(...g.unit)}</button>`).join('')}<button class="outline full spaced" data-goal="">${t('关闭目标','Disable goal')}</button></section>`);
      for(const b of document.querySelectorAll('[data-goal]'))b.onclick=async()=>{if(await act('seasonGoal',{goal:b.dataset.goal||null}))closeDialog();};
    };
    if($('#wear-title'))$('#wear-title').onclick=()=>{
      openDialog(`<section data-no-i18n><h2>${t('地图荣誉徽章','Map badge')}</h2>${s.titles.map(k=>`<button class="outline full spaced" data-badge="${k}"><span class="medallion ${k}">◆</span>${t(...HONORS[k])}</button>`).join('')}<button class="outline full spaced" data-badge="">${t('取下','Unequip')}</button></section>`);
      for(const b of document.querySelectorAll('[data-badge]'))b.onclick=async()=>{if(await act('seasonWear',{badge:b.dataset.badge||null}))closeDialog();};
    };
  }
  function history(panel,s) {
    const events=[...new Map([...s.history,...older].map(e=>[e.id,e])).values()];
    panel.innerHTML=`<div class="world-banner"><div><small>${t('按模拟时间排列','Simulation timeline')}</small><h2>${t('方域大事记','World chronicle')}</h2></div><span>${t('第','Season ')}${s.number}${t(' 赛季','')}</span></div>
      ${events.map((e,i)=>`<div class="world-entry"><small>${time(e.at)}</small><div><span class="tag">${t(...CHRONICLES[e.kind])}</span> <b>${esc(t(e.name,e.nameEn))}</b> ${esc(e.participant||'')}
      ${e.description?`<p>${esc(t(e.description,e.descriptionEn||e.description))}</p>`:''}</div>
      ${Number.isFinite(e.x)?`<button class="outline" data-visit="${i}">${t('定位','Locate')} ${e.x}, ${e.y}</button>`:''}</div>`).join('')||`<p>${t('第一座城市将在这里留下记录。','Found a city to begin the chronicle.')}</p>`}
      ${s.older&&more?`<button id="older-history" class="outline full spaced" ${loading?'disabled':''}>${t('更早的记录','Earlier entries')}</button>`:''}`;
    for(const b of panel.querySelectorAll('[data-visit]'))b.onclick=()=>{const {x,y}=events[b.dataset.visit];locate(x,y);};
    if($('#older-history'))$('#older-history').onclick=async()=>{
      if(loading)return;
      loading=true;
      try {
        const {result}=await api('/api/action',{action:'seasonHistory',before:events.at(-1).id});
        older=events.concat(result);more=result.length===50;
      }catch(e){toast(e.message,true);}finally{loading=false;if(section==='history')render();}
    };
  }
  function landmark({x,y}) {
    const p=getState().league.projects.find(v=>v.x===x&&v.y===y&&v.status==='complete');
    if(!p)return;
    const name=t(...LANDMARKS[p.type].name);
    $('#inspector').insertAdjacentHTML('afterbegin',`<button class="outline full" id="monument" data-no-i18n>${name} · ${t('建设记录','Builders')}</button>`);
    $('#monument').onclick=()=>{
      const votes=Object.values(p.votes||{});
      openDialog(`<section data-no-i18n><h2>${name}</h2><p>${esc(p.allianceName)} · ${esc(p.host)} ${p.destination?' → '+esc(p.destination):''}</p><p>${t(...LANDMARKS[p.type].benefit)}</p>
        ${[['提案','Proposal',p.createdAt],['开工','Construction',p.startedAt],['竣工','Completion',p.completedAt]].map(([zh,en,at])=>`<div class="detail-row">${t(zh,en)} <b>${time(at)}</b></div>`).join('')}
        <p>${Object.keys(CHOICES).filter(k=>votes.includes(k)).map(k=>t(...CHOICES[k])+' × '+votes.filter(v=>v===k).length).join(' · ')}</p>
        <h3>${t('建设者','Builders')}</h3>${p.contributors.map(v=>`<p><b>${esc(v.name)}</b> · ${esc(v.cityName)}<br>${[...Object.entries(v.cost).map(([k,n])=>label(k)+' '+n),...(v.workers?[t('工人','Workers')+' '+v.workers]:[])].join(' · ')}</p>`).join('')}
        ${p.treasury?`<p>${t('公共资金','Public funds')} ${number(p.treasury)}</p>`:''}</section>`);
    };
  }
  return {render,landmark,select:key=>{section=Object.hasOwn(sections,key)?key:'living';}};
}
