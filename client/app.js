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
import { BUILDINGS, RESOURCES, TERRAINS, RULES, PRICES } from '/shared/config.js';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=n=>Math.floor(n||0).toLocaleString('zh-CN');
const duration=s=>s<=0?'即将完成':s<60?`${Math.ceil(s)} 秒`:`${Math.floor(s/60)} 分 ${Math.ceil(s%60)} 秒`;
const clientBuildingCost=(type,level=1)=>Object.fromEntries(Object.entries(BUILDINGS[type].cost).map(([k,v])=>[k,Math.ceil(v*state.settings.economy.buildingCostMultiplier**(level-1))]));
const costText=cost=>Object.entries(cost).map(([k,v])=>`${RESOURCES[k][0]} ${Number(v.toFixed(2)).toLocaleString()}`).join(' · ');

let state=null, cityId=null, selected=null, tab='world', section='overview', mode=null;
let register=false, lastPoll=0, serverOffset=0, sessionKnown=true;
const drafts=new Map(), session=new SessionRequests();
const now=()=>Date.now()+serverOffset;
const ownCities=()=>state?.cities.filter(c=>c.owner===state.user.id)||[];
const current=()=>ownCities().find(c=>c.id===cityId)||ownCities()[0];
const cityBy=id=>state.cities.find(c=>c.id===id);
const getState=()=>state;
const language=()=>locale.language();
const t=(zh,en)=>language()==='en'?en:zh;
const dialog=$('#dialog');
const closeDialog=()=>dialog.close();
const ui={$,escape,number,act,api,openDialog,closeDialog,refresh,getState,current,language,toast,showTab,now,duration};
const empire=installEmpire(ui);
const features=installFeatures(ui);
const market=installMarket({...ui,cityBy,empty,startFound});
const tile=installTile({...ui,empire,costText,productionText,clientBuildingCost,upgradeDialog,demolishDialog,onFounded});
const map=installMap({getState,current,getSelected:()=>selected,onSelect,now,
  isActive:()=>!!state && tab==='world' && !dialog.open});
setupIcons();
const locale=globalThis.SquarelandsI18n.install({
  protectedText:()=>[...(state?.players||[]).filter(p=>p.username!=='root').map(p=>p.username),
    ...(state?.cities||[]).map(c=>c.name),...(state?.messages||[]).map(m=>m.text)],
  onChange:()=>{closeMenus();render();if(tab==='admin')renderAdmin();}
});
$('.version').textContent='Squarelands  v'+VERSION;
function toast(message,error=false){
  const el=document.createElement('div');
  el.className='toast'+(error?' error-toast':'');
  el.textContent=message;
  $('#toasts').append(el);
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
async function api(url,data){const response=await fetch(url,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});const result=await response.json();if(!response.ok){const error=new Error(result.error||'请求失败');error.status=response.status;error.shortage=result.shortage;throw error;}return result;}
async function act(action,p={},message='操作已完成'){try{const result=await api('/api/action',{action,...p});session.invalidate();if(result.result?.pending)toast('正在自动调配物资，到货后执行');else if(message)toast(message);const formFor={policy:p.playerId?'player-policy':'policy-form',threshold:'threshold-form',constructionReserve:'builders-form',transportReserve:'freight-reserve-form',supplyThreshold:'supply-threshold-form',transferRule:'periodic-transfer-form',sellCity:'sale-form'}[action];if(formFor)drafts.delete(`${p.cityId}:${formFor}`);await refresh();return true;}catch(error){if(error.shortage&&!p.shortageMode)empire.shortage(error,action,p);else toast(error.message,true);return false;}}
function resetSession(){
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
  if(state && state.world.seed!==data.world.seed){selected=mode=null;map.reset();closeDialog();}
  if(!data.world.tiles&&state)data.world.tiles=state.world.tiles;
  state=data;
  sessionKnown=true;
  serverOffset=data.serverTime-Date.now();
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
  openDialog(`<h2>世界地图</h2><p>${state.world.width} × ${state.world.height} · ${t('世界种子','Seed')} ${state.world.seed}</p>
  <div class="detail-row">世界人口<b>${number(state.cities.reduce((s,c)=>s+c.population,0))}</b></div>
  <div class="detail-row">活跃城邦<b>${state.cities.length}</b></div>
  <div class="detail-row">贸易挂单<b>${state.offers.length}</b></div>
  <p>${t('使用 WASD 或拖动平移，按 + / − 或滚轮缩放。点击地块查看详情。','Pan with WASD or drag. Zoom with + / − or the wheel. Select a tile for details.')}</p>`);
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
    features,drafts,language,locate,chooseBuild,showTab,section,changeSection});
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
    if(e.target.closest('[data-inventory-manage]')){section='automation';showTab('cities');}
  };
}
function renderHud(c){
  $('#username').textContent=$('#player').textContent=state.user.username;
  $('#admin-nav').hidden=state.user.role!=='root';
  $('#paused').hidden=!state.paused;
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
  const c=current(),world=tab==='world';
  renderHud(c);
  $('.workspace').hidden=world;
  $('#world-panel').inert=!world;
  $$('.tab-panel').forEach(p=>p.hidden=p.id!==tab+'-panel');
  if(!world){
    const titles={cities:'城市管理',inventory:'城市仓储',market:'全球贸易',logistics:'运输网络',alliance:'国家与联盟',messages:'广播与私信',admin:'世界管理'};
    $('#page-title').innerHTML=sprite(tab)+titles[tab];
    paintBuildings($('#page-title'));
    const panel=$('#'+tab+'-panel');
    const editing=panel.contains(document.activeElement)&&document.activeElement.matches('input,select,textarea');
    if(!editing){
      if(tab==='cities')renderCities();
      if(tab==='market')market.render();
      if(tab==='inventory')renderInventory();
      if(tab==='logistics')renderLogistics();
      if(tab==='alliance')empire.alliances();
      if(tab==='messages')features.messages();
    }
  }
  $('#tile-panel').hidden=!world||!selected;
  if(world&&selected){
    tile.render(selected.x,selected.y);
    paintBuildings($('#inspector'));
  }
  renderObjective(c);
  if(world)map.draw();
}
function renderObjective(c){
  const box=$('#objective');
  box.hidden=tab!=='world'||!!selected||!!mode||!!c?.buildings.length;
  $('#found-banner').hidden=!mode||tab!=='world';
  $('#found-banner span').textContent=mode==='build'?t('选择城内的空地','Pick an empty city tile'):t('选择无主的平原、丘陵或高原','Choose unclaimed plains, hills or highlands');
  if(box.hidden)return;
  const heading=!c?t('建立第一座城','Found your first city'):c.readyAt?t('城池奠基中','Building your city'):t('建造第一处设施','Build your first facility');
  const hint=!c?t('找一块临水的平原，首座城池免费。','Try a riverside plain. Your first city is free.'):c.readyAt?duration((c.readyAt-now())/1000):t('选中领地内的空地，先建一片粮田。','Select an open tile in your city to start a farm.');
  box.innerHTML=`<h3>${heading}</h3><p>${hint}</p>${c?.readyAt?'':`<button class="primary full">${c?t('选择地块建造','Choose a tile'):t('开始选址','Choose a site')}</button>`}`;
  box.onclick=e=>{if(e.target.closest('button'))c?chooseBuild():startFound();};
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
function onSelect(x,y){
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
async function onFounded(id){
  mode=selected=null;
  cityId=id;
  closeDialog();
  toast('城池已开始建设');
  session.invalidate();
  await refresh();
  map.centerCity();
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
  else if(tab!=='world')showTab('world');
  else{mode=selected=null;render();}
});
function productionText(d,level=1){const v=buildingStats(d,level),parts=[];if(Object.keys(v.output).length)parts.push(`产出 ${costText(v.output)} / 周期`);if(v.housing)parts.push(`居住空间 +${v.housing}`);if(v.storage)parts.push(`每种物资仓储 +${v.storage}`);if(v.education)parts.push(`教育 +${v.education}`);if(v.comfort)parts.push(`舒适度 ${v.comfort>0?'+':''}${v.comfort}`);parts.push(`岗位 ${v.workers} 人`);if(Object.keys(v.input).length)parts.push(`消耗 ${costText(v.input)} / 周期`);return parts.join('<br>');}
function upgradeDialog(c,b){const max=b?b.level>=RULES.maxBuildingLevel:c.level>=RULES.maxCityLevel;if(max){toast('已达到最高等级');return;}openDialog(`<h2>升级${b?BUILDINGS[b.type].name:'城池'}</h2><p>Lv.${b?.level||c.level} → Lv.${(b?.level||c.level)+1}</p><div class="form-note">${costText(b?clientBuildingCost(b.type,b.level+1):Object.fromEntries(Object.entries(state.settings.rules.cityUpgradeCost).map(([k,v])=>[k,v*c.level])))}<br>${b?'施工期间建筑暂停运转，升级后产能、岗位和消耗按等级增加。':'升级需要足够可用的建筑工人。升级只增加可用领地数量；在地图点击相邻无主地块手动解锁。'}</div><button class="primary full" id="confirm-upgrade">确认升级</button>`);$('#confirm-upgrade').onclick=async()=>{if(await act('upgrade',{cityId:c.id,buildingId:b?.id},'升级工程已启动'))closeDialog();};}
function demolishDialog(c,b){openDialog(`<h2>拆除${BUILDINGS[b.type].name}</h2><p>将立即拆除并返还当前等级建造成本的 30%，超出仓储的材料会损耗。</p><button id="confirm-demolish" class="outline full danger spaced">确认拆除</button>`);$('#confirm-demolish').onclick=async()=>{if(await act('demolish',{cityId:c.id,buildingId:b.id},'建筑已拆除'))closeDialog();};}
function empty(icon,text,go,label){return `<div class="empty-state"><span class="empty-icon">${icon}</span>${text}${label?`<br><button class="outline spaced" data-go="${go}">${label} →</button>`:''}</div>`;}
const resourceOptions=(money=false)=>[...(money?['money']:[]),...Object.keys(PRICES)].map(k=>`<option value="${k}">${RESOURCES[k][0]}</option>`).join('');
function renderLogistics(){const c=current(),panel=$('#logistics-panel');panel.innerHTML=`<div class="row-between"><h2 class="panel-title">物资流转</h2><button class="outline" id="transfer">＋ 城市间调拨</button></div><div class="notice">运输按地形寻找成本较低的可通行路线，水域使用海运。铁路、航空可用时优先；每人载货量普通 50、铁路 250、航空 500。工人抵达后归还。路线、关税和禁运在发车时结算。</div>${state.shipments.length?[...state.shipments].reverse().map(sh=>{const progress=sh.status==='arrived'?100:Math.max(0,Math.min(100,(now()-sh.departAt)/(sh.arriveAt-sh.departAt)*100));return `<article class="shipment"><h3>${escape(cityBy(sh.from)?.name)} <span style="color:var(--accent)">→</span> ${escape(cityBy(sh.to)?.name)} <span class="tag">${sh.status==='arrived'?'已抵达':duration((sh.arriveAt-now())/1000)}</span></h3><p>${RESOURCES[sh.resource][0]} × ${sh.amount} · ${{road:'普通运输',rail:'铁路',air:'航空'}[sh.mode||'road']} · 运输费用 ${sh.fee} · 工人 ${sh.workers} · 路线 ${sh.path.length} 格${sh.received!==undefined?' · 实收 '+number(sh.received):''}</p>${sh.fallbackReasons?`<p class="muted" data-no-i18n>${escape(locale.language()==='en'?'Normal transport fallback at dispatch:':'发车时回退普通运输：')}${['rail','air'].map(mode=>`${locale.language()==='en'?(mode==='rail'?'Rail':'Air'):(mode==='rail'?'铁路':'航空')} — ${(sh.fallbackReasons[mode]||[]).map(r=>escape(r[locale.language()==='en'?'en':'zh'])).join('；')}`).join(' · ')}</p>`:''}<div class="progress"><span style="width:${progress}%"></span></div></article>`;}).join(''):empty('⌁','暂时没有运输任务。购买现货或向另一座城市调拨物资后，车队将在此显示。')}`;$('#transfer').onclick=transferDialog;}
function transferDialog(){const c=current(),others=ownCities().filter(v=>v.id!==c?.id);if(!c||!others.length){toast('需要至少两座城市才能调拨物资',true);return;}openDialog(`<h2>城市间物资调拨</h2><p>从 ${escape(c.name)} 发车，按地形和距离计费。</p><form id="transfer-form"><label>目的城市<select name="to">${others.map(c=>`<option value="${c.id}">${escape(c.name)}</option>`).join('')}</select></label><label>调拨物资<select name="resource">${resourceOptions(true)}</select></label><label>数量<input name="amount" type="number" min="1" max="${state.settings.trade.maxAmount}" value="30" required></label><div class="form-note">运费 = 路线地形成本 × 0.25 + 数量 × 0.03（向上取整），另加第三方关税。时间 = 8 + 路线成本 × 1.2 秒。</div><button class="primary full">安排发车</button></form>`);$('#transfer-form').onsubmit=async e=>{e.preventDefault();const p=Object.fromEntries(new FormData(e.target));if(await act('transfer',{cityId:c.id,...p,amount:Number(p.amount)},'运输队已出发'))closeDialog();};}
async function renderAdmin(){try{const data=await api('/api/admin');if(tab!=='admin')return;$('#admin-panel').innerHTML=`<div class="notice">root 操作立即影响共享世界，所有资源调整与世界操作会记录在动态中。</div><div class="row-between"><h2 class="panel-title">世界控制</h2><button class="outline" id="admin-pause">${state.paused?'恢复世界':'暂停世界'}</button></div><div class="metrics"><article class="info-card"><h3>账号</h3><div class="value">${data.users.length}</div></article><article class="info-card"><h3>城邦</h3><div class="value">${data.stats.cities}</div></article><article class="info-card"><h3>活跃合约</h3><div class="value">${data.stats.contracts}</div></article></div><div class="row-between"><button class="outline" id="admin-settings">世界参数</button><button class="outline" id="admin-shop">刷新官方商城</button><button class="outline" id="admin-password">修改 root 密码</button><button class="outline danger" id="admin-reset">重置世界</button></div><h2 class="panel-title spaced">物资发放</h2><form id="grant-form" class="form-grid"><label>目标城池<select name="cityId">${state.cities.map(c=>`<option value="${c.id}">${escape(c.name)} / ${escape(c.ownerName)}</option>`).join('')}</select></label><label>物资<select name="resource">${Object.keys(RESOURCES).map(k=>`<option value="${k}">${RESOURCES[k][0]}</option>`).join('')}</select></label><label>发放数量<input type="number" min="1" max="1000000" name="amount" value="500" required></label><div><button class="outline spaced">确认发放</button></div></form><h2 class="panel-title spaced">账号管理</h2>${data.users.map(u=>`<div class="admin-row"><span>${escape(u.username)} <span class="tag">${u.role==='root'?'ROOT':u.banned?'已封禁':'玩家'}</span></span>${u.role!=='root'?`<button data-ban="${u.id}" data-value="${!u.banned}" class="${u.banned?'':'danger'}">${u.banned?'解封':'封禁账号'}</button>`:''}</div>`).join('')}`;
    empire.adminControls($('#admin-panel'),data);$('#admin-settings').onclick=features.settings;$('#admin-pause').onclick=()=>adminAct({op:'pause',value:!state.paused});$('#admin-shop').onclick=()=>adminAct({op:'refreshShop'});$('#grant-form').onsubmit=e=>{e.preventDefault();const p=Object.fromEntries(new FormData(e.target));adminAct({op:'grant',...p,amount:Number(p.amount)});};$$('[data-ban]').forEach(b=>b.onclick=()=>adminAct({op:'ban',userId:b.dataset.ban,value:b.dataset.value==='true'}));$('#admin-reset').onclick=()=>{openDialog('<h2>重新生成世界</h2><p>所有城池、资源、订单、合约和运输会清空，账号保留。此操作无法撤销。</p><form id="reset-form"><label>输入“重置世界”确认<input name="confirm" required autocomplete="off"></label><button class="outline danger full spaced">重置世界</button></form>');$('#reset-form').onsubmit=async e=>{e.preventDefault();if(await adminAct({op:'reset',confirm:new FormData(e.target).get('confirm')})){closeDialog();selected=null;map.reset();}};};$('#admin-password').onclick=()=>{openDialog('<h2>修改 root 密码</h2><p>修改后所有 root 会话会失效，请重新登录。</p><form id="password-form"><label>新密码<input name="password" type="password" minlength="10" maxlength="128" autocomplete="new-password" required></label><button class="primary full">保存密码</button></form>');$('#password-form').onsubmit=async e=>{e.preventDefault();try{await api('/api/admin',{op:'password',password:new FormData(e.target).get('password')});closeDialog();resetSession();toast('密码已修改，请重新登录');}catch(error){toast(error.message,true);}};};
  }catch(e){toast(e.message,true);}}
async function adminAct(p){try{await api('/api/admin',p);toast('管理操作已完成');await refresh();await renderAdmin();return true;}catch(e){toast(e.message,true);return false;}}
$('#help-button').onclick=()=>openDialog(guideHTML(state,locale.language()));

refresh();
setInterval(()=>{
  if(state||sessionKnown)refresh();
  if(!state)return;
  const stale=Date.now()-lastPoll>10000;
  $('#connection').classList.toggle('stale',stale);
  $('#connection').title=stale?'连接中断，正在重试':'已连接';
},2000);
