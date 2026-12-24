import { buildingInfo } from './industry.js';
import { siteIndex, SPECIALIZATIONS } from '/shared/industry.js';
import { logisticsControls, bindLogisticsControls } from '/client/city-logistics.js';

export function renderCity(c, panel, {
  state, escape, number, duration, now, productionText, upgradeDialog, demolishDialog, act,
  features, drafts, language, locate, chooseBuild, chooseSplit, showTab, section, changeSection, industry, research, openWorld
}) {
  const en = language() === 'en';
  const t = (zh, english) => en ? english : zh;
  const { rules, economy, buildings } = state.settings;
  const sections = {
    overview: t('概况与建筑', 'Overview'),
    industry: t('城市专业化', 'Specialization'),
    research: t('科研', 'Research'),
    workers: t('人力', 'Workers'),
    automation: t('自动化', 'Automation'),
    policy: t('通行政策', 'Transit'),
    property: t('城池交易', 'City sales')
  };
  const timeLeft = end => duration((end - now()) / 1000);
  const maxLevel = c.level >= rules.maxCityLevel;
  const pending = state.pendingActions.find(p => p.cityId === c.id);
  const waitingJobs = pending?.action==='plan' && pending.params.items.length;
  const founding = pending?.action==='found' && pending.params;
  panel.innerHTML = `
    <div class="row-between">
      <h2 class="panel-title" data-no-i18n>${escape(c.name)} <span class="tag">Lv.${c.level} / ${rules.maxCityLevel}</span> ${c.specialization?`<span class="tag">${t(...SPECIALIZATIONS[c.specialization].name)}</span>`:''}</h2>
      <button id="city-upgrade" class="outline" ${c.upgradeAt || c.readyAt || maxLevel ? 'disabled' : ''}>
        ${c.upgradeAt ? t('升级中', 'Upgrading') + ' · ' + timeLeft(c.upgradeAt) : maxLevel ? t('已达最高等级', 'Max level') : t('升级城池', 'Upgrade city')}
      </button>
    </div>
    ${c.readyAt ? `<div class="notice">${t('城池奠基中，建成后即可建设设施', 'Preparing your city. Building unlocks in')} · ${timeLeft(c.readyAt)}</div>` : ''}
    ${pending ? `<div class="notice row-between">${founding
      ? `<span data-no-i18n>${escape(founding.name)} · ${founding.x}, ${founding.y} · ${t('物资到齐后复核建城。取消等待后，已发出的物资仍会送达。','Founding will be checked on arrival. Canceling still lets cargo arrive.')}</span>`
      : waitingJobs
      ? t(`${waitingJobs} 项施工等候到货复核。取消等待后，已发出的物资仍会送达。`, `Pending construction (${waitingJobs}) will be checked on arrival. Canceling still lets the cargo arrive.`)
      : t('正在等待物资到达，随后将自动执行操作。', 'Your queued action will run when supplies arrive.')}
      <button id="cancel-pending" class="outline">${t('取消等待', 'Cancel action')}</button></div>` : ''}
    <div class="tabs spaced" data-no-i18n>
      ${Object.entries(sections).map(([key, label]) => `<button data-section="${key}" aria-pressed="${section === key}" class="${section === key ? 'active' : ''}">${label}</button>`).join('')}
    </div>`;

  if (section === 'overview') {
    const housing = c.housing ?? economy.housing;
    const growth = c.comfort < economy.comfortDecline
      ? t('居民迁出，请检查民生供应', 'Residents leaving. Check supplies.')
      : c.population >= housing ? t('住房已满', 'Housing full')
      : c.comfort >= economy.comfortGrowth ? t('人口自然增长', 'Population growing') : t('人口稳定', 'Population stable');
    const sites = siteIndex(c);
    const card = b => {
      const def = buildings[b.type];
      return `<article class="building-card">
        <h3><canvas width="48" height="48" data-art="${b.type}" aria-hidden="true"></canvas>${def.name} <small>Lv.${b.level}</small></h3>
        <p>${buildingInfo(state,c,b,t,productionText,false,sites)}</p>
        <div class="building-actions">
          ${b.readyAt ? `<span class="tag">${b.upgrading ? t('升级中', 'Upgrading') : t('施工中', 'Building')} · ${timeLeft(b.readyAt)}</span>`
            : `<button class="outline" data-upgrade="${b.id}" ${b.level >= rules.maxBuildingLevel || def.military && !state.military.enabled ? 'disabled' : ''}>${t('升级', 'Upgrade')}</button>`}
          <button data-locate="${b.id}">${t('定位', 'Locate')} · ${b.x}, ${b.y}</button>
          ${!b.readyAt && b.type==='foodworks'?`<button class="outline" data-split="${b.id}">${t('拆分为两座工厂','Split into two plants')}</button>`:''}
          <button class="danger" data-demolish="${b.id}">${t('拆除', 'Demolish')}</button>
        </div>
      </article>`;
    };
    panel.insertAdjacentHTML('beforeend', `
      <div class="metrics" data-no-i18n>
        <article class="info-card"><h3>${t('居民与住房', 'Residents / housing')}</h3>
          <div class="value">${number(c.population)}<small> / ${number(housing)}</small></div>
          <p>${t('舒适度', 'Comfort')} ${number(c.comfort)}% · ${growth}</p>
          <button id="city-living">${t('人口与政策','Population & policies')} ›</button></article>
        <article class="info-card"><h3>${t('生产效率', 'Efficiency')}</h3>
          <div class="value">${Math.round(c.efficiency * 100)}<small>%</small></div>
          <p>${t('劳动力', 'Workers')} ${c.workers} · ${t('教育', 'Education')} ${c.education.toFixed(1)}</p></article>
        <article class="info-card"><h3>${t('已占领地', 'Territory')}</h3>
          <div class="value">${c.territoryUsed}<small> / ${c.territoryCapacity}</small></div>
          <p>${c.territoryUsed < c.territoryCapacity ? t('在地图上解锁相邻空地', 'Claim bordering tiles on the map') : maxLevel ? t('已达领地上限', 'All tiles claimed') : t('升级城池可增加上限', 'Upgrade to expand')}</p></article>
      </div>
      <div class="row-between spaced" data-no-i18n>
        ${c.budget?`<p class="muted">${t('就业率','Employment')} ${Math.round(c.budget.employment*100)}% · ${t('民生供应','Needs met')} ${Math.round(c.budget.supply*100)}% · ${t('每周期预计税收','Tax / cycle')} ${number(c.budget.tax)} · ${t('维护与公共开支','Upkeep & services')} ${number(c.budget.maintenance+c.budget.services)}</p>`:''}
        <h3>${t('建筑与设施', 'Buildings')} <span class="tag">${c.buildings.length}</span></h3>
        <button class="primary" id="choose-build" ${c.readyAt ? 'disabled' : ''}>${t('选择地块建造', 'Build on map')}</button>
      </div>
      ${c.buildings.length ? `<p class="muted" data-no-i18n>${t('额定产能已计入专业、邻接和科技。实际产量还受人力、原料、电力和地形影响。', 'Rates include specialization, adjacency and technology. Workers, supplies, power and terrain affect actual output.')}</p>
        <div class="card-grid">${c.buildings.map(card).join('')}</div>` :
        `<div class="empty-state" data-no-i18n>${t('先建一块粮田。风力电站可以供电，自来水厂要建在河流或湖泊旁。', 'Start with a grain field. Add wind power and build a waterworks next to a lake or river.')}</div>`}
      <div class="row-between spaced" data-no-i18n>
        <span class="muted">${t('普通物资单项上限', 'General storage per item')} ${number(c.capacity)}</span>
        <button class="outline" data-warehouse>${t('查看仓储', 'Inventory')}</button>
      </div>`);
  } else if (section === 'industry' || section === 'research') {
    const mount=document.createElement('section');
    mount.dataset.noI18n='';
    panel.append(mount);
    if(section==='industry')industry.render(mount,c);
    else research.render(mount);
  } else if (section === 'workers' || section === 'automation') {
    panel.insertAdjacentHTML('beforeend', logisticsControls(c, state, escape, en, section));
  } else {
    features.cityExtras(c, section, panel);
  }

  // Restore selections and quantities together before binding dependent fields.
  for (const form of panel.querySelectorAll('form')) {
    const draft = drafts.get(`${c.id}:${form.id}`);
    if (!draft) continue;
    for (const [name, value] of Object.entries(draft)) {
      const field = form.elements.namedItem(name);
      if (field) field.value = value;
    }
  }
  if (section === 'workers' || section === 'automation') {
    bindLogisticsControls(panel, c, act, drafts);
  }
  if (c.readyAt) {
    for (const field of panel.querySelectorAll('form :is(input, select, button), #auto-supply, [data-buy-city]')) field.disabled = true;
  }
  panel.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (data.section) return changeSection(data.section);
    if (button.id === 'cancel-pending') return act('cancelPending', {cityId:c.id});
    if (button.id === 'city-upgrade') return upgradeDialog(c);
    if (button.id === 'city-living') return openWorld('living');
    if (button.id === 'choose-build') return chooseBuild();
    if (button.hasAttribute('data-warehouse')) return showTab('inventory');
    const id = data.upgrade || data.demolish || data.locate || data.split;
    if (!id) return;
    const building = c.buildings.find(b => b.id === id);
    if (!building) return;
    if (data.upgrade) upgradeDialog(c, building);
    if (data.demolish) demolishDialog(c, building);
    if (data.locate) locate(building.x, building.y);
    if (data.split) chooseSplit(c,building);
  };
}
