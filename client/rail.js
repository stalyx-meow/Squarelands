import { RESOURCES } from '/shared/config.js';
import { storageGroup } from '/shared/storage.js';
import { TRACK, trackCost, MAX_RAIL_ITEMS, MAX_RAIL_FEE, MIN_INTERVAL, MAX_INTERVAL } from '/shared/rail.js';

const point = b => `(${b.x}, ${b.y})`;
const sum = values => values.reduce((a,b) => a+b,0);
const selected = (a,b) => a === b ? ' selected' : '';
const button = (attr,label,style='outline') => `<button type="button" class="${style}" ${attr}>${label}</button>`;
const numberField = (name,label,value,min,max) => `<label>${label}<input name="${name}" type="number" value="${value}" min="${min}" max="${max}" step="1" required></label>`;

export function installRail(ui, resourceName) {
  const { $, escape, getState, current, cityBy, ownCities, language, act, api, toast, now, openDialog, closeDialog } = ui;
  const t = (zh,en) => language() === 'en' ? en : zh;
  const text = pair => t(...pair);
  const terms = () => getState().railway;
  const policy = c => terms().policies[c.id];
  const access = key => text({private:['仅自用','Private'], permit:['申请通行','By permit'], public:['公开通行','Public']}[key]);
  const platforms = c => c.buildings.filter(b=>b.type==='station' && !b.readyAt && getState().rails[b.x+','+b.y]);
  const manifest = items => items.map(({resource,amount})=>`${resourceName(resource)} × ${amount}`).join(' → ');
  const cost = list => Object.entries(list).map(([key,n])=>`${resourceName(key)} ${n}`).join(' · ');
  const title = c => `<div class="rail-title"><canvas data-art="station" width="64" height="64" aria-hidden="true"></canvas><div><h3>${escape(c.name)}</h3><span>${platforms(c).length} ${t('座车站接轨','stations on track')} · ${sum(policy(c).tracks)} ${t('格铁路','track tiles')}</span></div></div>`;
  const run = async (node,action,data,message,next=closeDialog) => {
    if (node.disabled) return;
    node.disabled = true;
    try {
      if (await act(action,data,message)) next();
    } finally { node.disabled = false; }
  };
  const on = (root,selector,fn) => {
    for (const node of root.querySelectorAll(selector)) node.onclick = () => fn(node);
  };

  function scheduleSummary(line) {
    const {last} = line;
    const status = {
      rail:['铁路发车','By rail'], road:['已转公路','By road'], crew:['运力不足','Crew unavailable'],
      funds:['运费超限或余额不足','Over fee limit or insufficient funds'], low:['库存或空仓不足','Stock or storage low'],
      embargo:['禁运封锁','Embargoed'], blocked:['暂时无法发车','Could not dispatch']
    };
    const next = line.enabled ? `${t('下一班','Next')} ${Math.max(0,Math.ceil((line.nextAt-now())/1000))} s` : t('已暂停','Paused');
    const origin = cityBy(line.cityId), dest = cityBy(line.to);
    const stop = (city,id) => {
      const b = city?.buildings.find(item => item.id === id);
      return `${escape(city?.name)} ${b ? point(b) : t('车站已拆','station removed')}`;
    };
    return `<article class="rail-line">
      <div class="row-between"><h3>${stop(origin,line.fromStation)} → ${stop(dest,line.toStation)}</h3><span class="tag">${next}</span></div>
      <p>${manifest(line.items)}</p>
      <p class="muted">${t('间隔','Interval')} ${line.interval} s · ${t('载量','Load')} ${line.minLoad}–${line.capacity} · ${t('费用上限','Fee limit')} ${line.feeCap}</p>
      <div class="row-between"><span class="muted">${last?`${t('上一班','Last')} · ${text(status[last.status])}${last.fee!==undefined?` · ${last.amount} ${t('单位','units')} · ${t('费用','Cost')} ${last.fee}`:''}`:t('等待首班','First departure pending')}</span>
        <div class="rail-actions">
          ${button(`data-rail-edit="${line.id}"`,t('编辑','Edit'))}
          ${button(`data-rail-toggle="${line.id}"`,line.enabled?t('暂停','Pause'):t('恢复','Resume'))}
          ${button(`data-rail-delete="${line.id}"`,t('取消班次','Cancel line'),'danger')}
        </div>
      </div></article>`;
  }

  function html() {
    const c = current();
    if (!c || c.readyAt) return '';
    const {schedules,agreements} = terms();
    const incoming = agreements.filter(a=>a.operator===c.owner&&!a.approved).length;
    const info = policy(c), income = getState().economy.books[c.id]?.total['+railService'] || 0;
    return `<section class="rail-board" data-no-i18n>
      <div class="row-between">
        <div class="rail-heading">${title(c)}
          <div class="rail-badge"><strong>${access(info.access)}</strong><span>${t('服务费收入','Service income')} +${income/100}</span></div>
        </div>
        <div class="rail-actions">
          ${button('id="rail-network"',t('跨境通行','Transit rights') + (incoming ? ` (${incoming})` : ''))}
          ${button('id="rail-manage"',t('铁路运营','Rail operations'))}
          ${button('id="rail-schedule"',t('＋ 固定班次','＋ Timetable'),'primary')}
        </div>
      </div>
      ${schedules.map(scheduleSummary).join('')}
      ${platforms(c).length ? '' : `<p class="muted">${t('在车站格铺轨，连接另一座自有城市的车站，即可定班发车。','Lay track on the station tile and connect another city of yours to schedule trains.')}</p>`}
    </section>`;
  }

  function bind(panel) {
    if (!panel.querySelector('.rail-board')) return;
    on(panel,'#rail-manage',()=>manage(current()));
    on(panel,'#rail-schedule',()=>schedule(current()));
    on(panel,'#rail-network',network);
    const lineFor = id => terms().schedules.find(v=>v.id===id);
    on(panel,'[data-rail-edit]',node=>{
      const line = lineFor(node.dataset.railEdit);
      schedule(cityBy(line.cityId),line);
    });
    on(panel,'[data-rail-toggle]',node=>{
      const line = lineFor(node.dataset.railToggle);
      run(node,'railToggle',{cityId:line.cityId,lineId:line.id,enabled:!line.enabled},t('班次已更新','Timetable updated'));
    });
    on(panel,'[data-rail-delete]',node=>{
      const line = lineFor(node.dataset.railDelete);
      openDialog(`<div data-no-i18n><h2>${t('取消固定班次？','Cancel this line?')}</h2>
        <p>${escape(cityBy(line.cityId).name)} → ${escape(cityBy(line.to).name)}</p>
        <p>${t('已发出的货物仍会抵达。','Shipments in transit will still arrive.')}</p>
        ${button('id="rail-confirm-delete"',t('确认取消','Cancel line'),'outline danger full')}</div>`);
      $('#rail-confirm-delete').onclick = e=>run(e.currentTarget,'railDelete',{cityId:line.cityId,lineId:line.id},t('班次已取消','Line cancelled'));
    });
  }

  function manage(city) {
    const c = cityBy(city.id);
    if (!c || c.owner !== getState().user.id) return closeDialog();
    const {tracks,fee,access:mode} = policy(c);
    const known = getState().research.known;
    openDialog(`<div class="rail-dialog" data-no-i18n><h2>${t('铁路运营','Rail operations')}</h2>
      ${title(c)}
      <form class="form-grid" id="rail-policy-form">
        <label>${t('第三方过境','Transit policy')}<select name="access">${['private','permit','public'].map(key=>`<option value="${key}"${selected(key,mode)}>${access(key)}</option>`).join('')}</select></label>
        ${numberField('fee',t('每列服务费','Service fee per train'),fee,0,MAX_RAIL_FEE)}
        <div class="wide"><p id="rail-policy-note" class="muted"></p><button class="primary full">${t('保存运营规则','Save access policy')}</button></div>
      </form>
      <h3 class="spaced">${t('升级轨道','Track upgrades')}</h3>
      <p class="muted">${t('每格可同时通过的列车数等于等级。全线最窄路段决定每名工人的载量。','Each tile holds one train per level. The lowest grade determines load per crew member.')}</p>
      ${[1,2,3,4].map(level=>{
        const grade=TRACK[level], next=TRACK[level+1], count=tracks[level-1];
        const locked=next?.tech && !known.includes(next.tech);
        const needed=next?.tech==='railway'?t('铁路科技','Railways'):t('高速铁路科技','High-speed rail');
        return `<div class="rail-grade"><div><strong>Lv.${level} · ${text(grade.name)} × ${count}</strong>
          <div class="muted">${t('载量','Load')} ×${grade.load} · ${t('每格耗时','Time/tile')} ×${grade.time} · ${t('里程费','Distance rate')} ×${grade.fare}</div>
          ${locked?`<small>${t('下一等级需要','Next grade requires')} ${needed}</small>`:''}</div>
          ${next&&count?button(`data-rail-upgrade="${level+1}" ${locked?'disabled':''}`,`${t('升级至','Upgrade to')} ${text(next.name)}`):''}</div>`;
      }).join('')}
    </div>`);
    const form = $('#rail-policy-form');
    const changed = () => {
      const chosen = form.elements.access.value;
      form.elements.fee.disabled = chosen === 'private';
      $('#rail-policy-note').textContent = (chosen==='permit'
        ? t('可接受其他玩家的议价申请。调价不影响已签许可。','Players can propose a lower fee. Existing permits keep their price.')
        : t('切换到此模式会取消本城所有通行申请和许可。','This mode clears all requests and permits for this city.'))+' '+
        t('每趟每座第三方城市只收一次，双方自有轨道免费。','Each transit city charges once per trip. Both parties use their own tracks for free.');
    };
    form.onchange = changed;
    changed();
    form.onsubmit = event => {
      event.preventDefault();
      run(form.querySelector('button'),'railPolicy',{cityId:c.id,access:form.elements.access.value,fee:form.elements.fee.valueAsNumber},t('运营规则已保存','Policy saved'));
    };
    on($('#dialog'),'[data-rail-upgrade]',node=>{
      const level=Number(node.dataset.railUpgrade), count=tracks[level-2];
      openDialog(`<div data-no-i18n><h2>${t('确认升级','Confirm upgrade')}</h2>
        <p>${escape(c.name)} · ${text(TRACK[level-1].name)} → ${text(TRACK[level].name)} × ${count}</p>
        <p class="notice">${cost(trackCost(level,count))}</p>
        <p>${t('升级本城全部该等级轨道。在途列车不变。','Upgrades all matching tracks in this city. Trains in transit keep their timetable.')}</p>
        ${button('id="rail-confirm-upgrade"',t('确认升级','Upgrade tracks'),'primary full')}</div>`);
      $('#rail-confirm-upgrade').onclick = e=>run(e.currentTarget,'railUpgrade',{cityId:c.id,level,expectedCount:count},t('轨道已升级','Tracks upgraded'),()=>manage(c));
    });
  }

  function network() {
    const {user,players,cities}=getState(), {agreements,policies}=terms();
    const other = cities.filter(c=>c.owner!==user.id && !c.readyAt && policies[c.id]);
    const managed = agreements.filter(a=>a.operator===user.id);
    const caption = a => a.approved ? t('已签许可','Permit') : t('待处理','Pending');
    const revoke = a => button(`data-rail-revoke="${a.id}"`,a.approved?t('撤销许可','Revoke'):t('撤回申请','Withdraw'),'outline danger');
    openDialog(`<section class="rail-dialog" data-no-i18n><h2>${t('跨境通行','Transit rights')}</h2>
      <p class="muted">${t('发货方和收货方都要有过境许可。每城每列只收一次，双方费率不同时取较高值。禁运优先于通行许可。','Both parties need access. Each city charges once per train at the higher permit rate. Embargoes override permits.')}</p>
      ${managed.length?`<h3 class="spaced">${t('本方线路','My network')}</h3>`:''}
      ${managed.map(a=>`<div class="rail-grade"><div><strong>${escape(cityBy(a.cityId)?.name)} · ${escape(players.find(p=>p.id===a.player)?.username || a.player)}</strong>
        <p>${caption(a)} · ${t('议价','Proposed fee')} ${a.fee}</p></div>
        <div class="rail-actions">${a.approved ? revoke(a) :
          button(`data-rail-approve="${a.id}"`,t('同意','Approve'),'primary')+button(`data-rail-decline="${a.id}"`,t('拒绝','Decline'))}</div></div>`).join('')}
      <h3 class="spaced">${t('其他玩家的铁路','Other networks')}</h3>
      ${other.length ? other.map(c=>{
        const a=agreements.find(v=>v.player===user.id && v.cityId===c.id), info=policies[c.id];
        return `<div class="rail-grade"><div><strong>${escape(c.name)} · ${escape(c.ownerName)}</strong>
          <p class="muted">${sum(info.tracks)} ${t('格','tiles')} · ${a?caption(a):access(info.access)} ${info.access==='private'?'':`· ${t('每列','Fee')} ${a?.fee ?? info.fee}`}</p></div>
          ${a?revoke(a):info.access==='permit'?button(`data-rail-request="${c.id}"`,t('申请通行','Request permit')):''}</div>`;
      }).join('') : `<p class="muted">${t('暂无其他玩家铺设的铁路。','No tracks owned by other players yet.')}</p>`}
    </section>`);
    const root=$('#dialog');
    on(root,'[data-rail-revoke]',node=>run(node,'railRevoke',{requestId:node.dataset.railRevoke},t('已撤回','Revoked'),network));
    on(root,'[data-rail-approve],[data-rail-decline]',node=>run(node,'railResponse',{requestId:node.dataset.railApprove||node.dataset.railDecline,approve:!!node.dataset.railApprove},t('申请已处理','Request processed'),network));
    on(root,'[data-rail-request]',node=>{
      const c=cityBy(node.dataset.railRequest), fee=policies[c.id].fee;
      openDialog(`<form id="rail-request-form" data-no-i18n><h2>${t('申请通行','Request transit')}</h2>
        <p>${escape(c.name)} · ${escape(c.ownerName)} · ${t('每列挂牌价','Posted fee')} ${fee}</p>
        ${numberField('fee',t('愿付服务费','Your offer per train'),fee,0,fee)}
        <p class="muted">${t('运营方同意后生效，任一方可随时撤销。已发车货物不受影响。','A permit takes effect on approval. Either party may revoke it. Departed trains are unaffected.')}</p>
        <button class="primary full">${t('提交申请','Send request')}</button></form>`);
      $('#rail-request-form').onsubmit=e=>{
        e.preventDefault();
        const form=e.currentTarget;
        run(form.querySelector('button'),'railRequest',{targetId:c.id,fee:form.elements.fee.valueAsNumber},t('已申请','Request sent'),network);
      };
    });
  }

  function schedule(c, line) {
    const destinations = ownCities().filter(v=>v.id!==c.id && !v.readyAt && platforms(v).length);
    const missing = city => {
      const stations = city.buildings.filter(b=>b.type==='station');
      const needsTrack = stations.find(b=>!getState().rails[`${b.x},${b.y}`]);
      const task = city.readyAt ? t('等待建城','City under construction')
        : !stations.length ? button(`data-rail-plan="${city.id}" data-station`,t('建造火车站','Build station'))
        : needsTrack ? button(`data-rail-plan="${city.id}"`,`${t('铺轨','Lay track')} ${point(needsTrack)}`)
        : t('等待车站完工','Station under construction');
      return `<div class="rail-grade"><strong>${escape(city.name)}</strong>${task}</div>`;
    };
    if (!platforms(c).length || !destinations.length || (line &&
        (!platforms(c).some(b=>b.id===line.fromStation) || !destinations.some(v=>v.id===line.to&&platforms(v).some(b=>b.id===line.toStation))))) {
      openDialog(`<div class="rail-dialog" data-no-i18n><h2>${t('准备站间线路','Prepare a rail line')}</h2>
        <p class="notice">${t('需要两座自有城市，各有一座已完工的火车站。在两座车站所在格铺轨并接入铁路网。断线时已有班次会改走公路。','Complete a station in each of two cities you own. Lay track on both station tiles and connect them to the network. Existing lines fall back to road if interrupted.')}</p>
        ${line?`<p>${t('原车站不可用，请恢复轨道或取消旧班次后重新选站。','Reconnect the station or cancel the old line and pick new stops.')}</p>`:''}
        ${!platforms(c).length?missing(c):''}
        ${ownCities().length<2?`<p>${t('还需要建立第二座城市。','Found a second city to connect to.')}</p>`:ownCities().filter(v=>v.id!==c.id&&!platforms(v).length).map(missing).join('')}</div>`);
      on($('#dialog'),'[data-rail-plan]',node=>{
        const city=cityBy(node.dataset.railPlan);
        if (!city || city.owner!==getState().user.id) return closeDialog();
        closeDialog();
        ui.openPlan(city.id,node.hasAttribute('data-station')?'station':null);
      });
      return;
    }
    const max = getState().settings.trade.maxAmount;
    const keys = Object.keys(RESOURCES).filter(k=>k!=='money' && k!=='power' && (k!=='equipment'||getState().military?.enabled||c.stock[k]||line?.items.some(item=>item.resource===k))).sort((a,b)=>c.stock[b]-c.stock[a]);
    const stationOptions = (city,id) => platforms(city).map(b=>`<option value="${b.id}"${selected(id,b.id)}>${escape(city.name)} ${point(b)}</option>`).join('');
    const locked = line ? ' disabled' : '';
    openDialog(`<form id="rail-schedule-form" class="rail-dialog" data-no-i18n>
      <h2>${line?t('编辑班次','Edit timetable'):t('固定班次','Scheduled trains')}</h2>
      <div class="rail-grid">
        <label>${t('发车站','From station')}<select name="fromStation"${locked}>${stationOptions(c,line?.fromStation)}</select></label>
        <label>${t('目的城市','Destination city')}<select name="to"${locked}>${destinations.map(v=>`<option value="${v.id}"${selected(line?.to,v.id)}>${escape(v.name)}</option>`).join('')}</select></label>
        <label class="wide">${t('到达站','To station')}<select name="toStation"${locked}></select></label>
        ${numberField('interval',t('发车间隔（模拟秒）','Interval (sim seconds)'),line?.interval??60,MIN_INTERVAL,MAX_INTERVAL)}
        ${numberField('feeCap',t('单次总费用上限','Total fee limit per trip'),line?.feeCap??100,0,1000000)}
        ${numberField('minLoad',t('最低装载量','Minimum load'),line?.minLoad??1,1,max)}
        ${numberField('capacity',t('每班载量上限','Maximum load'),line?.capacity??Math.min(100,max),1,max)}
      </div>
      <div class="row-between spaced"><h3>${t('优先装载','Loading priority')}</h3>${button('id="rail-add"',t('＋ 添加物资','＋ Add cargo'))}</div>
      <p class="muted">${t('从上往下装车，库存和空仓不足时少发，未达最低装载量则跳过该班。','Load in order, limited by stock and storage. Skip the trip if the minimum is not met.')}</p>
      <div id="rail-items"></div>
      <div id="rail-estimate" class="notice" aria-live="polite"></div>
      <p class="muted">${t('更改间隔会重新计时。断线或运力已满时尝试公路，超出费用上限时跳过。','Changing the interval restarts the timer. Full or disconnected lines try road freight. Trips over budget are skipped.')}</p>
      <button class="primary full" type="submit">${t('保存固定班次','Save timetable')}</button>
    </form>`);
    const form = $('#rail-schedule-form'), fields=form.elements, rows=$('#rail-items'), estimate=$('#rail-estimate');
    const destination = () => cityBy(fields.to.value);
    const updateTarget = () => fields.toStation.innerHTML = destination() ? stationOptions(destination(),line?.toStation) : '';
    updateTarget();
    const items = () => [...rows.children].map(row=>({resource:row.querySelector('select').value,amount:row.querySelector('input').valueAsNumber}));
    const stops = () => ({cityId:c.id,fromStation:fields.fromStation.value,to:fields.to.value,toStation:fields.toStation.value});
    let timer, revision=0;
    function update() {
      clearTimeout(timer);
      const version=++revision, list=items(), to=destination(), origin=cityBy(c.id);
      if (!origin?.stock || !to?.rooms) return closeDialog();
      const taken = new Set(list.map(v=>v.resource));
      const cargo={}, groups={};
      let space=fields.capacity.valueAsNumber;
      [...rows.children].forEach((row,i)=>{
        const {resource,amount}=list[i], group=storageGroup(resource);
        const room=Math.max(0,Math.floor(to.rooms[resource]-(groups[group]||0)));
        const loaded=Math.floor(Math.min(amount,room,origin.stock[resource],space));
        if (loaded>0) {
          cargo[resource]=loaded;
          groups[group]=(groups[group]||0)+loaded;
          space-=loaded;
        }
        const select=row.querySelector('select');
        for (const option of select.options) option.disabled = taken.has(option.value) && option.value!==resource;
        row.querySelector('[data-raise]').disabled = i===0;
        row.querySelector('[data-remove]').disabled = list.length===1;
        row.querySelector('small').textContent=`${t('库存','Stock')} ${Math.floor(origin.stock[resource])} · ${t('可接收','Room')} ${room} · ${t('本趟','Load')} ${loaded>0?loaded:0}`;
      });
      $('#rail-add').disabled=list.length>=Math.min(keys.length,MAX_RAIL_ITEMS);
      fields.minLoad.max=fields.capacity.valueAsNumber||max;
      const tooLittle=list.reduce((n,item)=>n+item.amount,0)<fields.minLoad.valueAsNumber;
      const minimumMessage=t('计划货量不足最低装载量。请增加货物或降低最低装载量。','Planned cargo is below the minimum. Add cargo or lower the minimum.');
      fields.minLoad.setCustomValidity(tooLittle ? minimumMessage : '');
      if (tooLittle) { estimate.textContent=minimumMessage; return; }
      if (!form.checkValidity()) { estimate.textContent=t('请检查班次设置。','Check timetable settings.'); return; }
      const total=sum(Object.values(cargo));
      if (total<fields.minLoad.valueAsNumber) {
        estimate.textContent=t('当前装载量未达下限，保存后将等待库存或空仓。','Below minimum load. This line will wait for stock or storage.');
        return;
      }
      estimate.textContent=t('估算发车费用…','Checking fees…');
      timer=setTimeout(async()=>{
        try {
          const {result}=await api('/api/action',{action:'quoteCargo',...stops(),cargo});
          if (!form.isConnected||version!==revision) return;
          const route=result.routes.find(v=>v.selected);
          if (!route) { estimate.textContent=t('资金或运力不足，暂时无法发车。','Insufficient funds or crew for this trip.'); return; }
          const hubs=[...new Set(route.hubs.map(b=>cityBy(b.cityId)?.name).filter(Boolean))].join(' → ');
          const reason=route.mode==='road' ? result.diagnostics.rail.map(v=>v[t('zh','en')]).join(' · ') : '';
          estimate.textContent=`${route.mode==='rail'?t('铁路','Rail'):t('公路回退','Road fallback')} · ${total} ${t('单位','units')} · ${route.seconds} s · ${route.workers} ${t('人','crew')} · ${t('运费','Freight')} ${route.freight} + ${t('服务费','Service')} ${route.serviceFee} + ${t('关税','Tariff')} ${route.tariffs} = ${route.fee} ${route.fee>fields.feeCap.valueAsNumber?t('（超出上限）','(over limit)'):''}`+
            (hubs?`\n${t('途经枢纽','Via')} ${hubs}`:'')+(reason?`\n${reason}`:'');
        } catch(error) { if(form.isConnected&&version===revision) estimate.textContent=error.message; }
      },250);
    }
    function append(item) {
      const resource = item?.resource ?? keys.find(k=>!items().some(v=>v.resource===k));
      if (!resource) return;
      const row=document.createElement('div');
      row.innerHTML=`<label>${t('物资','Cargo')}<select>${keys.map(k=>`<option value="${k}"${selected(resource,k)}>${resourceName(k)}</option>`).join('')}</select></label>
        ${numberField('item',t('数量','Units'),item?.amount??Math.min(10,max),1,max)}
        ${button(`data-raise aria-label="${t('提高优先级','Raise priority')}"`,'↑')}
        ${button(`data-remove aria-label="${t('移除物资','Remove item')}"`,'×')}
        <small class="wide muted"></small>`;
      row.querySelector('[data-raise]').onclick=()=>{rows.insertBefore(row,row.previousElementSibling);update();};
      row.querySelector('[data-remove]').onclick=()=>{row.remove();update();};
      rows.append(row);
    }
    for (const item of line?.items ?? [null]) append(item);
    $('#rail-add').onclick=()=>{append();update();};
    form.oninput=e=>{if(e.target===fields.to)updateTarget();update();};
    update();
    form.onsubmit=event=>{
      event.preventDefault();
      if (!line) {
        const existing=terms().schedules.find(v=>Object.entries(stops()).every(([key,value])=>v[key]===value));
        if (existing) {
          toast(t('该站点对已有固定班次，请在班次列表中编辑。','This pair already has a timetable. Edit it in the list.'),true);
          return;
        }
      }
      run(form.querySelector('[type=submit]'),'railSchedule',{...stops(),lineId:line?.id,items:items(),
        interval:fields.interval.valueAsNumber,minLoad:fields.minLoad.valueAsNumber,
        capacity:fields.capacity.valueAsNumber,feeCap:fields.feeCap.valueAsNumber},t('固定班次已保存','Timetable saved'));
    };
  }
  return {html,bind};
}
