import { RESOURCES } from '../shared/config.js';
import { SPECIALIZATIONS } from '../shared/industry.js';
import { TECHS } from '../shared/research.js';
import { reasons } from '../shared/abandon.js';

export function installBots(ui) {
  const { $, escape, getState, current, openDialog, closeDialog, act, language, number } = ui;
  const t = (zh,en) => language()==='en'?en:zh;
  const label = pair => pair && t(...pair);
  const profiles = {peaceful:['和平型','Peaceful'],farming:['农业型','Agricultural'],mining:['矿业型','Mining'],industry:['工业型','Industrial'],commercial:['商业型','Commercial'],transport:['交通型','Transport'],science:['科技型','Scientific'],expansion:['扩张型','Expansionist']};
  const levels = [['休闲','Casual'],['简单','Easy'],['普通','Normal'],['困难','Hard'],['专家','Expert']];
  const goals = {
    track:['铺设铁路','Lay track'],railLand:['解锁铁路沿线地块','Extend rail corridor'],publicRail:['开放铁路通行','Open public rail access'],
    route:['开设跨城班次','Schedule intercity freight'],escortSupply:['承运商队补给','Deliver caravan supplies'],
    specialize:['确定城市专业方向','Choose a specialization'],research:['启动科研项目','Start a project'],
    support:['运送分城启动资金与建材','Fund colony construction'],recovery:['补充分城建设资金','Send additional construction funds'],recoveryDemolish:['拆除次要设施，释放人手','Remove nonessential facilities to free workers'],
    cashSale:['出售盈余回笼资金','Sell surplus for cash'],
    researchSupply:['采购科研材料','Buy research supplies'],inputs:['采购生产原料','Buy production inputs'],
    develop:['升级城池','Upgrade city'],infrastructure:['升级瓶颈设施','Upgrade bottleneck facility'],territory:['解锁领地','Unlock land'],materials:['采购扩建材料','Buy construction materials'],
    found:['选址建城','Found a city'],land:['暂无可用地块','No available sites'],building:['等待建城','Waiting for construction'],expand:['建立分城','Found a colony'],
    committed:['等待已提交操作','Waiting on commitments'],reserve:['已到资金储备线','Cash reserve reached'],budget:['本周期预算已用完','Cycle budget spent'],monitor:['暂无可执行的计划','Monitoring supplies'],
    crop:['调整短缺作物','Adjust crops'],shortage:['补足民生库存','Restock essentials'],surplus:['挂牌出售盈余','List surplus'],construction:['建设设施','Build facilities'],
    bid:['限价求购','Post a bid'],supply:['向求购方发货','Fill a bid'],contract:['签订供货合约','Buy future supply'],recall:['撤回卖单，准备补货','Recall sale before restocking'],expiry:['求购到期','Bid expired']
  };
  const actions = {upgrade:['升级城池','Upgrade city'],unlock:['解锁领地','Unlock land'],buyOffer:['购入现货','Bought spot order'],shop:['商城补货','Shop purchase'],offer:['挂牌','Listed'],convertFarm:['转换农田','Converted farm'],build:['开工','Started building'],demolish:['拆除设施','Removed facility'],found:['建城','Founded city']};
  const actionResults = {infrastructure:['升级设施','Upgraded facility'],recall:['撤回卖单','Recalled sale'],cashSale:['商城出售','Shop sale'],bid:['托管货款','Reserved'],supply:['发货','Dispatched'],contract:['预付','Prepaid'],expiry:['退回余额','Refunded']};
  const goal = k => label(goals[k]) || t('等待首次决策','Awaiting decision');
  const check = (key,title,value,hint='') => `<label class="bot-check"><input type="checkbox" name="${key}" ${value?'checked':''}><span>${title}${hint?`<small>${hint}</small>`:''}</span></label>`;
  const options = (list,value) => Object.entries(list).map(([key,title])=>`<option value="${key}" ${String(value)===key?'selected':''}>${label(title)}</option>`).join('');
  const submit = async (action,p) => {
    if (await act(action,p,t('设置已更新','Changes saved'))) {closeDialog(); render('admin');}
  };
  function bind(save) {
    const form = $('#bot-form');
    form.onsubmit = async e => {
      e.preventDefault();
      const data = new FormData(form), button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {await save(data);} finally {button.disabled=false;}
    };
  }
  function history(task) {
    const items = task?.history || [];
    if (!items.length) return '';
    const cityLabel = item => item.city?escape(item.city):'';
    return `<details class="bot-log"><summary>${t('最近决策','Recent decisions')} · ${items.length}</summary>${items.map(item=>{
      const resource = item.resource && (language()==='en'?item.resource:RESOURCES[item.resource]?.[0]);
      const building = item.type && (language()==='en'?item.type:getState().settings.buildings[item.type]?.name);
      const development = label(SPECIALIZATIONS[item.direction]?.name) || label(TECHS[item.techId]?.name);
      const info = [cityLabel(item),label(actionResults[item.reason] || actions[item.action]),escape(building || resource || development || ''),
        item.amount?`× ${number(item.amount)}`:'',item.cycles?`× ${item.cycles} ${t('期','cycles')}`:'',
        item.cost?`−${number(item.cost)}`:'',item.income?`+${number(item.income)}`:''].filter(Boolean).join(' ');
      return `<div><small>${new Date(item.at).toLocaleString()} · ${goal(item.reason)}</small>${item.error?escape(item.error):info}</div>`;
    }).join('')}</details>`;
  }
  function worldSettings() {
    const b = getState().bots;
    openDialog(`<form id="bot-form" data-no-i18n><h2>${t('AI 势力与城市托管','AI factions and stewardship')}</h2>
      ${check('enabled',t('启用 AI 势力','Enable AI factions'),b.enabled,t('关闭后停止新决策，城市生产、运输和订单继续结算。','Turning this off stops new decisions. Production, transit and orders continue.'))}
      ${check('stewardship',t('开放城市托管','Allow city stewardship'),b.stewardship,t('玩家仍须逐城授权。重新开放后，未暂停的授权会继续执行。','Each owner must opt in per city. Existing active permissions resume when re-enabled.'))}
      <button type="submit" class="primary full">${t('保存设置','Save settings')}</button></form>`);
    bind(data=>submit('botSettings',{enabled:data.has('enabled'),stewardship:data.has('stewardship')}));
  }
  function status(f) {
    const row=f.review.budgets?.[f.cursor];
    if (!row || row.reserve==null || !['reserve','budget'].includes(f.goal)) return goal(f.goal);
    if (row.cash-row.reserve<1) {
      const hint=f.trade?t('暂停支出','Spending paused'):t('贸易已关闭','Trade off');
      return `${escape(row.name)} · ${t('余额','Cash')} ${number(row.cash)} · ${t('预留','Reserve')} ${number(row.reserve)} · ${hint}`;
    }
    return row.remaining<1 ? escape(row.name)+' · '+goal('budget')+' · '+t('下次重置','Resets in')+' '+Math.max(0,Math.ceil((row.resetAt-ui.now())/1000))+'s' : goal('monitor');
  }
  function funds(f) {
    const rows=f.review.budgets;
    const low=rows.some(r=>r.cash-r.reserve<1);
    return `<strong>${t('各城资金','City finances')}</strong>
      ${rows.map(r=>`<div class="bot-funds-row"><b>${escape(r.name)}</b>
        <span class="${r.cash-r.reserve<1?'low':''}">${r.reserve==null?'':t('可用','Available')+' '+number(Math.max(0,Math.min(r.cash-r.reserve,r.remaining)))}</span>
        <small>${t('余额','Cash')} ${number(r.cash)} · ${r.reserve==null?goal('building'):
          t('预留','Reserve')+' '+number(r.reserve)+' · '+t('周期预算剩余','Budget left')+' '+number(r.remaining)+' / '+number(r.limit)}</small>
        </div>`).join('')}
      ${low&&!f.trade?`<small>${t('贸易已关闭，无法出售库存。若长期缺钱，可开启「允许贸易」让 AI 出售盈余。','Trade is off. Enable “Allow trade” to let the AI sell surplus stock for cash.')}</small>`:''}`;
  }
  function faction(f) {
    const review=f?.review;
    const sites=review?.specializations?.filter(s=>s.direction) || [];
    openDialog(`<form id="bot-form" data-no-i18n><h2>${f?escape(f.username):t('添加 AI 势力','Add AI faction')}</h2>
      ${f?'':`<label>${t('势力名','Faction name')}<input name="name" maxlength="12" required autocomplete="off" placeholder="${t('例如 青禾','e.g. Cedar')}"></label>`}
      <div class="form-grid bot-profile"><label>${t('发展偏好','Focus')}<select name="profile">${options(profiles,f?.profile||'peaceful')}</select></label>
        <label>${t('难度','Difficulty')}<select name="difficulty">${options(Object.fromEntries(levels.map((l,i)=>[i+1,l])),f?.difficulty??3)}</select></label></div>
      ${check('trade',t('允许贸易','Allow trade'),f?.trade??true,t('比较到岸价，参与现货、求购和长期供货，经营公共铁路及跨城班次。合作世界还可承运商队补给。','Compare delivered prices, trade goods and contracts, run public railways and schedule freight. Co-op also allows caravan deliveries.'))}
      <div class="bot-expansion">${check('expand',t('允许建立分城','Allow colonies'),f?.expand,t('城池上限含主城，留空不限。','Includes the capital. Leave blank for unlimited cities.'))}
        <label>${t('城池上限','City limit')}<input name="maxCities" type="number" min="${review?.cities||1}" placeholder="${t('不限','Unlimited')}" value="${f?.maxCities??''}"></label></div>
      <small>${t('达到 3 级后按偏好选择专业方向。修改偏好不会强制已定型的城市转型。','At level 3, cities specialize based on their focus. Changing focus does not force existing cities to switch.')}</small>
      <small>${t('难度影响选址、库存预测和比价范围，不提供经济加成。','Difficulty affects site selection, forecasting and price comparisons. No economic bonuses.')}</small>
      ${review?.budgets?.length?`<section id="bot-funds" data-faction="${f.id}">${funds(f)}</section>`:''}
      ${sites.map(s=>`<small>${escape(s.name)} · ${label(SPECIALIZATIONS[s.direction]?.name)}</small>`).join('')}
      ${review?.known?.length?`<small>${t('已掌握','Known')} · ${review.known.map(key=>label(TECHS[key]?.name)).join(t('、',', '))}</small>`:''}
      ${review?.project?`<small>${t('研究中','Researching')} · ${label(TECHS[review.project]?.name)}</small>`:''}
      ${review?.rails?`<small>${t('铁路','Track tiles')} ${review.rails} · ${t('跨城班次','Intercity schedules')} ${review.schedules}</small>`:''}
      ${history(f)}<button class="primary full" type="submit">${t('保存','Save')}</button></form>`);
    bind(data => submit(f?'botEdit':'botAdd',{id:f?.id,name:data.get('name')?.trim(),profile:data.get('profile'),difficulty:Number(data.get('difficulty')),maxCities:data.get('maxCities')===''?null:Number(data.get('maxCities')),trade:data.has('trade'),expand:data.has('expand')}));
  }
  function review(f) {
    const r = f.review;
    openDialog(`<form id="bot-form" data-no-i18n><h2>${t('移除','Remove')} ${escape(f.username)}</h2>
      <div class="notice">${t(`将永久移除 ${r.cities} 座城、全部建筑和库存，释放 ${r.plots} 格领地并移除 ${r.rails} 段铁路。已结交易记录保留。`,`Permanently remove ${r.cities} cities, all buildings and stock. Release ${r.plots} plots and remove ${r.rails} rail tiles. Settled trades remain in history.`)}</div>
      <p>${t('在途','Transit')} ${r.shipments} · ${t('挂单','Listings')} ${r.offers} · ${t('合约','Contracts')} ${r.contracts} · ${t('托管资金','Escrow')} ${number(r.escrow)} · ${t('联盟','Alliances')} ${r.alliances}</p>
      ${r.obligations.map(key=>`<small>${label(reasons[key])}</small>`).join('')}
      ${r.offers?`<button type="button" class="outline" id="bot-cancel">${t('撤回全部挂单','Cancel all open listings')}</button>`:''}
      ${r.clear?`<label>${t('输入完整势力名确认','Type the full name to confirm')}<input name="confirm" required autocomplete="off" placeholder="${escape(f.username)}"></label>
      <button type="submit" class="outline danger full">${t('永久移除','Permanently remove')}</button>`:''}</form>`);
    if (r.offers) $('#bot-cancel').onclick = ()=>submit('botCancelOffers',{id:f.id});
    if (r.clear) bind(data=>submit('botRemove',{id:f.id,confirm:data.get('confirm')}));
    else $('#bot-form').onsubmit = e=>e.preventDefault();
  }
  function stewardship(c) {
    const state = getState(), b = state.bots, task = b.stewards[c.id], active = task && !task.revoked;
    openDialog(`<form id="bot-form" data-no-i18n><h2>${escape(c.name)} · ${t('城市托管','Stewardship')}</h2>
      <small>${t('仅执行勾选的操作。托管不会升级、拆除、扩张或出售城市。已发布的订单和在途交易继续结算。','Only checked actions are allowed. No upgrades, demolition, expansion or city sales. Existing orders and shipments remain active.')}</small>
      ${check('care',t('民生维护','Basic facilities'),task?.care,t('可用空地新建发电、供水、农田或住房。','Build power, water, farms or housing on empty plots.'))}
      ${check('buy',t('短缺采购','Restock essentials'),task?.buy,t('比较现货到岸价与商城价格。不会代发求购或签订长期合约。','Compare delivered spot prices with the shop. No bids or long-term contracts.'))}
      ${check('sell',t('盈余出售','Sell surplus'),task?.sell,t('挂牌或向求购方供应本城生产的盈余物资。运费和关税计入预算。','List surplus local output or supply bids. Freight and tariffs count toward the budget.'))}
      ${check('production',t('生产调整','Adjust production'),task?.production,t('在粮食与蔬菜之间转换农田。','Switch farms between grain and vegetables.'))}
      <div class="form-grid"><label>${t('最低资金储备','Minimum reserve')}<input required type="number" name="reserve" min="0" max="100000000" value="${task?.reserve??500}"></label>
      <label>${t('每周期支出上限','Cycle budget')}<input required type="number" name="limit" min="0" max="100000000" value="${task?.limit??150}"></label></div>
      <small>${t('本周期已用','Spent in cycle')} ${number(task?.spent)} · ${state.settings.rules.cycleSeconds} ${t('模拟秒 / 周期','simulated seconds per cycle')}</small>
      ${b.stewardship?`<button class="primary full" type="submit">${t('保存并启用托管','Save and enable')}</button>`:`<small>${t('服主已关闭城市托管','Stewardship is disabled globally')}</small>`}
      ${active?`<div class="bot-actions">${!task.paused||b.stewardship?`<button type="button" class="outline" data-op="${task.paused?'resume':'pause'}">${task.paused?t('恢复','Resume'):t('暂停','Pause')}</button>`:''}<button type="button" class="outline danger" data-op="revoke">${t('撤销授权','Revoke')}</button></div>`:''}
      ${history(task)}</form>`);
    if (b.stewardship) bind(data=>submit('botSteward',{cityId:c.id,op:'save',reserve:Number(data.get('reserve')),limit:Number(data.get('limit')),care:data.has('care'),buy:data.has('buy'),sell:data.has('sell'),production:data.has('production')}));
    else $('#bot-form').onsubmit = e=>e.preventDefault();
    for (const button of $('#bot-form').querySelectorAll('[data-op]')) button.onclick = ()=>submit('botSteward',{cityId:c.id,op:button.dataset.op});
  }
  function render(tab,section) {
    const state = getState(), b = state?.bots;
    if (!b) return;
    const off = t('关闭','Off'), on = t('开启','On'), paused = t('已暂停','Paused');
    if (tab==='cities' && ['overview','automation'].includes(section)) {
      const c = current(), task = b.stewards[c?.id];
      if (!c || (!b.stewardship && !task) || $('#bot-steward')) return;
      const status = !b.stewardship?off:!task||task.revoked?t('未授权','Not authorized'):task.paused?paused:goal(task.goal);
      $('#cities-panel .tabs')?.insertAdjacentHTML('afterend',`<section class="bot-panel row-between" data-no-i18n><div><strong>${t('城市托管','Stewardship')}</strong> · ${status}</div><button class="outline" id="bot-steward">${t('管理授权','Permissions')}</button></section>`);
      if ($('#bot-steward')) $('#bot-steward').onclick = ()=>stewardship(c);
    }
    if (tab!=='admin' || state.user.role!=='root') return;
    const balances=$('#bot-funds');
    if (balances) {
      const active=b.factions.find(f=>f.id===balances.dataset.faction);
      if (active) balances.innerHTML=funds(active);
    }
    const admin = $('#admin-panel');
    if (!admin || !admin.children.length) return;
    let panel = $('#bot-panel');
    if (!panel) {
      panel = document.createElement('section');
      panel.id = 'bot-panel'; panel.className = 'bot-panel'; panel.dataset.noI18n = '';
      (admin.querySelector('#grant-form')?.previousElementSibling || admin.lastElementChild).before(panel);
    }
    const cities = f => {
      const owned=`${f.review.cities} ${t('城',f.review.cities===1?'city':'cities')}`;
      if(!f.expand)return `${owned} · ${t('扩张关闭','Expansion off')}`;
      return f.maxCities==null ? `${owned} · ${t('不限','Unlimited')}` : `${f.review.cities} / ${f.maxCities} ${t('城','cities')}`;
    };
    const html = `<div class="row-between"><div><strong>${t('AI 势力','AI factions')} ${b.factions.length}</strong><small>${t('人机','AI')} ${b.enabled?on:off} · ${t('城市托管','Stewardship')} ${b.stewardship?on:off}</small></div>
      <div class="bot-actions"><button class="outline" id="bot-settings">${t('功能开关','Settings')}</button>${b.enabled?`<button class="outline" id="bot-add">${t('添加 AI','Add AI')}</button>`:''}</div></div>
      ${b.factions.map(f=>`<div class="bot-row row-between"><div><strong>${escape(f.username)}</strong> · ${label(profiles[f.profile])} · ${label(levels[f.difficulty-1])}<small>${cities(f)} · ${f.paused||!b.enabled?paused:status(f)}${f.issue?' · '+escape(f.issue):''}</small></div>
        <div class="bot-actions"><button class="outline" data-edit="${f.id}">${t('管理','Manage')}</button><button class="outline" data-pause="${f.id}">${f.paused?t('恢复','Resume'):t('暂停','Pause')}</button>${f.paused?`<button class="danger" data-remove="${f.id}">${t('移除','Remove')}</button>`:''}</div></div>`).join('')}`;
    if (panel.dataset.last===html) return;
    panel.innerHTML = html; panel.dataset.last = html;
    $('#bot-settings').onclick = worldSettings;
    if ($('#bot-add')) $('#bot-add').onclick = ()=>faction();
    panel.onclick=e=>{
      const key=e.target.closest('button')?.dataset;
      if(!key)return;
      const id=key.edit||key.pause||key.remove;
      if(!id)return;
      const current=getState().bots.factions.find(v=>v.id===id);
      if(!current)return;
      if(key.edit)faction(current);
      else if(key.pause)submit('botPause',{id,paused:!current.paused});
      else if(current.paused)review(current);
    };
  }
  return {render};
}
