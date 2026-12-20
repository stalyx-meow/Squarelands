import { BRANCHES, ERAS, TECHS, learningBlock, missingFacilities } from '/shared/research.js';
import { RESOURCES } from '/shared/config.js';
import { playerPolicy } from '/shared/politics.js';

const art = ['farm','blastFurnace','wind','station','school'];
const pct = (progress, id) => Math.floor(100 * progress / TECHS[id].seconds);
const allIds = Object.keys(TECHS);

export function installResearch(ui) {
  const { $, escape, number, act, openDialog, closeDialog, getState, current, language } = ui;
  const t = (zh, en) => language()==='en' ? en : zh;
  const name = id => t(...TECHS[id].name);
  const cityBy = id => getState().cities.find(c => c.id === id);
  const resource = key => globalThis.SquarelandsI18n.translate(RESOURCES[key][0], language());
  const term = offer => offer.want ? t('换取','For')+' '+name(offer.want) : number(offer.price)+' '+t('资金','funds');
  const canPost = r => r.known.filter(id => !r.licensed.includes(id) && !r.offers.some(o => o.owner === getState().user.id && o.techId === id));
  const facilityHint = city => missingFacilities(city).map(key => key==='school' ? t('学校','School') : t('实验室','Laboratory')).join(' + ');
  const busy = () => getState().paused || !!current().readyAt;

  async function send(button, action, data, message, done = closeDialog) {
    button.disabled = true;
    try {
      if (await act(action, data, message) && current()) done();
    } finally { button.disabled = false; }
  }

  function activity(active, city) {
    const missing = facilityHint(city);
    if (!active) return `<div class="research-status row-between">
      <span>${missing ? t('本城还需建成','Complete here')+' · '+missing : t('选择下方科技开始研究，成果由所有城市共享。','Choose a topic below. Results apply to all your cities.')}</span>
      ${missing ? `<button id="choose-build" class="outline" ${city.readyAt?'disabled':''}>${t('前往建造','Build on map')}</button>` : ''}
    </div>`;
    const campus = cityBy(active.cityId), { rate, progress, techId } = active;
    const seconds = Math.ceil((TECHS[techId].seconds - progress) / rate);
    const status = getState().paused ? t('世界已暂停','World paused')
      : rate === null ? t('等待结算','Starting')
      : !rate ? t('停滞，请检查学校、实验室、人力和供电','Stalled. Check school, lab, workers and power')
      : `${+rate.toFixed(2)}× · ${t('还需约','About')} ${seconds} ${t('模拟秒','simulated seconds left')}`;
    return `<div class="research-status row-between">
      <div class="research-progress"><div class="row-between"><b>${escape(campus?.name)} · ${name(techId)} ${pct(progress,techId)}%</b>
      <small>${status}</small></div><progress aria-label="${name(techId)}" value="${progress}" max="${TECHS[techId].seconds}"></progress></div>
      <button class="outline" id="pause-research" title="${t('保留进度，任意城市免费继续','Resume in any city without paying again')}" ${getState().paused?'disabled':''}>${t('搁置并保留进度','Put on hold')}</button>
    </div>`;
  }

  function node(r, id) {
    const topic = TECHS[id];
    let status = 'ready', text = t('可立项','Available');
    if (r.known.includes(id)) {
      status = 'known';
      text = r.licensed.includes(id) ? t('已获授权','Licensed') : t('已掌握','Mastered');
    } else if (r.active?.techId === id) {
      status = 'studying';
      text = t('研究中','Researching');
    } else if (Object.hasOwn(r.held,id)) {
      status = 'held';
      text = t('已搁置','On hold')+' '+pct(r.held[id],id)+'%';
    } else if (topic.requires && !r.known.includes(topic.requires)) {
      status = 'locked';
      text = t('未解锁','Locked');
    }
    return `<button data-research="${id}" class="research-node ${status}">
      <strong>${name(id)}</strong><span>${text}</span><small>${t(...topic.effect)}</small></button>`;
  }

  function render(container) {
    const { research:r } = getState(), city = current();
    if (!city || !r) return;
    container.innerHTML = `<section class="research" data-no-i18n>
      <div class="row-between"><h3>${t(...ERAS[r.era])} <span class="tag">${t('已掌握','Known')} ${r.known.length} / ${allIds.length}</span></h3>
      <button class="outline" id="open-licenses">${t('技术授权','Licensing')} · ${r.offers.length}</button></div>
      ${activity(r.active, city)}
      <div class="research-branch research-ages"><span></span>${ERAS.slice(1).map(era => `<b>${t(...era)}</b>`).join('')}</div>
      ${BRANCHES.map((branch,i) => `<div class="research-branch">
        <div class="research-name"><canvas width="48" height="48" data-art="${art[i]}" aria-hidden="true"></canvas>${t(...branch.name)}</div>
        ${branch.ids.map(id => node(r,id)).join('')}</div>`).join('')}
      <p class="muted">${t('从左到右依次解锁，时代取已掌握的最高阶段。学校和实验室的有效等级越高，研发越快，基础速度最高 3 倍。','Unlock each branch from left to right. The highest tier known sets your age. Staffed, powered schools and labs increase base speed up to 3×.')}</p>
    </section>`;
    container.onclick = event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.research) topicDialog(button.dataset.research);
      if (button.id === 'open-licenses') licenses();
      if (button.id === 'pause-research') send(button,'pauseResearch',{ cityId:r.active.cityId, techId:r.active.techId },
        t('进度已保留，可在任意城市免费继续','Progress saved. Resume in any city for free.'), () => {});
    };
  }

  function topicDialog(id) {
    const city = current(), r = getState().research, topic = TECHS[id];
    const held = Object.hasOwn(r.held,id), known = r.known.includes(id), active = r.active?.techId === id;
    const cost = r.costs[id], discount = Math.round((1-cost.money/topic.cost.money)*100);
    const missing = facilityHint(city);
    const reason = known ? (r.licensed.includes(id) ? t('已获得永久使用权，不可转授。','Permanently licensed. Cannot be sublicensed.') : t('已完成自主研究。','Researched in-house.'))
      : active ? t('正在研究','Research in progress')
      : topic.requires && !r.known.includes(topic.requires) ? t('请先掌握','Requires')+' · '+name(topic.requires)
      : r.active ? t('请先搁置当前项目','Put the current project on hold first')
      : missing ? t('本城还需建成','Complete here')+' · '+missing
      : busy() ? t('世界暂停或城池施工中','World paused or city under construction') : '';
    const seconds = Math.ceil(topic.seconds - (held ? r.held[id] : active ? r.active.progress : 0));
    openDialog(`<div data-no-i18n><h2>${name(id)} · ${t(...ERAS[topic.era])}</h2>
      <p>${t(...topic.effect)}</p>
      ${!known ? `<div class="detail-row">${t('剩余标准工时','Base time left')}<b>${seconds} ${t('秒','s')}</b></div>` : ''}
      ${!known && !active && !held ? `<h3 class="spaced">${escape(city.name)} · ${t('立项消耗 / 库存','Cost / in stock')}</h3>
        ${Object.entries(cost).map(([k,v]) => `<div class="detail-row">${resource(k)}<b class="${v>city.stock[k]?'danger':''}">${v} / ${number(city.stock[k])}</b></div>`).join('')}
        ${discount ? `<p class="muted">${t('技术普及，资金费用已减免','Adoption discount on funding')} ${discount}%</p>` : ''}
        <p class="muted">${t('立项时一次扣除。学校和实验室需持续供电并配备人员，搁置后可免费继续。','Pay once to begin. Keep the school and lab powered and staffed. Resume held projects at no extra cost.')}</p>` : ''}
      ${reason ? `<div class="notice">${reason}</div>` : `<button class="primary full" id="start-research">${held?t('免费继续研究','Resume for free'):t('开始研究','Start research')}</button>`}
      ${canPost(r).includes(id) ? `<button class="outline full" id="offer-license">${t('发布授权报价','Offer a license')}</button>` : ''}
    </div>`);
    const start = $('#start-research'), offer = $('#offer-license');
    if (start) start.onclick = () => send(start,'startResearch',{ cityId:city.id,techId:id,expectedMoney:cost.money },t('研究已开始','Research started'));
    if (offer) offer.onclick = () => licenseForm(id);
  }

  function licenses() {
    const { research:r, user } = getState(), available = canPost(r);
    openDialog(`<section data-no-i18n class="research-licenses"><h2>${t('技术授权','Technology licensing')}</h2>
      <p class="muted">${t('仅自研科技可出售或互换。授权永久有效，不可转授，须先掌握前置科技。每份报价成交一次。','Sell or swap original research. A license is permanent, requires the preceding technology and cannot be sublicensed. Each offer closes after one trade.')}</p>
      <button id="offer-license" class="primary" ${!available.length || busy() ? 'disabled' : ''}>${t('发布授权报价','Offer a license')}</button>
      ${!available.length ? `<p class="muted">${t('没有可挂牌的自研科技。','No unlisted original research available.')}</p>` : ''}
      ${r.offers.map(offer => {
        const seller = cityBy(offer.cityId), own = user.id === offer.owner;
        return `<div class="research-listing row-between"><div><b>${name(offer.techId)} · ${term(offer)}</b>
          <small>${own?t('我的报价','My offer'):escape(seller?.ownerName)} · ${escape(seller?.name)}</small></div>
          <button class="outline" data-license="${offer.id}">${own?t('撤回','Withdraw'):t('查看','Review')}</button></div>`;
      }).join('') || `<p class="empty-state">${t('暂无公开报价','No public offers yet')}</p>`}
    </section>`);
    $('#offer-license').onclick = () => licenseForm(available[0]);
    for (const button of document.querySelectorAll('[data-license]')) {
      const offer = r.offers.find(o => o.id===button.dataset.license);
      button.onclick = () => offer.owner===user.id ?
        send(button,'cancelLicense',{cityId:offer.cityId,offerId:offer.id}, t('报价已撤回','Listing withdrawn'), licenses)
        : reviewLicense(offer);
    }
  }

  function reviewLicense(offer) {
    const s = getState(), r = s.research, city = current(), seller = cityBy(offer.cityId);
    if (!seller || !r.offers.some(o => o.id === offer.id)) {
      ui.toast(t('报价已失效，列表已更新','Offer expired. Listings updated.'),true);
      return licenses();
    }
    const { techId, want, price } = offer, block = learningBlock(r, techId);
    const reason = block==='known' ? t('已掌握该科技','Already known')
      : block==='started' ? t('已立项，继续项目即可获得','Already funded. Resume your project to acquire this technology.')
      : block==='prerequisite' ? t('请先掌握','Requires')+' · '+name(TECHS[techId].requires)
      : want && (!r.known.includes(want) || r.licensed.includes(want)) ? t('未自主研究对方所需技术','You have not researched the requested technology yourself')
      : price > city.stock.money ? t('本城资金不足','Insufficient city funds')
      : playerPolicy(s,city,seller.owner).embargo || playerPolicy(s,seller,city.owner).embargo ? t('双方存在禁运限制','Trade embargo in effect')
      : busy() ? t('世界暂停或城池施工中','World paused or city under construction') : '';
    openDialog(`<div data-no-i18n><h2>${t('取得授权','Acquire license')} · ${name(techId)}</h2>
      <p>${t(...TECHS[techId].effect)}</p>
      <div class="detail-row">${t('授权方','Licensor')}<b>${escape(seller.ownerName)} · ${escape(seller.name)}</b></div>
      <div class="detail-row">${escape(city.name)} · ${t('支付','Give')}<b>${want ? name(want)+' '+t('使用权','license') : number(price)+' '+t('资金','funds')}</b></div>
      ${reason ? `<div class="notice">${reason}</div>` : `<button class="primary full spaced" id="accept-license">${want?t('确认互换','Confirm exchange'):t('确认支付','Confirm payment')}</button>`}
      <button class="outline full spaced" id="back-licenses">${t('返回技术授权','Back to licenses')}</button></div>`);
    $('#back-licenses').onclick = licenses;
    const button = $('#accept-license');
    if (button) button.onclick = () => send(button,'acceptLicense',{cityId:city.id,offerId:offer.id,sellerId:offer.owner},t('已取得授权','License acquired'));
  }

  function licenseForm(initial) {
    const { research:r, settings } = getState(), city = current();
    const available = canPost(r), eligible = allIds.filter(id => !learningBlock(r,id));
    const min = Math.ceil(settings.trade.minUnitPrice), max = Math.floor(settings.trade.maxUnitPrice);
    const choices = (key, ids, selected) => `<div class="research-picks">${ids.map(id =>
      `<label><input type="radio" name="${key}" value="${id}" ${id===selected?'checked':''} required><span>${name(id)}</span></label>`).join('')}</div>`;
    openDialog(`<form id="license-form" data-no-i18n><h2>${t('发布授权报价','Offer a license')}</h2>
      <h3>${t('提供自研科技','Your original research')}</h3>${choices('techId',available,initial)}
      <div class="research-picks"><label><input type="radio" name="mode" value="sell" checked><span>${t('出售','Sell')}</span></label>
      <label><input type="radio" name="mode" value="swap" ${eligible.length?'':'disabled'}><span>${t('互换','Exchange')}</span></label></div>
      <label id="license-price">${escape(city.name)} · ${t('收取资金','Funds to receive')}<input name="price" type="number" min="${min}" max="${max}" step="1" required value="${Math.min(max,Math.max(min,100))}"></label>
      <div id="license-swap" hidden><h3>${t('希望获得','License wanted')}</h3>${choices('want',eligible,eligible[0])}</div>
      <p class="muted">${t('对方获得永久使用权。自行研究或获得目标科技时，相关互换报价自动撤回。','The recipient gets permanent use. Starting or acquiring the requested technology withdraws your exchange offers for it.')}</p>
      <button type="submit" class="primary full">${t('发布报价','Publish offer')}</button>
      <button type="button" class="outline full" id="back-licenses">${t('返回技术授权','Back to licenses')}</button>
    </form>`);
    const form = $('#license-form');
    $('#back-licenses').onclick = licenses;
    form.onchange = () => {
      const swap = form.elements.mode.value === 'swap';
      $('#license-price').hidden = form.elements.price.disabled = swap;
      $('#license-swap').hidden = !swap;
    };
    form.onsubmit = event => {
      event.preventDefault();
      const fields = new FormData(form), data = { cityId:city.id, techId:fields.get('techId') };
      if (fields.get('mode')==='swap') data.want = fields.get('want');
      else data.price = Number(fields.get('price'));
      send(form.querySelector('[type=submit]'),'offerLicense',data,t('报价已发布','License listed'),licenses);
    };
  }
  return { render };
}
