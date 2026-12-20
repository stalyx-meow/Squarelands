import { RESOURCES } from '/shared/config.js';

// The city and controls are rendered together so a draft cannot follow a city switch.
export function logisticsControls(c, state, escape, en = false, section = 'all') {
  const t = (zh, english) => en ? english : zh;
  const name = key => {
    const source = RESOURCES[key][0];
    return en ? (globalThis.SquarelandsI18n?.entries[source] ?? source) : source;
  };
  const { rules, automation, trade } = state.settings;
  const resourceOptions = keys => keys.filter(k=>k!=='power').map(k => `<option value="${k}">${name(k)}</option>`).join('');
  const reservation = (id, value, title, caption) => `
    <article class="info-card spaced">
      <h3>${title}</h3>
      <p class="muted">${caption}</p>
      <form id="${id}" class="inline-form">
        <label>${t('预留人数', 'Reserved workers')}
          <input name="value" type="number" min="0" max="100000" step="1" value="${value}" required>
        </label>
        <button class="outline">${t('保存预留', 'Save reservation')}</button>
      </form>
    </article>`;
  const workers = () => `
    <div class="metrics">
      <article class="info-card"><h3>${t('劳动力', 'Workforce')}</h3>
        <div class="value">${c.workers}</div><p>${t('运营岗位需求', 'Operating jobs')} ${c.operatingDemand}</p>${c.projectWorkers?`<p>${t('联盟工程占用','Assigned to projects')} ${c.projectWorkers}</p>`:''}${c.militaryWorkers?`<p>${t('另有军团占用','Reserved for corps')} ${c.militaryWorkers}</p>`:''}</article>
      <article class="info-card"><h3>${t('可投入施工', 'Available builders')}</h3>
        <div class="value">${c.constructionAvailable}</div><p>${t('施工占用', 'Busy builders')} ${c.constructionBusy}</p></article>
      <article class="info-card"><h3>${t('可投入运输', 'Available freight workers')}</h3>
        <div class="value">${c.transportAvailable}</div><p>${t('运输占用', 'In transit')} ${c.transportWorkers || 0}</p></article>
    </div>
    ${reservation('builders-form', c.constructionReserve, t('建筑工人预留', 'Reserved builders'),
      t(`每项施工需要 ${rules.constructionWorkers} 人。预留的建筑工人不参加生产和运输，预留不足时可使用空闲工人。`,
        `Each project needs ${rules.constructionWorkers} workers. Reserved builders skip production and freight. Spare workers can join construction.`))}
    ${reservation('freight-reserve-form', c.transportReserve, t('运输工人预留', 'Reserved freight workers'),
      t('运输优先使用预留工人，不足时调用空闲人员。预留过多会影响生产。', 'Shipments use reserved workers first, then spare workers. High reserves can slow production.'))}`;

  function threshold(supply) {
    const id = supply ? 'supply-threshold-form' : 'threshold-form';
    const overrides = supply ? c.supplyThresholds : c.thresholds;
    const keys = supply ? Object.keys(RESOURCES) : Object.keys(state.settings.prices);
    const ratio = supply ? automation.supplyRatio : automation.saleRatio;
    const percent = Number((ratio * 100).toFixed(3));
    const title = supply ? t('自动补货', 'Auto restock') : t('自动出售', 'Auto sell');
    const caption = supply
      ? t('库存低于下限时，从就近的自有城池调入物资。计算缺口时计入在途货物，发货城承担运费和人力。', 'Below this threshold, nearby cities you own send supplies. Inbound cargo counts. The sender provides workers and pays for freight.')
      : t('超过保留量的部分自动出售。设为 0 会卖出全部库存。资金不会出售。', 'Sell stock above this limit. A limit of 0 sells everything. Funds are excluded.');
    return `<article class="info-card spaced">
      <div class="row-between"><h3>${title}</h3>
        ${supply ? `<button id="auto-supply" class="outline" aria-pressed="${c.autoSupply}">${c.autoSupply ? t('关闭自动补货', 'Disable restocking') : t('开启自动补货', 'Enable restocking')}</button>` : ''}
      </div>
      <p class="muted">${caption}</p>
      <form id="${id}" class="form-grid" data-ratio="${ratio}">
        <label>${t('物资', 'Resource')}<select name="resource">${resourceOptions(keys)}</select></label>
        <label>${t('模式', 'Mode')}<select name="mode">
          <option value="default">${t('默认', 'Default')} ${percent}%</option>
          <option value="custom">${t('自定义', 'Custom')}</option>
          <option value="disabled">${t('关闭此物资', 'Disable for this item')}</option>
        </select></label>
        <label>${supply ? t('补货下限', 'Restock below') : t('保留量', 'Keep in stock')}
          <input name="value" type="number" min="0" max="1000000" step="0.01">
        </label>
        <button class="outline">${supply ? t('保存补货规则', 'Save restock rule') : t('保存出售规则', 'Save sale rule')}</button>
      </form>
      <div class="mini-resource-grid">${Object.entries(overrides).map(([k, v]) =>
        `<span class="tag">${name(k)} · ${v ?? t('已关闭', 'Off')}</span>`).join('')}</div>
    </article>`;
  }
  function transfers() {
    const others = state.cities.filter(v => v.owner === c.owner && v.id !== c.id && !v.readyAt);
    const status = {
      'waiting-load': t('未满最低装载量，等待合单','Waiting for minimum load'),
      stock:t('发货城可用库存不足','Insufficient surplus'), capacity:t('接收城可用仓储不足','Destination full'), workers:t('运输工人不足','Not enough crew'),
      waiting: t('等待首期', 'Waiting'), sent: t('已发车', 'Sent'), partial: t('部分发车', 'Partially sent'),
      'stock-workers-capacity': t('库存、空闲工人或接收容量不足', 'Insufficient stock, workers or capacity'),
      funds: t('运费不足', 'Insufficient funds'), 'route-workers': t('路线不通或工人不足', 'Route blocked or insufficient workers'),
      'target-building': t('目的城尚未完工', 'Destination under construction')
    };
    const policy=c.dispatchPolicy || {minLoad:1,maxWait:0,priority:''}, last=c.dispatchStatus;
    return `<article class="info-card spaced">
      <h3>${t('自动发车策略','Automatic dispatch')}</h3>
      <p class="muted">${t('适用于本城发出的补货和周期调拨。优先物资有货即发，其他货物等到满载或超时。等待设为 0 可立即发车。','For outbound restocks and scheduled loads. Priority cargo goes first. Other trips wait for the minimum load or timeout. Set zero wait for immediate dispatch.')}</p>
      <form id="dispatch-policy-form" class="form-grid">
        <label>${t('最低装载量','Minimum load')}<input type="number" name="minLoad" value="${policy.minLoad}" min="1" max="${trade.maxAmount}" required></label>
        <label>${t('最长等待（模拟秒）','Wait limit (game seconds)')}<input type="number" name="maxWait" value="${policy.maxWait}" min="0" max="3600" required></label>
        <label>${t('优先物资','Priority cargo')}<select name="priority"><option value="">${t('无','None')}</option>${resourceOptions(Object.keys(RESOURCES)).replace(`value="${policy.priority}"`,`value="${policy.priority}" selected`)}</select></label>
        <button class="outline">${t('保存发车策略','Save dispatch rules')}</button>
      </form>
      ${last?`<p>${escape(state.cities.find(city=>city.id===last.to)?.name||'—')} · ${status[last.reason]} · ${last.total}${last.until?` · ${Math.max(0,Math.ceil((last.until-state.serverTime)/1000))} s`:''}</p>`:''}
    </article><article class="info-card spaced">
      <h3>${t('每周期城池调配', 'Periodic transfers')}</h3>
      <p class="muted">${t(`每 ${rules.cycleSeconds} 秒发货一次，缺货时部分发货或跳过。再次保存同一目的城和物资会更新数量。`,
        `Ship every ${rules.cycleSeconds}s. Shortages reduce or skip shipments. Saving the same resource and destination updates the amount.`)}</p>
      ${others.length ? `<form id="periodic-transfer-form" class="form-grid">
        <label>${t('目的城池', 'Destination')}<select name="to" required>
          ${others.map(v => `<option value="${v.id}">${escape(v.name)}</option>`).join('')}
        </select></label>
        <label>${t('物资', 'Resource')}<select name="resource">${resourceOptions(Object.keys(RESOURCES))}</select></label>
        <label>${t('每周期数量', 'Amount per cycle')}<input type="number" name="amount" min="1" max="${trade.maxAmount}" value="20" required></label>
        <button class="outline">${t('保存周期调配', 'Save transfer')}</button>
      </form>` : `<p>${t('需要另一座已建成的自有城池', 'Requires another completed city you own')}</p>`}
      ${(c.transferRules || []).map(rule => `<article class="shipment">
        <h3>${name(rule.resource)} × ${rule.amount} → ${escape(state.cities.find(v => v.id === rule.to)?.name || '—')}</h3>
        <p>${status[rule.status] || status.waiting}${rule.lastAmount !== undefined ? ' · ' + t('上次发货', 'Last dispatch') + ' ' + rule.lastAmount : ''}</p>
        <button class="outline danger" data-remove-transfer="${rule.id}">${t('删除规则', 'Delete rule')}</button>
      </article>`).join('')}
    </article>`;
  }
  return `<section class="spaced" data-no-i18n>
    ${section === 'automation' ? '' : workers()}
    ${section === 'workers' ? '' : threshold(true) + threshold(false) + transfers()}
  </section>`;
}

export function bindLogisticsControls(node, c, act, drafts = new Map()) {
  for (const [id, action] of [['builders-form', 'constructionReserve'], ['freight-reserve-form', 'transportReserve']]) {
    const form = node.querySelector('#' + id);
    if (!form) continue;
    form.onsubmit = event => {
      event.preventDefault();
      act(action, {cityId:c.id, value:Number(form.elements.value.value)});
    };
  }
  const master = node.querySelector('#auto-supply');
  if (!master) return;
  master.onclick = () => act('autoSupply', {cityId:c.id, value:!c.autoSupply});

  function bindThreshold(id, action, limits, overrides) {
    const form = node.querySelector('#' + id);
    const { resource, mode, value } = form.elements;
    function setMode() {
      value.required = mode.value === 'custom';
      value.readOnly = mode.value === 'disabled';
      if (value.readOnly) value.value = '';
      if (mode.value === 'default') value.value = Number(((c.capacities?.[resource.value] ?? c.capacity) * Number(form.dataset.ratio)).toFixed(2));
    }
    function selectResource() {
      const key = resource.value;
      mode.value = !Object.hasOwn(overrides, key) ? 'default' : overrides[key] === null ? 'disabled' : 'custom';
      value.value = limits[key] ?? '';
      setMode();
    }
    // Update dependent fields before the parent records the form's draft.
    resource.oninput = selectResource;
    mode.oninput = setMode;
    value.oninput = () => { mode.value = 'custom'; setMode(); };
    if (drafts.has(`${c.id}:${id}`)) setMode();
    else selectResource();
    form.onsubmit = event => {
      event.preventDefault();
      act(action, {cityId:c.id, resource:resource.value, mode:mode.value, value:mode.value === 'disabled' ? null : Number(value.value)});
    };
  }
  bindThreshold('supply-threshold-form', 'supplyThreshold', c.supplyLimits, c.supplyThresholds);
  bindThreshold('threshold-form', 'threshold', c.saleLimits, c.thresholds);
  const policy = node.querySelector('#dispatch-policy-form');
  if (policy) policy.onsubmit = event => {
    event.preventDefault();
    const {minLoad,maxWait,priority}=policy.elements;
    act('dispatchPolicy',{cityId:c.id,minLoad:minLoad.valueAsNumber,maxWait:maxWait.valueAsNumber,priority:priority.value});
  };
  const periodic = node.querySelector('#periodic-transfer-form');
  if (periodic) periodic.onsubmit = event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(periodic));
    act('transferRule', {cityId:c.id, ...data, amount:Number(data.amount)});
  };
  for (const button of node.querySelectorAll('[data-remove-transfer]')) {
    button.onclick = () => act('removeTransferRule', {cityId:c.id, ruleId:button.dataset.removeTransfer});
  }
}
