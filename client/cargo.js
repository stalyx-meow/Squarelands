import { storageGroup, storageBuilding } from '/shared/storage.js';
import { RESOURCES } from '/shared/config.js';
import { resourceIcon } from './market.js';
import { paintBuildings } from './icons.js';
import { installRail } from './rail.js';

export function installCargo(ui) {
  const { $, api, getState, current, cityBy, ownCities, language, escape, act, now, openDialog, closeDialog, toast } = ui;
  const t = (zh,en) => language() === 'en' ? en : zh;
  const name = key => { const zh = RESOURCES[key][0]; return t(zh,globalThis.SquarelandsI18n.entries[zh] || zh); };
  const rail = installRail(ui,name);
  const via = route => [...new Set((route.hubs||[]).map(b=>cityBy(b.cityId)?.name).filter(Boolean))].map(escape).join(' → ');
  const breakdown = route => route.tariffs===undefined ? `${t('费用','Cost')} ${route.fee}` :
    `${t('运费','Freight')} ${route.freight} + ${t('服务费','Service')} ${route.serviceFee} + ${t('关税','Tariff')} ${route.tariffs} = ${route.fee}`;
  function shipment(sh) {
    const done = sh.status === 'arrived';
    const percent = done ? 100 : Math.max(0, Math.min(100,(now()-sh.departAt)/(sh.arriveAt-sh.departAt)*100));
    const items = Object.entries(sh.cargo || {[sh.resource]:sh.amount});
    const mode = {rail:t('铁路','Rail'),air:t('航空','Air'),sea:t('海运','Sea'),road:t('普通运输','Road')};
    const seconds = Math.max(0,Math.ceil((sh.arriveAt-now())/1000));
    const route = sh.fallbackReasons && ['rail','air','sea'].map(key => (sh.fallbackReasons[key]||[]).map(r=>escape(r[t('zh','en')])).join(' · ')).filter(Boolean).join(' · ');
    return `<article class="shipment"><h3>${escape(cityBy(sh.from)?.name ?? sh.fromName)} → ${escape(cityBy(sh.to)?.name ?? sh.toName)} <span class="tag">${done?t('已抵达','Arrived'):seconds+t(' 秒','s')}</span></h3>
      <div class="shipment-load">${items.map(([key,n])=>{
        const received = sh.receipts?.[key] ?? sh.received;
        return `<span>${resourceIcon(key)}${name(key)} × ${n}${done && !sh.military && received !== undefined ? ` · ${t('实收','Received')} ${received}` : ''}</span>`;
      }).join('')}</div>
      <p>${sh.military?t('军需 · ','Military · '):sh.lineId?t('固定班次 · ','Scheduled · '):''}${mode[sh.mode || 'road']} · ${breakdown(sh)} · ${t('工人','Crew')} ${sh.workers} · ${t('路线','Route')} ${sh.path.length} ${t('格','tiles')}</p>
      ${via(sh)?`<p class="muted">${t('途经枢纽','Via')} ${via(sh)}</p>`:''}
      ${route?`<details data-shipment="${sh.id}"><summary>${t('回退普通运输的原因','Why road transport?')}</summary><p>${route}</p></details>`:''}
      <div class="progress"><span style="width:${percent}%"></span></div></article>`;
  }
  function transferDialog() {
    const city=current();
    const others=ownCities().filter(candidate=>candidate.id!==city?.id && !candidate.readyAt);
    if (!city || city.readyAt || !others.length) return toast(t('请选择已建成的出发城，并等待另一座自有城市完工。','Choose a completed origin and wait for a second city to finish construction.'),true);
    const settings = getState().settings;
    const keys = Object.keys(RESOURCES).filter(k=>k!=='power' && (k!=='equipment'||getState().military?.enabled||city.stock[k])).sort((a,b)=>city.stock[b]-city.stock[a]);
    openDialog(`<form id="transfer-form" data-no-i18n><h2>${t('城市间调拨','City transfer')}</h2>
      <p>${t('从','From')} ${escape(city.name)} · ${t('可用运输工人','Available crew')} ${city.transportAvailable}</p>
      <label>${t('目的城市','Destination')}<select name="to">${others.map(c=>`<option value="${c.id}">${escape(c.name)}</option>`).join('')}</select></label>
      <div id="cargo-rows"></div><button type="button" class="outline" id="add-cargo">＋ ${t('添加物资','Add cargo')}</button>
      <div class="form-note" id="cargo-preview" aria-live="polite"></div>
      <button type="submit" class="primary full">${t('安排发车','Dispatch')}</button></form>`);
    const form = $('#transfer-form'), rows = $('#cargo-rows');
    const fields = () => [...rows.children];
    const manifest = () => Object.fromEntries(fields().map(row => [row.querySelector('select').value, row.querySelector('input').valueAsNumber]));
    const preview = $('#cargo-preview');
    const submit=form.querySelector('[type=submit]');
    let timer, revision = 0, quote;
    async function compare(to, cargo, version) {
      if (!form.isConnected || version !== revision) return;
      try {
        const {result} = await api('/api/action',{action:'quoteCargo',cityId:city.id,to,cargo});
        if (!form.isConnected || version !== revision) return;
        const types = {road:t('普通','Road'),rail:t('铁路','Rail'),air:t('航空','Air'),sea:t('海运','Sea')};
        preview.insertAdjacentHTML('beforeend',Object.entries(types).map(([mode,label])=>{
          const route=result.routes.find(v=>v.mode===mode), problems=result.diagnostics[mode]||[];
          if(mode==='sea' && !route && !problems.length)return '';
          const details=route ? `${route.distance} ${t('格','tiles')} · ${route.seconds} s · ${route.workers} ${t('人','crew')} · ${breakdown(route)}${route.fuel?` · ${t('每端耗油','Fuel/end')} ${route.fuel}`:''}${via(route)?` · ${t('途经','Via')} ${via(route)}`:''}` : '';
          return `<div class="cargo-quote ${route?.selected?'chosen':''}"><b>${label}${route?.selected?' ✓':''}</b><span>${details}${problems.length?' '+problems.map(v=>escape(v[t('zh','en')])).join(' · '):''}</span></div>`;
        }).join(''));
        quote=result.routes.find(v=>v.selected);
        submit.disabled=!quote;
      } catch(error) { if (form.isConnected && revision===version) preview.textContent=error.message; }
    }
    function update() {
      clearTimeout(timer);
      quote=null;
      submit.disabled=true;
      const version=++revision;
      const cargo = manifest();
      const target = cityBy(form.elements.to.value);
      if (!target) return;
      const total = Object.values(cargo).reduce((a,n)=>a+(n||0),0);

      for (const row of fields()) {
        const select = row.querySelector('select'), key = select.value;
        for (const option of select.options) option.disabled = option.value!==key && Object.hasOwn(cargo,option.value);
        const shared = Object.entries(cargo).reduce((sum,[k,n])=>sum+(k!==key && storageGroup(k)===storageGroup(key)?n||0:0),0);
        const room = key==='money'?Infinity:Math.max(0, Math.floor(target.rooms[key]-shared));
        const facility = settings.buildings[storageBuilding(key)].name;
        row.querySelector('input').max = Math.min(settings.trade.maxAmount,Math.floor(city.stock[key]),room);
        row.querySelector('small').textContent = `${t('库存','Stock')} ${Math.floor(city.stock[key])} · ${t('可接收','Room')} ${Number.isFinite(room)?room:'∞'}${room<row.querySelector('input').valueAsNumber?' · '+t(facility,globalThis.SquarelandsI18n.entries[facility]||facility):''}`;
        row.querySelector('button').disabled = fields().length===1;
      }
      $('#add-cargo').disabled = fields().length===keys.length;
      preview.textContent = `${fields().length} ${t('种物资','items')} · ${t('合计','Total')} ${total} · ${t('发车时复核路线与费用','Rechecked at dispatch')}`;
      if (form.checkValidity()) timer=setTimeout(()=>compare(target.id,cargo,version),250);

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
      if (submit.disabled || !quote) return;
      submit.disabled = true;
      if (await act('dispatchCargo',{cityId:city.id,to:form.elements.to.value,cargo:manifest(),
        expectedFee:quote.fee,expectedService:quote.serviceFee,expectedMode:quote.mode},t('运输队已出发','Shipment dispatched'))) closeDialog();
      else update();
    };
  }
  return function renderLogistics() {
    const panel = $('#logistics-panel'), {shipments} = getState();
    const expanded = new Set([...panel.querySelectorAll('details[open]')].map(d=>d.dataset.shipment));
    panel.innerHTML = `${rail.html()}<section data-no-i18n><div class="row-between"><h2 class="panel-title">${t('物资流转','Shipments')}</h2><button class="outline" id="transfer">＋ ${t('城市间调拨','City transfer')}</button></div>
      <p class="notice">${t('同一出发城与目的城的多种物资可合单发车。同期补货或定期调拨会自动合单，按总载量派工，到货后归还工人。','Group resources on one trip between two cities. Restocks and recurring transfers each combine eligible loads. Crew is assigned by total volume and released on arrival.')}</p>
      ${shipments.length?[...shipments].reverse().map(shipment).join(''):`<div class="empty-state">${t('暂时没有运输任务。购买现货或向另一座城市调拨物资后，车队将在此显示。','No shipments yet. Buy goods or dispatch a city transfer to see them here.')}</div>`}</section>`;
    for (const d of panel.querySelectorAll('details')) d.open = expanded.has(d.dataset.shipment);
    $('#transfer').onclick = transferDialog;
    rail.bind(panel);
    paintBuildings(panel);
  };
}
