import { BUILDINGS } from '/shared/config.js';
import { adjacency, productionProfile, siteIndex, SPECIALIZATIONS, TRANSITION } from '/shared/industry.js';
import { layoutDelta } from '/shared/planning.js';
import { buildingDefinition } from '/shared/building-stats.js';
import { terrainFactor } from '/shared/geography.js';

const art=(type,size=52)=>`<canvas width="64" height="64" style="width:${size}px;height:${size}px" data-art="${type}" aria-hidden="true"></canvas>`;
const name=(key,t)=>t(...(SPECIALIZATIONS[key]?.name||['综合城市','Generalist']));
const label=(key,t)=>t(BUILDINGS[key].name,globalThis.SquarelandsI18n.translate(BUILDINGS[key].name,'en'));
const fmt=n=>Number(n.toFixed(2));
export function linkText(links,t) {
  return links.map(({type,sources})=>{
    const list=sources.map(source=>`${label(source.type,t)} ${source.comfort?t(`居住 +${source.comfort}`,`housing +${source.comfort}`):`+${source.percent}%`}`);
    return `${label(type,t)} ← ${list.join(' · ')}`;
  }).join('<br>');
}

export function planEffects(quote,t,removal=false){
  const links=linkText(quote.links||[],t);
  const pollution=quote.pollution?t('满负荷排放 ','Full-load emissions ')+(removal?'−':'+')+fmt(quote.pollution):'';
  return [links,pollution].filter(Boolean).join('<br>');
}

// Apply the same multipliers as the server to the building's nominal rates.
// Show the reverse effect too, e.g. placing a station beside an existing mill.
export function buildingInfo(state,city,b,t,productionText,preview=false,sites=siteIndex(city)) {
  const base=buildingDefinition(state.settings.buildings[b.type],b);
  if (base.military && !state.military.enabled) return t('和平世界 · 已停用，不消耗人力和物资','Peaceful mode · Idle, no labor or supplies used');
  const known=state.research.known;
  const profile=productionProfile(city,b,base,known,sites,city.scienceCycles>0);
  const factor=terrainFactor(state,b.x,b.y,b.type,base);
  if(factor!==1){
    profile.def={...profile.def,input:{...profile.def.input},output:{...profile.def.output}};
    for(const key of Object.keys(profile.def.input))profile.def.input[key]*=factor;
    for(const key of Object.keys(profile.def.output))profile.def.output[key]*=factor;
    profile.def.power*=factor;
  }
  let extra;
  if(preview){
    const next=new Map(sites).set(`${b.x},${b.y}`,b);
    extra=planEffects(layoutDelta(state,city,sites,next,known),t);
  }else{
    const links=profile.links.sources.length?linkText([{type:b.type,sources:profile.links.sources}],t):'';
    const emissions=profile.emission && !b.readyAt && b.emission!=null?t('实际排放 ','Actual emissions ')+b.emission:'';
    extra=[links,emissions].filter(Boolean).join('<br>');
  }
  const rate=b.type==='battery' && known.includes('nuclear')?1.25:1;
  if(rate>1)for(const key of ['chargeRate','dischargeRate'])profile.def[key]*=rate;
  return productionText(profile.def,b.level)+(extra?`<span class="industry-links" data-no-i18n>${extra}</span>`:'');
}

export function installIndustry({language,openDialog,closeDialog,act,escape,now,$}) {
  const t=(zh,en)=>language()==='en'?en:zh;
  function render(panel,c) {
    const active=c.specialization, switching=c.transition;
    const blocked=c.readyAt||c.level<3;
    const env=c.environment||{};
    const deadline=switching?Math.max(0,Math.ceil((switching.readyAt-now())/1000)):0;
    const funded=c.scienceCycles>0;
    const status=switching?`→ ${name(switching.direction,t)} · ${deadline} s`
      :blocked?t('3 级可选择发展方向','Choose a direction at level 3')
      :!active?t('首次选择免费，立即生效','First choice is free and immediate')
      :active==='science'?(funded?t(`科研投入剩余 ${fmt(c.scienceCycles)} 周期`,`Science funded for ${fmt(c.scienceCycles)} cycles`):t('需学校运转、资金和芯片','Requires a working school, funds and chips'))
      :active==='residential'?t(`旅游收入 ${fmt(c.budget?.tourism||0)} / 周期`,`Tourism income ${fmt(c.budget?.tourism||0)} / cycle`)
      :t('可预览转型方案','Review a change of focus');
    const index=siteIndex(c);
    const clusters=[...index.values()].filter(b=>adjacency(c,b,index).sources.length);
    panel.innerHTML=`<div class="industry-summary">
      ${art(SPECIALIZATIONS[active]?.icon||'city',58)}
      <div><h3>${name(active,t)}</h3><span>${status}</span></div>
      <dl>
        <div><dt>${t('邻接受益','Benefiting')}</dt><dd>${clusters.length}</dd></div>
        <div><dt>${t('实际排放','Emissions')}</dt><dd>${env.pollution||0}</dd></div>
        <div><dt>${t('居住加成','Amenities')}</dt><dd>${env.amenity?'+'+env.amenity:0}</dd></div>
        <div><dt>${t('污染扣分','Pollution')}</dt><dd>${env.penalty?'−'+env.penalty:0}</dd></div>
      </dl></div>
      <p class="muted">${t('同城上下左右相邻生效。住宅靠近公共设施更舒适，靠近排放源会增加污染扣分。','Only orthogonal neighbours in this city count. Place homes near public services and away from emitters.')}</p>
      <div class="industry-list">${Object.entries(SPECIALIZATIONS).map(([key,def])=>{
        const selected=key===active;
        const action=selected?t('当前方向','Current')
          :switching?.direction===key?t('转型中','Pending')
          :switching?t('暂不可选','Unavailable')
          :blocked?t('3 级解锁','Level 3'):t('查看方案','Review');
        return `<button type="button" data-specialize="${key}" class="industry-choice ${selected?'active':''}" ${selected||blocked||switching?'disabled':''}>
          ${art(def.icon)}
          <span><strong>${name(key,t)}</strong><span class="industry-gain">${t(...def.gain)}</span><span class="industry-cost">${t(...def.cost)}</span></span>
          <span class="industry-review">${action}${selected||blocked||switching?'':' ›'}</span></button>`;
      }).join('')}</div>
      ${clusters.length?`<h3 class="spaced">${t('现有邻接关系','Neighbour bonuses')}</h3>${clusters.map(b=>`<p class="muted">${b.x}, ${b.y} · ${linkText([{type:b.type,sources:adjacency(c,b,index).sources}],t)}</p>`).join('')}`:''}`;
    panel.onclick=e=>{
      const btn=e.target.closest('[data-specialize]');
      if(btn&&!btn.disabled)confirm(c,btn.dataset.specialize);
    };
  }
  function confirm(c,direction){
    const former=SPECIALIZATIONS[c.specialization], next=SPECIALIZATIONS[direction];
    const cost=former?TRANSITION.money:0;
    openDialog(`<section class="industry-dialog" data-no-i18n>
      <h2>${escape(c.name)} · ${t('确认发展方向','Confirm specialization')}</h2>
      <div class="industry-change">${art(next.icon,64)}<div>${name(c.specialization,t)} → <b>${name(direction,t)}</b></div></div>
      <p class="industry-gain">${t(...next.gain)}</p><p>${t(...next.cost)}</p>
      <div class="form-note">${former?t(`支付 ${cost} 资金，${TRANSITION.seconds} 秒模拟时间后生效。期间保留旧方向，到期后失去原加成及代价。`,`Pay ${cost} now. In ${TRANSITION.seconds} simulation seconds this replaces the current bonuses and costs.`):t(`首次选择免费，立即生效。以后转型需 ${TRANSITION.money} 资金和 ${TRANSITION.seconds} 秒模拟时间。`,`Free and immediate. Later changes cost ${TRANSITION.money} and take ${TRANSITION.seconds} simulation seconds.`)}
      ${former?`<p>${t('原方向','Current')} · ${t(...former.gain)} · ${t(...former.cost)}</p>`:''}
      ${t('仅影响本城。已发车的货物、现有建筑和已掌握的科技保留。','Only this city changes. Dispatched shipments, buildings and known technologies are kept.')}</div>
      <button class="primary full spaced" id="confirm-specialize" ${c.stock.money<cost?'disabled':''}>${c.stock.money<cost?t('资金不足','Insufficient funds'):former?t(`支付 ${cost} 并转型`,`Pay ${cost} and switch`):t('免费选择','Choose for free')}</button>
    </section>`);
    $('#confirm-specialize').onclick=async e=>{
      const button=e.currentTarget;
      button.disabled=true;
      if(await act('specialize',{cityId:c.id,direction,expectedDirection:c.specialization??null},former?t('转型已开始','Transition started'):t('城市方向已确定','Specialization selected')))closeDialog();
      else button.disabled=false;
    };
  }
  return {render};
}
