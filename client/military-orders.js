import { ESCORT_CARGO } from '/shared/military.js';
import { warLease } from '/shared/war.js';

// A map draft is local. Only the confirm button can send a militaryOrder.
export function installOrders(ui) {
  const { $, escape:esc, ownCities, cityBy, map, state, getState, corpsBy, policy, send, focus,
    quote, openDialog, closeDialog, row, cost, position, t, targetName, status, reason, toast }=ui;
  $('#world-panel').insertAdjacentHTML('beforeend', '<aside id="military-plan" class="paper" data-no-i18n hidden></aside>');
  const panel=$('#military-plan');
  let plan=null, lastMarkup;
  const active=()=>!!plan;
  const free=c=>c?.status==='idle' && !warLease(getState(),c.id);
  const targets=kind=>kind==='guard'?ownCities().filter(c=>!c.readyAt&&!c.salePrice):state().targets;
  function cancel() {
    if(!plan) return;
    plan=null;
    panel.hidden=true;
    panel.replaceChildren();
    lastMarkup=null;
    map.drawMilitary(null);
  }
  function dismiss() {
    cancel();
    // Restore the tutorial and planning controls without waiting for a poll.
    ui.showTab('world');
  }
  function choices(corps,kind,target) {
    openDialog(`<section class="mil-dialog" data-no-i18n><h2>${t('选择军团','Select corps')}</h2>
      ${target?`<p>${targetName(target)} ${position(target)}</p>`:''}
      ${corps.map(c=>`<button class="mil-choice outline" data-mil-choose="${c.id}" ${!free(c)?'disabled':''}>
        <strong>${esc(c.name)}</strong><span>${esc(cityBy(c.cityId)?.name)} · ${c.count} / ${c.capacity} · ${warLease(getState(),c.id)?t('已授权参战','Pledged'):status(c)}</span></button>`).join('')}
      ${!corps.length?`<p>${t('需要一支待命军团。可到军团页招募，或等待现有军团返回。','An idle corps is required. Recruit a corps or wait for one to return.')}</p>`:''}
      <button class="outline full spaced" id="mil-go-roster">${t('前往我的军团','Go to my corps')}</button></section>`);
    $('#mil-go-roster').onclick=()=>{closeDialog();ui.roster();};
    for(const b of document.querySelectorAll('[data-mil-choose]')) b.onclick=()=>{
      closeDialog();
      const c=corpsBy(b.dataset.milChoose);
      if (free(c)) start(c,kind,target);
      else ui.roster();
    };
  }
  function choose(kind,target) {
    const idle=state().corps.filter(free);
    if (idle.length===1) start(idle[0],kind,target);
    else choices(idle,kind,target);
  }
  function select(x,y) {
    if (!state()?.enabled || !map.militaryActive()) return false;
    const at=p=>p.x===x && p.y===y;
    const camp=state().targets.find(at);
    const city=targets('guard').find(at);
    if (plan) {
      if (camp) preview(plan.kind==='guard'?'attack':plan.kind,camp);
      else if(city) preview('guard',city);
      else toast(t('请选择中立据点或自己的城市。','Select a neutral outpost or one of your cities.'),true);
      return true;
    }
    const corps=state().corps.filter(at);
    if(corps.length===1 && free(corps[0])) start(corps[0]);
    else if(corps.length) choices(corps);
    else if(camp) choose('attack',camp);
    else return false;
    return true;
  }
  function start(c,kind='attack',target) {
    if (!free(c)) return;
    focus(c);
    plan={corpsId:c.id,kind};
    panel.hidden=false;
    preview(kind,target);
  }
  async function preview(kind,target) {
    const c=corpsBy(plan.corpsId);
    if (!free(c)) return cancel();
    const dest=target || targets(kind)[0];
    const draft=plan={corpsId:c.id,kind,targetId:dest?.id};
    map.drawMilitary(null);
    render('world');
    if (!dest || draft!==plan) return;
    try {
      const q=await quote({kind,corpsId:c.id,targetId:dest.id});
      if (draft!==plan) return;
      draft.q=q;
      map.drawMilitary({corpsId:c.id,from:{x:c.x,y:c.y},to:q.target,path:q.path});
      render('world');
      if(plan===draft) map.fitRoute(q.path);
    } catch(error) {
      if (draft!==plan) return;
      draft.error=error.message;
      render('world');
    }
  }
  function details(c) {
    const {q,kind,targetId,error}=plan;
    if(error) return `<p class="danger">${reason(error)}</p>`;
    if(!targetId) return `<p>${t('当前没有可选目标。','No eligible targets.')}</p>`;
    if(!q) return `<p>${t('正在核算行军路线…','Calculating route…')}</p>`;
    const warnings=[];
    if(q.upkeep>c.policy.budget) warnings.push(t('军费超出方针预算','Upkeep above budget'));
    if(!c.morale||c.morale<c.policy.minMorale || c.count*100<c.capacity*c.policy.minStrength)
      warnings.push(t('士气或兵力不足，请先补充','Replenish troops or morale before deploying'));
    if(q.cycles<=q.steps) warnings.push(t('携粮不足，途中需要补给','Rations require resupply'));
    if(q.target.power>c.count) warnings.push(t('敌方战力高于当前兵力','Outnumbered'));
    return `<div class="mil-route">
      <strong>${esc(cityBy(c.cityId).name)} → ${targetName(q.target)}</strong>
      ${row(t('路线 / 预计抵达','Route / arrival'),`${q.path.length-1} ${t('格','tiles')} · ${q.seconds} s`)}
      ${row(t('携粮 / 行军周期','Rations / march cycles'),q.cycles+' / '+q.steps)}
      ${row(t('军费 / 周期预算','Cost / budget per cycle'),q.upkeep+' / '+c.policy.budget)}
      ${kind==='guard'? row(t('预计抵达并驻防一周期','Arrival + first guard cycle'),q.expense):
      row(t('预计军费 / 奖励','Est. upkeep / reward'),q.expense+' / +'+q.reward)}
      ${warnings.length?`<div class="danger">${warnings.join(' · ')}</div>`:''}
      </div>`;
  }
  function instructions(kind) {
    if (kind==='escort') return `<div class="mil-escort-note">
      <p>${t('邀请他人送货，货到出发','Depart on delivery')}</p>${cost(ESCORT_CARGO)}</div>`;
    if (kind==='guard') return `<p>${t('持续驻防至主动召回或触发撤退。','Stays until recalled or a retreat is triggered.')}</p>`;
    return `<p>${t('点选地图或下方目标，确认前不出发。','Pick a target on the map or below. Confirm to deploy.')}</p>`;
  }
  function render(tab) {
    if (!plan) return;
    const c=corpsBy(plan.corpsId);
    if(tab!=='world' || !map.militaryActive() || !free(c)) return cancel();
    const {kind,targetId,q}=plan;
    const options=targets(kind);
    const kinds=[['attack',t('挑战据点','Outpost')],['escort',t('护送','Escort')],['guard',t('驻防','Guard')]];
    if(targetId && !options.some(o=>o.id===targetId)) {
      toast(t('所选目标已变化，已取消预览。','Target changed. Preview canceled.'),true);
      return cancel();
    }
    const html=`<header><h3>${esc(c.name)} · ${c.count} ${t('人','troops')}</h3>
      <button class="outline" data-mil-policy="${c.id}" ${getState().paused?'disabled':''}>${t('方针','Policy')}</button></header>
      <div class="mil-kinds">${kinds.map(([id,label])=>`<button aria-pressed="${kind===id}" data-mil-kind="${id}">${label}</button>`).join('')}</div>
      <div class="mil-plan-body">
        ${instructions(kind)}
        <div class="mil-targets">${options.map(p=>`<button data-mil-target="${p.id}" aria-pressed="${p.id===targetId}">
          <b>${targetName(p)}</b><small>${position(p)}${kind==='guard'?'':' · '+t('战力','Power')+' '+(kind==='escort'?Math.ceil(p.power*.65):p.power)}</small></button>`).join('')}</div>
        <div aria-live="polite">${details(c)}</div>
      </div>
      <footer><button id="mil-cancel-order" class="outline">${t('取消','Cancel')}</button>
      <button id="mil-confirm-order" class="primary" ${!q||getState().paused?'disabled':''}>${getState().paused?t('世界已暂停','World paused'):
        kind==='escort'?t('发布护送邀请','Invite partner'):kind==='guard'?t('确认驻防','Post guard'):t('确认出征','Deploy')}</button></footer>`;
    if (html===lastMarkup) return;
    const scroll=panel.querySelector('.mil-plan-body')?.scrollTop||0;
    panel.innerHTML=lastMarkup=html;
    panel.querySelector('.mil-plan-body').scrollTop=scroll;
  }
  panel.onclick=e=>{
    const b=e.target.closest('button');
    if(!b || !plan || b.disabled) return;
    const {kind,targetId,corpsId}=plan;
    if(b.id==='mil-cancel-order') return dismiss();
    if(b.dataset.milPolicy) return policy(corpsBy(corpsId));
    if(b.dataset.milKind) {
      const next=b.dataset.milKind;
      return preview(next,targets(next).find(p=>p.id===targetId));
    }
    if(b.dataset.milTarget) return preview(kind,targets(kind).find(p=>p.id===b.dataset.milTarget));
    if(b.id==='mil-confirm-order' && plan.q) {
      send(b,'militaryOrder',{kind,targetId,corpsId},kind==='escort'?t('护送邀请已发布','Invitation posted'):t('任务已下达','Mission accepted'),
        ()=>{cancel();ui.roster();});
    }
  };
  function refresh() {
    if(plan) preview(plan.kind,targets(plan.kind).find(p=>p.id===plan.targetId));
  }
  return {start,render,active,cancel,dismiss,choose,select,refresh};
}
