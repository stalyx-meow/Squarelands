import { RESOURCES } from '/shared/config.js';
import { blockers, closurePreview, reasons } from '/shared/abandon.js';

export function abandonDialog(ui,city,after) {
  const { $,getState,language,escape,openDialog,closeDialog,act }=ui;
  const state=getState();
  const t=(zh,en)=>language()==='en'?en:zh;
  const others=state.cities.filter(c=>c.owner===state.user.id && c.id!==city.id);
  const available=others.filter(c=>!c.readyAt);
  const last=!others.length;
  const blocked=blockers(state,city);
  const format=value=>value.toLocaleString(language(),{maximumFractionDigits:2});
  function stockList(stock) {
    return Object.entries(stock).map(([k,n])=>{
      const zh=RESOURCES[k][0];
      return `<span>${t(zh,globalThis.SquarelandsI18n.entries[zh]||zh)} <b>${format(n)}</b></span>`;
    }).join('');
  }
  const heading=`<h2>${t('废弃城市','Abandon city')} · ${escape(city.name)}</h2>`;
  if (blocked.length) {
    openDialog(`<section data-no-i18n>${heading}<p>${t('这座城还有未完成的事项。','Resolve these items first.')}</p>
      <ul>${blocked.map(key=>`<li>${t(...reasons[key])}</li>`).join('')}</ul>
      <button id="closure-recheck" class="outline full">${t('重新检查','Check again')}</button></section>`);
    $('#closure-recheck').onclick=()=>{const c=getState().cities.find(c=>c.id===city.id && c.owner===state.user.id);if(c)abandonDialog(ui,c,after);else closeDialog();};
    return;
  }
  openDialog(`<form id="abandon-form" data-no-i18n>${heading}
    <p class="danger">${t('城池、人口、建筑和铁路将永久移除，领地恢复无主。整城废弃不返还建筑造价。','The city, population, buildings and tracks will be removed permanently. Land becomes unclaimed. No building refunds.')}</p>
    ${last?`<p class="notice">${t('这是最后一座城。资金和全部库存会保留到下次免费选址，重建从 1 级开始，不再发放初始物资。','Your last city. Keep funds and inventory for your next free level 1 settlement. No new starter pack.')}</p>`:
    `<label>${t('资金与物资去向','Funds and inventory')}<select name="destination">${available.map(c=>`<option value="${c.id}">${t('转入','Transfer to')} ${escape(c.name)} (${c.x}, ${c.y})</option>`).join('')}<option value="discard">${t('全部放弃','Discard everything')}</option></select></label>`}
    <div id="closure-preview" aria-live="polite"></div>
    <label id="closure-loss" hidden><input type="checkbox" name="loss"> ${t('我确认放弃上面列出的损失','I accept the listed losses')}</label>
    <label>${t('输入完整城名确认','Type the city name to confirm')} <strong>${escape(city.name)}</strong><input name="confirm" autocomplete="off" required spellcheck="false"></label>
    <div id="closure-actions"><button type="button" class="outline" id="closure-cancel">${t('取消','Cancel')}</button><button class="outline danger" id="confirm-abandon" disabled>${t('永久废弃','Abandon permanently')}</button></div></form>`);
  const form=$('#abandon-form'),submit=$('#confirm-abandon');
  const {destination,confirm,loss}=form.elements;
  let target,preview,mode,requiresConsent,busy=false;
  const enable=()=>{submit.disabled=busy||confirm.value!==city.name||(requiresConsent&&!loss.checked);};
  function update(){
    target=available.find(c=>c.id===destination?.value);
    mode=last?'relocate':target?'transfer':'discard';
    preview=closurePreview(state,city,target,last);
    const {plots,rails,routes,schedules,saved,lost}=preview;
    requiresConsent=mode==='discard'||Object.keys(lost).length>0;
    $('#closure-preview').innerHTML=`<div class="notice">${t(`释放 ${plots.length} 格领地 · 移除 ${city.buildings.length} 栋建筑、${rails.length} 格铁路、${routes} 条调配规则和 ${schedules} 条固定班次`,`${plots.length} tiles released · ${city.buildings.length} buildings, ${rails.length} tracks, ${routes} rules and ${schedules} timetables removed`)}</div>
      ${mode!=='discard'?`<h3>${last?t('重建时保留','Carried to next city'):t('预计转入','Expected transfer')}</h3><div class="closure-stock">${stockList(saved)||'—'}</div>`:''}
      ${requiresConsent?`<h3 class="danger">${target?t('仓储不足，以下物资将损失','Overflow to discard'):t('将放弃全部库存和资金','All stock and funds will be lost')}</h3><div class="closure-stock danger">${stockList(lost)||'—'}</div>`:''}
      <p class="muted">${t('库存按确认时结算。重新开拓已释放的分城名额只会带回部分建城用料和资金。','Balances are settled on confirmation. Reused colony slots only carry part of the founding supplies.')}</p>`;
    $('#closure-loss').hidden=!requiresConsent;
    confirm.value='';loss.checked=false;enable();
  }
  update();
  if(destination)destination.onchange=update;
  confirm.oninput=loss.onchange=enable;
  $('#closure-cancel').onclick=closeDialog;
  form.onsubmit=async e=>{
    e.preventDefault();if(submit.disabled)return;
    busy=true;enable();
    const ok=await act('abandonCity',{cityId:city.id,confirm:confirm.value,mode,to:target?.id,signature:preview.signature,acceptLoss:loss.checked,lossLimit:preview.lost},t('城市已废弃','City abandoned'));
    if(ok){closeDialog();after(target?.id,last);}
    else {busy=false;enable();}
  };
}
