import { RESOURCES } from '/shared/config.js';
import { SEASONS, EVENTS, CLASSES, CIVIC_CHOICES, POLICY_FEE, TAX, EVENT_SECONDS } from '/shared/living.js';
import { resourceIcon } from './market.js';

const pct = n=>Math.round(n*100)+'%';
const fmt = n=>Number(n.toFixed(2)).toLocaleString();
const palette = [
  ['#d9f0e3','#94c382','#4b9464','#eb94a2'], ['#c7e8f3','#83c461','#27795e','#3a9958'],
  ['#ffe8b6','#d9a956','#a36b35','#da6630'], ['#dcecfb','#ebf6ff','#7ca1bb','#477b8e']
];
// A tiny four-season landscape with a thatched roof, two trees and crop rows.
function landscape(season){
  const [sky,field,hill,leaves]=palette[season];
  const tree=(x,y)=>`<g transform="translate(${x} ${y})"><path fill="#69422e" d="M3 8h2v6H3z"/>
    <path fill="${leaves}" d="M3 0h2v2h2v3h1v4H6v1H2V9H0V5h1V2h2z"/>
    <path fill="${season===3?'white':'#fff3bc'}" opacity=".7" d="M3 0h2v2H3v2H1V2h2z"/></g>`;
  return `<svg class="living-scene" viewBox="0 0 66 32" aria-hidden="true" shape-rendering="crispEdges">
    <path fill="${sky}" d="M0 0h66v32H0z"/><path fill="#ffbe48" d="M47 3h5v1h2v6h-2v1h-5v-1h-2V4h2z"/>
    <path fill="#fffdf0" d="M4 8h4V6h3V4h5v2h3v2h3v2H4zM34 6h2V4h4v2h3v1h-9z"/>
    <path fill="${hill}" d="M0 14h4v-2h7v2h6v2h12v-3h6v-2h5v2h4v2h10v-2h8v-2h4v21H0z"/>
    <path fill="${field}" d="M0 19h12v2h22v-2h11v-1h21v14H0z"/>
    ${tree(40,11)}${tree(47,9)}${tree(58,12)}${tree(3,9)}${tree(10,12)}
    <path fill="#634039" d="M19 16h2v-2h2v-2h4v-2h5v2h3V8h2v7h2v2h2v2h-2v6H21v-6h-2z"/>
    <path fill="${season===3?'#fff':'#d86a3c'}" d="M22 16h1v-1h2v-2h9v2h2v1h2v2H22z"/>
    <path fill="#ffeda8" d="M22 19h16v5H22z"/><path fill="#634039" d="M24 20h2v2h-2zM29 20h3v5h-3zM34 20h2v2h-2z"/>
    <path fill="#fff7d4" d="M29 25h4v2h2v2h3v3h-6v-3h-2v-2h-1z"/>
    <path fill="${hill}" d="M0 27h6v1H0zM9 27h14v1H9zM3 30h16v1H3zM42 26h10v1H42zM55 26h10v1H55zM47 29h15v1H47z"/>
  </svg>`;
}

export function installLiving({getState,current,language,escape,now,act,openDialog,closeDialog,$,locate}) {
  const t=(zh,en)=>language()==='en'?en:zh;
  const resource=k=>globalThis.SquarelandsI18n.translate(RESOURCES[k][0],language());
  const clock=ms=>{
    const seconds=Math.max(0,Math.ceil(ms/1000));
    return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
  };
  const countdown=time=>clock(time-now());
  const marker=event=>Number.isFinite(event.x)?`<button class="outline" data-mineral-x="${event.x}" data-mineral-y="${event.y}">${t('定位矿区','Find minerals')} · ${event.x}, ${event.y}</button>`:'';
  const limit=(city,o)=>Math.min(Math.floor(city?.stock[o.resource]||0),o.left,getState().settings.trade.maxAmount);
  const item=k=>`<strong class="trade-item">${resourceIcon(k)}${resource(k)}</strong>`;

  function bulletin(s,city){
    const season=s.index%4, year=1+Math.floor(s.index/4), active=s.active;
    const next=EVENTS[s.next.type], def=active?EVENTS[active.type]:next;
    const orders=active?.orders || Object.entries(def.orders).map(([resource,limit])=>({resource,limit}));
    return `<article class="living-bulletin">
      <div class="living-season" style="background:${palette[season][0]}">
        <div><b>${t(`第 ${year} 年 · ${SEASONS[season][0]}季`,`${SEASONS[season][1]} · Year ${year}`)}</b>
          <span>${t('换季倒计时','Season ends in')} ${countdown(s.seasonEnds)}</span></div>${landscape(season)}</div>
      <div class="living-body">
        <div class="row-between"><h2>${t(...def.name)}</h2><b class="living-count">${active?t('剩余','Ends in'):t('即将开始','Starts in')} ${countdown(active?.endsAt||s.next.at)}</b></div>
        <p>${t(...def.summary)} ${t(...def.tip)}</p>${active?marker(active):''}
        <div class="living-list">${orders.map(o=>`<div class="living-order">
          ${item(o.resource)}<span>${active?t(`余 ${o.left}/${o.limit} · 单价 ${fmt(o.price)}`,`${o.left}/${o.limit} left · ${fmt(o.price)} each`):t(`预购 ${o.limit}`,`Buying ${o.limit}`)}</span>
          ${active?`<button class="outline" data-living-deliver="${o.resource}" ${!limit(city,o)||getState().paused||city?.readyAt?'disabled':''}>${!o.left?t('已收满','Filled'):!limit(city,o)?t('无库存','No stock'):t('交货','Deliver')}</button>`:''}
        </div>`).join('')}</div>
        ${active?`<p class="living-note">${t(`已交付 ${active.units} 件 · 收入 ${fmt(active.earnings)} 资金`,`Delivered ${active.units} · Earned ${fmt(active.earnings)} funds`)}</p>
          <div class="living-preview"><b>${t('下次事件','Coming next')} · ${t(...next.name)} · ${countdown(s.next.at)}</b><div>${t(...next.summary)} ${t(...next.tip)}</div></div>`:
          `<p class="living-note">${t(`限时采购 ${EVENT_SECONDS/60} 分钟，所有城市共享订单。`,`Shared orders open to every city for ${EVENT_SECONDS/60} minutes.`)}</p>`}
      </div></article>`;
  }

  function residents(s,city){
    if(!city)return `<article class="living-body empty-state">${t('建成第一座城市后，可制定居民政策并交付订单。','Found your first city to set policies and deliver orders.')}</article>`;
    const data=s.cities[city.id], {policy,distribution:d,effects,paid}=data;
    const residents=Math.floor(city.population), count=Math.max(1,residents);
    const statuses={general:t(`就业率 ${pct(city.budget?.employment||0)}`,`Employment ${pct(city.budget?.employment||0)}`),
      skilled:t(`工业 +${pct((effects.output.steelworks||1)-1)}`,`Industry +${pct((effects.output.steelworks||1)-1)}`),
      commercial:t(`+${fmt(data.commerce)} 资金 / 周期`,`+${fmt(data.commerce)} funds / cycle`),
      academic:t(`科研 +${pct(effects.science-1)}`,`Research +${pct(effects.science-1)}`)};
    return `<article class="living-census living-body">
      <div class="row-between"><h2>${escape(city.name)} · ${t('人口','Population')} ${residents}</h2>
        <button class="primary" id="living-policy" ${getState().paused||city.readyAt?'disabled':''}>${t('调整政策','Edit policies')}</button></div>
      <p class="living-note">${t('吸引力','Attraction')} ${data.attraction}/100 · ${t('下次普查','Next census')} ${countdown(s.censusAt)}</p>
      <div class="living-chart" aria-hidden="true">${Object.entries(d).map(([k,n])=>`<i class="living-${k}" style="width:${n/count*100}%"></i>`).join('')}</div>
      ${Object.entries(CLASSES).map(([key,[zh,en,desc,descEn]])=>`<div class="living-class">
        <div class="row-between"><strong><i class="living-${key}"></i>${t(zh,en)} ${d[key]}</strong><b>${statuses[key]}</b></div><div class="living-note">${t(desc,descEn)}</div></div>`).join('')}
      <div class="living-policies">${Object.entries(CIVIC_CHOICES).map(([k,v])=>`<span>${t(...v.name)} <b>${t(...v.options[policy[k]])}</b>
        ${policy[k]==='funded'&&!paid[k]?`<strong class="negative">${t('经费不足','Unfunded')}</strong>`:''}</span>`).join('')}</div>
    </article>`;
  }

  function records(s){
    return `<section class="living-records"><h3>${t('人口迁移','Migration')}</h3>
      <p class="living-note">${t('普查时，居民会迁往吸引力高出至少 12 分、住房有余且供应充足的城市。每次最多 3 人，保留在岗人力。','At each census up to 3 residents can move to a well-supplied city with spare housing and at least 12 more attraction points. Workers on duty stay.')}</p>
      ${s.moves.map(m=>`<div class="living-entry row-between"><span>${escape(m.from)} → ${escape(m.to)}</span><b>${t(`${m.n} 人`,`${m.n} moved`)} · ${clock(now()-m.time)} ${t('前','ago')}</b></div>`).join('')||`<p>${t('尚无人迁移','No moves yet')}</p>`}</section>
      <section class="living-records"><h3>${t('近期事件','Recent events')}</h3>
      ${s.history.map(e=>`<div class="living-entry"><div class="row-between"><b>${t(e.name,e.nameEn)}</b><span>${clock(now()-e.endedAt)} ${t('前','ago')}</span></div>
        <div class="living-note">${t(e.summary,e.summaryEn)} ${e.units?t(`已交货 ${e.units} 件，收入 ${fmt(e.earnings)}。`,`Delivered ${e.units} units for ${fmt(e.earnings)}.`):''}</div>${marker(e)}</div>`).join('')||`<p class="living-note">${t('首场事件结束后可查看人口、供应和订单收入。','After an event ends, review population, supplies and order income here.')}</p>`}</section>`;
  }

  function policyDialog(city,data){
    const {policy,version,paid}=data;
    openDialog(`<form id="living-policy-form" data-no-i18n>
      <h2>${escape(city.name)} · ${t('城市政策','City policies')}</h2>
      ${Object.entries(CIVIC_CHOICES).map(([key,v])=>`<fieldset><legend>${t(...v.name)}</legend>
        <div class="living-options">${Object.entries(v.options).map(([value,label])=>`<label><input type="radio" name="${key}" value="${value}" ${value===policy[key]?'checked':''}><span>${t(...label)}</span></label>`).join('')}</div>
        <div class="living-note" data-policy-hint="${key}"></div></fieldset>`).join('')}
      <div class="form-note" id="living-fees" aria-live="polite"></div>
      <button class="primary full" id="living-policy-save">${t('应用政策','Apply policies')}</button></form>`);
    const form=$('#living-policy-form');
    const draft=()=>Object.fromEntries(new FormData(form));
    form.onchange=()=>{
      const next=draft();
      let fee=0,due=0;
      for(const [key,value] of Object.entries(next)){
        const label=CIVIC_CHOICES[key].options[value];
        form.querySelector(`[data-policy-hint="${key}"]`).textContent=t(label[2],label[3]);
        if(value==='funded'){
          fee+=POLICY_FEE;
          if(!(paid[key]>now()))due+=POLICY_FEE;
        }
      }
      const tax=(city.budget?.tax||0)*TAX[next.tax]/TAX[policy.tax];
      $('#living-fees').textContent=t(`按当前就业和舒适度估算，每周期税收 ${fmt(tax)}，政策支出 ${fee}。现在预付 ${due}，余额不足时暂停相应拨款。`,
        `At current employment and comfort, estimated tax is ${fmt(tax)} and policies cost ${fee} per cycle. Prepay ${due} now. Unfunded policies pause until funds return.`);
    };
    form.onchange();
    submit(form,'livingPolicy',()=>({cityId:city.id,version,policy:draft()}),t('城市政策已更新','Policies updated'));
  }

  function orderDialog(city,event,order){
    const max=limit(city,order);
    openDialog(`<form id="living-order-form" data-no-i18n><h2>${t(event.name,event.nameEn)} · ${t('交货','Deliver')}</h2>
      <div class="row-between">${item(order.resource)}<b>${escape(city.name)} · ${t('库存','Stock')} ${Math.floor(city.stock[order.resource])}</b></div>
      <p>${t(`每件 ${fmt(order.price)} 资金，订单剩余 ${order.left} 件。`,`Unit price ${fmt(order.price)} · ${order.left} still needed.`)}</p>
      <label>${t('交付数量','Quantity')}<input type="number" inputmode="numeric" min="1" max="${max}" name="amount" step="1" value="${Math.min(10,max)}" required></label>
      <p class="form-note" id="living-payout" aria-live="polite"></p>
      <button id="living-order-submit" class="primary full">${t('确认交货','Confirm delivery')}</button></form>`);
    const form=$('#living-order-form'), qty=form.elements.amount;
    qty.oninput=()=>{
      const n=qty.valueAsNumber, income=fmt(n*order.price), left=fmt(city.stock[order.resource]-n);
      $('#living-payout').textContent=qty.validity.valid?t(`立即收入 ${income} 资金，交货后库存 ${left}。`,`Earn ${income} funds now. Remaining stock ${left}.`):t(`请输入 1 至 ${max} 的整数。`,`Enter a whole number from 1 to ${max}.`);
    };
    qty.oninput();
    submit(form,'livingDeliver',()=>({cityId:city.id,eventId:event.id,resource:order.resource,amount:qty.valueAsNumber,version:order.version}),t('交货完成，收入已入账','Delivered and credited'));
  }

  function submit(form,action,params,message){
    const button=form.querySelector('button');
    form.onsubmit=async e=>{
      e.preventDefault();
      if(button.disabled)return;
      button.disabled=true;
      if(await act(action,params(),message)&&form.isConnected)closeDialog();
      button.disabled=false;
    };
  }

  function render(panel){
    const city=current(), s=getState().living;
    panel.innerHTML=`<section class="living-grid" data-no-i18n>${bulletin(s,city)}${residents(s,city)}${records(s)}</section>`;
    panel.onclick=e=>{
      const btn=e.target.closest('button');
      if(!btn||btn.disabled)return;
      const {livingDeliver,mineralX,mineralY}=btn.dataset;
      if(btn.id==='living-policy')policyDialog(city,s.cities[city.id]);
      if(livingDeliver)orderDialog(city,s.active,s.active.orders.find(o=>o.resource===livingDeliver));
      if(mineralX)locate(Number(mineralX),Number(mineralY));
    };
  }
  return {render};
}
