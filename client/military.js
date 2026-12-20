import { DEFAULT_POLICY, foodPerCycle, foodCapacity, equipmentCapacity, upkeep, replenishmentCost } from '/shared/military.js';
import { RESOURCES } from '/shared/config.js';
import { paintBuildings } from './icons.js';
import { resourceIcon } from './market.js';
import { installOrders } from './military-orders.js';
import { installWar } from './war.js';
import { warActive, warLease } from '/shared/war.js';

const fmt = n => Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const position = point => `(${point.x}, ${point.y})`;
const building = type => `<canvas width="64" height="64" data-art="${type}" aria-hidden="true"></canvas>`;
const badge = `<svg class="mil-badge" viewBox="0 0 20 22" shape-rendering="crispEdges" aria-hidden="true">
  <path fill="#22344b" d="M8 0h4v1h3v1h4v11h-1v3h-2v2h-2v2h-2v1H8v-1H6v-2H4v-2H2v-3H1V2h4V1h3Z"/>
  <path fill="#ffca4d" d="M8 2h4v1h3v1h2v9h-1v2h-2v2h-2v1H8v-1H6v-2H4v-2H3V4h2V3h3Z"/>
  <path fill="#176856" d="M8 4h4v1h4v7h-1v2h-2v2h-2v1H9v-1H7v-2H5v-2H4V5h4Z"/>
  <path fill="#2b9278" d="M8 4h2v13H9v-1H7v-2H5v-2H4V5h4Z"/><path fill="#fff0ae" d="M9 6h2v2h1v1h2v2h-2v1h-1v2H9v-2H8v-1H6V9h2V8h1Z"/>
</svg>`;

export function installMilitary(ui) {
  const { $, act, api, current, ownCities, cityBy, getState, language, escape:esc,
    now, map, showTab, openDialog, closeDialog, clearSelection, selectCity, planning, openTransfer, toast } = ui;
  const panel = $('#military-panel');
  const t = (zh,en) => language()==='en' ? en : zh;
  const translate = zh => globalThis.SquarelandsI18n.translate(zh,language());
  const state = () => getState().military;
  const corpsBy = id => state().corps.find(c=>c.id===id);
  const targetName = point => esc(t(point.name,point.nameEn || point.name));
  const missionName = kind => ({attack:t('挑战据点','Outpost raid'), guard:t('驻防','Garrison'), escort:t('护送商队','Escort'),war:t('据点争夺','Outpost campaign')})[kind];
  const status = c => ({idle:t('待命','Ready'), waiting:c.mission?.supplyAt?t('补给在途','In transit'):t('等待接单','Seeking partner'),
    march:t('行军中','Marching'), fight:t('交战中','In battle'), guard:t('驻防中','On watch'), return:t('返程中','Returning')})[c.status];
  const resources = goods => Object.entries(goods).map(([key,n])=>
    `<span>${resourceIcon(key)}${esc(translate(RESOURCES[key][0]))} <b>${fmt(n)}</b></span>`).join('');
  const cost = goods => `<div class="mil-cargo">${resources(goods)}</div>`;
  const quote = async data => (await api('/api/action',{action:'militaryPreview',...data})).result;
  const reason = message => {
    if(Array.isArray(message)) return esc(t(...message));
    const parts=String(message||'').split(' / ');
    return esc(parts.length===2?t(...parts):translate(parts[0]));
  };
  const row = (label,value) => `<div class="detail-row"><span>${label}</span><strong>${value}</strong></div>`;
  const disabled = condition => condition ? 'disabled' : '';
  const busy = () => getState().paused;
  const secs = time => Math.max(0,Math.ceil((time-now())/1000))+' s';
  let section='corps', previous='', sending=false;
  async function send(button, action, data, message, done=closeDialog) {
    if (sending) return;
    sending=true;
    button.disabled=true;
    try {
      if (await act(action,data,message) && getState()?.military?.enabled) done();
    } finally {
      sending=false;
      button.disabled=false;
    }
  }

  function rosterStatus(c) {
    const m=c.mission;
    if (!m) return `<p>${t('每周期军费','Active cost / cycle')} ${upkeep(c.count)} / ${fmt(c.policy.budget)} · ${t('待命免军费','No idle upkeep')}</p>`;
    const route = m.kind==='war' ? t('军费由联盟承担，前往「联盟战争」查看战况。','Upkeep paid by the alliance. Open Wars for the battle report.') :
      m.supplyAt ? t('补给抵达','Delivery')+' · '+secs(m.supplyAt) :
      c.status==='waiting' ? t('已发布护送邀请，等待另一位玩家送货。','A partner can now deliver the cargo.') :
      `${t('已用军费','Spent')} ${fmt(m.spent)} · ${t('下次结算','Next step')} ${secs(m.nextAt)}`;
    return `<div class="mil-mission">
      <div class="row-between"><strong>${missionName(m.kind)} · ${targetName(m.target)}</strong>
      ${['march','return'].includes(c.status)?`<span>${c.status==='return'?m.steps-m.step:m.step} / ${m.steps}</span>`:''}</div>
      ${['march','return'].includes(c.status)?`<progress aria-label="${status(c)}" value="${c.status==='return'?m.steps-m.step:m.step}" max="${m.steps}"></progress>`:''}
      <small>${route}${m.partner?' · '+esc(m.partner):''}</small>
      ${m.inbound?`<div>${esc(cityBy(m.supplyFrom)?.name)} → ${esc(cityBy(m.supplyTo||c.cityId)?.name)} ${cost(m.inbound)}</div>`:''}
      ${m.shortage?`<div class="danger">${reason(m.shortage)}</div>`:''}
      ${m.reason?`<div>${reason(m.reason)}</div>`:''}</div>`;
  }

  function unit(c) {
    const idle=c.status==='idle', full=!Object.values(replenishmentCost(c)).some(Boolean);
    const pledged=warLease(getState(),c.id);
    const stats = [
      [t('兵力','Troops'), c.count, c.capacity, c.policy.minStrength],
      [t('士气','Morale'), c.morale, 100, c.policy.minMorale],
      [t('粮食','Food'), c.food, foodCapacity(c.capacity), c.policy.minSupply],
      [t('装备','Gear'), c.equipment, equipmentCapacity(c.capacity), 0]
    ];
    return `<article class="info-card mil-unit">
      <header>${badge}<div><h3>${esc(c.name)}</h3><small>${esc(cityBy(c.cityId)?.name)} · ${t('步兵','Infantry')}</small></div>
      <button class="mil-position" data-mil-find="${c.id}">${t('定位','Locate')} ${position(c)}</button></header>
      <div class="mil-stats">${stats.map(([label,value,max,min])=>`<div class="${value*100<max*min||!value?'danger':''}">
        <span>${label}</span><strong>${value}${max===100?'%':`<small> / ${max}</small>`}</strong>
        <progress aria-label="${label}" max="${max}" value="${value}"></progress></div>`).join('')}</div>
      <div><span class="tag ${c.status==='return'?'mil-warn':''}">${status(c)}</span>
        <small>${t('随军粮食还可维持','Rations for')} ${Math.floor(c.food/foodPerCycle(c.count))} ${t('周期','cycles')}</small></div>
      ${rosterStatus(c)}
      <div class="mil-actions">
        ${idle ? `${pledged?`<button class="primary" data-mil-tab="war">${t('参战授权','War pledge')}</button>`:`<button class="primary" data-mil-order="${c.id}" ${disabled(busy())}>${t('下达任务','Plan mission')}</button>`}
        <button class="outline" data-mil-restock="${c.id}" ${disabled(busy()||full)}>${full?t('已满编','Full strength'):t('补充','Replenish')}</button>` :
        c.status!=='return'?`<button class="outline danger" data-mil-recall="${c.id}" ${disabled(busy())}>${c.status==='waiting'?t('取消护送','Cancel escort'):t('撤回军团','Recall')}</button>`:''}
        <button class="outline" data-mil-policy="${c.id}" ${disabled(busy())}>${t('方针','Policy')}</button>
        ${idle?`<button class="danger" data-mil-disband="${c.id}" ${disabled(busy()||pledged)}>${t('解散','Disband')}</button>`:''}
      </div></article>`;
  }

  function roster() {
    const c=current(), {corps}=state();
    const barracks=c.buildings.find(b=>b.type==='barracks'&&!b.readyAt);
    const ready=!c.readyAt&&!c.salePrice&&barracks;
    const blocked=c.readyAt?t('等待城市完工','Finish building this city first'):c.salePrice?t('出售中的城市无法征兵','A city on sale cannot recruit'):
      !barracks?t('建成兵营后可征兵。装备可从军械厂生产或在市场购买。','Build barracks to recruit. Produce equipment at an armory or buy it on the market.'):
      corps.length>=8?t('已达到 8 支军团上限','All 8 corps slots are in use'):'';
    return `<div class="mil-base">
      ${building('barracks')}<div class="mil-grow"><h3>${esc(c.name)} · ${t('征兵','Recruitment')}</h3>
      <div class="mil-cargo"><span>${t('空闲工人','Free workers')} <b>${c.availableWorkers}</b></span>${resources({equipment:c.stock.equipment,food:c.stock.food})}</div></div>
      ${!barracks&&!c.buildings.some(b=>b.type==='barracks') ? buildAction(c,'barracks') :
       `<button class="primary" id="mil-recruit" ${disabled(!ready||busy()||corps.length>=8)}>＋ ${t('组建军团','Recruit corps')}</button>`}
      ${blocked?`<div class="mil-note">${blocked}</div>`:''}</div>
      <div class="row-between mil-title"><h3>${t('我的军团','My corps')} · ${corps.length}/8</h3>
      <button data-mil-map>${t('查看军事图层','Military map')} →</button></div>
      ${corps.length ? `<div class="mil-grid">${corps.map(unit).join('')}</div>` : `<div class="mil-empty">
        <h3>${t('从第一支步兵军团开始','Your first infantry corps')}</h3>
        <p>${t('每支军团需要 4 至 40 名工人。组建前可预览用工与减产，待命时不扣军费。','Recruit 4–40 workers per corps. Check output loss before recruiting. Idle corps cost no upkeep.')}</p>
        <p>${t('先挑战一处中立据点。想和朋友合作时，一方发起护送，另一方在「协作护送」接单送货。','Raid a neutral outpost, or invite a friend to supply a caravan under Escorts.')}</p>
        <button class="outline" data-mil-tab="supply">${t('查看军需与生产','Check supplies & production')}</button></div>`}`;
  }

  function buildAction(city,type) {
    return `<button class="outline" data-mil-build="${type}" data-city-id="${city.id}" ${disabled(city.readyAt||busy())}>${t('建造','Build')} ${esc(translate(getState().settings.buildings[type].name))}</button>`;
  }
  function supply() {
    const {shipments,settings}=getState();
    const recipe=settings.buildings.armory;
    return `<div class="mil-base">${building('armory')}<div class="mil-grow"><h3>${t('军械厂 · 每级每周期','Armory · per level per cycle')}</h3>
      <div class="mil-cargo">${resources(recipe.input)} → ${resources(recipe.output)}</div></div>
      <button data-mil-market class="outline">${t('市场采购','Buy supplies')}</button></div>
      <p class="muted">${t('军需与民用货物共用运力。括号内为即将入库的货物，任务补给直接交给军团或商队。','All deliveries share capacity. Parentheses show incoming stock. Mission supplies go directly to corps or caravans.')}</p>
      <div class="mil-grid">${ownCities().map(city=>{
        const incoming={}, direct={};
        for(const sh of shipments.filter(s=>s.to===city.id && s.status==='transit')){
          const totals=sh.military?direct:incoming;
          for(const [k,v] of Object.entries(sh.cargo || {[sh.resource]:sh.amount})) totals[k]=(totals[k]||0)+v;
        }
        return `<article class="info-card mil-unit"><div class="row-between"><h3>${esc(city.name)}</h3><small>${t('可用运输工人','Free crew')} ${city.transportAvailable}</small></div>
          <div class="mil-stocks">${['food','goods','equipment','steel','machinery'].map(k=>
            `<div class="mil-cargo ${!city.stock[k]?'danger':''}">${resources({[k]:city.stock[k]})} ${incoming[k]?`<b>(+${fmt(incoming[k])})</b>`:''}</div>`).join('')}</div>
          ${Object.keys(direct).length?`<div>${t('任务补给在途','Incoming mission supplies')}${cost(direct)}</div>`:''}
          <div class="mil-actions">${['barracks','armory'].map(type=>{
            const built=city.buildings.filter(b=>b.type===type);
            if(!built.length) return buildAction(city,type);
            return `<span>${esc(translate(settings.buildings[type].name))} · ${built.filter(b=>!b.readyAt).length} ${t('已建成','built')}</span>`;
          }).join('')}<button class="outline" data-mil-transfer="${city.id}">${t('调拨','Transfer')}</button></div>
        </article>`;
      }).join('')}</div>`;
  }

  function escorts() {
    const {corps,escorts}=state();
    const idle=corps.find(c=>c.status==='idle' && !warLease(getState(),c.id));
    const waiting=corps.filter(c=>c.mission?.kind==='escort');
    return `<div class="row-between"><h3>${t('商队护送','Caravan escorts')}</h3>
      <button class="primary" id="mil-host-escort" ${disabled(busy())}>${t('发起护送','Invite partner')}</button></div>
      <p class="muted">${t('护卫方派出军团，另一位玩家从自己的城市接单发货。货物运抵护卫城后自动出发。运费、货物与各方奖励可在战报核对。','One player provides the escort. Another accepts the request and ships supplies. The mission starts when cargo reaches the escort city. Reports list fees, cargo and rewards.')}</p>
      ${!idle?`<p class="mil-note">${t('没有待命军团也可以为其他玩家送货。','You can supply other players without a corps.')}</p>`:''}
      ${waiting.length ? `<h3 class="mil-title">${t('我的护卫','My escorts')}</h3><div class="mil-grid">${waiting.map(unit).join('')}</div>`:''}
      <h3 class="mil-title">${t('待接单','Open requests')} · ${escorts.length}</h3>
      ${escorts.map(e=>`<article class="mil-request row-between"><div class="mil-grow"><h3>${esc(e.ownerName)} · ${esc(e.name)}</h3>
        <p>${esc(cityBy(e.cityId)?.name)} → ${targetName(e.target)} ${position(e.target)}</p>${cost(e.cargo)}</div>
        <div><small>${t('运送奖励','Delivery reward')}</small><h3>+${fmt(e.reward)}</h3></div>
        <button class="outline" data-mil-supply="${e.corpsId}" ${disabled(busy())}>${t('报价与接单','Review delivery')}</button></article>`).join('') ||
        `<div class="mil-empty">${t('暂无待接单的商队。让伙伴在「下达任务」中选择「护送」并确认邀请。','No pending requests. A partner can select Escort under Plan mission and confirm the invitation.')}</div>`}`;
  }

  function reports() {
    const {reports}=state();
    return `<div class="row-between"><h3>${t('任务记录','Mission history')} · ${reports.length}</h3>
      <span class="muted">${t('最近完成的任务排在前面','Most recent first')}</span></div>
      <div class="mil-grid">${reports.map(r=>`<article class="info-card mil-unit">
        <div class="row-between"><h3>${missionName(r.kind)} · ${targetName(r.target)}</h3><span class="tag ${r.success?'':'mil-warn'}">${r.success?t('完成','Success'):t('撤退','Withdrew')}</span></div>
        <div>${esc(r.name)}${r.kind==='escort'?' · '+(r.role==='supplier'?t('运输补给','Supplier'):t('护卫','Guard')):''}${r.partner?' / '+esc(r.partner):''}
        <small> · ${new Date(r.time).toLocaleString(language())}</small></div>
        ${r.reason?`<div class="mil-note">${reason(r.reason)}</div>`:''}
        ${r.role==='supplier'?'':`<div>${t('兵力','Troops')} <b>${r.before} → ${r.after}</b> · ${t('军费','Spent')} <b>${fmt(r.spent)}</b>
          ${r.reinforcements?`<div>${t('损失','Lost')} ${r.before+r.reinforcements-r.after} · ${t('补员','Reinforcements')} +${r.reinforcements}</div>`:''}</div>`}
        ${r.used?`<div>${t('行军消耗','Consumed')}${cost(r.used)}</div>`:''}${r.cargo?`<div>${t('商队货物','Delivery')}${cost(r.cargo)}</div>`:''}
        ${r.refunded?`<div>${t('货物退还','Returned cargo')}${cost(r.refunded)}</div>`:''}
        <div class="row-between">${r.fee!=null?`<span>${t('供货方运费','Supplier fee')} ${fmt(r.fee)}</span>`:''}<strong class="mil-gain">${t('任务奖励','Reward')} +${fmt(r.reward)}</strong></div>
        <div class="mil-actions"><button class="outline" data-mil-report="${r.id}">${t('定位目标','Locate')} ${position(r.target)}</button>
          ${ownCities().some(c=>c.id===r.cityId)?`<button class="outline" data-mil-transfer="${r.cityId}">${t('调拨物资','Transfer')}</button>`:''}</div>
      </article>`).join('')}</div>
      ${reports.length?'':`<div class="mil-empty">${t('暂无战报。军团返程或商队任务结束后，可在这里核对个人损耗与收益。','No reports yet. Review your costs and rewards here after a mission.')}</div>`}`;
  }

  // Only accept the most recent quote while quantity, source or policy changes.
  function bindQuote(form, data, describe, action, message) {
    let revision=0, timer, payload;
    const output=form.querySelector('[data-mil-quote]');
    const submit=form.querySelector('[type=submit]');
    const update=()=>{
      clearTimeout(timer);
      const version=++revision;
      submit.disabled=true;
      output.textContent=t('等待有效输入','Enter valid values');
      if (!form.checkValidity()) return;
      output.textContent=t('正在核算…','Calculating…');
      timer=setTimeout(async()=>{
        if (!form.isConnected) return;
        try {
          const request=data();
          const q=await quote(request);
          if (version!==revision || !form.isConnected) return;
          output.innerHTML=describe(q);
          payload=action==='militarySupply'?{...request,expectedFee:q.fee,expectedMode:q.mode,expectedService:q.serviceFee}:request;
          submit.disabled=busy()||!!output.querySelector('[data-blocked]');
        } catch (error) {
          if (version===revision) output.innerHTML=`<div class="danger">${reason(error.message)}</div>`;
        }
      },160);
    };
    form.oninput=update;
    form.onsubmit=event=>{
      event.preventDefault();
      if (!submit.disabled) send(submit,action,payload,message);
    };
    update();
    return update;
  }

  function recruit() {
    const city=current();
    const {templates}=state();
    const count=Math.max(4,Math.min(12,city.availableWorkers));
    const autoName=esc(t(`${city.name.slice(0,11)}卫队 ${state().corps.length+1}`,`Corps ${state().corps.length+1}`));
    openDialog(`<form class="mil-dialog" id="mil-recruit-form" data-no-i18n>
      <h2>${t('组建步兵军团','Recruit infantry')} · ${esc(city.name)}</h2>
      <label>${t('军团名称','Corps name')}<input name="name" maxlength="16" value="${autoName}" autocomplete="off" required></label>
      <label>${t('招募人数','Recruit count')} · 4–40<input name="count" type="number" min="4" max="40" value="${count}" required></label>
      <div class="mil-picks">${[4,8,12,20,40].map(n=>`<button type="button" class="outline" data-mil-size="${n}">${n}</button>`).join('')}</div>
      ${templates.length ? `<label>${t('行动方针','Policy')}<select name="policyIndex"><option value="">${t('均衡','Balanced')}</option>${templates.map((v,i)=>`<option value="${i}">${esc(v.name)}</option>`).join('')}</select></label>`:''}
      <div class="mil-quote" data-mil-quote aria-live="polite"></div>
      <button type="submit" id="mil-confirm-recruit" class="primary full" disabled>${t('确认招募','Recruit now')}</button></form>`);
    const form=$('#mil-recruit-form');
    const update=bindQuote(form,()=>({
      cityId:city.id, count:form.elements.count.valueAsNumber, name:form.elements.name.value.trim()||undefined,
      policy:templates[form.elements.policyIndex?.value]?.policy
    }),q=>`<h3>${t('一次性投入','Initial cost')}</h3>${cost(q.cost)}
      ${row(t('劳动力 / 空闲工人','Workers / available'),q.workers+' / '+q.available)}
      ${row(t('保留公务、施工与运输后可招募','Limit after reserved jobs'),q.limit)}
      ${q.limit<form.elements.count.valueAsNumber?`<p class="danger" data-blocked>${t('需要保留公务、施工与运输工人。','Leave workers for civic, construction and freight jobs.')}</p>`:''}
      ${missingStock(cityBy(city.id),q.cost)}
      ${row(t('征兵后岗位缺口','Unfilled jobs after recruitment'),q.shortage)}
      ${row(t('预计生产效率下降','Expected output drop'),fmt(q.loss)+t(' 个百分点',' pp'))}
      ${row(t('出征军费 / 周期','Active cost / cycle'),fmt(q.upkeep))}
      <p class="muted">${t('征兵会占用本城劳动力。军团待命时免军费，解散可释放剩余兵力。','Recruits leave civilian jobs. Idle corps cost no upkeep. Disband to release remaining troops.')}</p>`,
      'militaryRecruit',t('军团已组建','Corps recruited'));
    for (const b of form.querySelectorAll('[data-mil-size]')) b.onclick=()=>{form.elements.count.value=b.dataset.milSize;update();};
  }

  function policy(c) {
    const fields=[
      ['budget',t('军费上限 / 周期','Budget per cycle'),10000],
      ['minStrength',t('最低兵力 %','Min. strength %'),100],
      ['minMorale',t('最低士气 %','Min. morale %'),100],
      ['minSupply',t('最低粮食 %','Min. supplies %'),100]
    ];
    const switches=[
      ['autoReinforce',t('自动补员','Reinforce')],
      ['autoEquip',t('自动补装备','Re-equip')],
      ['autoSupply',t('请求补给','Request supplies')]
    ];
    const templates=[{name:t('均衡','Balanced'),policy:DEFAULT_POLICY},...state().templates];
    openDialog(`<form class="mil-dialog" id="mil-policy-form" data-no-i18n>
      <h2>${esc(c.name)} · ${t('行动方针','Policy')}</h2>
      <div class="mil-picks">${templates.map((entry,i)=>`<button type="button" class="outline" data-mil-template="${i}">${esc(entry.name)}</button>`).join('')}</div>
      <div class="mil-fields">${fields.map(([key,label,max])=>`<label>${label}<input type="number" name="${key}" value="${c.policy[key]}" min="0" max="${max}" required></label>`).join('')}</div>
      <div class="mil-checks">${switches.map(([key,label])=>`<label><input type="checkbox" name="${key}" ${c.policy[key]?'checked':''}>${label}</label>`).join('')}</div>
      <p class="muted">${t('超出预算或低于任一阈值时，军团自动撤回。调整方针不会立即结算。','The corps withdraws if spending exceeds budget or a stat falls below its limit. Changing policy does not advance time.')}</p>
      <div class="mil-note" id="mil-policy-effect"></div>
      <button type="submit" id="mil-save-policy" class="primary full">${t('应用到本军团','Apply to corps')}</button>
      <div class="mil-library"><label>${t('另存为模板','Save as template')}<input name="templateName" maxlength="16" autocomplete="off" placeholder="${t('同名覆盖，最多 8 个','Up to 8, replaces same name')}"></label>
      <button type="button" id="mil-save-template" class="outline">${t('保存模板','Save template')}</button></div></form>`);
    const form=$('#mil-policy-form'), els=form.elements;
    function values() {
      return Object.fromEntries([...fields.map(([key])=>[key,els[key].valueAsNumber]),
        ...switches.map(([key])=>[key,els[key].checked])]);
    }
    function describe(){
      const p=values();
      if (!form.checkValidity()) {
        $('#mil-policy-effect').textContent=t('请输入有效的预算和阈值。','Enter a valid budget and limits.');
        return;
      }
      $('#mil-policy-effect').textContent=t(
        `当前每周期军费 ${upkeep(c.count)}。至少保留 ${Math.ceil(c.capacity*p.minStrength/100)} 人和 ${Math.ceil(foodCapacity(c.capacity)*p.minSupply/100)} 粮食。`,
        `Cost ${upkeep(c.count)} / cycle. Keep at least ${Math.ceil(c.capacity*p.minStrength/100)} troops and ${Math.ceil(foodCapacity(c.capacity)*p.minSupply/100)} food.`);
    }
    for(const b of form.querySelectorAll('[data-mil-template]')) b.onclick=()=>{
      const entry=templates[b.dataset.milTemplate];
      for (const [key] of fields) els[key].value=entry.policy[key];
      for (const [key] of switches) els[key].checked=entry.policy[key];
      els.templateName.value=b.dataset.milTemplate==='0'?'':entry.name;
      describe();
    };
    form.oninput=describe;
    describe();
    form.onsubmit=event=>{
      event.preventDefault();
      send($('#mil-save-policy'),'militaryPolicy',{corpsId:c.id,policy:values()},t('已更新军团方针','Policy updated'),()=>{
        closeDialog();
        if (orders.active()) orders.refresh();
      });
    };
    $('#mil-save-template').onclick=()=>{
      const name=els.templateName.value.trim();
      if (!name) {els.templateName.focus();return toast(t('请填写模板名称','Name your template'),true);}
      if (!form.reportValidity()) return;
      send($('#mil-save-template'),'militaryTemplate',{name,policy:values()},t('方针模板已保存','Template saved'),()=>{
        if(!form.isConnected) return;
        policy({...c,policy:values()});
      });
    };
  }

  function acceptEscort(e) {
    const cities=ownCities().filter(c=>!c.readyAt);
    if (!cities.length) return toast(t('还没有已建成的城市','Complete a city first'),true);
    openDialog(`<form class="mil-dialog" id="mil-delivery" data-no-i18n>
      <h2>${t('承接商队运输','Supply a caravan')}</h2>
      <h3>${esc(e.ownerName)} · ${esc(e.name)}</h3>
      <p>${t('运往','Deliver to')} ${esc(cityBy(e.cityId)?.name)} · ${t('护送至','Escort to')} ${targetName(e.target)}</p>
      ${cost(e.cargo)}
      <label>${t('发货城市','Origin')}<select name="cityId">${cities.map(c=>
        `<option value="${c.id}" ${c.id===current().id?'selected':''}>${esc(c.name)} · ${t('可用运输工人','Crew')} ${c.transportAvailable}</option>`).join('')}</select></label>
      <div class="mil-quote" data-mil-quote aria-live="polite"></div>
      <p class="muted">${t('接单即扣货物和费用，货到后对方自动出发。接单不授予调兵权限。','Accepting ships cargo and pays freight now. Their escort departs on arrival. You do not gain control of their corps.')}</p>
      <button type="submit" class="primary full" id="mil-confirm-delivery" disabled>${t('接单并发货','Accept & dispatch')}</button></form>`);
    const form=$('#mil-delivery');
    bindQuote(form,()=>({cityId:form.elements.cityId.value,corpsId:e.corpsId,missionId:e.missionId}),q=>`
      ${row(t('运输方式','Route'),({road:t('普通运输','Road'),rail:t('铁路','Rail'),air:t('航空','Air'),sea:t('海运','Sea')})[q.mode]+' · '+q.seconds+' s')}
      ${row(t('运输工人','Crew'),q.workers)}
      ${row(t('运费 / 服务费 / 关税','Freight / service / tariffs'),[q.freight,q.serviceFee,q.tariffs].map(fmt).join(' / '))}
      ${row(t('费用合计','Total fees'),fmt(q.fee))}
      ${row(t('运送奖励','Delivery reward'),'+'+fmt(q.reward))}`,
    'militarySupply',t('商队物资已发车','Supplies dispatched'));
  }

  function missingStock(city, amounts) {
    return Object.entries(amounts).filter(([key,n])=>n>city.stock[key]).map(([key,n])=>
      `<p class="danger" data-blocked>${esc(translate(RESOURCES[key][0]))} · ${t('还缺','Missing')} ${fmt(n-city.stock[key])}</p>`).join('');
  }

  function manage(c,action) {
    const title=action==='militaryRecall'?t('撤回军团','Recall corps'):action==='militaryDisband'?t('解散军团','Disband corps'):t('补充军团','Replenish corps');
    const details=action==='militaryRecall' ?
      t('终止当前任务，军团将返回出发城。已消耗的物资与军费不会退回。','End this mission and return to base. Supplies and upkeep already spent will not be refunded.') :
      action==='militaryDisband' ?
      t('解散后将释放在编人员，并返还剩余粮食与装备。此操作无法撤销。','Release surviving troops and return remaining food and equipment to base. This cannot be undone.') :
      t('从出发城调用劳动力、资金和物资，补充军团的人员、粮食与装备。','Use workers, funds and stock from the home city to replenish troops, food and gear.');
    const items=action==='militaryResupply'?replenishmentCost(c):null;
    const missing=items?missingStock(cityBy(c.cityId),items):'';
    openDialog(`<div class="mil-dialog" data-no-i18n><h2>${title}</h2>
      <h3>${esc(c.name)} · ${esc(cityBy(c.cityId)?.name)}</h3><p>${details}</p>
      ${row(t('兵力','Troops'),c.count+' / '+c.capacity)}
      ${row(t('士气','Morale'),c.morale+'%')}
      ${row(t('粮食','Food'),c.food+' / '+foodCapacity(c.capacity))}
      ${row(t('装备','Gear'),c.equipment+' / '+equipmentCapacity(c.capacity))}
      ${items?`<div class="mil-quote" data-mil-cost><strong>${t('本次消耗','Replenishment cost')}</strong>${cost(items)}${missing}</div>`:''}
      <button id="mil-confirm-manage" class="${items?'primary':'outline danger'} full spaced" ${disabled(missing)}>${title}</button></div>`);
    const button=$('#mil-confirm-manage');
    button.onclick=()=>send(button,action,{corpsId:c.id},t('指令已下达','Order accepted'));
  }

  function focus(point) {
    planning.close();
    clearSelection();
    showTab('world');
    map.showMilitary();
    if(point) map.centerAt(point.x,point.y);
    else map.fitMap();
  }
  const orders=installOrders({...ui,t,reason,quote,send,focus,row,policy,targetName,status,position,corpsBy,state,cost,
    roster:()=>{section='corps';showTab('military');}});
  const war=installWar({...ui,t,reason,send,focus,row,targetName,cost});
  function render(tab) {
    const m=state();
    if (!m?.enabled) {
      if(tab==='military') panel.innerHTML='';
      reset();
      return;
    }
    orders.render(tab);
    if (tab!=='military') return;
    const pages=[
      ['corps',t('我的军团','Corps'),roster],
      ['escorts',t('协作护送','Escorts')+(m.escorts.length?' · '+m.escorts.length:''),escorts],
      ['supply',t('军需保障','Supplies'),supply],
      ['reports',t('任务战报','Reports'),reports]
    ];
    if(getState().war?.enabled) pages.push(['war',t('联盟战争','Wars'),war.html]);
    else if(section==='war')section='corps';
    const html=`<section data-no-i18n><div class="tabs">${pages.map(([key,label])=>
      `<button class="${section===key?'active':''}" data-mil-tab="${key}" aria-pressed="${section===key}">${label}</button>`).join('')}</div>
      ${busy()?`<p class="notice">${t('世界已暂停，任务与补给计时已冻结。','World paused. Mission and supply timers are frozen.')}</p>`:''}
      ${current()||section==='reports'||section==='war'?pages.find(([id])=>id===section)[2]():
        `<div class="mil-empty"><h3>${t('先建立第一座城市','Found your first city')}</h3>
        <p>${t('合作模式可挑战中立据点和护送商队。你也可以只承担运输。','Co-op includes neutral camps and caravan escorts. You can also just deliver supplies.')}</p>
        <button class="primary" data-mil-found>${t('前往建城','Found city')}</button></div>`}</section>`;
    if (html!==previous || !panel.childElementCount) {
      previous=html;
      const index=[...panel.querySelectorAll('button')].indexOf(document.activeElement);
      panel.innerHTML=html;
      paintBuildings(panel);
      if(index>=0) panel.querySelectorAll('button')[index]?.focus({preventScroll:true});
    }
  }

  panel.onclick=event=>{
    const b=event.target.closest('button');
    if(!b || b.disabled) return;
    const data=b.dataset;
    if(data.war)return war.click(b);
    if (data.milTab) {
      section=data.milTab;
      render('military');
      panel.scrollTop=0;
    }
    if ('milMap' in data) focus();
    if ('milFound' in data) $('#new-city').click();
    if ('milMarket' in data) showTab('market');
    if (data.milBuild) {
      selectCity(data.cityId);
      clearSelection();
      showTab('world');
      planning.startBuild(data.milBuild);
    }
    if (data.milTransfer) {
      selectCity(data.milTransfer);
      if(ownCities().filter(c=>!c.readyAt).length>=2) openTransfer();
      else showTab('logistics');
    }
    if (data.milReport) {
      const report=state().reports.find(r=>r.id===data.milReport);
      if(report)focus(report.target);
    }
    if (b.id==='mil-recruit') recruit();
    if (b.id==='mil-host-escort') orders.choose('escort');
    if (data.milSupply) {
      const invite=state().escorts.find(e=>e.corpsId===data.milSupply);
      if (invite) acceptEscort(invite);
    }
    if (data.milOrder) orders.start(corpsBy(data.milOrder));
    if (data.milPolicy) policy(corpsBy(data.milPolicy));
    if (data.milFind) focus(corpsBy(data.milFind));
    if (data.milRecall) manage(corpsBy(data.milRecall),'militaryRecall');
    if (data.milRestock) manage(corpsBy(data.milRestock),'militaryResupply');
    if (data.milDisband) manage(corpsBy(data.milDisband),'militaryDisband');
  };
  function reset() {
    orders.cancel();
    section='corps';
    previous='';
    sending=false;
  }
  function select(x,y) {
    if (map.militaryActive() && !orders.active()) {
      const match=getState()?.war?.matches.find(m=>(warActive(m)||m.payments) && m.target.x===x && m.target.y===y);
      if (match) {
        section='war';showTab('military');
        $(`#war-${match.id}`)?.scrollIntoView({block:'nearest'});
        return true;
      }
    }
    return orders.select(x,y);
  }
  return {render,reset,select,active:orders.active,cancel:orders.dismiss};
}
