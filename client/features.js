import { RESOURCES, BUILDINGS } from '/shared/config.js';
export function installFeatures(ui){
  const {$,escape,number,act,openDialog,closeDialog,getState,current}=ui;
  const players=()=>getState().players.filter(p=>p.id!==getState().user.id);
  const options=(blank=true,includeAI=false)=>`${blank?'<option value="">所有玩家（默认）</option>':''}${players().filter(p=>includeAI||!p.bot).map(p=>`<option value="${p.id}">${escape(p.username)}</option>`).join('')}`;
  function cityExtras(c, section, panel) {
    const state = getState();
    const t = (zh, en) => ui.language() === 'en' ? en : zh;
    const node = document.createElement('section');
    node.setAttribute('data-no-i18n', '');
    node.className = 'spaced';
    panel.append(node);
    if (section === 'policy') {
      const fields = p => `
        <label>${t('通行', 'Access')}<select name="embargo">
          <option value="false" ${p.embargo ? '' : 'selected'}>${t('允许', 'Allow')}</option>
          <option value="true" ${p.embargo ? 'selected' : ''}>${t('禁运', 'Embargo')}</option>
        </select></label>
        <label>${t('关税', 'Tariff')} (%)<input type="number" name="tariff" min="0" max="${state.settings.trade.maxTariff}" value="${p.tariff}" required></label>`;
      node.innerHTML = `
        <article class="info-card">
          <h3>${t('默认通行政策', 'Default transit policy')}</h3>
          <p class="muted">${t('经过本城的第三方运输按货物基准价值缴纳一次关税。禁运会阻止通行。', 'Third-party shipments crossing this city pay a tariff once based on cargo value. Embargoes block transit.')}</p>
          <form id="policy-form" class="form-grid">
            ${fields(c.policy)}
            <button class="outline">${t('保存通行政策', 'Save transit policy')}</button>
          </form>
        </article>
        <article class="info-card spaced">
          <h3>${t('针对玩家的通行政策', 'Player-specific policy')}</h3>
          <p class="muted">${t('单独设置后优先使用玩家政策。买卖双方任一方被禁运则不能通行，税率取两者较高值。', 'This replaces the default for a player. An embargo on either party blocks transit. The higher tariff applies.')}</p>
          ${players().length ? `<form id="player-policy" class="form-grid">
            <label>${t('玩家', 'Player')}<select name="playerId" required>${options(false,true)}</select></label>
            ${fields(c.policy)}
            <label>${t('操作', 'Action')}<select name="remove">
              <option value="false">${t('设置单独政策', 'Set player policy')}</option>
              <option value="true">${t('恢复默认政策', 'Restore default policy')}</option>
            </select></label>
            <button class="outline">${t('保存玩家政策', 'Save player policy')}</button>
          </form>` : `<p>${t('目前没有其他玩家。', 'No other players yet.')}</p>`}
          ${Object.entries(c.policy.players || {}).map(([id, p]) =>
            `<p>${escape(state.players.find(u => u.id === id)?.username || id)} · ${p.embargo ? t('禁运', 'Embargo') : t('允许', 'Allowed')} · ${p.tariff}%</p>`
          ).join('')}
        </article>`;
      const defaults = node.querySelector('#policy-form');
      defaults.onsubmit = event => {
        event.preventDefault();
        const { embargo, tariff } = defaults.elements;
        act('policy', {cityId:c.id, embargo:embargo.value === 'true', tariff:Number(tariff.value)});
      };
      const player = node.querySelector('#player-policy');
      if (!player) return;
      const { playerId, embargo, tariff, remove } = player.elements;
      const load = () => {
        const rule = c.policy.players?.[playerId.value] || c.policy;
        embargo.value = String(rule.embargo);
        tariff.value = rule.tariff;
        remove.value = 'false';
      };
      playerId.oninput = load;
      load();
      player.onsubmit = event => {
        event.preventDefault();
        act('policy', {cityId:c.id, playerId:playerId.value, embargo:embargo.value === 'true', tariff:Number(tariff.value), remove:remove.value === 'true'});
      };
      return;
    }
    const available = state.cities.filter(v => v.owner !== state.user.id && v.salePrice);
    const canSell = state.cities.some(v => v.owner === state.user.id && v.id !== c.id && !v.readyAt);
    const building = c.readyAt || c.upgradeAt || c.buildings.some(b => b.readyAt);
    node.innerHTML = `
      <article class="info-card">
        <h3>${t('出售城池', 'Sell city')} ${c.salePrice ? `<span class="tag">${t('已挂牌', 'Listed')} · ${number(c.salePrice)}</span>` : ''}</h3>
        <p class="muted">${t('成交后，这座城的人口、建筑、库存和领地都归买家。出售前需完成在途运输、订单和合约。', 'The buyer takes the population, buildings, stock and territory. Finish active shipments, orders and contracts first.')}</p>
        ${!canSell ? `<p>${t('需要保留另一座已建成的城池收款。', 'Keep another completed city to receive payment.')}</p>` : ''}
        ${building ? `<p>${t('施工结束后才可修改挂牌。', 'Wait until construction ends to edit the listing.')}</p>` : ''}
        <form id="sale-form" class="inline-form">
          <label>${t('挂牌价格', 'Asking price')}<input name="price" type="number" min="1" max="100000000" value="${c.salePrice || ''}" required></label>
          <button class="outline" ${!canSell || building ? 'disabled' : ''}>${t('挂牌出售', 'List for sale')}</button>
          ${c.salePrice ? `<button type="button" class="outline" id="cancel-sale" ${building ? 'disabled' : ''}>${t('撤销挂牌', 'Unlist')}</button>` : ''}
        </form>
      </article>
      <article class="info-card spaced">
        <h3>${t('收购其他城池', 'Buy a city')}</h3>
        ${available.map(v => `<p class="admin-row">
          <span>${escape(v.name)} / ${escape(v.ownerName)} · ${number(v.salePrice)}</span>
          <button class="outline" data-buy-city="${v.id}">${t('收购', 'Buy')}</button>
        </p>`).join('') || `<p class="muted">${t('当前没有其他城池在售。', 'No other cities are for sale.')}</p>`}
      </article>`;
    function confirm(title, text, action, params) {
      openDialog(`<div data-no-i18n><h2>${title}</h2><p>${text}</p>
        <button class="primary full" id="confirm-city-action">${t('确认', 'Confirm')}</button></div>`);
      $('#confirm-city-action').onclick = async event => {
        const button = event.currentTarget;
        button.disabled = true;
        if (await act(action, {cityId:c.id, ...params})) closeDialog();
        else button.disabled = false;
      };
    }
    const sale = node.querySelector('#sale-form');
    sale.onsubmit = event => {
      event.preventDefault();
      const price = Number(sale.elements.price.value);
      confirm(t('确认挂牌出售', 'List this city?'), `${escape(c.name)} · ${number(price)}<br>${t('其他玩家可以立即买下这座城。', 'Other players can purchase this city immediately.')}`, 'sellCity', {price});
    };
    node.querySelector('#cancel-sale')?.addEventListener('click', () => act('sellCity', {cityId:c.id, price:null}));
    for (const button of node.querySelectorAll('[data-buy-city]')) {
      button.onclick = () => {
        const target = available.find(v => v.id === button.dataset.buyCity);
        confirm(t('确认收购', 'Buy city') + ' ' + escape(target.name), t(`从 ${escape(c.name)} 支付 ${number(target.salePrice)} 资金。`, `Pay ${number(target.salePrice)} from ${escape(c.name)}.`), 'buyCity', {targetId:target.id, expectedPrice:target.salePrice});
      };
    }
  }
  function messages(){const state=getState(),panel=$('#messages-panel');if(document.activeElement?.matches('input,select,textarea')&&document.activeElement.closest('#message-form'))return;panel.innerHTML=`<p class="muted">广播全服可见；私信仅收发双方可见。最多 500 字，发送间隔 2 秒。服务器保留最近 500 条消息。</p><form id="message-form"><label>发送到<select name="toUser"><option value="">全服广播</option><option value="alliance">联盟频道</option>${options(false)}</select></label><label>内容<textarea name="text" maxlength="1000" rows="4" required></textarea></label><button class="primary">发送消息</button></form><div class="spaced">${[...state.messages].reverse().map(m=>`<article class="shipment"><h3>${escape(m.name)} <span class="tag">${m.allianceId?'联盟':m.to?'私信 → '+escape(m.toName):'广播'}</span></h3><p class="message-text" data-no-i18n>${escape(m.text)}</p><p>${new Date(m.time).toLocaleString('zh-CN')}</p></article>`).join('')||'<p class="muted">还没有消息。</p>'}</div>`;$('#message-form').onsubmit=async e=>{e.preventDefault();const p=Object.fromEntries(new FormData(e.target));if(p.toUser==='alliance'){p.channel='alliance';delete p.toUser;}if(await act('message',p,'消息已发送')){e.target.reset();e.target.querySelector('textarea').blur();messages();}};}
  const labels={upkeepPerLevel:'每级建筑维护费',servicesPerResident:'人均公共开支',waterFarmBonus:'临水农田额外增益',terrains:'地形',trade:'贸易限额',colonyStock:'分城携带上限（受建城投入限制）',cost:'造价 / 地形成本',bonus:'地形增益倍率',mine:'采矿增益',startPopulation:'新城人口',foundingWorkers:'建城工人',meatRate:'额外生肉消耗',meatComfort:'生肉舒适度加成',comfortGrowth:'增长舒适度阈值',comfortDecline:'迁出舒适度阈值',shortagePenalty:'每种缺货最大舒适度扣分',overcrowdingPenalty:'每人超员舒适度扣分',buildingCostMultiplier:'建筑每级造价倍率',demolishRefund:'拆除返还比例',maxTransferRules:'每城周期调配规则上限',maxOffers:'在售订单上限',maxContracts:'每人活跃合约上限',maxCycles:'合约最大期数',maxAmount:'每批物资数量上限',minUnitPrice:'最低单价',maxUnitPrice:'最高单价',maxTariff:'最高关税',history:'保留历史记录数量',plain:'平原',hill:'丘陵',plateau:'高原',mountain:'山脉',river:'河流',lake:'湖泊',ocean:'海洋',prices:'资源基准价',startStock:'首城初始库存',buildings:'建筑',rules:'基础规则',economy:'经济与人口',needs:'每居民每周期消耗',territory:'领地与地图',infiltration:'渗透',cost:'造价',input:'消耗',output:'产出',workers:'岗位 / 人',time:'建造时间 / 秒',power:'用电',storage:'仓储',housing:'住房',comfort:'舒适度',education:'教育',width:'新世界宽度',height:'新世界高度',tickSeconds:'结算间隔 / 秒',cycleSeconds:'生产周期 / 秒',shopSeconds:'商城补货间隔 / 秒',shopStock:'每种商城库存',maxCityLevel:'城市等级上限',maxBuildingLevel:'建筑等级上限',foundingSeconds:'建城时间 / 秒',foundingCost:'建城费用',cityUpgradeCost:'城池升级基础费用',baseStorage:'基础仓储上限',maxCities:'每人城池上限',constructionWorkers:'施工岗位',defaultConstructionReserve:'新城默认建筑工人预留',defaultTransportReserve:'新城默认运输工人预留',automation:'自动化',supplyRatio:'默认补货比例',saleRatio:'默认出售比例',transport:'运输设施',railBaseFee:'铁路每批基础运费',airBaseFee:'航空每批基础运费',railLoadMultiplier:'铁路工人载货倍率',airLoadMultiplier:'航空工人载货倍率',fastCargoFeeMultiplier:'铁路航空货量运费倍率',railCost:'每格铁路造价',railBaseSeconds:'铁路基础时间',railSeconds:'铁路每格时间',railFeeMultiplier:'铁路运费倍率',airBaseSeconds:'航空基础时间',airSeconds:'航空每格时间',airFeeMultiplier:'航空运费倍率',airFuel:'每端机场每次燃油',civilWorkers:'每等级公务岗位',laborRatio:'劳动力比例',minPopulation:'人口保护下限',buyMultiplier:'官方买入倍率',sellMultiplier:'官方回收倍率',freightDistance:'每单位路径运费',freightAmount:'每单位货物运费',freightBaseSeconds:'运输基础时间 / 秒',freightSeconds:'每单位路径时间 / 秒',unitsPerWorker:'每运输工人载货量',collateralRate:'保证金与违约比例',taxRate:'人均基础税收',educationTax:'每教育等级人均税收',baseComfort:'基础舒适度',growthRate:'人口增长系数',declineRate:'人口迁出系数',unlockMoney:'解锁地块资金',unlockWood:'解锁地块木材',unlockStone:'解锁地块石料',margin:'扩图触发边缘距离',expansion:'扩图步长',maxTiles:'地图面积上限',minContact:'最低有效接壤格',minRatio:'最低边界占比',costMoney:'渗透资金',costGoods:'渗透主食',progressPerCycle:'每周期渗透进度',cooldownSeconds:'渗透冷却 / 秒',baseChance:'基础成功率',borderWeight:'接壤比例权重',populationWeight:'人口优势权重',unrestWeight:'不满度权重',levelDefense:'每城市等级防御',minChance:'最低成功率',maxChance:'最高成功率'};
  async function settings(){try{const data=await ui.api('/api/admin'),draft={};let group='economy';
    const label=path=>path.split('.').map((k,i)=>i===1&&path.startsWith('buildings.')?BUILDINGS[k].name:RESOURCES[k]?.[0]||labels[k]||k).join(' › ');
    openDialog(`<h2>世界参数</h2><p>修改保存后影响后续结算；已付款订单和合约金额保持不变。初始库存仅用于新城，地图初始尺寸仅用于重置后的世界。现有库存不会因调低容量而删除。</p><div class="inline-form"><label>分组<select id="settings-group">${Object.keys(data.settings).map(k=>`<option value="${k}" ${k===group?'selected':''}>${labels[k]}</option>`).join('')}</select></label><label>搜索<input id="settings-search" placeholder="例如 铁矿、高炉、运费"></label></div><form id="settings-form"><div id="settings-fields"></div><p id="settings-count" class="muted"></p><button class="primary full">保存修改</button></form><button class="text-button danger" id="reset-settings">恢复全部默认参数</button>`);
    const render=()=>{const search=$('#settings-search').value.trim();$('#settings-fields').innerHTML=data.settingFields.filter(f=>f.path.startsWith(group+'.')&&(!search||label(f.path).includes(search)||f.path.includes(search))).map(f=>`<label>${escape(label(f.path))}<small class="muted">（${f.min}–${f.max}${f.step===1?'，整数':''}）</small><input data-setting="${f.path}" type="number" min="${f.min}" max="${f.max}" step="${f.step===1?1:'any'}" value="${draft[f.path]??f.value}" required></label>`).join('');};
    $('#settings-group').onchange=e=>{group=e.target.value;render();};$('#settings-search').oninput=render;$('#settings-fields').oninput=e=>{if(!e.target.dataset.setting)return;draft[e.target.dataset.setting]=Number(e.target.value);$('#settings-count').textContent=`已修改 ${Object.keys(draft).length} 项`;};
    $('#settings-form').onsubmit=async e=>{e.preventDefault();try{await ui.api('/api/admin',{op:'settings',values:draft});ui.toast('世界参数已保存');closeDialog();await ui.refresh();}catch(error){ui.toast(error.message,true);}};
    $('#reset-settings').onclick=()=>{openDialog('<h2>恢复默认参数</h2><p>将覆盖全部自定义世界参数，城池与库存保留。</p><button id="confirm-reset-settings" class="outline danger full">确认恢复默认参数</button>');$('#confirm-reset-settings').onclick=async()=>{try{await ui.api('/api/admin',{op:'settings',reset:true});closeDialog();await ui.refresh();ui.toast('已恢复默认参数');}catch(error){ui.toast(error.message,true);}};};render();
  }catch(error){ui.toast(error.message,true);}}
  return {cityExtras,messages,settings};
}
