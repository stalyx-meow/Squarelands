// Milestones live in this browser. A new world starts a fresh trail for each player.
export function installTutorial({ $, getState, current, showTab, language, startFound, chooseBuild, openPlan }) {
  const t = (zh,en) => language()==='en'?en:zh;
  const panel = $('#objective');
  const key = () => `squarelands.tutorial.1.${getState().user.id}.${getState().world.seed}`;
  const read = () => Number(localStorage.getItem(key()) || 0);
  function set(step) {
    localStorage.setItem(key(),String(step));
    showTab('world');
  }
  $('#restart-tutorial').onclick=()=>set(0);
  function render(hidden) {
    if (hidden || read()>=5) {panel.hidden=true;return;}
    const s = getState(), c = current(), owned=s.cities.filter(city=>city.owner===s.user.id);
    const buildings = owned.flatMap(city=>city.buildings.filter(b=>!b.readyAt));
    const built = type => buildings.some(b=>b.type===type);
    const powered = owned.some(city=>city.powerBalance?.generated>0 && !city.powerBalance.shortfall);
    const settled = owned.some(city=>!city.readyAt);
    const refined = ['blastFurnace','copperSmelter','silverRefinery','goldRefinery','rareRefinery','refinery'].some(built);
    const ids=new Set(owned.map(city=>city.id));
    const tracks = Object.keys(s.rails).some(pos=>ids.has(s.claims[pos]));
    const traded = owned.some(city=>Object.keys(s.economy?.books[city.id]?.total||{}).some(reason=>['trade','shop'].includes(reason.slice(1))));
    const tasks = [
      [settled,t('建立第一座城','Found your first city'),t('选一块临近河湖的无主平原。首城免费。','Choose unclaimed land near fresh water. Your first city is free.'),t('开始选址','Choose a site'),startFound],
      [powered&&built('waterworks')&&built('farm'),t('稳定供给','Secure supplies'),t('建风电、临水的自来水厂和粮田。到仓储查看供电缺口。','Build wind power, riverside waterworks and a farm. Check Inventory for power shortages.'),t('选择地块建造','Build on map'),chooseBuild],
      [refined,t('精炼原矿','Refine ore'),t('建造高炉，用铁矿石、煤和电力生产铁锭。缺少原料可在商城购买。','Build a blast furnace. Supply iron ore, coal and power. Buy missing inputs from the shop.'),t('规划高炉','Plan a furnace'),()=>openPlan('blastFurnace')],
      [tracks,t('铺设铁路','Lay track'),t('在「城市规划 → 铁路 → 铺设」中，沿领地拖出线路，核对造价后确认施工。','In City planning → Rail → Lay, drag across your territory, review the cost and confirm.'),t('开始铺轨','Lay track'),()=>openPlan()],
      [traded,t('完成交易','Make a trade'),t('到贸易页买入短缺物资，或卖出多余库存。','Buy a shortage or sell surplus goods in Trade.'),t('前往贸易','Open trade'),()=>showTab('market')]
    ];
    let step=read();
    const moving=!c&&s.resettlement?.stock;
    if (step<tasks.length && !c) step=0;
    while (step<tasks.length && tasks[step][0]) step++;
    if(step!==read())localStorage.setItem(key(),String(step));
    panel.hidden=hidden || step>=tasks.length;
    if (panel.hidden) return;
    const [,title,description,label,go]=tasks[step];
    const waiting=!!c?.readyAt;
    const html=`<div data-no-i18n><div class="row-between"><small>${t('新手引导','Getting started')} · ${step+1}/${tasks.length}</small><button type="button" class="trail-dismiss" data-trail-stop>${t('跳过引导','Dismiss')}</button></div>
      <h3>${moving?t('重新选址','Resettle'):waiting?t('城池奠基中','Under construction'):title}</h3>
      <p>${moving?t('原城资金和库存随你迁移。','Your saved funds and stock move with you.'):waiting?t('建成后继续，期间可以自由查看地图。','Explore the map while construction finishes.'):description}</p>
      ${waiting?'':`<button class="primary full" data-trail-next>${label}</button>`}
      ${step>0?`<button class="trail-skip" data-trail-skip>${t('跳过这一步','Skip step')}</button>`:''}</div>`;
    if(panel.dataset.content!==html){panel.innerHTML=html;panel.dataset.content=html;}
    panel.onclick=e=>{
      if(e.target.closest('[data-trail-stop]'))set(tasks.length);
      else if(e.target.closest('[data-trail-skip]'))set(step+1);
      else if(e.target.closest('[data-trail-next]'))go();
    };
  }
  return {render};
}
