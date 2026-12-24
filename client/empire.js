import { TRACK } from '/shared/rail.js';
import { storageChanges } from '/shared/storage.js';
import { storagePreview } from './planning.js';
import { installLeague } from './league.js';
import { installFlags } from './flags.js';
import {RESOURCES,BUILDINGS,TERRAINS} from '/shared/config.js';
import {VERSION,RELEASE_NOTES} from '/shared/release.js';
import {allianceOf} from '/shared/politics.js';
export function installEmpire(ui){
 const {$,escape,act,api,openDialog,closeDialog,refresh,getState,current,language,toast}=ui;
 const t=(zh,en)=>language()==='en'?en:zh;
 const name=(label)=>language()==='en'?(globalThis.SquarelandsI18n.entries[label]||label):label;
 const people=()=>getState().players;
 const league=installLeague(ui);
 const username=id=>people().find(p=>p.id===id)?.username||id;
 async function admin(p){try{await api('/api/admin',p);closeDialog();await refresh();toast(t('管理操作已保存','Admin changes saved'));}catch(e){toast(e.message,true);}}
 function alliances(){
  const s=getState(),panel=$('#alliance-panel');if(panel.contains(document.activeElement)&&document.activeElement.matches('input,select,textarea'))return;
  const a=allianceOf(s,s.user.id),manager=a&&[a.founder,...a.admins].includes(s.user.id),founder=a?.founder===s.user.id;
  panel.innerHTML=`<section data-no-i18n><form id="color-form" class="inline-form"><label>${t('势力范围颜色','Territory color')}<input type="color" name="color" value="${s.profiles[s.user.id]?.color||'#dfc37f'}"></label><button class="outline">${t('保存颜色','Save color')}</button></form>
  ${!a?`<form id="alliance-create" class="inline-form spaced"><label>${t('新联盟名称','New alliance name')}<input name="name" minlength="2" maxlength="24" required></label><button class="primary">${t('创建联盟','Create alliance')}</button></form>${s.alliances.map(a=>`<article class="shipment spaced"><h3 data-alliance-flag="${a.id}">${escape(a.name)}</h3><p>${a.members.length} ${t('位成员','members')}</p><button class="outline" data-join="${a.id}">${(a.applications||[]).includes(s.user.id)?t('取消申请','Cancel application'):t('申请加入','Apply to join')}</button>${(a.invitations||[]).includes(s.user.id)?`<button data-accept-invite="${a.id}">${t('接受邀请','Accept invitation')}</button><button data-decline-invite="${a.id}">${t('拒绝邀请','Decline invitation')}</button>`:''}</article>`).join('')}`:`<h3 class="spaced" data-own-alliance>${escape(a.name)}</h3><p class="muted">${t('内部关税','Internal tariff')}: ${a.internal.tariff}% · ${t('内部买卖优惠','Internal trade discount')}: ${a.internal.discount}%</p><p class="muted">${t('优惠在成交时锁定，减少买家付款与卖家收入；已签合约不变。联盟对外政策优先于城池政策，内部政策适用于同联盟玩家。','Discounts lock at purchase and reduce both buyer payment and seller income; existing contracts are unchanged. External alliance rules override city policy; internal policy applies within the alliance.')}</p>
  ${a.members.map(id=>`<div class="admin-row"><span data-member-flag="${id}">${escape(username(id))} ${id===a.founder?t('创建者','Founder'):a.admins.includes(id)?t('管理员','Admin'):t('成员','Member')}</span>${manager&&id!==a.founder&&id!==s.user.id&&(founder||!a.admins.includes(id))?`<button data-kick="${id}">${t('移出联盟','Remove member')}</button>`:''}${founder&&id!==s.user.id&&!people().some(p=>p.id===id&&p.bot)?`<button data-admin="${id}" data-value="${!a.admins.includes(id)}">${a.admins.includes(id)?t('取消管理员','Remove admin'):t('设为管理员','Make admin')}</button><button data-founder="${id}">${t('转让创建者','Transfer leadership')}</button>`:''}</div>`).join('')}
  ${manager?`<h3>${t('成员加入管理','Membership requests')}</h3><form id="alliance-invite" class="inline-form"><label>${t('邀请玩家','Invite player')}<select name="playerId">${people().filter(p=>!allianceOf(s,p.id)).map(p=>`<option value="${p.id}">${escape(p.username)}${p.bot?' · AI':''}</option>`).join('')}</select></label><button>${t('发送邀请','Send invitation')}</button></form>${(a.invitations||[]).map(id=>`<p>${escape(username(id))} · ${t('邀请待接受','Invitation pending')} <button data-revoke="${id}">${t('撤回','Revoke')}</button></p>`).join('')}${(a.applications||[]).map(id=>`<p>${escape(username(id))} <button data-review="${id}" data-accept="true">${t('批准加入','Approve')}</button><button data-review="${id}" data-accept="false">${t('拒绝','Reject')}</button></p>`).join('')}<form id="alliance-internal" class="form-grid spaced"><label>${t('内部关税 %','Internal tariff %')}<input name="tariff" type="number" min="0" max="${s.settings.trade.maxTariff}" value="${a.internal.tariff}" required></label><label>${t('内部交易优惠 %','Internal trade discount %')}<input name="discount" type="number" min="0" max="50" value="${a.internal.discount}" required></label><button class="outline">${t('保存内部政策','Save internal policy')}</button></form><form id="alliance-external" class="form-grid spaced"><label>${t('对外玩家','External player')}<select name="playerId">${people().filter(p=>!a.members.includes(p.id)).map(p=>`<option value="${p.id}">${escape(p.username)}${p.bot?' · AI':''}</option>`).join('')}</select></label><label>${t('关税 %','Tariff %')}<input name="tariff" type="number" min="0" max="${s.settings.trade.maxTariff}" value="0" required></label><label>${t('通行政策','Transit policy')}<select name="embargo"><option value="false">${t('允许','Allow')}</option><option value="true">${t('禁运','Embargo')}</option></select></label><label>${t('操作','Action')}<select name="remove"><option value="false">${t('保存','Save')}</option><option value="true">${t('删除覆盖','Remove override')}</option></select></label><button class="outline">${t('保存对外政策','Save external policy')}</button></form>${Object.entries(a.external).map(([id,p])=>`<p>${escape(username(id))}: ${p.embargo?t('禁运','Embargo'):t('允许','Allow')} / ${p.tariff}%</p>`).join('')}`:''}
  <button id="alliance-leave" class="outline danger spaced">${founder?t('解散联盟','Disband alliance'):t('退出联盟','Leave alliance')}</button>`}</section>`;
  installFlags(ui,panel,a,manager);
  league(panel,a);
  $('#color-form').onsubmit=e=>{e.preventDefault();act('playerColor',{color:new FormData(e.target).get('color')});};
  $('#alliance-create')?.addEventListener('submit',e=>{e.preventDefault();act('allianceCreate',{name:new FormData(e.target).get('name')});});
  for(const b of panel.querySelectorAll('[data-join]'))b.onclick=()=>act(s.alliances.find(a=>a.id===b.dataset.join)?.applications?.includes(s.user.id)?'allianceCancelApplication':'allianceApply',{allianceId:b.dataset.join});
  for(const [selector,action,key] of [['accept-invite','allianceAcceptInvite','allianceId'],['decline-invite','allianceDeclineInvite','allianceId'],['revoke','allianceRevokeInvite','playerId']])for(const b of panel.querySelectorAll(`[data-${selector}]`))b.onclick=()=>act(action,{[key]:b.getAttribute(`data-${selector}`)});
  for(const b of panel.querySelectorAll('[data-review]'))b.onclick=()=>act('allianceReview',{playerId:b.dataset.review,accept:b.dataset.accept==='true'});
  for(const b of panel.querySelectorAll('[data-kick]'))b.onclick=()=>{openDialog(`<h2>${t('移出联盟','Remove member')}</h2><p>${escape(username(b.dataset.kick))}</p><button id="confirm-kick" class="danger">${t('确认移出','Confirm removal')}</button>`);$('#confirm-kick').onclick=async()=>{if(await act('allianceKick',{playerId:b.dataset.kick}))closeDialog();};};
  $('#alliance-invite')?.addEventListener('submit',e=>{e.preventDefault();act('allianceInvite',{playerId:new FormData(e.target).get('playerId')});});
  for(const b of panel.querySelectorAll('[data-admin]'))b.onclick=()=>act('allianceAdmin',{playerId:b.dataset.admin,value:b.dataset.value==='true'});
  for(const b of panel.querySelectorAll('[data-founder]'))b.onclick=()=>act('allianceFounder',{playerId:b.dataset.founder});
  $('#alliance-internal')?.addEventListener('submit',e=>{e.preventDefault();const p=Object.fromEntries(new FormData(e.target));act('alliancePolicy',{tariff:Number(p.tariff),discount:Number(p.discount)});});
  $('#alliance-external')?.addEventListener('submit',e=>{e.preventDefault();const p=Object.fromEntries(new FormData(e.target));act('alliancePolicy',{...p,tariff:Number(p.tariff),embargo:p.embargo==='true',remove:p.remove==='true'});});
  $('#alliance-leave')?.addEventListener('click',()=>{openDialog(`<h2>${founder?t('解散联盟','Disband alliance'):t('退出联盟','Leave alliance')}</h2><p>${t('成员与政策权限会立即更新，已发车运输和已签合约不变。','Membership and policy permissions update immediately; dispatched cargo and signed contracts are unchanged.')}</p><button id="confirm-alliance-leave" class="danger outline">${t('确认','Confirm')}</button>`);$('#confirm-alliance-leave').onclick=async()=>{if(await act(founder?'allianceDisband':'allianceLeave'))closeDialog();};});
 }
 function inspector(x,y,claim){
  const s=getState(),c=current(),panel=$('#inspector'),mine=claim?.owner===s.user.id;
  if(mine){
   const node=document.createElement('section'), track=s.rails[x+','+y];
   const level=track?.level||1, next=TRACK[level+1];
   const locked=next?.tech && !s.research.known.includes(next.tech);
   const cost=next && Object.entries(next.cost).map(([k,n])=>name(RESOURCES[k][0])+' × '+n).join(' · ');
   node.dataset.noI18n='';
   node.innerHTML=`<h3 class="spaced">${t('铁路与地块','Railway & territory')}</h3>
    ${claim.readyAt?'':`<button class="outline full spaced" id="tile-rail-plan">${t('连续铺设、升级或拆除铁路','Lay, upgrade or remove a rail line')} →</button>`}
    ${track?`<p>Lv.${level} · ${t(...TRACK[level].name)} · ${t('并行列车','Train slots')} × ${level}</p>
      ${next?`<button class="outline full spaced" id="tile-rail-upgrade" ${locked?'disabled':''}>${t('升级为','Upgrade to')} ${t(...next.name)}</button>
        <p class="muted">${locked?t('请先研究交通科技 · ','Research transport first · '):''}${cost}</p>`:''}
      <button class="outline full spaced" id="tile-rail-manage">${t('铁路运营','Rail operations')} →</button>`:''}
    <button class="outline ${track?'danger ':''}full spaced" id="rail-action">${track?t('拆除铁路','Remove railway'):t('铺设铁路（独立图层）','Lay railway (separate layer)')}</button>
    ${x!==claim.x||y!==claim.y?`<button class="outline full spaced" id="tile-transfer">${t('转让给交界自有城池','Transfer to bordering owned city')}</button><button class="outline danger full spaced" id="tile-abandon">${t('放弃地块','Abandon tile')}</button>`:''}`;
   panel.append(node);
   const tile={cityId:claim.id,x,y};
   $('#tile-rail-plan')?.addEventListener('click',()=>ui.openRailPlan(claim.id,x,y,!!track && !!next));
   $('#tile-rail-upgrade')?.addEventListener('click',()=>act('railUpgrade',{...tile,level:level+1}));
   $('#tile-rail-manage')?.addEventListener('click',()=>ui.openRail(claim.id));
   $('#rail-action').onclick=()=>{
    if(!track)return act('rail',tile);
    openDialog(`<section data-no-i18n><h2>${t('拆除','Remove')} ${t(...TRACK[level].name)} (${x}, ${y})</h2>
      <p>${t('铺轨和升级材料均不返还。已发车列车将照常抵达，后续班次可能改走公路。','No materials are refunded. Trains in transit will arrive. Later departures may switch to road.')}</p>
      <button class="danger full spaced" id="confirm-remove-rail">${t('确认拆除','Confirm removal')}</button></section>`);
    $('#confirm-remove-rail').onclick=async()=>{if(await act('removeRail',{...tile,expectedLevel:level}))closeDialog();};
   };
   $('#tile-abandon')?.addEventListener('click',()=>confirmTile('abandonTile',claim,x,y));
   $('#tile-transfer')?.addEventListener('click',()=>confirmTile('transferTile',claim,x,y));
  }
  if(s.user.role==='root'){const b=document.createElement('button');b.className='primary full spaced';b.textContent=t('root 编辑地块 / 设施','Root: edit tile / facilities');b.onclick=()=>tileEditor(x,y);panel.append(b);}
 }
 function confirmTile(action,c,x,y){
   const s=getState(), transfer=action==='transferTile';
   const adj=new Set([[x-1,y],[x+1,y],[x,y-1],[x,y+1]].map(([a,b])=>s.claims[`${a},${b}`]));
   const targets=s.cities.filter(to=>to.owner===s.user.id&&to.id!==c.id&&adj.has(to.id));
   const building=c.buildings.find(b=>b.x===x&&b.y===y);
   openDialog(`<section data-no-i18n><h2>${transfer?t('转让地块','Transfer tile'):t('放弃地块','Abandon tile')}</h2>
     <p>${t('城池中心不能操作，领地必须保持相连。转让保留设施，放弃前需拆除设施。','City centers cannot be changed. Territory must remain connected. Transfers preserve facilities. Remove facilities before abandoning a tile.')}</p>
     ${transfer?`<label>${t('接收城池','Receiving city')}<select id="tile-to">${targets.map(to=>`<option value="${to.id}">${escape(to.name)}</option>`).join('')}</select></label>
       <div id="tile-storage"></div>`:''}
     <button id="tile-confirm" class="primary" ${transfer&&!targets.length?'disabled':''}>${t('确认','Confirm')}</button></section>`);
   if(transfer){
     const select=$('#tile-to'),summary=$('#tile-storage');
     const update=()=>{
       const to=targets.find(city=>city.id===select.value);
       const blocked=!to?t('没有交界的自有城池','No neighboring city available'):building?.readyAt?t('施工中的建筑不能转让','Wait for construction to finish'):to.readyAt?t('接收城池正在施工','Receiving city under construction'):to.territoryUsed>=to.territoryCapacity?t('接收城领地容量不足','Receiving city has no free territory'):'';
       $('#tile-confirm').disabled=!!blocked;
       summary.innerHTML=blocked?`<p class="storage-warning">${blocked}</p>`:'';
       if(!building||building.readyAt||!to)return;
       const amount=(building.overrides?.storage??s.settings.buildings[building.type].storage??0)*building.level;
       if(!amount)return;
       const describe=(city,delta)=>`<h3>${escape(city.name)}</h3><p>${storagePreview(storageChanges(s,city,{[building.type]:delta}),t)}</p>`;
       summary.innerHTML+=`<p>${t('只移动设施，现有库存与在途货物仍归原城。','Only the facility moves. Stock and incoming cargo remain with the original city.')}</p>${describe(c,-amount)}${describe(to,amount)}`;
     };
     select.onchange=update;
     update();
   }
   $('#tile-confirm').onclick=async()=>{if(await act(action,{cityId:c.id,x,y,to:$('#tile-to')?.value}))closeDialog();};
 }
 function shortage(error,action,p){const s=getState(),c=s.cities.find(c=>c.id===error.shortage.cityId);openDialog(`<h2>${t('资源不足','Resources needed')}</h2><p>${Object.entries(error.shortage.cost).filter(([k,v])=>v>c.stock[k]).map(([k,v])=>`${name(RESOURCES[k][0])}: ${Math.ceil(v-c.stock[k])}`).join(' · ')}</p><p>${t('调拨需要发货城的物资、工人和运费，到货后执行；官方市场按当前买入价补齐缺货并执行，需足够资金、市场库存和仓储。','Transfers require donor stock, workers and freight and execute after arrival. The official market buys missing goods at current buy prices and executes immediately, requiring funds, shop stock and storage.')}</p><button class="outline spaced" id="quick-supply">${t('从其他城池调拨','Supply from other cities')}</button><button class="primary spaced" id="quick-market">${t('从官方市场购买','Buy from official market')}</button>`);for(const [id,mode]of [['quick-supply','supply'],['quick-market','market']])$(`#${id}`).onclick=async()=>{if(await act(action,{...p,shortageMode:mode}))closeDialog();};}
 let noticeShown=false;
 function notice(force=false){if(!getState()||(!force&&noticeShown)||$('#dialog').open)return;const key=`squarelands.notes.${getState().user.id}`;if(!force&&localStorage.getItem(key)===VERSION)return;noticeShown=true;openDialog(`<div data-no-i18n><h2>Squarelands ${VERSION}</h2><ul class="help-list">${RELEASE_NOTES[language()==='en'?'en':'zh'].map(n=>`<li>${n}</li>`).join('')}</ul><button class="primary full" id="notes-ack">${t('知道了','Got it')}</button></div>`);$('#notes-ack').onclick=()=>{localStorage.setItem(key,VERSION);closeDialog();};}
 function tileEditor(x,y){const s=getState(),tile=s.world.tiles[(y-s.world.minY)*s.world.width+x-s.world.minX],owner=s.claims[`${x},${y}`],b=s.cities.flatMap(c=>c.buildings).find(b=>b.x===x&&b.y===y),def=b?{...BUILDINGS[b.type],...b.overrides}:null;
  openDialog(`<div data-no-i18n><h2>${t('编辑地块','Edit tile')} ${x}, ${y}</h2><form id="tile-editor" class="form-grid"><label>${t('所属城池','City ownership')}<select name="ownerCityId"><option value="">${t('无主','Unclaimed')}</option>${s.cities.map(c=>`<option value="${c.id}" ${c.id===owner?'selected':''}>${escape(c.name)} / ${escape(c.ownerName)}</option>`).join('')}</select></label><label>${t('地形','Terrain')}<select name="terrain">${Object.entries(TERRAINS).map(([k,v])=>`<option value="${k}" ${k===tile.terrain?'selected':''}>${name(v.name)}</option>`).join('')}</select></label><label>${t('矿藏','Deposit')}<select name="deposit"><option value="">—</option>${['iron','copper','gold','silver','rare','coal','oil'].map(k=>`<option value="${k}" ${k===tile.deposit?'selected':''}>${name(RESOURCES[k][0])}</option>`).join('')}</select></label><label>${t('建筑','Building')}<select name="buildingType"><option value="">—</option>${Object.entries(BUILDINGS).filter(([k,v])=>k===b?.type||(!v.legacy&&(!v.military||s.military.enabled))).map(([k,v])=>`<option value="${k}" ${k===b?.type?'selected':''}>${name(v.name)}</option>`).join('')}</select></label><label>${t('建筑等级','Building level')}<input name="level" type="number" min="1" max="${s.settings.rules.maxBuildingLevel}" value="${b?.level||1}"></label><label>${t('铁路','Railway')}<select name="rail"><option value="false">${t('无','None')}</option><option value="true" ${s.rails[`${x},${y}`]?'selected':''}>${t('已铺设','Present')}</option></select></label>${def?['workers','power','housing','storage','comfort','education'].map(k=>`<label>${name({workers:'岗位',power:'用电',housing:'住房',storage:'仓储',comfort:'舒适度',education:'教育'}[k])}<input data-attribute="${k}" type="number" step="any" value="${def[k]||0}"></label>`).join('')+['input','output'].map(group=>`<h3 class="wide">${name(group==='input'?'消耗':'产出')} / ${t('一级每周期','level one per cycle')}</h3>${Object.keys(s.settings.prices).map(k=>`<label>${name(RESOURCES[k][0])}<input data-flow="${group}" data-resource="${k}" type="number" min="0" max="1000000" step="any" value="${b?.overrides?.[group]?.[k]??BUILDINGS[b.type][group]?.[k]??0}"></label>`).join('')}`).join(''):''}<button class="primary wide">${t('保存地块与设施','Save tile and facilities')}</button></form></div>`);
  $('#tile-editor').onsubmit=e=>{e.preventDefault();const form=e.target,p=Object.fromEntries(new FormData(form)),overrides={};if(def&&p.buildingType===b.type){for(const f of form.querySelectorAll('[data-attribute]'))overrides[f.dataset.attribute]=Number(f.value);for(const f of form.querySelectorAll('[data-flow]')){overrides[f.dataset.flow]??={};overrides[f.dataset.flow][f.dataset.resource]=Number(f.value);}}admin({op:'tile',x,y,...p,deposit:p.deposit||null,level:Number(p.level),rail:p.rail==='true',overrides});};
 }
 function adminControls(panel,data){const node=document.createElement('section');node.className='spaced';node.innerHTML=`<h3>${t('账号与地块编辑','Accounts & tile editor')}</h3><p class="muted">${t('地图选中任意地块后可在土地档案中编辑。修改账号或密码会注销该用户所有会话。','Select any map tile to edit it in the inspector. Account or password changes revoke all sessions for that user.')}</p>${data.users.map(u=>`<div class="admin-row"><span>${escape(u.username)}</span><button class="outline" data-account="${u.id}">${t('编辑账号 / 密码','Edit account / password')}</button></div>`).join('')}`;panel.append(node);for(const b of node.querySelectorAll('[data-account]'))b.onclick=()=>{const u=data.users.find(u=>u.id===b.dataset.account);openDialog(`<h2>${t('编辑账号','Edit account')}</h2><form id="account-editor"><label>${t('用户名','Username')}<input name="username" value="${escape(u.username)}" ${u.role==='root'?'readonly':''} required></label><label>${t('新密码（留空不修改）','New password (blank keeps current)')}<input name="password" type="password" autocomplete="new-password" minlength="10" maxlength="128"></label><button class="primary">${t('保存','Save')}</button></form>`);$('#account-editor').onsubmit=e=>{e.preventDefault();const p=Object.fromEntries(new FormData(e.target));if(!p.password)delete p.password;admin({op:'account',userId:u.id,...p});};};}
 return {alliances,inspector,shortage,notice,adminControls};
}
