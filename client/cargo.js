import { RESOURCES } from '/shared/config.js';
import { resourceIcon } from './market.js';

export function installCargo(ui) {
  const { $, getState, current, cityBy, ownCities, language, escape, act, now, openDialog, closeDialog, toast } = ui;
  const t = (zh,en) => language() === 'en' ? en : zh;
  const name = key => { const zh = RESOURCES[key][0]; return t(zh,globalThis.SquarelandsI18n.entries[zh] || zh); };
  function shipment(sh) {
    const done = sh.status === 'arrived';
    const percent = done ? 100 : Math.max(0, Math.min(100,(now()-sh.departAt)/(sh.arriveAt-sh.departAt)*100));
    const items = Object.entries(sh.cargo || {[sh.resource]:sh.amount});
    const mode = {rail:t('铁路','Rail'),air:t('航空','Air'),road:t('普通运输','Road')};
    const seconds = Math.max(0,Math.ceil((sh.arriveAt-now())/1000));
    const route = sh.fallbackReasons && ['rail','air'].map(key => (sh.fallbackReasons[key]||[]).map(r=>escape(r[t('zh','en')])).join(' · ')).filter(Boolean).join(' · ');
    return `<article class="shipment"><h3>${escape(cityBy(sh.from)?.name ?? sh.fromName)} → ${escape(cityBy(sh.to)?.name ?? sh.toName)} <span class="tag">${done?t('已抵达','Arrived'):seconds+t(' 秒','s')}</span></h3>
      <div class="shipment-load">${items.map(([key,n])=>{
        const received = sh.receipts?.[key] ?? sh.received;
        return `<span>${resourceIcon(key)}${name(key)} × ${n}${done && received !== undefined ? ` · ${t('实收','Received')} ${received}` : ''}</span>`;
      }).join('')}</div>
      <p>${mode[sh.mode || 'road']} · ${t('运费','Fee')} ${sh.fee} · ${t('工人','Crew')} ${sh.workers} · ${t('路线','Route')} ${sh.path.length} ${t('格','tiles')}</p>
      ${route?`<details data-shipment="${sh.id}"><summary>${t('回退普通运输的原因','Why road transport?')}</summary><p>${route}</p></details>`:''}
      <div class="progress"><span style="width:${percent}%"></span></div></article>`;
  }
  function transferDialog() {
    const city = current(), others = ownCities().filter(c=>c.id!==city?.id && !c.readyAt);
    if (!city || city.readyAt || !others.length) return toast(t('需要至少两座已建成的城市','You need two completed cities'),true);
    const settings = getState().settings;
    const keys = Object.keys(RESOURCES).sort((a,b)=>city.stock[b]-city.stock[a]);
    openDialog(`<form id="transfer-form" data-no-i18n><h2>${t('城市间调拨','City transfer')}</h2>
      <p>${t('从','From')} ${escape(city.name)} · ${t('可用运输工人','Available crew')} ${city.transportAvailable}</p>
      <label>${t('目的城市','Destination')}<select name="to">${others.map(c=>`<option value="${c.id}">${escape(c.name)}</option>`).join('')}</select></label>
      <div id="cargo-rows"></div><button type="button" class="outline" id="add-cargo">＋ ${t('添加物资','Add cargo')}</button>
      <div class="form-note" id="cargo-preview" aria-live="polite"></div>
      <button type="submit" class="primary full">${t('安排发车','Dispatch')}</button></form>`);
    const form = $('#transfer-form'), rows = $('#cargo-rows');
    const fields = () => [...rows.children];
    const manifest = () => Object.fromEntries(fields().map(row => [row.querySelector('select').value, row.querySelector('input').valueAsNumber]));
    function update() {
      const cargo = manifest();
      const target = cityBy(form.elements.to.value);
      if (!target) return;
      const total = Object.values(cargo).reduce((a,n)=>a+(n||0),0);
      const road = settings.economy.unitsPerWorker;
      for (const row of fields()) {
        const select = row.querySelector('select'), key = select.value;
        for (const option of select.options) option.disabled = option.value!==key && Object.hasOwn(cargo,option.value);
        const inbound = getState().shipments.filter(sh=>sh.to===target.id && sh.status==='transit').reduce((n,sh)=>n+(sh.cargo ? sh.cargo[key]||0 : sh.resource===key?sh.amount:0),0);
        const room = key==='money'?Infinity:Math.max(0, Math.floor(target.capacity-target.stock[key]-inbound));
        row.querySelector('input').max = Math.min(settings.trade.maxAmount,Math.floor(city.stock[key]),room);
        row.querySelector('small').textContent = `${t('库存','Stock')} ${Math.floor(city.stock[key])} · ${t('可接收','Room')} ${Number.isFinite(room)?room:'∞'}`;
        row.querySelector('button').disabled = fields().length===1;
      }
      $('#add-cargo').disabled = fields().length===keys.length;
      $('#cargo-preview').textContent = `${fields().length} ${t('种物资','items')} · ${t('合计','Total')} ${total} · ${t('共用一趟运输','One trip')}\n${t('预计用工','Crew estimate')} · ${t('普通','Road')} ${Math.ceil(total/road)} / ${t('铁路','Rail')} ${Math.ceil(total/(road*settings.transport.railLoadMultiplier))} / ${t('航空','Air')} ${Math.ceil(total/(road*settings.transport.airLoadMultiplier))}\n${t('路线、运费和关税在发车时结算。','Route, fees and tariffs are settled at dispatch.')}`;
    }
    function addRow() {
      const existing = manifest();
      const key = keys.find(k=>k!=='money' && !Object.hasOwn(existing,k)) ?? keys.find(k=>!Object.hasOwn(existing,k));
      if (!key) return;
      const row = document.createElement('div'); row.className = 'cargo-row';
      row.innerHTML = `<label>${t('物资','Cargo')}<select>${keys.map(k=>`<option value="${k}">${name(k)}</option>`).join('')}</select></label>
        <label>${t('数量','Quantity')}<input type="number" min="1" step="1" value="${Math.max(1,Math.min(10,Math.floor(city.stock[key])))}" required></label>
        <button class="outline" type="button" aria-label="${t('移除物资','Remove cargo')}">×</button><small class="muted"></small>`;
      row.querySelector('select').value = key;
      row.querySelector('button').onclick = () => { row.remove(); update(); };
      rows.append(row); update();
    }
    form.oninput = update;
    $('#add-cargo').onclick = addRow;
    addRow();
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector('[type=submit]');
      if (button.disabled) return;
      button.disabled = true;
      if (await act('dispatchCargo',{cityId:city.id,to:form.elements.to.value,cargo:manifest()},t('运输队已出发','Shipment dispatched'))) closeDialog();
      else button.disabled = false;
    };
  }
  return function renderLogistics() {
    const panel = $('#logistics-panel'), {shipments} = getState();
    const expanded = new Set([...panel.querySelectorAll('details[open]')].map(d=>d.dataset.shipment));
    panel.innerHTML = `<section data-no-i18n><div class="row-between"><h2 class="panel-title">${t('物资流转','Shipments')}</h2><button class="outline" id="transfer">＋ ${t('城市间调拨','City transfer')}</button></div>
      <p class="notice">${t('同一出发城与目的城的多种物资可合单发车。同期补货或定期调拨会自动合单，按总载量派工，到货后归还工人。','Group resources on one trip between two cities. Restocks and recurring transfers each combine eligible loads. Crew is assigned by total volume and released on arrival.')}</p>
      ${shipments.length?[...shipments].reverse().map(shipment).join(''):`<div class="empty-state">${t('暂时没有运输任务。购买现货或向另一座城市调拨物资后，车队将在此显示。','No shipments yet. Buy goods or dispatch a city transfer to see them here.')}</div>`}</section>`;
    for (const d of panel.querySelectorAll('details')) d.open = expanded.has(d.dataset.shipment);
    $('#transfer').onclick = transferDialog;
  };
}
