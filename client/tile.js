import { REQUIRED_TECH, TECHS } from '/shared/research.js';
import { siteIndex, SPECIALIZATIONS } from '/shared/industry.js';
import { buildingInfo } from './industry.js';
import {RESOURCES} from '/shared/config.js';
import {buildingDefinition} from '/shared/building-stats.js';
import {drawTile, drawBuilding} from './atlas.js';
import {terrainFactor} from '/shared/geography.js';

const neighbors = (x,y) => [[x+1,y],[x-1,y],[x,y+1],[x,y-1]];
const water = terrain => ['river','lake','ocean'].includes(terrain);
const at = (x,y) => item => item.x===x && item.y===y;
const row = (label,value) => `<div class="detail-row">${label}<strong>${value}</strong></div>`;
const button = (id,label,style='primary') =>
  `<button type="button" class="${style} full spaced" id="${id}">${label}</button>`;
const biomeNames={
  forest:['森林','Forest'],grassland:['草原','Grassland'],desert:['沙漠','Desert'],
  snow:['雪原','Snowfield'],wetland:['湿地','Wetland']
};
const terrainNames={
  plain:['平原','Plain'],hill:['丘陵','Hill'],plateau:['高原','Plateau'],
  mountain:['山脉','Mountain'],river:['河流','River'],lake:['湖泊','Lake'],ocean:['海洋','Ocean']
};
const biomeBuildings={forest:['lumber'],grassland:['farm','vegetableFarm'],
  desert:['solar'],snow:['wind'],wetland:['farm','vegetableFarm']};
const depositNames={iron:['铁矿','Iron'],coal:['煤矿','Coal'],copper:['铜矿','Copper'],
  gold:['金矿','Gold'],silver:['银矿','Silver'],rare:['稀土','Rare earth'],oil:['石油','Oil']};

export function installTile({
  $, getState, current, escape, number, act, api, openDialog, closeDialog, toast, language,
  now, duration, empire, showTab, costText, productionText, clientBuildingCost,
  upgradeDialog, demolishDialog, onFounded, openResearch, chooseSplit, refresh
}) {
  const t = (zh,en) => language()==='en' ? en : zh;
  const own = () => getState().cities.filter(c=>c.owner===getState().user.id);
  const delay = time => duration((time-now())/1000);
  function tileAt(x,y) {
    const w=getState().world, i=x-w.minX, j=y-w.minY;
    if (i>=0 && i<w.width && j>=0 && j<w.height) return w.tiles[j*w.width+i];
  }
  function nearWater(x,y) {
    return neighbors(x,y).some(([i,j])=>['river','lake'].includes(tileAt(i,j)?.terrain));
  }
  function foundingIssue(x,y) {
    const s=getState(), cities=own();
    if (!['plain','hill','plateau'].includes(tileAt(x,y)?.terrain))
      return t('请在平原、丘陵或高原选址。','Choose plains, hills or a plateau.');
    if (s.claims[`${x},${y}`]) return t('此地已有归属。','This tile is already claimed.');
    if (s.cities.some(c=>Math.max(Math.abs(c.x-x),Math.abs(c.y-y))<=2))
      return t('距离其他城池中心至少需要 3 格。','Choose a tile at least 3 spaces from other city centers.');
    if (cities.length>=s.settings.rules.maxCities) return t('已达城池上限。','City limit reached.');
    if (cities.length && cities.every(c=>c.readyAt))
      return t('请等第一座城池建成后再开拓。','Wait for your first city to finish construction.');
    return '';
  }

  function foundDialog(x,y) {
    const issue=foundingIssue(x,y);
    if (issue) return toast(issue,true);
    const {rules,terrains}=getState().settings;
    const cities=own().filter(c=>!c.readyAt);
    openDialog(`<h2>${t('建立新城','Found a city')}</h2>
      <p>${terrains[tileAt(x,y).terrain].name} · ${x}, ${y} · ${t('工期','Build time')} ${duration(rules.foundingSeconds)}</p>
      <form id="found-form">
        <label>${t('城池名称','City name')}<input name="name" maxlength="18" required autofocus placeholder="${t('例如：青川','e.g. Brightwater')}"></label>
        ${cities.length ? `<label>${t('提供物资的城池','Supply city')}<select name="sourceCityId">
          ${cities.map(c=>`<option value="${c.id}" ${c.id===current()?.id?'selected':''} data-no-i18n>${escape(c.name)}</option>`).join('')}
        </select></label>
        <div id="found-cost" class="form-note"></div>` :
        `<div class="form-note">${getState().resettlement?.stock?t('免费重建，沿用原城资金和库存。初始居民','Rebuild with saved funds and stock. Population'):t('首城免费，初始居民','Free first city. Starting population')} ${rules.startPopulation}
          <br>${t('建城后，选择领地内的空地建造粮田、风电和水厂。','Then select land in your territory to build farms, wind power and waterworks.')}</div>`}
        <p class="danger" role="alert" hidden></p>
        <button id="found-confirm" class="primary full">${t('确认建城','Found city')}</button>
        <section id="found-options" aria-live="polite" hidden></section>
      </form>`);
    const form=$('#found-form'), submit=$('#found-confirm'), error=form.querySelector('[role=alert]');
    const source=form.elements.sourceCityId, options=$('#found-options');
    let request=0, quote, expectedCost, busy=false;
    const localError=message=>{
      const [zh,en]=message.split(' / ');
      return en?t(zh,en):globalThis.SquarelandsI18n.translate(zh,language());
    };
    const retry=`<button type="button" class="outline" id="found-refresh">${t('刷新报价','Refresh quote')}</button>`;
    function showError(message){error.textContent=message;error.hidden=false;}
    async function review(force=false){
      if(!source)return;
      const version=++request, sourceCityId=source.value;
      const city=own().find(c=>c.id===sourceCityId);
      const {rules,colonyStock}=getState().settings;
      const cost=rules.foundingCost;
      expectedCost=cost;
      const carry=Object.fromEntries(Object.entries(cost).map(([k,v])=>[k,Math.min(v,colonyStock[k]||0)]));
      $('#found-cost').innerHTML=`${t('建城费用','Founding cost')} · ${costText(cost)}<br>
        ${t('带入新城','Included for the new city')} · ${costText(carry)}<br>
        ${t('空闲工人 / 需要','Free workers / needed')} ${city?.availableWorkers||0} / ${rules.foundingWorkers}`;
      quote=null;
      const missing=force || Object.entries(cost).some(([k,v])=>v>city?.stock[k]);
      submit.hidden=submit.disabled=missing;
      options.hidden=!missing;
      if(!missing)return;
      options.textContent=t('正在核对调拨和市场价格…','Checking transfers and market prices…');
      try{
        const result=await api('/api/founding-supply',{sourceCityId});
        if(version!==request || !form.isConnected)return;
        if(!Object.keys(result.shortfall).length){
          options.hidden=true;
          submit.hidden=submit.disabled=false;
          return;
        }
        quote=result;
        const {supply,market,shortfall}=result;
        const waiting=!supply.loads.length && !supply.error;
        const loads=supply.loads.map(load=>`<span data-no-i18n>${escape(load.from)}</span> · ${costText(load.cargo)}`).join('<br>');
        const transfer=supply.error?escape(localError(supply.error)):
          `${loads||t('在途物资已足够，无需重复发车。','Incoming cargo covers the shortage.')}<br>
           ${t('发货城运费','Sender freight')} ${supply.fee} · ${t('预计到齐','Arrival in')} ${duration(supply.seconds)}`;
        const purchase=market.error?escape(localError(market.error)):
          `${costText(market.items)}<br>${t('补购','Purchase')} ${market.cost} · ${t('含建城共付','Total with founding')} ${market.cost+cost.money}`;
        options.innerHTML=`<div class="row-between"><strong class="danger">${t('还缺','Missing')} · ${costText(shortfall)}</strong>${retry}</div>
          <div class="found-choices">
            <article><h3>${t('从其他城池调拨','Transfer from your cities')}</h3><p>${transfer}</p>
              <button id="found-supply" data-mode="supply" class="outline full" ${supply.error?'disabled':''}>${waiting?t('等到货后建城','Wait for delivery'):t('调拨后建城','Transfer and queue')}</button></article>
            <article><h3>${t('从官方市场购买','Buy from official market')}</h3><p>${purchase}</p>
              <button id="found-market" data-mode="market" class="primary full" ${market.error?'disabled':''}>${t('购买并建城','Buy and found city')}</button></article>
          </div>`;
      }catch(err){
        if(version!==request || !form.isConnected)return;
        options.innerHTML=retry;
        showError(localError(err.message));
      }
    }
    if(source){
      source.onchange=()=>{error.hidden=true;review();};
      options.onclick=e=>{if(!busy && e.target.closest('#found-refresh')){error.hidden=true;review(true);}};
      review();
    }
    form.onsubmit=async e=>{
      e.preventDefault();
      // The ordinary submit button is first and disabled during shortages.
      // Enter in the name field must never choose a purchase or dispatch.
      const mode=e.submitter?.dataset.mode;
      if(busy || (mode ? !quote?.[mode] || quote[mode].error : submit.disabled))return;
      const p=Object.fromEntries(new FormData(form));
      p.name=p.name.trim();
      if(source)p.expectedCost=expectedCost;
      const message=foundingIssue(x,y) || (!p.name && t('请输入城池名称。','Enter a city name.'));
      if(message)return showError(message);
      if(mode)Object.assign(p,{shortageMode:mode,expectedSupply:quote[mode]});
      busy=true;
      error.hidden=true;
      for(const field of form.elements)field.disabled=true;
      try {
        const result=await api('/api/action',{action:'found',x,y,...p});
        await onFounded(result.result,p.sourceCityId);
      } catch (err) {
        await refresh();
        if(!form.isConnected)return;
        busy=false;
        form.elements.namedItem('name').disabled=submit.disabled=false;
        if(source)source.disabled=false;
        showError(localError(err.message));
        review(!!mode || !!err.shortage);
      }
    };
  }

  function unclaimed(x,y) {
    const s=getState(), city=current(), rules=s.settings.territory;
    const bordering=city && neighbors(x,y).some(([i,j])=>s.claims[`${i},${j}`]===city.id);
    let html='';
    if (bordering) {
      if (city.readyAt) return `<p>${t('城池奠基中','Founding city')} · ${delay(city.readyAt)}</p>`;
      if (city.territoryUsed>=city.territoryCapacity) {
        html=`<p class="muted">${t('领地已满，升级城池可增加上限。','No free claims. Upgrade the city to expand.')}</p>`+
          button('inspect-city',t('管理城池','Manage city'),'outline');
      } else {
        html=button('unlock-tile',t('解锁为当前城池领地','Claim for current city'))+
          `<p class="muted">${escape(city.name)} · ${costText({money:rules.unlockMoney,wood:rules.unlockWood,stone:rules.unlockStone})}</p>`;
      }
    }
    const issue=foundingIssue(x,y);
    if (!issue) html+=button('inspect-found',t('在此建立城池','Found city here'),html?'outline':'primary');
    else if (!bordering) html=`<p class="muted">${issue}</p>`;
    return html;
  }

  function render(x,y) {
    const s=getState(), tile=tileAt(x,y), panel=$('#inspector');
    if (!tile) {panel.replaceChildren(); return;}
    const {terrains,buildings,rules,economy}=s.settings, terrain=terrains[tile.terrain];
    const claim=s.cities.find(c=>c.id===s.claims[`${x},${y}`]), mine=claim?.owner===s.user.id;
    const building=claim?.buildings.find(at(x,y)), center=claim && at(x,y)(claim);
    const terrainName=terrainNames[tile.terrain]?t(...terrainNames[tile.terrain]):terrain.name;
    const biomeName=!water(tile.terrain) && biomeNames[tile.biome] && t(...biomeNames[tile.biome]);
    const title=center?escape(claim.name):building?buildings[building.type].name:biomeName||terrainName;
    const localizedBuilding=type=>buildings[type]?
      t(buildings[type].name,globalThis.SquarelandsI18n.translate(buildings[type].name,'en')):t('采矿','Mining');
    const biomeTypes=biomeName?biomeBuildings[tile.biome]:[];
    const bonus=Object.entries(terrain.bonus).filter(([type])=>
      !biomeTypes.some(candidate=>candidate===type || type==='farm'&&candidate==='vegetableFarm'))
      .map(([type,value])=>`${localizedBuilding(type)} × ${value}`);
    if (!water(tile.terrain) && !biomeTypes.includes('farm') && nearWater(x,y))
      bonus.push(t('临水农田','Waterside farms')+' +'+Math.round(economy.waterFarmBonus*100)+'%');
    if (water(tile.terrain)) bonus.push(t('水面可铺设铁路，不能建造建筑。','Water supports railways, but no buildings.'));
    if (biomeName) for(const type of biomeTypes) {
      const multiplier=terrainFactor(s,x,y,type,buildings[type]);
      bonus.push(`${localizedBuilding(type)} × ${Number(multiplier.toFixed(4))}`);
    }
    let actions='';
    if (center) {
      actions=row(t('城市等级','City level'),`Lv.${claim.level}`)+row(t('居民人口','Population'),number(claim.population));
      if (claim.specialization) actions+=row(t('城市专业化','Specialization'),t(...SPECIALIZATIONS[claim.specialization].name));
      if (claim.readyAt) actions+=row(t('城池奠基中','Founding city'),delay(claim.readyAt));
      if (mine) actions+=button('inspect-city',t('管理城池','Manage city'));
    } else if (building) {
      actions=row(t('建筑等级','Building level'),`Lv.${building.level} / ${rules.maxBuildingLevel}`)+
        `<p class="muted">${mine?buildingInfo(s,claim,building,t,productionText):productionText(buildingDefinition(buildings[building.type],building),building.level)}</p>`;
      if (building.readyAt) actions+=row(t('施工中','Construction'),delay(building.readyAt));
      if (mine) {
        if (!building.readyAt && building.level<rules.maxBuildingLevel && (!buildings[building.type].military || s.military.enabled)) actions+=button('inspect-upgrade',t('升级建筑','Upgrade'));
        if (!building.readyAt && ['farm','vegetableFarm'].includes(building.type))
          actions+=button('convert-farm',t('切换粮田 / 蔬菜田','Switch crop'),'outline');
        if (!building.readyAt && building.type==='foodworks')
          actions+=button('split-foodworks',t('拆分为两座工厂','Split into two plants'),'outline');
        actions+=button('inspect-demolish',t('拆除','Demolish'),'text-button danger');
      }
    } else if (mine) {
      if (claim.readyAt) actions=row(t('城池奠基中','Founding city'),delay(claim.readyAt));
      else if (!water(tile.terrain)) actions=button('inspect-build',t('在此建造','Build here'));
    } else if (!claim) actions=unclaimed(x,y);
    const focus=panel.contains(document.activeElement)?document.activeElement.id:null;
    panel.innerHTML=`
      <div class="tile-preview"><canvas id="tile-canvas" width="300" height="96"></canvas><span class="tile-coord">${x}, ${y}</span></div>
      <div class="tile-title"><h2>${title}</h2><span class="tag">${mine?t('我的领地','Mine'):claim?t('他人领地','Claimed'):t('无主土地','Unclaimed')}</span></div>
      ${center||building||biomeName?row(t('地形','Terrain'),terrainName):''}
      ${biomeName&&(center||building)?row(t('生物群系','Biome'),biomeName):''}
      ${Number.isFinite(tile.elevation)?row(t('海拔','Elevation'),`${number(tile.elevation)} m`):''}
      ${Number.isFinite(tile.temperature)&&Number.isFinite(tile.rainfall)?row(t('气温 / 降水','Temperature / rainfall'),`${number(tile.temperature)} °C · ${number(tile.rainfall)} mm/${t('年','yr')}`):''}
      ${!water(tile.terrain)&&Number.isFinite(tile.fertility)?row(t('土壤肥力（参考）','Fertility (reference)'),`${number(tile.fertility)} / 100`):''}
      ${tile.deposit?row(t('矿藏','Deposit'),depositNames[tile.deposit]?t(...depositNames[tile.deposit]):RESOURCES[tile.deposit]?.[0]||tile.deposit):''}
      ${claim&&!center?row(t('所属城池','City'),escape(claim.name)):''}
      ${claim&&!mine?row(t('领主','Owner'),escape(claim.ownerName)):''}
      ${bonus.length?`<div class="buff-box">${bonus.join(' · ')}</div>`:''}
      ${actions}`;
    const preview=$('#tile-canvas').getContext('2d');
    drawTile(preview,tile,0,0,300,96);
    if (building||center) drawBuilding(preview,building?.type||'city',150,48,80,building?.level||claim.level,mine);
    $('#inspect-found')?.addEventListener('click',()=>foundDialog(x,y));
    $('#inspect-city')?.addEventListener('click',()=>showTab('cities'));
    $('#inspect-build')?.addEventListener('click',()=>buildDialog(claim,x,y));
    $('#inspect-upgrade')?.addEventListener('click',()=>upgradeDialog(claim,building));
    $('#inspect-demolish')?.addEventListener('click',()=>demolishDialog(claim,building));
    $('#convert-farm')?.addEventListener('click',()=>act('convertFarm',{cityId:claim.id,buildingId:building.id}));
    $('#split-foodworks')?.addEventListener('click',()=>chooseSplit(claim,building));
    $('#unlock-tile')?.addEventListener('click',()=>act('unlock',{cityId:current().id,x,y}));
    empire.inspector(x,y,claim);
    if (mine) {
      $('#rail-action').disabled=!!claim.readyAt;
      if ($('#tile-transfer')) $('#tile-transfer').hidden=!!building?.readyAt || !neighbors(x,y).some(([i,j])=>
        s.cities.some(c=>c.id===s.claims[`${i},${j}`] && c.owner===s.user.id && c.id!==claim.id));
      if ($('#tile-abandon')) $('#tile-abandon').hidden=!!building || !!s.rails[`${x},${y}`];
    }
    if (focus) document.getElementById(focus)?.focus({preventScroll:true});
  }

  function buildDialog(city,x,y) {
    showCatalog(city,{site:{x,y}});
  }

  function pickBuilding(city,selected,plan,onPick) {
    showCatalog(city,{selected,plan,onPick});
  }

  // Construction has a concrete site. Planning picks a tool first, then checks
  // location requirements and affordability for the entire draft on the map.
  function showCatalog(city,context,category='全部') {
    const {site,selected,plan,onPick}=context;
    const s=getState(), c=s.cities.find(v=>v.id===city.id);
    const {x,y}=site||{}, tile=site && tileAt(x,y);
    if (!c || c.owner!==s.user.id || c.readyAt || (site && (!tile || s.claims[`${x},${y}`]!==c.id ||
        at(x,y)(c) || c.buildings.some(at(x,y)) || water(tile.terrain))))
      return toast(t('请在已建成的城池中选择空地。','Choose empty land in a completed city.'),true);
    const {rules,buildings,terrains}=s.settings;
    const sites=site && siteIndex(c);
    const wet=site && nearWater(x,y);
    const requirement=d=>d.deposit && d.deposit!==tile?.deposit ? t('需要矿藏','Deposit required')+' · '+RESOURCES[d.deposit][0]
      : d.waterSource && !wet ? t('需紧邻河流或湖泊','Needs adjacent fresh water') : '';
    const options=Object.entries(buildings).filter(([,d])=>!d.legacy && (!d.military||s.military.enabled)).map(([type,d])=>{
      const tech=REQUIRED_TECH[type], locked=tech && !s.research.known.includes(tech);
      const cost=clientBuildingCost(type), hint=locked?t('科研解锁','Requires')+' · '+t(...TECHS[tech].name):requirement(d);
      const reason=site||locked?hint:'';
      const short=Object.entries(cost).some(([k,v])=>c.stock[k]-(plan?.cost[k]||0)<v);
      const bonus=tile && terrainFactor(s,x,y,type,d);
      const priority=reason?4:short?3:site&&(d.deposit||d.waterSource)?0:bonus>1?1:2;
      return {type,d,cost,hint,reason,short,priority};
    }).filter(({d,reason,short})=>category==='全部' || (category==='可建造'?!reason&&!short:d.category===category))
      .sort((a,b)=>a.priority-b.priority);
    const categories=['全部','可建造','生产','采矿','城市','民生','工业','设施',...(s.military.enabled?['军事']:[])];
    const workers=Math.max(0,c.constructionAvailable-(plan?.workers||0));
    const idle=workers>=rules.constructionWorkers;
    openDialog(`<h2>${site?t('建造设施','Construction'):t('选择规划建筑','Choose a building')}</h2>
      <p>${escape(c.name)} · ${site?`${terrains[tile.terrain].name} · ${x}, ${y}`:t('选好建筑后，在地图上点选或框选地块。','Choose a building, then select tiles on the map.')}</p>
      <p class="${idle?'muted':'danger'}">${plan?.workers?t('规划后剩余人力 / 所需','Builders left after plan / needed'):t('施工人力可用 / 所需','Builders available / needed')} ${workers} / ${rules.constructionWorkers}</p>
      ${Object.entries(REQUIRED_TECH).some(([type,id])=>category===buildings[type].category&&!s.research.known.includes(id))?`<button id="catalog-research" class="outline">${t('前往科研解锁建筑','Unlock buildings through research')} →</button>`:''}
      <div class="tabs spaced" id="build-tabs">${categories.map(key=>
        `<button data-category="${key}" class="${category===key?'active':''}" aria-pressed="${category===key}">${key==='可建造'?t('材料齐备','In stock'):key}</button>`).join('')}</div>
      <div class="build-catalog">${options.map(({type,d,cost,hint,reason,short})=>
        `<button class="building-card${reason?' unavailable':''}" data-build="${type}" ${site?(reason||!idle?'disabled':''):`aria-pressed="${type===selected}" ${reason?"disabled":""}`}>
          <h3><canvas width="48" height="48" data-art="${type}"></canvas>${d.name}<small>${duration(d.time)}</small></h3>
          <p>${site&&!reason?buildingInfo(s,c,{x,y,type,level:1},t,productionText,true,sites):productionText(d)}</p><p class="cost">${costText(cost)}</p>
          ${hint?`<p class="${reason?'danger':'muted'}">${hint}</p>`:''}
          ${short&&!reason?`<p class="muted">${site?t('物资不足，点击查看补给方式','Short on supplies. View options.'):t('物资不足，仍可规划','Short on supplies. Planning is available.')}</p>`:''}
          ${type===selected?`<span class="plan-current">✓ ${t('当前选择','Selected')}</span>`:''}
        </button>`).join('')||`<p class="muted">${t('当前没有材料齐备的项目。选择“全部”查看缺少的物资。','Select All to view missing materials.')}</p>`}</div>`);
    $('#catalog-research')?.addEventListener('click',()=>{closeDialog();openResearch();});
    $('#build-tabs').onclick=e=>{
      const b=e.target.closest('[data-category]');
      if (b) showCatalog(c,context,b.dataset.category);
    };
    $('.build-catalog').onclick=async e=>{
      const b=e.target.closest('[data-build]');
      if (!b || b.disabled) return;
      if (!site) {
        closeDialog();
        onPick(b.dataset.build);
        return;
      }
      b.disabled=true;
      if (await act('build',{cityId:c.id,x,y,type:b.dataset.build},t('施工已开始','Construction started'))) closeDialog();
      else b.disabled=false;
    };
  }
  return {render,foundDialog,buildDialog,pickBuilding};
}
