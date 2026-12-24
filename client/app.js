import { installSaves } from './saves.js';
import {installAlmanac} from './world.js';
import {installWarAdmin} from './war.js';
import { buildingInfo, installIndustry, planEffects } from './industry.js';
import { installResearch } from './research.js';
import { installTutorial } from './tutorial.js';
import { displayedTime, installClock, updateClock } from './clock.js';
import { abandonDialog } from './abandon.js';
import { installBots } from './bots.js';
import { installEconomy } from './economy.js';
import { installPlanning, storageLabel, storagePreview } from './planning.js';
import { foodSplitIssue, legacyPlantIssue, previewPlan } from '/shared/planning.js';
import { installMilitary } from './military.js';
import { installCargo } from './cargo.js';
import { installMap } from './map.js';
import { installTile } from './tile.js';
import { renderCity } from './cities.js';
import { installMarket, resourceIcon } from './market.js';
import { setupIcons, sprite, paintBuildings } from './icons.js';
import { VERSION } from '/shared/release.js';
import {installEmpire} from '/client/empire.js';
import { buildingStats } from '/shared/building-stats.js';
import { warehouseHTML } from '/client/inventory.js';
import '/shared/i18n.js';
import { SessionRequests } from '/client/session.js';
import { installFeatures } from '/client/features.js';
import { guideHTML } from '/client/guide.js';
import { BUILDINGS, RESOURCES, TERRAINS, RULES, PRICES, buildingCost } from '/shared/config.js';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=n=>Math.floor(n||0).toLocaleString('zh-CN');
const duration=s=>s<=0?'即将完成':s<60?`${Math.ceil(s)} 秒`:`${Math.floor(s/60)} 分 ${Math.ceil(s%60)} 秒`;
const clientBuildingCost=(type,level=1)=>buildingCost(type,level,state.settings);
const costText=cost=>Object.entries(cost).map(([k,v])=>`${RESOURCES[k][0]} ${Number(v.toFixed(2)).toLocaleString()}`).join(' · ');

let state=null, cityId=null, selected=null, tab='world', section='overview', mode=null;
let register=false, lastPoll=0, sessionKnown=true;
const drafts=new Map(), session=new SessionRequests();
const now=()=>displayedTime(state,lastPoll);
const ownCities=()=>state?.cities.filter(c=>c.owner===state.user.id)||[];
const current=()=>ownCities().find(c=>c.id===cityId)||ownCities()[0];
const cityBy=id=>state.cities.find(c=>c.id===id);
const getState=()=>state;
const language=()=>locale.language();
const t=(zh,en)=>language()==='en'?en:zh;
const dialog=$('#dialog');
const closeDialog=()=>dialog.close();
const ui={$,escape,number,openWorld,locate,ownCities,cityBy,openResearch:()=>{section='research';showTab('cities');},act,api,openDialog,closeDialog,refresh,getState,current,language,toast,showTab,now,duration};
const industry=installIndustry(ui);
const research=installResearch(ui);
const bots=installBots(ui);
const saves=installSaves({...ui,worldChanged:async()=>{session.invalidate();await refresh();}});
const empire=installEmpire({...ui,openRailPlan:(id,x,y,upgrade)=>{
  cityId=id;
  openPlan(null,upgrade);
  map.centerAt(x,y);
},openRail:id=>{
  cityId=id; selected=null; showTab('logistics'); $('#rail-manage')?.click();
}});
const features=installFeatures(ui);
const market=installMarket({...ui,cityBy,empty,startFound});
const tile=installTile({...ui,openResearch:()=>{section='research';showTab('cities');},empire,costText,productionText,clientBuildingCost,upgradeDialog,demolishDialog,chooseSplit,onFounded});
const map=installMap({getState,current,getSelected:()=>selected,onSelect,now,
  isActive:()=>!!state && tab==='world' && !dialog.open});
setupIcons();
const locale=globalThis.SquarelandsI18n.install({
  protectedText:()=>[...(state?.players||[]).filter(p=>p.username!=='root').map(p=>p.username),
    ...(state?.cities||[]).map(c=>c.name),...(state?.messages||[]).map(m=>m.text)],
  onChange:()=>{closeMenus();render();if(tab==='admin')renderAdmin();}
});
const almanac=installAlmanac(ui);
function openWorld(section='living'){almanac.select(section);showTab('atlas');}
const economy=installEconomy({...ui,drafts});
const planning=installPlanning({...ui,map,pickBuilding:tile.pickBuilding,clearSelection:()=>{selected=mode=null;render();}});
function openPlan(type,upgrade=false){
  selected=mode=null;
  showTab('world');
  if(type)planning.startBuild(type);
  else planning.startRail(upgrade);
}
const tutorial=installTutorial({...ui,startFound,chooseBuild,openPlan});
const renderLogistics=installCargo({...ui,cityBy,ownCities,openPlan:(id,type)=>{
  cityId=id;
  openPlan(type);
}});
const military=installMilitary({...ui,map,planning,ownCities,cityBy,
  clearSelection:()=>{selected=mode=null;},selectCity:id=>{cityId=id;},
  openTransfer:()=>{showTab('logistics');$('#transfer')?.click();}
});
$('.version').textContent='Squarelands  v'+VERSION;
function toast(message,error=false){
  const el=document.createElement('div');
  el.className='toast'+(error?' error-toast':'');
  el.textContent=message;
  const stack=$('#toasts');
  stack.querySelectorAll('.toast:not(.error-toast)').forEach(item=>item.remove());
  while(stack.childElementCount>=2)stack.firstElementChild.remove();
  stack.append(el);
  setTimeout(()=>el.remove(),3600);
}
function openDialog(html){
  $('#dialog-content').innerHTML=html;
  paintBuildings(dialog);
  if(!dialog.open)dialog.showModal();
  $('#dialog-content').scrollTop=0;
  dialog.append($('#toasts'));
}
dialog.onclose=()=>document.body.append($('#toasts'));
$('#close-dialog').onclick=closeDialog;
dialog.addEventListener('click',e=>{
  const rect=dialog.getBoundingClientRect();
  if(e.target===dialog && (e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom))closeDialog();
});
async function api(url,data){const response=await fetch(url,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json',...(state?.worldEpoch?{'X-Squarelands-World':state.worldEpoch}:{})}:{},body:data?JSON.stringify(data):undefined});const result=await response.json();if(!response.ok){const error=new Error(result.error||'请求失败');error.status=response.status;error.shortage=result.shortage;throw error;}return result;}
async function act(action,p={},message='操作已完成'){try{const result=await api('/api/action',{action,...p});session.invalidate();if(result.result?.pending)toast('正在自动调配物资，到货后执行');else if(message)toast(message);const formFor={policy:p.playerId?'player-policy':'policy-form',threshold:'threshold-form',constructionReserve:'builders-form',transportReserve:'freight-reserve-form',supplyThreshold:'supply-threshold-form',dispatchPolicy:'dispatch-policy-form',transferRule:'periodic-transfer-form',sellCity:'sale-form'}[action];if(formFor)drafts.delete(`${p.cityId}:${formFor}`);await refresh();return true;}catch(error){if(error.shortage&&!p.shortageMode)empire.shortage(error,action,p);else toast(error.message,true);return false;}}
function resetSession(){
  military.reset();
  economy.reset();
  planning.close();
  session.invalidate();
  sessionKnown=false;
  state=cityId=selected=mode=null;
  tab='world';section='overview';
  drafts.clear();
  map.reset();
  closeDialog();
  closeMenus();
  $('#game').hidden=true;
  $('#auth').hidden=false;
  $('#pass').value='';
  $('#pass').type='password';
  $('#reveal').setAttribute('aria-pressed','false');
  $('#reveal').setAttribute('aria-label','显示密码');
  if(register)setAuthMode(false);
  for(const p of $$('.tab-panel'))p.replaceChildren();
}
async function refresh(){
  const response=await session.load(()=>api('/api/state'+(state?`?world=${state.world.seed}:${state.world.revision}`:'')));
  if(!session.current(response.generation))return;
  const {value:data,error}=response;
  if(error){
    if(error.status===401)resetSession();
    else if(!state)$('#auth-error').textContent=error.message;
    return;
  }
  if(state && (state.worldEpoch!==data.worldEpoch || state.world.seed!==data.world.seed)){
    selected=mode=cityId=null;tab='world';section='overview';drafts.clear();
    planning.close();military.reset();economy.reset();map.reset();closeDialog();closeMenus();
    $('#dialog-content').replaceChildren();
    for(const panel of $$('.tab-panel'))panel.replaceChildren();
    toast(t('管理员已切换世界，已返回地图','World switched. Back on the map.'));
  }
  if(!data.world.tiles&&state)data.world.tiles=state.world.tiles;
  state=data;
  sessionKnown=true;
  lastPoll=Date.now();
  Object.assign(BUILDINGS,data.settings.buildings);
  Object.assign(PRICES,data.settings.prices);
  Object.assign(RULES,data.settings.rules);
  Object.assign(TERRAINS,data.settings.terrains);
  if(!ownCities().some(c=>c.id===cityId)){
    if(cityId){selected=mode=null;closeDialog();}
    cityId=ownCities()[0]?.id;
  }
  $('#auth').hidden=true;
  $('#game').hidden=false;
  render();
}
$('#auth-form').onsubmit=async e=>{
  e.preventDefault();
  const button=$('#auth-submit');
  button.disabled=true;
  $('#auth-error').textContent='';
  try{
    session.invalidate();
    sessionKnown=false;
    await api(register?'/api/register':'/api/login',Object.fromEntries(new FormData(e.target)));
    $('#pass').value='';
    sessionKnown=true;
    await refresh();
  }catch(error){$('#auth-error').textContent=error.message;}
  finally{button.disabled=false;}
};
function setAuthMode(create){
  register=create;
  $('#auth-title').textContent=register?'创建账号':'欢迎回来';
  $('#auth-submit span').textContent=register?'注册并进入':'进入世界';
  $('.switch-mode span').textContent=register?'已有账号？':'还没有账号？';
  $('#auth-toggle').textContent=register?'返回登录':'注册账号';
  $('#auth-error').textContent='';
  $('#pass').autocomplete=register?'new-password':'current-password';
  $('#pass').placeholder=register?'至少 8 位密码':'输入密码';
  $('#user').placeholder=register?'2–20 位文字、数字或下划线':'输入用户名';
}
$('#auth-toggle').onclick=()=>setAuthMode(!register);
$('#reveal').onclick=e=>{
  const show=$('#pass').type==='password';
  $('#pass').type=show?'text':'password';
  e.currentTarget.setAttribute('aria-pressed',String(show));
  e.currentTarget.setAttribute('aria-label',show?'隐藏密码':'显示密码');
};
$('#logout').onclick=async()=>{
  try{await api('/api/logout',{});resetSession();}
  catch(e){toast(e.message,true);}
};
for(const button of $$('[data-fullscreen]')){
  if(!document.fullscreenEnabled)button.hidden=true;
  button.onclick=async()=>{
    closeMenus();
    try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}
    catch(e){toast(e.message,true);}
  };
}
for(const button of $$('.language'))button.onclick=e=>{
  if(!e.target.closest('[data-language-switch]'))locale.setLanguage(t('en','zh-CN'));
};

const menus=[['#choose-city','#city-menu'],['#profile','#user-menu']];
function closeMenus(){
  for(const [trigger,menu] of menus){
    $(menu).hidden=true;
    $(trigger).setAttribute('aria-expanded','false');
  }
}
for(const [trigger,menu] of menus)$(trigger).onclick=()=>{
  const open=$(menu).hidden;
  closeMenus();
  $(menu).hidden=!open;
  $(trigger).setAttribute('aria-expanded',String(open));
};
document.addEventListener('pointerdown',e=>{
  if(!e.target.closest('.popover,#profile,#choose-city'))closeMenus();
});
$('#user-menu').addEventListener('click',closeMenus);
$('#admin-nav').onclick=()=>showTab('admin');
$('#release-notes').onclick=()=>empire.notice(true);
$('#events-button').onclick=()=>{
  openDialog(`<h2>城邦动态</h2>${state.events.map(e=>`<div class="detail-row event"><time>${new Date(e.time).toLocaleTimeString()}</time>${escape(e.message)}</div>`).join('')||`<p>${t('暂无动态','No events yet')}</p>`}`);
};
$('#world-info').onclick=()=>{
  openDialog(`<h2>世界地图</h2><p data-no-i18n>${state.world.generatorVersion===2?t('山河与资源','Rivers & resources'):t('经典地图','Classic map')} · ${state.world.width} × ${state.world.height} · ${t('世界种子','Seed')} ${state.world.seed}</p>
  <div class="detail-row">世界人口<b>${number(state.cities.reduce((s,c)=>s+c.population,0))}</b></div>
  <div class="detail-row">活跃城邦<b>${state.cities.length}</b></div>
  <div class="detail-row">贸易挂单<b>${state.offers.length}</b></div>
  <button class="outline" id="world-news" data-no-i18n>${t('季节、事件与世界历史','Seasons, events and history')}</button>
  <p>${t('使用 WASD 或拖动平移，按 + / − 或滚轮缩放。点击地块查看详情。','Pan with WASD or drag. Zoom with + / − or the wheel. Select a tile for details.')}</p>`);
  $('#world-news').onclick=()=>{closeDialog();openWorld();};
};
$('#nav').onclick=e=>{
  const b=e.target.closest('[data-tab]');
  if(b)showTab(b.dataset.tab===tab?'world':b.dataset.tab);
};
$('#back-map').onclick=()=>showTab('world');
$('#resources').onclick=()=>showTab('inventory');
$('#city-list').onclick=e=>{
  const b=e.target.closest('[data-city]');
  if(!b)return;
  closeMenus();
  cityId=b.dataset.city;
  mode=selected=null;
  render();
  map.centerCity();
};
function showTab(next){
  closeMenus();
  mode=null;
  tab=next;
  render();
  if(next==='admin')renderAdmin();
  if(next!=='world')$('#'+next+'-panel').scrollTop=0;
}
function changeSection(next){
  section=next;
  renderCities();
  economy.render(tab,section);
  $('#cities-panel').scrollTop=0;
}
function renderCities(){
  const c=current(),panel=$('#cities-panel');
  if(!c){
    panel.innerHTML=empty('','你的城邦故事，从第一块土地开始。','found','选择新城位置');
    panel.onclick=e=>{if(e.target.closest('[data-go=found]'))startFound();};
    return;
  }
  renderCity(c,panel,{state,$,escape,number,duration,now,productionText,upgradeDialog,demolishDialog,act,
    features,drafts,language,locate,openWorld,chooseBuild,chooseSplit,showTab,section,changeSection,industry,research});
  if(section==='overview'||section==='property') {
    panel.insertAdjacentHTML('beforeend',`<div class="closure-entry row-between" data-no-i18n><span class="muted">${t('移除整座城并释放领地','Remove this city and release its land')}</span><button class="outline danger" id="abandon-city">${t('废弃城市','Abandon city')}</button></div>`);
    $('#abandon-city').onclick=()=>abandonDialog(ui,c,(id,last)=>{
      for(const key of drafts.keys())if(key.startsWith(`${c.id}:`))drafts.delete(key);
      section='overview'; mode=selected=null;
      cityId=id||ownCities()[0]?.id;
      showTab('world');
      if(last)map.fitMap();else map.centerCity();
    });
  }
  bots.render('cities',section);
  paintBuildings(panel);
}
for(const event of ['input','change'])$('#cities-panel').addEventListener(event,e=>{
  const form=e.target.closest('form');
  if(form&&current())drafts.set(`${current().id}:${form.id}`,Object.fromEntries(new FormData(form)));
});
function renderInventory(){
  const panel=$('#inventory-panel');
  panel.innerHTML=warehouseHTML(current(),language());
  panel.onclick=e=>{
    if(e.target.closest('[data-inventory-world]'))startFound();
    const build=e.target.closest('[data-inventory-build]');
    if(build&&current()&&!current().readyAt){
      showTab('world');
      planning.startBuild(build.dataset.inventoryBuild);
    }
    if(e.target.closest('[data-inventory-manage]')){section='automation';showTab('cities');}
  };
}
function renderHud(c){
  $('#username').textContent=$('#player').textContent=state.user.username;
  $('#admin-nav').hidden=state.user.role!=='root';
  $('#paused').hidden=!state.paused||tab!=='world'||!!mode;
  updateClock(state,t);
  $('#current-city').innerHTML=c?`<strong data-no-i18n>${escape(c.name)}</strong><small>Lv.${c.level} · ${t('人口','Pop.')} ${number(c.population)}</small>`:t('我的城池','My cities');
  $('#city-list').innerHTML=ownCities().map(city=>`<button data-city="${city.id}" class="${city.id===cityId?'active':''}"><b data-no-i18n>${escape(city.name)}</b><small>Lv.${city.level} · ${city.x}, ${city.y}</small></button>`).join('');
  $('#resources').innerHTML=c?['money','wood','stone','food','water','power'].map(key=>`<button title="${RESOURCES[key][0]}" aria-label="${RESOURCES[key][0]} ${number(c.stock[key])}">${resourceIcon(key)}<b>${number(c.stock[key])}</b></button>`).join(''):'';
  $('#resources').hidden=!c;
  $$('#nav button').forEach(b=>{
    b.classList.toggle('active',b.dataset.tab===tab);
    b.setAttribute('aria-pressed',String(b.dataset.tab===tab));
  });
}
function render(){
  if(!state)return;
  if(tab==='admin'&&state.user.role!=='root')tab='world';
  const coop=state.military.enabled;
  $('#nav [data-tab=military]').hidden=!coop;
  if(!coop && tab==='military')tab='world';
  const c=current(),world=tab==='world';
  renderHud(c);
  $('.workspace').hidden=world;
  $('#world-panel').inert=!world;
  $$('.tab-panel').forEach(p=>p.hidden=p.id!==tab+'-panel');
  if(!world){
    const titles={atlas:'世界纪事',cities:'城市管理',inventory:'城市仓储',market:'全球贸易',logistics:'运输网络',military:'军团指挥',alliance:'国家与联盟',messages:'广播与私信',admin:'世界管理'};
    $('#page-title').innerHTML=sprite(tab)+titles[tab];
    paintBuildings($('#page-title'));
    const panel=$('#'+tab+'-panel');
    const editing=panel.contains(document.activeElement)&&document.activeElement.matches('input,select,textarea');
    if(!editing){
      if(tab==='atlas')almanac.render();
      if(tab==='cities')renderCities();
      if(tab==='market')market.render();
      if(tab==='inventory')renderInventory();
      if(tab==='logistics')renderLogistics();
      if(tab==='alliance')empire.alliances();
      if(tab==='messages')features.messages();
      if(tab==='admin')bots.render('admin');
    }
  }
  $('#tile-panel').hidden=!world||!selected;
  if(world&&selected){
    tile.render(selected.x,selected.y);
    almanac.landmark(selected);
    paintBuildings($('#inspector'));
  }
  economy.render(tab,section);
  renderObjective(c);
  planning.render(world,!!selected||!!mode||military.active());
  military.render(tab);
  if(world)map.draw();
}
function renderObjective(c){
  $('#restart-tutorial span').textContent=t('新手引导','Getting started');
  tutorial.render(tab!=='world'||!!selected||!!mode||military.active());
  $('#found-banner').hidden=!mode||tab!=='world';
  $('#found-banner span').textContent=mode?.kind==='split'?t('为肉制品加工厂选择本城空地','Pick an empty tile for meat processing'):
    mode==='build'?t('选择城内的空地','Pick an empty city tile'):t('选择无主的平原、丘陵或高原','Choose unclaimed plains, hills or highlands');
}
function startFound(){
  selected=null;
  showTab('world');
  mode='found';
  render();
}
function chooseBuild(){
  selected=null;
  showTab('world');
  map.centerCity();
  mode='build';
  render();
}
function chooseSplit(city,building){
  const issue=legacyPlantIssue(state,city,building,building.level);
  if(issue)return toast(t(...issue),true);
  selected=null;
  showTab('world');
  map.centerCity();
  mode={kind:'split',cityId:city.id,buildingId:building.id,expectedLevel:building.level};
  render();
}
function reviewSplit(x,y){
  const {cityId,buildingId,expectedLevel}=mode;
  const city=cityBy(cityId), original=city.buildings.find(b=>b.id===buildingId);
  const params={cityId,buildingId,expectedLevel,x,y};
  const issue=foodSplitIssue(state,city,original,params);
  if(issue)return toast(t(...issue),true);
  const plants=[{type:'stapleMill',level:expectedLevel,x:original.x,y:original.y},{type:'meatPlant',level:expectedLevel,x,y}];
  const after={...city,buildings:[...city.buildings.filter(b=>b.id!==buildingId),...plants]};
  openDialog(`<h2>${t('拆分旧式食品加工厂','Split legacy food plant')}</h2>
    <p>${t('原址改为主食加工厂，所选地块新设肉制品加工厂。两厂保留原等级，立即生效，免收建造费。','The staple mill stays on the original tile. The meat plant uses the selected tile. Both keep the original level and start immediately at no construction cost.')}</p>
    ${plants.map(b=>`<article class="building-card spaced"><h3><canvas width="48" height="48" data-art="${b.type}"></canvas>${BUILDINGS[b.type].name} · Lv.${b.level} · ${b.x}, ${b.y}</h3>
      <p>${buildingInfo(state,after,b,t,productionText)}</p></article>`).join('')}
    <p class="form-note">${t('拆分后分别计收维护费，无法合并。','Each plant incurs its own upkeep. This split cannot be reversed.')}</p>
    <button id="confirm-split" class="primary full">${t('确认拆分','Confirm split')}</button>
    <button id="reselect-split" class="outline full">${t('重新选址','Choose another tile')}</button>`);
  $('#reselect-split').onclick=closeDialog;
  $('#reselect-split').focus({preventScroll:true});
  $('#confirm-split').onclick=async e=>{
    const button=e.currentTarget;
    button.disabled=true;
    if(await act('splitFoodworks',params,t('两座工厂已独立投产','Both plants are now operating independently'))){
      mode=null;
      closeDialog();
      locate(x,y);
    }else button.disabled=false;
  };
}
function onSelect(x,y){
  if(!mode && !planning.active() && military.select(x,y))return;
  if(mode?.kind==='split')return reviewSplit(x,y);
  const owner=cityBy(state.claims[`${x},${y}`]);
  if(mode==='build'){
    if(!owner||owner.id!==cityId||owner.x===x&&owner.y===y||owner.buildings.some(b=>b.x===x&&b.y===y)){
      toast(t('请选择当前城池内的空地','Choose an empty tile in this city'),true);return;
    }
    const w=state.world,terrain=w.tiles[(y-w.minY)*w.width+x-w.minX].terrain;
    if(['ocean','river','lake'].includes(terrain)){toast('不能在水面建设',true);return;}
    mode=null;
    selected={x,y};
    render();
    tile.buildDialog(owner,x,y);
    return;
  }
  if(mode==='found'){tile.foundDialog(x,y);return;}
  if(owner?.owner===state.user.id)cityId=owner.id;
  selected={x,y};
  $('#tile-panel').scrollTop=0;
  render();
}
async function onFounded(result,sourceCityId){
  mode=selected=null;
  cityId=result.pending?sourceCityId:result;
  closeDialog();
  toast(result.pending?t('已安排调拨，到货后复核建城。可在供给城概况取消等待。','Founding queued for delivery. Cancel in the supply city overview.'):t('城池已开始建设','City construction started'));
  session.invalidate();
  await refresh();
  if(!result.pending)map.centerCity();
}
function locate(x,y){
  selected={x,y};
  showTab('world');
  map.centerAt(x,y);
}
$('#close-tile').onclick=()=>{selected=null;render();};
$('#new-city').onclick=startFound;
$('#cancel-found').onclick=()=>{mode=null;render();};
document.addEventListener('keydown',e=>{
  if(!state||dialog.open||e.key!=='Escape')return;
  if($('.popover:not([hidden])'))closeMenus();
  else if(military.active())military.cancel();
  else if(planning.active())planning.close();
  else if(tab!=='world')showTab('world');
  else{mode=selected=null;render();}
});
function productionText(d,level=1){
  const v=buildingStats(d,level),parts=[];
  if(Object.keys(v.output).length)parts.push(`产出 ${costText(v.output)} / 周期`);
  if(v.housing)parts.push(`居住空间 +${v.housing}`);
  if(v.storage){
    const type=Object.keys(state.settings.buildings).find(key=>state.settings.buildings[key].name===d.name);
    const label=storageLabel(type,t);
    if(label)parts.push(`<span data-no-i18n>${label} ${t('容量','capacity')} +${v.storage}</span>`);
    if(type==='battery')parts.push(`<span data-no-i18n>${t('每周期充电上限','Charge limit / cycle')} ${d.chargeRate*level} · ${t('放电上限','Discharge limit')} ${d.dischargeRate*level}<br>${t('充电效率','Charge efficiency')} ${Number((100*d.chargeEfficiency).toFixed(2))}% · ${t('放电效率','Discharge efficiency')} ${Number((100*d.dischargeEfficiency).toFixed(2))}%</span>`);
  }
  if(d.name===BUILDINGS.laboratory.name)parts.push(t('与本城学校共同开展科研','Works with a school in this city to conduct research'));
  if(d.name===BUILDINGS.nuclearPlant?.name)parts.push(t('资金用于购买核燃料服务','Funds pay for nuclear fuel services'));
  if(v.education)parts.push(`教育 +${v.education}`);
  if(v.comfort)parts.push(`舒适度 ${v.comfort>0?'+':''}${v.comfort}`);
  parts.push(`岗位 ${v.workers} 人`);
  if(Object.keys(v.input).length)parts.push(`消耗 ${costText(v.input)} / 周期`);
  return parts.join('<br>');
}
function upgradeDialog(c,b){
  const level=b?.level??c.level;
  if(level>=(b?RULES.maxBuildingLevel:RULES.maxCityLevel))return toast('已达到最高等级');
  const cost=b?clientBuildingCost(b.type,level+1):Object.fromEntries(Object.entries(state.settings.rules.cityUpgradeCost).map(([k,v])=>[k,v*level]));
  const quote=b?previewPlan(state,c,[{kind:'upgrade',x:b.x,y:b.y,level,buildingId:b.id}]):null;
  const capacity=quote?.storage?.length?storagePreview(quote.storage,t):'';
  const effects=quote?planEffects(quote,t):'';
  openDialog(`<h2>升级${b?BUILDINGS[b.type].name:'城池'}</h2><p>Lv.${level} → Lv.${level+1}</p>
    <div class="form-note">${costText(cost)}<br>${b?'施工期间建筑暂停运转，升级后产能、岗位和消耗按等级增加。':t('升级增加领地容量。3 级解锁城市专业化，地块仍需在地图上手动解锁。','Upgrading increases territory capacity. Level 3 unlocks specialization. Claim tiles on the map.')}${effects?`<span class="industry-links" data-no-i18n>${effects}</span>`:''}${capacity?'<br>'+capacity:''}</div>
    <button class="primary full" id="confirm-upgrade">确认升级</button>`);
  $('#confirm-upgrade').onclick=async()=>{if(await act('upgrade',{cityId:c.id,buildingId:b?.id},'升级工程已启动'))closeDialog();};
}
function demolishDialog(c,b){
  const items=[{kind:'demolish',x:b.x,y:b.y,type:b.type,level:b.level,buildingId:b.id}];
  const quote=previewPlan(state,c,items);
  if(quote.issues.length)return toast(t(...quote.issues[0].error),true);
  openDialog(`<h2>${t('拆除','Demolish ')}${BUILDINGS[b.type].name} · Lv.${b.level}</h2>
    <section data-no-i18n>${planning.removalText(quote.removal)}
    <p>${t('拆除后无法撤销。现有库存保留在本城。','Removal is permanent. Existing stock stays in this city.')}</p></section>
    <button id="confirm-demolish" class="outline full danger spaced">${t('确认拆除','Confirm demolition')}</button>`);
  $('#confirm-demolish').onclick=async()=>{
    if(await act('plan',{cityId:c.id,items,expectedCost:quote.cost,expectedRemoval:quote.removal},t('建筑已拆除','Building demolished')))closeDialog();
  };
}
function empty(icon,text,go,label){return `<div class="empty-state"><span class="empty-icon">${icon}</span>${text}${label?`<br><button class="outline spaced" data-go="${go}">${label} →</button>`:''}</div>`;}
async function renderAdmin(){try{const data=await api('/api/admin');if(tab!=='admin')return;$('#admin-panel').innerHTML=`<div class="notice">root 操作立即影响共享世界，所有资源调整与世界操作会记录在动态中。</div><div class="row-between"><h2 class="panel-title">世界控制</h2><button class="primary" data-no-i18n id="admin-saves">${t('存档管理','World saves')}</button><button class="outline" id="admin-pause">${state.paused?'恢复世界':'暂停世界'}</button></div><div class="metrics"><article class="info-card"><h3>账号</h3><div class="value">${data.users.length}</div></article><article class="info-card"><h3>城邦</h3><div class="value">${data.stats.cities}</div></article><article class="info-card"><h3>活跃合约</h3><div class="value">${data.stats.contracts}</div></article></div><div class="row-between"><button class="outline" id="admin-settings">世界参数</button><button class="outline" id="admin-shop">刷新官方商城</button><button class="outline" id="admin-password">修改 root 密码</button></div><h2 class="panel-title spaced">物资发放</h2><form id="grant-form" class="form-grid"><label>目标城池<select name="cityId">${state.cities.map(c=>`<option value="${c.id}">${escape(c.name)} / ${escape(c.ownerName)}</option>`).join('')}</select></label><label>物资<select name="resource">${Object.keys(RESOURCES).map(k=>`<option value="${k}">${RESOURCES[k][0]}</option>`).join('')}</select></label><label>发放数量<input type="number" min="1" max="1000000" name="amount" value="500" required></label><div><button class="outline spaced">确认发放</button></div></form><h2 class="panel-title spaced">账号管理</h2>${data.users.map(u=>`<div class="admin-row"><span>${escape(u.username)} <span class="tag">${u.role==='root'?'ROOT':u.banned?'已封禁':'玩家'}</span></span>${u.role!=='root'?`<button data-ban="${u.id}" data-value="${!u.banned}" class="${u.banned?'':'danger'}">${u.banned?'解封':'封禁账号'}</button>`:''}</div>`).join('')}`;
    empire.adminControls($('#admin-panel'),data);bots.render('admin');$('#admin-settings').onclick=features.settings;installClock($('#admin-panel'),adminAct,getState,t);installWorldMode();installWarAdmin({...ui,renderAdmin});$('#admin-shop').onclick=()=>adminAct({op:'refreshShop'});$('#grant-form').onsubmit=e=>{e.preventDefault();const p=Object.fromEntries(new FormData(e.target));adminAct({op:'grant',...p,amount:Number(p.amount)});};$$('[data-ban]').forEach(b=>b.onclick=()=>adminAct({op:'ban',userId:b.dataset.ban,value:b.dataset.value==='true'}));$('#admin-saves').onclick=saves.open;$('#admin-password').onclick=()=>{openDialog('<h2>修改 root 密码</h2><p>修改后所有 root 会话会失效，请重新登录。</p><form id="password-form"><label>新密码<input name="password" type="password" minlength="10" maxlength="128" autocomplete="new-password" required></label><button class="primary full">保存密码</button></form>');$('#password-form').onsubmit=async e=>{e.preventDefault();try{await api('/api/admin',{op:'password',password:new FormData(e.target).get('password')});closeDialog();resetSession();toast('密码已修改，请重新登录');}catch(error){toast(error.message,true);}};};
  }catch(e){toast(e.message,true);}}
async function adminAct(p){try{await api('/api/admin',p);session.invalidate();toast('管理操作已完成');await refresh();await renderAdmin();return true;}catch(e){toast(e.message,true);return false;}}
$('#help-button').onclick=()=>openDialog(guideHTML(state,locale.language()));

refresh();
setInterval(()=>{
  if(state||sessionKnown)refresh();
  if(!state)return;
  const stale=Date.now()-lastPoll>10000;
  $('#connection').classList.toggle('stale',stale);
  $('#connection').title=stale?'连接中断，正在重试':'已连接';
},2000);

function installWorldMode() {
  const active=state.military.enabled;
  const section=document.createElement('section');
  section.id='world-mode';
  section.className='info-card';
  section.dataset.noI18n='';
  section.innerHTML=`<div class="row-between"><h3>${active?t('合作世界','Co-op world'):t('和平世界','Peaceful world')}</h3>
    <button class="outline" id="military-mode">${active?t('恢复和平','Return to peace'):t('开启合作世界','Enable co-op')}</button></div>
    <p>${t('合作模式开放兵营、军团和商队护送。只有另行开启联盟战争，获授权军团才能争夺指定据点。','Co-op unlocks barracks, corps and caravan escorts. Only pledged corps may fight for an outpost when alliance wars are also enabled.')}</p>`;
  $('#clock-controls').after(section);
  $('#military-mode').onclick=()=>{
    const title=active?t('恢复和平世界','Return to peace'):t('开启合作世界','Enable co-op');
    openDialog(`<section data-no-i18n><h2>${title}</h2>
      <p>${active?t(`全服还有 ${state.military.worldCorpsCount} 支军团。各玩家须先结束任务并解散自己的军团。恢复和平后，军事设施将停产，不再占用人力。`,`${state.military.worldCorpsCount} corps remain worldwide. Players must end missions and disband their own corps first. Military facilities will stop using workers and supplies.`):
        t('全服将开放军团指挥和中立据点，玩家可自愿征兵或承运商队。只有主动征兵的城市会调出工人。','Unlock corps and neutral camps for this world. Players can recruit or supply caravans. Only recruiting cities will assign workers to corps.')}</p>
      <button class="primary full spaced" id="confirm-military-mode" ${active&&state.military.worldCorpsCount?'disabled':''}>${title}</button></section>`);
    $('#confirm-military-mode').onclick=async event=>{
      event.currentTarget.disabled=true;
      const changed=await act('militaryMode',{enabled:!active},t('世界规则已更新','World rules updated'));
      if(changed){closeDialog();await renderAdmin();}
      else if($('#confirm-military-mode'))$('#confirm-military-mode').disabled=false;
    };
  };
}
