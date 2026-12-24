import { RESOURCES } from '../shared/config.js';
import { buildingStats } from '../shared/building-stats.js';
import { TECHS, REQUIRED_TECH } from '../shared/research.js';
import { resourceIcon } from './market.js';

// Show the world's recipes, not a projection for a specific tile or its local overrides.
export function productionChain(state, city, key, t, format) {
  const { buildings, rules, needs } = state.settings;
  const translate = zh => t(zh, globalThis.SquarelandsI18n.entries[zh] || zh);
  const name = k => translate(RESOURCES[k][0]);
  const buildingsHere = type => city.buildings.filter(b => b.type === type && !b.readyAt).length;
  const list = Object.entries(buildings).filter(([type,def]) => (!def.legacy || buildingsHere(type)) && (!def.military || state.military?.enabled));
  const production = [], consumption = [], construction = [];
  const materials = items => Object.entries(items).filter(([,n]) => n > 0).map(([k,n]) => {
    const label = `${resourceIcon(k)}<span>${name(k)} <span class="chain-count">× ${format(n)}</span></span>`;
    if (k === 'money') return `<span class="chain-money">${label}</span>`;
    return k === key ? `<strong>${label}</strong>` : `<button data-chain-link="${k}">${label}</button>`;
  }).join('');

  function recipe(type, def, input, output) {
    const tech = REQUIRED_TECH[type];
    const known = state.research?.known.includes(tech);
    const requirement = tech ? `<small class="${known ? 'known' : ''}">${known ?
      t('已掌握 · ','Known · ') : t('需研究 · ','Requires ')}${t(...TECHS[tech].name)}</small>` : '';
    return `<div class="chain-recipe" data-recipe="${type}">
      <div class="chain-materials">${materials(input) || t('无原料','No inputs')}</div>
      <span class="chain-arrow" aria-hidden="true">→</span>
      <div class="chain-plant"><canvas width="64" height="64" data-art="${type}" aria-hidden="true"></canvas>
        <b>${translate(def.name)}</b>${requirement}
        <small>${t('本城已建','Built here')} <span class="chain-count">× ${buildingsHere(type)}</span></small></div>
      <span class="chain-arrow" aria-hidden="true">→</span>
      <div class="chain-materials">${materials(output) || t('设施运转','Operation')}</div>
    </div>`;
  }
  for (const [type, def] of list) {
    const { input, output } = buildingStats(def);
    if (output[key] > 0) production.push(recipe(type, def, input, output));
    if (input[key] > 0) consumption.push(recipe(type, def, input, output));
    if (!def.legacy && def.cost[key] > 0) construction.push(`${translate(def.name)} ${t('需','needs')} ${format(Math.ceil(def.cost[key]))}`);
  }
  const projects = Object.values(TECHS).filter(tech => tech.cost[key] > 0)
    .map(tech => `${t(...tech.name)} ${t('需','needs')} ${format(tech.cost[key])}`);
  const uses = [];
  if (construction.length) uses.push([t('建造','Build'), construction.join(' · ')]);
  if (rules.maxBuildingLevel >= 3 && (key === 'machinery' || key === 'chips')) {
    const target = key === 'chips' ? t('芯片厂','Chip fabs') : t('工业和采矿建筑','Industry and mining');
    uses.push([t('升级','Upgrade'), target + t('升至 3 级额外消耗 2，每再升一级增加 2。',' use 2 extra units at level 3, then 2 more per level.')]);
  }
  if (projects.length) uses.push([t('科研','Research'), projects.join(' · ')]);
  if (key === 'chips') uses.push([t('科技城市','Science cities'),t('学校运行时，每 10 周期投入 1 枚芯片和 10 资金。','With a working school, spend 1 chip and 10 funds every 10 cycles.')]);
  if (needs[key] > 0 || key === 'meat') {
    const rate = (needs[key] || 0) + (key === 'meat' ? state.settings.economy.meatRate : 0);
    uses.push([t('民生','Residents'), t('每百人每周期 ','Per 100 residents per cycle ') + format(rate * 100)]);
  }

  const shortcuts = ['steel','machinery','chips'];
  return `<section class="production-chain" data-no-i18n>
    <h2 tabindex="-1">${t('生产关系图','Production chains')} · ${name(key)}</h2>
    <div class="trade-filter">${shortcuts.map(k => `<button data-chain-resource="${k}" aria-pressed="${key===k}">${resourceIcon(k)}${name(k)}</button>`).join('')}</div>
    <p class="muted">${t('按一级建筑每周期的基础配方展示。点击物资追溯上下游。','Base recipe per cycle at level 1. Select a resource to trace its supply chain.')}</p>
    <h3>${t('生产来源','Sources')}</h3>
    ${production.join('') || `<p>${t('可从外部采购或调入。','Buy or transfer from another city.')}</p>`}
    ${consumption.length ? `<h3>${t('下游设施','Consumers')}</h3>${consumption.join('')}` : ''}
    ${uses.length ? `<h3>${t('用途','Uses')}</h3><dl>${uses.map(([label,value]) =>
      `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>` : ''}
  </section>`;
}
