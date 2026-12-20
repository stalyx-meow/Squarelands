import {planEffects} from './industry.js';
import { RESOURCES, BUILDINGS } from '/shared/config.js';
import { storageResources } from '/shared/storage.js';
import { MAX_PLAN, planKey, railPath, previewPlan, placeLayout, cityLayout, isRemoval } from '/shared/planning.js';
import { drawBuilding } from './atlas.js';

const fmt=n=>Number(n.toFixed(2)).toLocaleString();
const translated=(key,t)=>t(key,globalThis.SquarelandsI18n.entries[key]||key);
export function storageLabel(type,t) {
  if(type==='warehouse')return t('普通物资每种','Each ordinary good');
  const names=storageResources(type).map(k=>translated(RESOURCES[k][0],t));
  return names.join(t('、',', '))+(names.length>1?t('共用',' combined'):'');
}
export function storagePreview(rows,t) {
  const list=values=>Object.entries(values).map(([k,n])=>`${k==='cold'?t('冷藏物资','Cold goods'):translated(RESOURCES[k][0],t)} ${fmt(n)}`).join(' · ');
  return rows.map(row=>{
    const {type,keys,before,after,delta,reserved,excess,loss}=row;
    const lines=[`<b>${translated(BUILDINGS[type].name,t)}</b> · ${storageLabel(type,t)} ${fmt(before)} → ${fmt(after)} (${delta>0?'+':''}${fmt(delta)})`];
    if(type==='warehouse')lines.push(keys.map(k=>translated(RESOURCES[k][0],t)).join(t('、',', ')));
    lines.push(t('在途预留 ','Inbound ')+(list(reserved)||'0'));
    if(Object.keys(excess).length)lines.push(t('保留超容库存 ','Excess stock retained ')+list(excess));
    if(Object.keys(loss).length)lines.push(`<strong class="storage-warning">${t('按当前库存估算到货损耗 ','Estimated delivery loss at current stock ')}${list(loss)}</strong>`);
    return `<span data-no-i18n>${lines.join('<br>')}</span>`;
  }).join('<br>');
}
const icon='<svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" fill="none" stroke-width="2" stroke-linejoin="round"><path d="M4 20h16M5 16h4L21 4l-3-3L5 14zM15 4l3 3M3 2h8L3 10zM21 11v6h-6z"/></svg>';
export function installPlanning({$,getState,current,language,escape,toast,act,map,pickBuilding,clearSelection,openDialog,closeDialog}) {
  const t=(zh,en)=>language()==='en'?en:zh;
  const text=label=>escape(globalThis.SquarelandsI18n.translate(label,language()));
  const resources=values=>Object.entries(values).map(([k,n])=>`${text(RESOURCES[k][0])} <b>${fmt(n)}</b>`).join(' · ');
  const canvas=$('#map');
  $('#map-tools').insertAdjacentHTML('afterbegin',`<button id="open-planning" hidden aria-controls="planning-panel" aria-expanded="false">${icon}</button>`);
  $('#world-panel').insertAdjacentHTML('beforeend','<aside id="planning-panel" class="paper" hidden data-no-i18n></aside>');
  const trigger=$('#open-planning'), panel=$('#planning-panel');
  let owner,tool='build',type='farm',gesture,draft=[],undo=[],redo=[],quote,invalid=new Set(),busy=false,lang;
  let removeRails=false, removeBuildings=true;
  const active=()=>!panel.hidden;
  const storageKey=()=>`squarelands.layouts.1.${getState().user.id}`;
  function readLayouts() {
    try {
      const layouts=JSON.parse(localStorage.getItem(storageKey())||'[]');
      return Array.isArray(layouts)?layouts.filter(l=>typeof l?.name==='string' && Array.isArray(l.pieces) && l.pieces.length<=MAX_PLAN && l.pieces.every(p=>
        Number.isSafeInteger(p?.x) && Number.isSafeInteger(p?.y) && (p.kind==='rail'||(p.kind==='build' && typeof p.type==='string' && Object.hasOwn(getState().settings.buildings,p.type))))):[];
    } catch {return [];}
  }
  function writeLayouts(layouts) {
    try { localStorage.setItem(storageKey(),JSON.stringify(layouts)); return true; }
    catch {toast(t('无法写入本机蓝图','Unable to save blueprints on this device'),true);return false;}
  }
  function close() {
    if(!active())return;
    panel.hidden=true; trigger.setAttribute('aria-expanded','false');
    owner=gesture=null; draft=[]; undo=[]; redo=[];
    canvas.classList.remove('planning');
    map.drawPlanning(null);
  }
  function render(world,other) {
    const c=current();
    trigger.hidden=!world || !c || !!c.readyAt || other;
    trigger.title=t('城市规划 · 施工、拆除、铁路与蓝图','City planning · Build, remove, rail and blueprints');
    trigger.setAttribute('aria-label',trigger.title);
    if(!active())return;
    if(trigger.hidden || owner!==c.id) return close();
    if(lang!==language()) buildPanel();
    update();
  }
  trigger.onclick=()=>{
    if(active()) return close();
    if(!current() || busy)return;
    clearSelection(); owner=current().id; panel.hidden=false;
    canvas.classList.add('planning'); trigger.setAttribute('aria-expanded','true');
    tool='build'; removeRails=false;removeBuildings=true;buildPanel(); update(); map.centerCity();
  };
  function buildPanel() {
    lang=language();
    const buildings=getState().settings.buildings;
    const layouts=readLayouts();
    panel.innerHTML=`<header><h2>${t('城市规划','City planning')}</h2><strong>${escape(current().name)}</strong><button class="close" data-cmd="close" aria-label="${t('关闭','Close')}">×</button></header>
      <div class="plan-tools">${[['build','建造','Build'],['upgrade','升级','Upgrade'],['rail','铺轨','Rail'],['demolish','拆除','Remove'],['layout','蓝图','Plans'],['pan','移动','Pan']].map(([k,zh,en])=>`<button data-tool="${k}" aria-pressed="${tool===k}">${t(zh,en)}</button>`).join('')}</div>
      <div class="plan-body">
        ${tool==='demolish'?`<div class="plan-removal-options"><label><input type="checkbox" id="plan-remove-buildings" ${removeBuildings?'checked':''}>${t('拆建筑','Buildings')}</label><label><input type="checkbox" id="plan-remove-rails" ${removeRails?'checked':''}>${t('拆铁路','Tracks')}</label></div>`:''}
        ${tool==='build'?`<button type="button" id="plan-building" class="plan-pick" aria-haspopup="dialog" aria-controls="dialog">
          <canvas width="56" height="56" aria-hidden="true"></canvas>
          <span class="plan-selection"></span><span class="plan-change">${t('更换','Change')}</span>
        </button>`:''}
        ${tool==='layout'?`<div class="plan-library"><p>${t('将建筑和铁路按相对城中心的位置存到本机。套用后仅补建缺少的设施，均从 1 级开始。','Store this city’s layout on this device. Apply missing buildings at level 1 and rails around the target center.')}</p>
          <form id="plan-save"><input maxlength="24" required placeholder="${t('蓝图名称','Blueprint name')}" aria-label="${t('蓝图名称','Blueprint name')}" value="${escape(current().name)}"><button class="outline">${t('保存本城','Save layout')}</button></form>
          ${layouts.length?`<div class="plan-layouts"><select id="plan-layout" aria-label="${t('本机蓝图','Local blueprints')}">${layouts.map((l,i)=>`<option value="${i}">${escape(l.name)} × ${l.pieces.length}</option>`).join('')}</select><button class="outline" data-cmd="load">${t('套用','Apply')}</button><button class="outline danger" data-cmd="delete">${t('删除','Delete')}</button></div>`:''}</div>`:''}
        <p class="plan-help">${({demolish:t('点选或框选本城设施。施工中无法拆除。铁路不返还材料。','Tap or drag over built facilities. Tracks have no salvage.'),build:t('点选或拖框选地。再次点选可移除。','Tap or drag a rectangle. Tap again to remove.'),upgrade:t('点选或框选建筑，每栋升一级。施工时停产。','Tap or box-select to add one level. Production pauses during work.'),rail:t('从起点拖到终点，或逐格点选。已铺段免费跳过。','Drag a route or tap tiles. Existing tracks are skipped.'),layout:t('点击地块可移除该格的规划。','Tap a tile to remove its planned work.'),pan:t('拖动或双指缩放地图，再切回施工工具。','Pan or pinch to zoom, then return to a planning tool.')})[tool]}</p>
        <div id="plan-estimate"></div>
      </div>
      <footer>${[['undo','撤销','Undo'],['redo','重做','Redo'],['clear','清空','Clear']].map(([k,zh,en])=>`<button data-cmd="${k}">${t(zh,en)}</button>`).join('')}<button id="plan-confirm" class="primary" data-cmd="confirm"></button></footer>`;
    if(tool==='build'){
      const button=$('#plan-building');
      const paint=()=>{
        const d=buildings[type];
        button.dataset.building=type;
        button.querySelector('.plan-selection').innerHTML=`<strong>${text(d.name)}</strong><small>${text(d.category)} · ${fmt(d.time)} s</small>`;
        const ctx=button.querySelector('canvas').getContext('2d');
        ctx.clearRect(0,0,56,56);
        drawBuilding(ctx,type,28,28,56);
      };
      paint();
      button.onclick=()=>{
        if(busy||gesture)return;
        pickBuilding(current(),type,quote,next=>{
          if(!active() || !button.isConnected || owner!==current()?.id)return;
          type=next;
          paint();
          button.focus({preventScroll:true});
        });
      };
    }
    if(tool==='demolish'){
      const buildings=$('#plan-remove-buildings'),rails=$('#plan-remove-rails');
      buildings.onchange=rails.onchange=e=>{
        if(!buildings.checked&&!rails.checked){
          if(e.target===buildings)rails.checked=true;else buildings.checked=true;
        }
        removeRails=rails.checked;removeBuildings=buildings.checked;
        // Re-evaluate the same selected cells so changing the checkboxes never
        // silently leaves disabled layers in a destructive submission.
        const cells=new Map(draft.map(item=>[`${item.x},${item.y}`,item]));
        const next=[];
        for(const {x,y} of cells.values())next.push(...removable(x,y));
        if(next.length>MAX_PLAN){
          removeBuildings=buildings.checked=draft.some(i=>i.kind==='demolish');
          removeRails=rails.checked=draft.some(i=>i.kind==='removeRail');
          return tooMany();
        }
        if(JSON.stringify(next)!==JSON.stringify(draft))replace(next);
      };
    }
    if($('#plan-save'))$('#plan-save').onsubmit=e=>{
      e.preventDefault();
      const name=e.target.querySelector('input').value.trim(), pieces=cityLayout(current(),getState()), list=readLayouts();
      if(!name || !pieces.length)return toast(t('请输入名称并先在本城建设设施','Name the blueprint and build facilities in this city first'),true);
      if(pieces.length>MAX_PLAN)return tooMany();
      if(list.some(l=>l.name===name))return toast(t('请使用其他蓝图名称','Choose a different blueprint name'),true);
      if(writeLayouts([{name,pieces},...list])){buildPanel();update();toast(t('蓝图已保存到本机','Blueprint saved on this device'));}
    };
  }
  function tooMany(){toast(t(`每次最多规划 ${MAX_PLAN} 项`,`Plan up to ${MAX_PLAN} jobs at once`),true);}
  function removalText(r){
    const parts=[t(`拆除 ${r.buildings} 栋建筑 · ${r.rails} 格铁路`,`Remove ${r.buildings} buildings · ${r.rails} rail tiles`)];
    if(r.buildings){
      parts.push(t(`实际返还（${fmt(r.rate*100)}%） `,`Salvage (${fmt(r.rate*100)}%) `)+(resources(r.refund)||'—'));
      if(Object.keys(r.overflow).length)parts.push(t('超仓损耗 ','Overflow lost ')+resources(r.overflow));
      parts.push(t(`减少 ${r.effects.workers} 个岗位 · 释放 ${r.freed} 人`,`Jobs removed ${r.effects.workers} · Crew freed ${r.freed}`));
      if(r.storage.length)parts.push(storagePreview(r.storage,t));
      for(const [key,label] of [['housing',t('住房','Housing')],['comfort',t('舒适度','Comfort')],['education',t('教育','Education')]]){
        const n=-r.effects[key];if(n)parts.push(`${label} ${n>0?'+':''}${fmt(n)}`);
      }
      if(r.links?.length||r.pollution)parts.push(planEffects(r,t,true));
      if(Object.keys(r.output).length)parts.push(t('每周期减产 ','Output lost per cycle ')+resources(r.output));
      if(Object.keys(r.input).length)parts.push(t('每周期节省 ','Inputs saved per cycle ')+resources(r.input));
      if(Object.keys(r.input).length||Object.keys(r.output).length)parts.push(t('按满负荷估算，已计地形、专业、邻接与科技。','Full capacity with terrain, specialization, adjacency and technology.'));
    }
    if(r.rails)parts.push(t('拆轨可能中断线路，铁路不返还材料。','Removing tracks may cut routes. No track salvage.'));
    return `<div class="plan-removal">${parts.map(v=>`<p>${v}</p>`).join('')}</div>`;
  }
  async function submit(payload){
    if(busy)return;
    busy=true;update();
    try {
      const removal=!!payload.expectedRemoval;
      if(await act('plan',payload,removal?t('已拆除所选设施','Facilities removed'):t('施工计划已执行','Plan accepted')))close();
    }finally{busy=false;update();}
  }
  function reviewRemoval(payload){
    const lines=payload.items.map(({kind,x,y,type,level})=>`<li>${x}, ${y} · ${kind==='removeRail'?t('铁路','Rail')+' Lv.'+payload.expectedRemoval.trackLevels[x+','+y]:text(getState().settings.buildings[type].name)+' Lv.'+level}</li>`).join('');
    openDialog(`<section data-no-i18n class="plan-review"><h2>${t('确认批量拆除','Confirm removal')} · ${escape(current().name)}</h2>
      ${removalText(payload.expectedRemoval)}<details><summary>${t('查看拆除清单','Inspect selected facilities')} (${payload.items.length})</summary><ul>${lines}</ul></details>
      <p class="danger">${t('立即拆除，确认后无法撤销。','This takes effect immediately and cannot be undone.')}</p>
      <div><button id="plan-remove-cancel" class="outline">${t('返回规划','Back')}</button><button id="plan-remove-confirm" class="primary">${t('确认拆除','Remove now')}</button></div></section>`);
    $('#plan-remove-cancel').onclick=closeDialog;
    $('#plan-remove-confirm').onclick=()=>{
      closeDialog();
      if(active()&&owner===payload.cityId)return submit(payload);
    };
    $('#plan-remove-cancel').focus();
  }
  function update() {
    if(!active())return;
    const state=getState(), c=current();
    const items=gesture?.preview||draft;
    quote=previewPlan(state,c,items);
    invalid=new Set(quote.issues.map(i=>planKey(i.item)));
    const {issues,cost,input,output,effects,workers,seconds,rails,shortfall}=quote;
    const labels={workers:t('岗位','Jobs'),housing:t('住房','Housing'),comfort:t('舒适度','Comfort'),education:t('教育','Education'),storage:t('仓储','Capacity')};
    const effectsText=Object.entries(effects).filter(([k,n])=>k!=='storage'&&n).map(([k,n])=>`${labels[k]} ${n>0?'+':''}${fmt(n)}`).join(' · ');
    const warnings=[];
    if(state.paused)warnings.push(t('世界已暂停','World paused'));
    if(issues.length){const {item,error}=issues[0];warnings.push(`${item.x}, ${item.y} · ${t(...error)}${issues.length>1?` (+${issues.length-1})`:''}`);}
    if(workers>c.constructionAvailable)warnings.push(t('建筑工人不足','Not enough builders'));
    if(Object.keys(shortfall).length)warnings.push(t('还缺 ','Missing ')+resources(shortfall));
    const details=[];
    if(rails)details.push(t(`新增铁路 ${rails} 格`,`${rails} new rail tiles`));
    if(workers || seconds)details.push(`${t('施工人数','Builders')} ${workers} / ${c.constructionAvailable} · ${t('工期','Time')} ${fmt(seconds)} s`);
    if(Object.keys(output).length)details.push(t('每周期增产 ','Output gain / cycle ')+resources(output));
    if(Object.keys(input).length)details.push(t('每周期增耗 ','Extra input / cycle ')+resources(input));
    if(effectsText)details.push(effectsText);
    if(quote.links?.length||quote.pollution)details.push(planEffects(quote,t));
    if(quote.storage?.length)details.push(storagePreview(quote.storage,t));
    if(Object.keys(input).length || Object.keys(output).length)details.push(t('按满负荷估算，已计地形、专业、邻接与科技。','Full capacity with terrain, specialization, adjacency and technology.'));
    const summary=quote.removal?removalText(quote.removal):`<div class="plan-total">${t('合计','Total')} · ${resources(cost)||'—'}</div>${details.map(v=>`<p>${v}</p>`).join('')}`;
    const html=items.length?`${summary}${warnings.length?`<div class="plan-warning">${warnings.join('<br>')}${issues.length?` <button data-cmd="prune">${t('移除冲突项','Remove conflicts')}</button>`:''}</div>`:''}`:'';
    if($('#plan-estimate').innerHTML!==html)$('#plan-estimate').innerHTML=html;
    for (const [cmd,disabled] of [['undo',!undo.length],['redo',!redo.length],['clear',!draft.length],['confirm',!items.length||warnings.length]]) panel.querySelector(`[data-cmd="${cmd}"]`).disabled=!!(disabled||busy||gesture);
    $('#plan-confirm').classList.toggle('removing',!!quote.removal || tool==='demolish');
    $('#plan-confirm').textContent=busy?t('提交中','Sending'):quote.removal || tool==='demolish'?t(`复核拆除 (${items.length})`,`Review (${items.length})`):t(`确认施工 (${items.length})`,`Confirm (${items.length})`);
    map.drawPlanning(draw);
  }
  function replace(next) {
    if(next.length>MAX_PLAN)return tooMany();
    undo.push(draft); if(undo.length>50)undo.shift(); redo=[]; draft=next; update();
  }
  panel.onclick=async e=>{
    const btn=e.target.closest('button'); if(!btn || busy)return;
    if(btn.dataset.tool){
      const next=btn.dataset.tool;
      if(draft.length && next!=='pan' && (next==='demolish')!==isRemoval(draft[0]))return toast(t('拆除和施工需分开，请先提交或清空当前规划','Finish or clear this plan before switching between construction and removal'),true);
      gesture=null;tool=next;buildPanel();update();return;
    }
    switch(btn.dataset.cmd){
      case 'close':close(); break;
      case 'undo':redo.push(draft);draft=undo.pop();syncTools();update();break;
      case 'redo':undo.push(draft);draft=redo.pop();syncTools();update();break;
      case 'clear':replace([]);break;
      case 'prune':replace(draft.filter(i=>!invalid.has(planKey(i))));break;
      case 'delete':{
        const list=readLayouts(), i=Number($('#plan-layout').value);
        if(!list[i] || !window.confirm(t('删除本机蓝图？','Delete this local blueprint?')))return;
        list.splice(i,1);if(writeLayouts(list)){buildPanel();update();} break;
      }
      case 'load':{
        const layout=readLayouts()[Number($('#plan-layout').value)]; if(!layout)return;
        const next=placeLayout(layout.pieces,current(),getState());
        if(!next.length)return toast(t('本城已具备全部设施','This layout is already built'));
        replace(next);break;
      }
      case 'confirm':{
        const payload={cityId:owner,items:draft,expectedCost:quote.cost};
        if(quote.removal)return reviewRemoval({...payload,expectedRemoval:quote.removal});
        return submit(payload);
      }
    }
  };
  function syncTools(){
    if(!draft.length)return;
    if(isRemoval(draft[0])){
      removeBuildings=draft.some(i=>i.kind==='demolish');
      removeRails=draft.some(i=>i.kind==='removeRail');
      tool='demolish';buildPanel();
    }else if(tool==='demolish'){tool='build';buildPanel();}
  }
  function removable(x,y){
    const city=current(), state=getState(), key=`${x},${y}`, items=[];
    if(state.claims[key]!==city.id)return items;
    const b=city.buildings.find(v=>v.x===x&&v.y===y);
    if(removeBuildings&&b)items.push({kind:'demolish',x,y,type:b.type,buildingId:b.id,level:b.level});
    if(removeRails&&state.rails[key])items.push({kind:'removeRail',x,y});
    return items;
  }
  function draw(g,tx,ty,scale) {
    const size=Math.max(3,Math.floor(scale)-3);
    g.save();
    for(const item of gesture?.preview||draft) {
      const x=tx(item.x),y=ty(item.y),bad=invalid.has(planKey(item)),rail=item.kind==='rail',remove=isRemoval(item);
      g.fillStyle=bad?'#d322275e':remove?'#ff664977':rail?'#ffe25277':'#1d96b853';
      g.strokeStyle=bad?'#991f17':remove?'#ffb497':rail?'#ffdc50':'#efffff';g.lineWidth=2;
      g.fillRect(x-size/2,y-size/2,size,size);g.strokeRect(x-size/2,y-size/2,size,size);
      if(size<16)continue;
      if(!bad && item.kind==='build'){g.globalAlpha=.8;drawBuilding(g,item.type,x,y,size*.85);g.globalAlpha=1;continue;}
      g.fillStyle=bad?'#a32a23':'#142e43';g.fillRect(x-9,y-9,18,18);
      g.fillStyle=rail&&!bad?'#ffdb59':'white';g.font='bold 15px sans-serif';g.textAlign='center';g.textBaseline='middle';
      g.fillText(bad?'×':remove?'−':rail?'═':'↑',x,y);
    }
    g.restore();
  }
  function select(end) {
    const c=current(),state=getState(),start=gesture.start;
    const single=start.x===end.x && start.y===end.y;
    if(tool==='layout')return draft.filter(item=>item.x!==end.x || item.y!==end.y);
    const selected=new Map(draft.map(item=>[planKey(item),item]));
    if(tool==='demolish'){
      const points=single?[`${start.x},${start.y}`]:Object.keys(state.claims);
      for(const key of points){
        if(state.claims[key]!==c.id)continue;
        const [x,y]=key.split(',').map(Number);
        if((x-start.x)*(x-end.x)>0 || (y-start.y)*(y-end.y)>0)continue;
        const entries=removable(x,y);
        const unselect=single && entries.every(i=>selected.has(planKey(i)));
        for(const item of entries){
          if(unselect)selected.delete(planKey(item));else selected.set(planKey(item),item);
        }
      }
      return selected.size>MAX_PLAN?null:[...selected.values()];
    }
    function toggle(x,y) {
      const item={x,y,kind:tool},key=planKey(item);
      if(single && selected.has(key)){selected.delete(key);return;}
      if(tool==='rail' && state.rails[`${x},${y}`])return;
      if(tool==='upgrade'){
        const b=c.buildings.find(v=>v.x===x && v.y===y);
        if(!b)return;
        item.buildingId=b.id; item.level=b.level;
      }
      if(tool==='build')item.type=type;
      selected.set(key,item);
    }
    if(tool==='rail') {
      const path=railPath(start,end);
      if(path.length>MAX_PLAN)return null;
      for(const {x,y} of path)toggle(x,y);
    } else {
      if((Math.abs(start.x-end.x)+1)*(Math.abs(start.y-end.y)+1)>MAX_PLAN && tool!=='upgrade')return null;
      if(tool==='upgrade') {
        for(const b of c.buildings)if((b.x-start.x)*(b.x-end.x)<=0 && (b.y-start.y)*(b.y-end.y)<=0)toggle(b.x,b.y);
      } else for(let x=Math.min(start.x,end.x);x<=Math.max(start.x,end.x);x++)for(let y=Math.min(start.y,end.y);y<=Math.max(start.y,end.y);y++)toggle(x,y);
    }
    return selected.size>MAX_PLAN?null:[...selected.values()];
  }
  canvas.addEventListener('pointerdown',e=>{
    if(!active() || tool==='pan' || e.button!==0)return;
    e.stopImmediatePropagation();
    if(busy || gesture)return;
    canvas.setPointerCapture(e.pointerId);
    const start=map.cellAt(e);gesture={start,id:e.pointerId};gesture.preview=select(start); update();
  },true);
  canvas.addEventListener('pointermove',e=>{
    if(gesture?.id!==e.pointerId)return;
    e.stopImmediatePropagation();
    const end=map.cellAt(e);
    if(gesture.end?.x===end.x && gesture.end?.y===end.y)return;
    gesture.end=end;gesture.preview=select(end);update();
  },true);
  canvas.addEventListener('pointerup',e=>{
    if(gesture?.id!==e.pointerId)return;
    e.stopImmediatePropagation();
    const next=select(map.cellAt(e));gesture=null;
    if(!next){tooMany();update();return;}
    if(JSON.stringify(next)===JSON.stringify(draft)){
      if(tool==='demolish')toast(t('选区内没有可添加的本城设施','No matching city facilities in this area'));
      if(tool==='upgrade')toast(t('请选择本城建筑','Select buildings in this city'));
      if(tool==='rail')toast(t('该段已有铁路','This track is already laid'));
      update();return;
    }
    replace(next);
  },true);
  for(const event of ['pointercancel','lostpointercapture'])canvas.addEventListener(event,e=>{
    if(gesture?.id===e.pointerId){gesture=null;update();}
  },true);
  function startBuild(building) {
    if(!current()||busy||!Object.hasOwn(getState().settings.buildings,building))return;
    close();
    type=building;
    trigger.click();
  }
  return {render,active,close,startBuild,removalText};
}
