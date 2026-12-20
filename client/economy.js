import { RESOURCES } from '../shared/config.js';
import { buildingDefinition } from '../shared/building-stats.js';
import { productionChain } from './production-chain.js';

export function depletion(amount, rate, seconds) {
  if (amount <= 0) return 0;
  return rate < 0 ? Math.ceil(amount * seconds / -rate) : null;
}

// At zero stock the net rate can be zero too. Keep warning if a plant still needs it.
export function stockWarnings(city, settings, coop = false) {
  const demanded = new Set(Object.keys(settings.needs).filter(k => settings.needs[k] > 0));
  for (const b of city.buildings) {
    if (b.readyAt || (!coop && settings.buildings[b.type].military)) continue;
    const { input } = buildingDefinition(settings.buildings[b.type], b);
    for (const [key,n] of Object.entries(input)) if (n > 0) demanded.add(key);
  }
  const seconds = settings.rules.cycleSeconds;
  const low = new Set();
  for (const [key,amount] of Object.entries(city.stock)) {
    if (key === 'power' || key === 'money') continue;
    const time = depletion(amount, city.rates[key], seconds);
    if (time !== null && time <= 3 * seconds && (time > 0 || demanded.has(key))) low.add(key);
  }
  if (city.specialization === 'science' && city.buildings.some(b => b.type === 'school' && !b.readyAt)
      && (city.scienceCycles || 0) <= 3 && city.stock.chips < 1) low.add('chips');
  return low;
}

export function summarize(periods) {
  const rows = {};
  let income = 0, expense = 0;
  for (const period of periods) for (const [key, value] of Object.entries(period)) {
    const row = rows[key.slice(1)] ??= { income: 0, expense: 0 };
    if (key.startsWith('+')) { income += value; row.income += value; }
    else { expense += value; row.expense += value; }
  }
  return { rows, income, expense, net: income - expense };
}

export function installEconomy({ $, getState, current, language, escape, act, openDialog, closeDialog, drafts, toast, showTab, openWorld }) {
  const t = (zh, en) => language() === 'en' ? en : zh;
  const format = n => n.toLocaleString(language(), { maximumFractionDigits: 2 });
  const signed = n => (n > 0 ? '+' : '') + format(n);
  const title = key => {
    const zh = RESOURCES[key][0];
    return t(zh, globalThis.SquarelandsI18n?.entries[zh] ?? zh);
  };
  function duration(seconds) {
    if (seconds >= 86400) return format(Math.round(seconds / 8640) / 10) + t(' 天','d');
    if (seconds >= 3600) return format(Math.round(seconds / 360) / 10) + t(' 小时','h');
    if (seconds >= 60) return Math.floor(seconds / 60) + t(' 分','m') + (seconds % 60 ? ` ${seconds % 60}` + t(' 秒','s') : '');
    return seconds + t(' 秒','s');
  }
  function inventory(city) {
    const panel = $('#inventory-panel');
    if (!panel.querySelector('.warehouse-capacity') || panel.querySelector('.eco-forecast')) return;
    const { settings } = getState();
    const seconds = settings.rules.cycleSeconds;
    const low = stockWarnings(city, settings, getState().military.enabled);
    const alerts = [];
    for (const row of panel.querySelectorAll('.warehouse-row[data-resource]')) {
      const key = row.dataset.resource;
      if (key === 'power') continue;
      const time = depletion(city.stock[key], city.rates[key], seconds);
      const urgent = low.has(key);
      if (urgent) alerts.push(title(key));
      const label = time === null ? t('未减少','Steady') : time === 0 ? t('已耗尽','Empty') : '≈ ' + duration(time);
      row.querySelector('.warehouse-rate').insertAdjacentHTML('beforeend', `<small class="eco-eta ${urgent ? 'eco-down' : ''}" data-no-i18n>${label}</small>`);
    }
    panel.querySelector('.warehouse-capacity').insertAdjacentHTML('afterend', `<div class="eco-forecast" data-no-i18n>
      <span>${t('按当前净消耗估算剩余时间，不计之后的补货。','Time left at the current net consumption rate, excluding future restocks.')}
      ${alerts.length ? `<b class="eco-down">${t('三周期内短缺','Low within three cycles')} · ${alerts.join(' / ')}</b>` : ''}</span>
      <button class="outline" data-eco-chain>${t('生产关系图','Production chains')}</button>
      <button class="outline" data-eco-flows>${t('库存变化','Stock changes')}</button>
      <button class="outline" data-eco-book>${t('城市损益表','City finances')}</button></div>`);
    panel.querySelector('[data-eco-flows]').onclick = () => stockFlows(city.id);
    panel.querySelector('[data-eco-book]').onclick = () => finances(city.id);
    for (const button of panel.querySelectorAll('[data-eco-chain]')) {
      button.onclick = () => showChain(button.dataset.ecoChain || 'steel');
    }
  }
  function showChain(key) {
    const city = current();
    if (!city) return;
    openDialog(productionChain(getState(), city, key, t, format));
    const diagram = $('.production-chain');
    diagram.onclick = event => {
      const button = event.target.closest('[data-chain-link],[data-chain-resource]');
      if (button) showChain(button.dataset.chainLink || button.dataset.chainResource);
    };
    diagram.querySelector('h2').focus({preventScroll:true});
  }
  function stockFlows(id, previous = false) {
    const book = getState().economy.books[id];
    if(!book) return;
    const reasons = {military:t('军团与护送','Corps and escorts'),output:t('生产','Produced'), input:t('原料与用电','Inputs'), consume:t('居民消费','Residents'),
      research:t('科研','Research'), science:t('科技城投入','Science funding'),
      loss:t('仓满损耗与弃电','Overflow and energy losses'), transfer:t('运输','Shipments'), freight:t('机场用油','Airport fuel'),
      shop:t('官方商城','Shop'), trade:t('贸易','Trade'), escrow:t('挂单与撤回','Listings'), autoSale:t('自动出售','Auto sales'), construction:t('建设与拆除','Construction')};
    const rows=Object.entries((previous ? book.lastFlows : book.flows) || {});
    openDialog(`<section class="eco-dialog" data-no-i18n><h2>${t('库存变化','Stock changes')}</h2>
      <div class="tabs"><button data-flow-period="now" class="${previous?'':'active'}">${t('本周期','This cycle')}</button><button data-flow-period="last" class="${previous?'active':''}">${t('上一周期','Previous cycle')}</button></div>
      <table class="eco-table"><tbody>${rows.map(([key,changes])=>`<tr><th>${title(key)}<br>${signed(Object.values(changes).reduce((a,b)=>a+b,0))}</th><td>${Object.entries(changes).map(([reason,n])=>`${reasons[reason]||t('其他','Other')} ${signed(n)}`).join(' · ')}</td></tr>`).join('')}</tbody></table>
      ${rows.length?'':`<p>${t('本期暂无库存变化。','No recorded changes.')}</p>`}</section>`);
    for(const button of document.querySelectorAll('[data-flow-period]'))button.onclick=()=>stockFlows(id,button.dataset.flowPeriod==='last');
  }
  function finances(id, range = 'recent') {
    const city = current();
    if (city?.id !== id) return;
    const book = getState().economy.books[id];
    const periods = range === 'total' ? [book.total] : range === 'current' ? [book.current] : book.recent.slice(0, 6).concat(book.current);
    const { income, expense, net, rows } = summarize(periods);
    const categories = {
      eventOrder:t('世界采购','Event orders'),educationBudget:t('教育拨款','Education'),greenPolicy:t('环境治理','Environment'),commerceTax:t('商业收入','Commerce'),
      league:t('联盟收支','Alliance'),portService:t('港口服务费','Port service'),war:t('战争结算','War settlement'),
      loan:t('建设贷款','Construction loan'),loanPayment:t('偿还贷款','Repayment'),bond:t('工程债券','Project bonds'),investment:t('产业投资','Investment'),dividend:t('项目分红','Dividends'),
      military:t('军费与任务收益','Corps and missions'),railService:t('铁路服务费','Rail service'),
      nuclearFuel:t('核燃料服务费','Nuclear fuel service'),
      research:t('科研','Research'), license:t('技术授权','Technology licenses'), specialize:t('城市转型','City transition'),
      tourism:t('旅游','Tourism'), commerce:t('贸易服务','Trade services'), science:t('科技城投入','Science funding'),
      maintenance:t('建筑维护','Maintenance'), services:t('公共服务','Public services'),
      tax: t('居民税收','Taxes'), shop: t('官方商城与自动出售','Shop and auto sales'), trade: t('玩家贸易','Player trades'),
      construction: t('建设与拆除','Construction'), escrow: t('合约托管与赔付','Escrow and claims'), freight: t('运输费用','Freight'),
      toll: t('通行税','Tolls'), transfer: t('城际调拨','Transfers'), property: t('城池交易','City sales'), other: t('其他收支','Other')
    };
    const money = n => format(n / 100);
    const entries = Object.entries(rows).sort(([,a],[,b]) => b.income + b.expense - a.income - a.expense);
    const options = [['current', t('本周期','This cycle')], ['recent', t('近六期与本期','Last 6 + current')], ['total', t('累计','All time')]];
    openDialog(`<section class="eco-dialog" data-no-i18n><h2>${t('城市损益表','City finances')} · ${escape(city.name)}</h2>
      <div class="tabs">${options.map(([key,label]) => `<button data-period="${key}" class="${range===key?'active':''}" aria-pressed="${range===key}">${label}</button>`).join('')}</div>
      <div class="eco-summary"><span>${t('资金净变化','Net change')}<b class="${net < 0 ? 'eco-down' : ''}">${signed(net / 100)}</b></span>
      <span>${t('收入','Income')}<b>${money(income)}</b></span><span>${t('支出','Expenses')}<b>${money(expense)}</b></span></div>
      ${entries.length ? `<table class="eco-table"><thead><tr><th>${t('来源','Source')}</th><th>${t('收入','In')}</th><th>${t('支出','Out')}</th></tr></thead>
        <tbody>${entries.map(([reason,row]) => `<tr><th>${categories[reason] || categories.other}</th><td>${money(row.income)}</td><td>${money(row.expense)}</td></tr>`).join('')}</tbody></table>` : `<p>${t('本期暂无资金变动。','No cash movements yet.')}</p>`}
      <p class="muted">${t('按实际资金收付统计，含调拨、托管及退款，不估算库存价值。旧城从启用报表时开始记账。','Based on actual cash flow including transfers, escrow and refunds. Inventory values are excluded. Tracking starts when this feature is enabled.')}</p></section>`);
    for (const button of document.querySelectorAll('[data-period]')) button.onclick = () => finances(id, button.dataset.period);
  }
  function offline() {
    const report = getState().economy.report;
    const m = report?.military,life=report?.living,season=report?.seasons;
    const date = value => new Date(value).toLocaleString(language(), { dateStyle: 'short', timeStyle: 'short' });
    openDialog(`<section class="eco-dialog" data-no-i18n><h2>${t('离线报告','While away')}</h2>
      <p class="muted">${t('所有设备离开世界超过一分钟后，重新连接时记录各城变化。停服期间不会生产。','Changes are recorded when you return after a minute away on all devices. Production stops when the server is off.')}</p>
      ${report ? `<h3>${date(report.from)} → ${date(report.to)}</h3>
        ${life?`<article class="info-card spaced"><h3>${t('季节与民生','City life')}</h3>
          ${life.events.map(e=>`<p><b>${escape(t(e.name,e.nameEn))}</b> · ${escape(t(e.summary,e.summaryEn))}</p>`).join('')}
          <p>${t('净迁入','Net migration')} ${signed(life.migration)} · ${t('采购收入','Orders')} ${signed(life.earnings)}</p><button class="outline" data-away="living">${t('查看民生','City life')}</button></article>`:''}
        ${season?`<article class="info-card spaced"><h3>${t('世界纪事','World almanac')}</h3>
          ${season.results.map(a=>`<p>${t('已结算赛季','Season ended')} ${a.number} · ${t('获得荣誉','Titles earned')} ${Object.values(a.awards).filter(list=>list.some(v=>v.owner===getState().user.id)).length}</p>`).join('')}
          ${season.news.map(e=>`<p>${escape(t(e.name,e.nameEn))} · ${escape(e.participant||'')}</p>`).join('')}
          <button class="outline" data-away="${season.results.length?'honors':'history'}">${t('查看详情','View details')}</button></article>`:''}
        ${m ? `<article class="info-card spaced"><h3>${t('军团与护送','Corps and escorts')}</h3>
          <p>${t('成功','Successful')} ${m.success} / ${m.completed} · ${t('其中承运','Supply runs')} ${m.supplied} · ${t('损兵','Losses')} ${m.losses}</p>
          <p>${t('已结任务净收入','Net proceeds from completed missions')} <b>${signed(m.net)}</b></p>
          ${getState().military.enabled ? `<button class="outline" id="offline-missions">${t('查看战报','View reports')}</button>` : ''}</article>` : ''}
        ${report.cities.map(c => {
        const amounts = Object.entries(c.stock || {}).filter(([k]) => k !== 'money');
        return `<article class="info-card spaced"><h3>${escape(c.name)}</h3>
          ${c.acquired || c.sold ? `<p>${c.sold ? t('已转出','Transferred out') : t('新增城池','New city')}</p>` : `
          <p>${t('资金','Funds')} <b>${signed(c.stock.money || 0)}</b> · ${t('人口','Residents')} <b>${signed(c.population)}</b> · ${t('到货','Deliveries')} <b>${c.deliveries}</b></p>
          ${c.completed ? `<p>${t('城池建成','City completed')}</p>` : ''}
          ${c.levels || c.buildings ? `<p>${t('城池等级','City level')} ${signed(c.levels)} · ${t('已建建筑总等级','Total building levels')} ${signed(c.buildings)}</p>` : ''}
          ${amounts.length ? `<div class="mini-resource-grid">${amounts.map(([k,v]) => `<span class="tag ${v < 0 ? 'eco-down' : ''}">${title(k)} ${signed(v)}</span>`).join('')}</div>` : ''}`}
        </article>`;
      }).join('')}` : `<p>${t('暂无离线记录。','No report yet.')}</p>`}</section>`);
    for(const b of document.querySelectorAll('[data-away]'))b.onclick=()=>{closeDialog();openWorld(b.dataset.away);};
    $('#offline-missions')?.addEventListener('click',()=>{
      closeDialog();
      showTab('military');
      $('#military-panel [data-mil-tab="reports"]')?.click();
    });
  }
  function templateList(city) {
    const list = getState().economy.templates;
    openDialog(`<section class="eco-dialog" data-no-i18n><h2>${t('自动化模板','Automation templates')}</h2>
      <p>${t('当前城池','Current city')} · <b>${escape(city.name)}</b></p>
      <p class="muted">${t('保存已生效的工人预留、自动补货开关和物资阈值。周期调配路线与通行政策保留原设置。','Save active worker reserves, restocking and sale thresholds. Routes and transit policies stay unchanged.')}</p>
      <form id="eco-save" class="inline-form"><label>${t('模板名称','Template name')}<input name="name" maxlength="24" required value="${escape(city.name)}"></label>
      <button class="primary">${t('保存为模板','Save template')}</button></form>
      <h3 class="spaced">${t('我的模板','My templates')} · ${list.length} / 20</h3>
      ${list.map(item => `<div class="eco-template"><b>${escape(item.name)}</b><button class="outline" data-preview="${item.id}">${t('预览','Preview')}</button><button class="danger" data-remove="${item.id}">${t('删除','Delete')}</button></div>`).join('')}
      </section>`);
    $('#eco-save').onsubmit = async e => {
      e.preventDefault();
      const name = new FormData(e.target).get('name');
      if (await act('saveAutomationTemplate',{ cityId: city.id, name },t('模板已保存','Template saved')) && current()?.id===city.id) templateList(current());
    };
    for (const button of document.querySelectorAll('.eco-template button')) button.onclick = () => {
      const item = list.find(entry => entry.id === (button.dataset.preview || button.dataset.remove));
      if (button.dataset.preview) return preview(city, item);
      openDialog(`<section data-no-i18n><h2>${t('删除模板','Delete template')} · ${escape(item.name)}</h2><p>${t('已应用的城池设置不变。','Existing city settings will stay unchanged.')}</p>
        <button class="outline danger spaced" id="eco-delete">${t('确认删除','Delete')}</button></section>`);
      $('#eco-delete').onclick = async () => {
        if (await act('deleteAutomationTemplate',{ templateId: item.id },t('已删除','Deleted')) && current()?.id===city.id) templateList(current());
      };
    };
  }
  function preview(city, item) {
    const diff = [];
    function text(value) {
      if (value === undefined) return t('默认','Default');
      if (value === null || value === false) return t('关闭','Off');
      if (value === true) return t('开启','On');
      return format(value);
    }
    function compare(label, old, next) {
      if (old !== next) diff.push(`<tr><th>${label}</th><td>${text(old)}</td><td>${text(next)}</td></tr>`);
    }
    const rules = item.rules;
    compare(t('建筑预留','Builders'),city.constructionReserve,rules.constructionReserve);
    compare(t('运输预留','Freight workers'),city.transportReserve,rules.transportReserve);
    compare(t('自动补货','Restock'),city.autoSupply,rules.autoSupply);
    for (const [key, name] of [['supplyThresholds',t('补货','Restock')],['thresholds',t('出售','Sell')]]) {
      for (const k of Object.keys(RESOURCES)) compare(`${title(k)} · ${name}`,city[key][k],rules[key][k]);
    }
    openDialog(`<section class="eco-dialog" data-no-i18n><h2>${escape(item.name)} → ${escape(city.name)}</h2>
      ${diff.length ? `<table class="eco-table"><thead><tr><th>${t('规则','Setting')}</th><th>${t('当前','Now')}</th><th>${t('应用后','New')}</th></tr></thead><tbody>${diff.join('')}</tbody></table>
        <p class="muted">${t('默认阈值按目标城的仓储容量计算。','Default thresholds use the target city’s capacity.')}</p>
        <button class="primary full" id="eco-apply">${t('确认应用','Apply changes')}</button>` : `<p>${t('设置完全相同。','Settings already match.')}</p>`}
      <button class="outline full spaced" id="eco-back">${t('返回模板','Back to templates')}</button></section>`);
    $('#eco-back').onclick = () => templateList(city);
    if ($('#eco-apply')) $('#eco-apply').onclick = async () => {
      const ids = ['builders-form','freight-reserve-form','supply-threshold-form','threshold-form'];
      const previous = ids.map(id => [`${city.id}:${id}`, drafts.get(`${city.id}:${id}`)]);
      for (const [key] of previous) drafts.delete(key);
      if (await act('applyAutomationTemplate',{ cityId: city.id, templateId: item.id },t('模板已应用','Template applied'))) closeDialog();
      else for (const [key, value] of previous) if (value) drafts.set(key, value);
    };
  }
  const reportButton = document.createElement('button');
  reportButton.id = 'offline-report';
  reportButton.dataset.noI18n = '';
  reportButton.onclick = offline;
  $('#release-notes').before(reportButton);
  let seen = null;
  function render(tab, section) {
    const state = getState();
    const report = state.economy?.report;
    reportButton.textContent = t('离线报告','While away');
    reportButton.hidden = !state.economy;
    if (report && report.to !== seen) {
      seen = report.to;
      if ((state.wallTime ?? Date.now()) - report.to < 10000) toast(t('离线报告已生成，点账号菜单查看。','Your report is ready in the account menu.'));
    }
    const city = current();
    if (!state.economy || !city) return;
    if (tab === 'inventory') inventory(city);
    if (tab !== 'cities' || !['overview','automation'].includes(section)) return;
    const tabs = $('#cities-panel .tabs');
    if (!tabs || $('#cities-panel .eco-strip')) return;
    const automation = section === 'automation';
    const book = state.economy.books[city.id];
    const { net } = summarize([...book.recent.slice(0,6), book.current]);
    const label = automation ? t('自动化模板','Automation templates') : t('城市损益表','City finances');
    tabs.insertAdjacentHTML('afterend', `<div class="eco-strip" data-no-i18n><span>${automation ? t('跨城复用已保存的预留和仓储规则','Reuse labor and stock rules across cities') : `${t('近六期与本期资金净变化','Net cash · last 6 cycles + current')} <b class="${net < 0 ? 'eco-down':''}">${signed(net / 100)}</b>`}</span>
      <button class="outline" ${automation && city.readyAt ? 'disabled' : ''}>${label} →</button></div>`);
    $('#cities-panel .eco-strip button').onclick = () => automation ? templateList(city) : finances(city.id);
  }
  return { render, reset() { seen = null; } };
}
