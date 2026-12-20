import { installContracts } from './market-contracts.js';
import { installQuotes } from './market-quotes.js';
import { storageBuilding } from '../shared/storage.js';
import { RESOURCES } from '../shared/config.js';
import { alliancePrice } from '../shared/politics.js';
import { payment, priceCents } from '../shared/money.js';

const groups = [
  ['民生', 'Essentials', ['food','goods','vegetables','meat','meatProducts','clothing','water','power']],
  ['建材', 'Materials', ['wood','stone','iron','copper','gold','silver','rare','fuel']],
  ['原料', 'Raw goods', ['ironOre','copperOre','goldOre','silverOre','rareOre','coal','oil']],
  ['工业品', 'Industry', ['steel','machinery','chips','equipment']]
];
const tabs = [
  ['shop','商城','Shop'], ['spot','现货','Spot'], ['bid','求购','Bids'],
  ['capacity','未来产能','Futures'], ['contracts','我的合约','Contracts'], ['trades','成交记录','History']
];

const emergency = (shop,key) => (key==='water'||key==='food') && !shop.stock[key];

function shopQuote(state, city, key, buy) {
  const { trade } = state.settings;
  const cents = (buy?state.shop.buyCents:state.shop.sellCents)[key];
  const budget = cents ? Math.floor(city.stock.money) * 100 / cents : Infinity;
  const available = emergency(state.shop,key) ? trade.maxAmount : state.shop.stock[key];
  const limit = buy ? Math.min(available, city.rooms[key], budget) : city.stock[key];
  return { cents, max: Math.max(0, Math.floor(Math.min(limit, trade.maxAmount))) };
}

export function installMarket(ui) {
  const { $, escape, number, act, openDialog, closeDialog, getState, current, language, cityBy, now, startFound } = ui;
  const t = (zh,en) => language()==='en' ? en : zh;
  const name = k => {
    const label = RESOURCES[k][0];
    return t(label, globalThis.SquarelandsI18n.entries[label] || label);
  };
  const money = n => (n||0).toLocaleString(t('zh-CN','en'),{maximumFractionDigits:2});
  const translate = text => escape(globalThis.SquarelandsI18n.translate(text,language()));
  const item = key => `<strong class="trade-item">${resourceIcon(key)}${name(key)}</strong>`;
  const price = cents => (cents / 100).toFixed(2).replace(/\.00$/, '');
  const timeLeft = stamp => {
    const seconds = Math.max(0, Math.ceil((stamp - now()) / 1000));
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0');
  };
  const empty = text => `<div class="empty-state">${text}</div>`;
  const goods = () => {
    const order = groups.flatMap(g => g[2]), {prices} = getState().settings;
    return [...new Set([...order,...Object.keys(prices)])].filter(k => Object.hasOwn(prices,k));
  };
  let tab = 'shop', group = -1, mine = false, owner = null, updateDialog = null, previous = null;

  const marketUI = {...ui,t,money,item,name,translate,timeLeft,empty,bindForm};
  const agreements = installContracts(marketUI), quotes = installQuotes(marketUI);

  function render() {
    const panel = $('#market-panel'), city = current(), state = getState();
    if (owner !== state.user.id) {
      owner = state.user.id;
      tab = 'shop';
      group = -1;
      mine = false;
      updateDialog = null;
    }
    if (!city) {
      panel.innerHTML = `<div class="empty-state" data-no-i18n>
        ${t('建成第一座城后即可参与贸易。','Found your first city to start trading.')}<br>
        <button class="primary spaced" data-go="found">${t('选择新城位置','Choose a site')}</button></div>`;
      panel.onclick = e => { if (e.target.closest('[data-go=found]')) startFound(); };
      return;
    }

    const {rules,economy} = state.settings;
    const shop = tab==='shop', futures = tab==='capacity', bids = tab==='bid';
    const summary = shop
      ? t('价格随库存浮动 · 距补货','Stock-based prices · Restock in') + ' ' + timeLeft(state.shop.refreshAt)
      : tab==='contracts' ? t('按签约时间从新到旧','Most recent agreements first')
      : tab==='trades' ? t('现货与求购成交，按时间倒序','Spot and bid fills, newest first')
      : futures ? t(`每期 ${rules.cycleSeconds} 秒，卖方付运费并缴纳 ${economy.collateralRate*100}% 保证金。`,
                    `Every ${rules.cycleSeconds}s. Seller pays freight and posts ${economy.collateralRate*100}% collateral.`)
      : bids ? t('买方预付货款，供货方承担运输。可分批供货。','Buyer prepays. Suppliers cover transport and can fill in batches.')
      : t('卖方托管现货，买方承担运输。可分批购买。','Seller reserves goods. Buyers cover transport and can buy in batches.');
    const html = `<div class="trade" data-no-i18n>
      <div class="trade-top">
        <div class="tabs" id="market-tabs">${tabs.map(([key,zh,en]) =>
          `<button data-market-tab="${key}" class="${tab===key?'active':''}" aria-pressed="${tab===key}">${t(zh,en)}</button>`).join('')}</div>
        <button class="primary" id="publish-offer" ${city.readyAt||state.paused?'disabled':''}>＋ ${bids?t('发布求购','Post bid'):t('发布订单','Post offer')}</button>
      </div>
      <div class="trade-info">
        <strong>${escape(city.name)} · ${t('资金','Funds')} ${money(city.stock.money)}</strong>
        <span>${city.readyAt ? t('城池建设中，建成后可交易','Trading opens after construction') : summary}</span>
      </div>
      ${tab==='contracts' ? '' : `<div class="trade-filter">
        ${[[t('全部','All')],...groups].map(([zh,en],i) =>
          `<button data-group="${i-1}" aria-pressed="${group===i-1}">${t(zh,en||zh)}</button>`).join('')}
        ${shop || tab==='trades' ? '' : `<button data-mine aria-pressed="${mine}">${t('我的挂单','My listings')}</button>`}
      </div>`}
      <div id="market-body">${shop ? shopList(city) : tab==='contracts' ? agreements.list() : tab==='trades' ? tradeList() : offerList(city)}</div>
    </div>`;

    // Skip identical markup and restore keyboard focus across real stock updates.
    const focus = panel.contains(document.activeElement) ? document.activeElement : null;
    const buttons = node => [...node.querySelectorAll('button')];
    const index = focus ? buttons(panel).indexOf(focus) : -1;
    if (previous !== html || !panel.querySelector('.trade')) {
      const expanded = new Map([...panel.querySelectorAll('details[open]')].map(d=>[d.dataset.contractHistory,d.scrollTop]));
      panel.innerHTML = html;
      if (tab==='contracts') agreements.bindHistory(panel,expanded);
      previous = html;
      const next = buttons(panel)[index];
      if (next && next.outerHTML === focus?.outerHTML) next.focus({preventScroll:true});
    }
    panel.onclick = onClick;
    if (updateDialog) updateDialog();
  }

  function onClick(e) {
    const button = e.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (data.marketTab) {
      tab = data.marketTab;
      group = -1;
      mine = false;
      $('#market-panel').scrollTop = 0;
      render();
    } else if ('group' in data) {
      group = Number(data.group);
      render();
    } else if ('mine' in data) {
      mine = !mine;
      render();
    } else if (button.id === 'publish-offer') offerDialog();
    else if (data.shop) shopDialog(data.shop, data.side);
    else if (data.compare) quotes.open(data.compare);
    else if (data.renew) agreements.renew(data.contract,data.renew);
    else if (data.offer) {
      const offer = getState().offers.find(o => o.id === data.offer);
      if (!offer) return;
      if (offer.owner===owner || offer.kind==='capacity') orderDialog(offer);
      else quotes.open(offer.resource,offer);
    }
  }

  const matches = k => group === -1 || groups[group][2].includes(k);
  const compare = key => `<button class="trade-compare" data-compare="${key}">
    <svg aria-hidden="true" viewBox="0 0 18 16" width="17" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 1v14h16M4 10l4-5 3 3 5-6"/></svg>
    ${t('比价与行情','Compare')}</button>`;

  function shopList(city) {
    const state = getState();
    return `<div class="trade-row trade-head">
      <span>${t('物资','Resource')}</span><span>${t('商城库存','Shop stock')}</span><span>${t('持有','Owned')}</span>
      <span>${t('买入单价','Buy price')}</span><span>${t('卖出单价','Sell price')}</span><span>${t('市场','Market')}</span>
    </div>` + goods().filter(matches).map(key => {
      const action = buy => {
        const { cents, max } = shopQuote(state, city, key, buy);
        const verb = buy ? t('买入','Buy') : t('卖出','Sell');
        const reason = city.readyAt ? t('建设中','Under construction')
          : !buy ? t('无库存','No stock')
          : state.shop.stock[key]<1 && !emergency(state.shop,key) ? t('售罄','Sold out')
          : city.rooms[key]<1 ? t('已满仓','Full')
          : t('余额不足','Low funds');
        const off = !max || city.readyAt;
        return `<button class="outline" data-shop="${key}" data-side="${buy?'buy':'sell'}"
            ${off ? 'disabled' : ''} title="${off && buy && city.rooms[key]<1 ? globalThis.SquarelandsI18n.translate(state.settings.buildings[storageBuilding(key)].name,language()) : off?reason:verb+' '+name(key)}">
            ${off ? reason : verb} <b>${price(cents)}</b></button>`;
      };
      return `<div class="trade-row">
        ${item(key)}
        <span><small>${t('库存','Shop')}</small>${emergency(state.shop,key)?`<span class="tag">${t('应急','Reserve')}</span>`:`${number(state.shop.stock[key])} <em>/ ${number(state.shop.target[key])}</em>`}</span>
        <span><small>${t('持有','Own')}</small>${number(city.stock[key])}</span>
        ${action(true)}${action(false)}${compare(key)}
      </div>`;
    }).join('');
  }

  function credit(ownerId) {
    const record = getState().tradeCredit?.[ownerId];
    if (!record) return t('暂无履约记录','No track record');
    return t(`全额 ${record.full} · 部分 ${record.partial} · 违约 ${record.defaults}`,
      `Full ${record.full} · Partial ${record.partial} · Default ${record.defaults}`);
  }

  function offerList(city) {
    const state = getState(), bid = tab==='bid', future = tab==='capacity';
    const offers = state.offers.filter(o => o.kind===tab && matches(o.resource) && (!mine || o.owner===owner));
    if (!offers.length) return empty(t('暂无符合条件的订单。','No matching offers.'));
    return offers.map(o => {
      const own = o.owner===owner, cents = bid ? o.priceCents : alliancePrice(state,o,owner);
      const cost = bid ? o.escrow : payment(o.amount,cents) * o.cycles;
      const origin = cityBy(o.cityId);
      const held = bid ? t('托管货款','Escrow') : own && !future ? t('剩余货值','Value') : t('总货款','Total');
      return `<article class="trade-offer">
        <div>${item(o.resource)}<small>${escape(origin?.ownerName??o.seller)} · ${escape(origin?.name)}</small>
          ${future?`<small>${credit(o.owner)}</small>`:''}
          ${o.expiresAt?`<small>${t('到期','Expires in')} ${timeLeft(o.expiresAt)}</small>`:''}</div>
        <div>${future?t('每期','Per cycle'):t('剩余','Open')} <b>${number(o.amount)}${future?' × '+o.cycles+t(' 期',' cycles'):' / '+number(o.originalAmount??o.amount)}</b>
          <small>${bid?t('求购单价','Bid price'):t('单价','Unit price')} ${price(cents)}</small></div>
        <div>${held} <b>${money(cost)}</b>
          ${future?`<small>${o.allowPartial?t('允许部分履约','Partial allowed'):t('须全额履约','Full delivery only')}</small>`:''}
          ${own && future?`<small>${t('保证金','Collateral')} ${money(o.collateral)}</small>`:''}
          ${!own && !bid && city.rooms[o.resource]<o.amount?`<small class="danger">${translate(state.settings.buildings[storageBuilding(o.resource)].name)} · ${t('可接收','Room')} ${number(city.rooms[o.resource])}</small>`:''}
        </div>
        <div class="trade-offer-actions">
          ${!bid && !future && !own?compare(o.resource):''}
          <button class="outline" data-offer="${escape(o.id)}" ${!own && city.readyAt ? 'disabled' : ''}>${own?t('撤单','Cancel'):bid?t('供货','Supply'):t('购买','Buy')}</button>
        </div>
      </article>`;
    }).join('');
  }

  function tradeList() {
    const fills = getState().trades.filter(row=>matches(row.resource));
    if (!fills.length) return empty(t('暂无符合条件的成交记录。','No matching trades.'));
    return fills.map(row=>{
      const from = cityBy(row.seller), to = cityBy(row.buyer), bid = row.kind==='bid';
      const total = row.goods + (bid?-1:1)*(row.freight+(row.serviceFee||0)+row.tariff);
      const date = new Date(row.at).toLocaleString(t('zh-CN','en'),{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
      return `<article class="trade-fill">
        <div>${item(row.resource)}<small>${bid?t('求购','Bid'):t('现货','Spot')} × ${number(row.amount)}</small></div>
        <div><b>${escape(from?.name??row.sellerName??'—')} → ${escape(to?.name??row.buyerName??'—')}</b><small>${date}</small></div>
        <div>${t('货款','Goods')} ${money(row.goods)}
          <small>${t('运费','Freight')} ${money(row.freight)} · ${t('服务费','Service')} ${money(row.serviceFee||0)} · ${t('关税','Tariff')} ${money(row.tariff)}</small></div>
        <div>${bid?t('供货方净得','Seller net'):t('买方支出','Buyer paid')} <b>${money(total)}</b></div>
      </article>`;
    }).join('');
  }

  function bindForm(id, update, submit) {
    const form = $(id), button = form.querySelector('[type=submit]');
    let busy = false;
    const check = () => {
      if (!form.isConnected || !form.closest('dialog')?.open) {
        if (updateDialog===check) updateDialog = null;
        return;
      }
      const valid = update(form);
      button.disabled = busy || !valid || getState().paused;
    };
    form.oninput = check;
    form.onsubmit = async e => {
      e.preventDefault();
      check();
      if (button.disabled) return;
      busy = button.disabled = true;
      const ok = await submit(Object.fromEntries(new FormData(form)));
      busy = false;
      if (ok && form.isConnected) closeDialog();
      else check();
    };
    updateDialog = check;
    check();
    return check;
  }

  function shopDialog(key, side) {
    const city = current(), buy = side==='buy';
    const initial = shopQuote(getState(), city, key, buy);
    const verb = buy ? t('买入','Buy') : t('卖出','Sell');
    openDialog(`<form id="shop-form" data-no-i18n>
      <h2>${verb} ${name(key)}</h2>
      <p>${escape(city.name)} · ${t('单价','Unit price')} ${price(initial.cents)} · ${t('即时交付','Instant delivery')}</p>
      ${buy&&emergency(getState().shop,key)?`<p class="tag">${t('商城售罄，使用应急供应。','Shop sold out. Emergency supply available.')}</p>`:''}
      <label>${t('交易数量','Quantity')}
        <input name="amount" type="number" inputmode="numeric" min="1" step="1" value="${Math.min(20,initial.max)}" required>
      </label>
      <div class="trade-amounts">${[1,10,50,'max'].map(n =>
        `<button class="outline" type="button" data-amount="${n}">${n==='max'?t('最大','Max'):n}</button>`).join('')}</div>
      <div class="form-note" id="shop-total" aria-live="polite"></div>
      <button class="primary full" type="submit">${t('确认交易','Confirm trade')}</button>
    </form>`);
    const form = $('#shop-form');
    form.onclick = e => {
      const b = e.target.closest('[data-amount]');
      if (!b) return;
      form.elements.amount.value = b.dataset.amount === 'max' ? form.elements.amount.max : b.dataset.amount;
      updateDialog();
    };
    bindForm('#shop-form', () => {
      const c = current(), { cents, max } = shopQuote(getState(), c, key, buy);
      const input = form.elements.amount, n = input.valueAsNumber;
      input.max = max;
      for (const b of form.querySelectorAll('[data-amount]')) {
        b.disabled = b.dataset.amount === 'max' ? !max : Number(b.dataset.amount)>max;
      }
      const total = $('#shop-total');
      if (c.id!==city.id || cents!==initial.cents) {
        total.textContent = t('交易条件已变，请重新选择。','Trade terms changed. Please reopen the order.');
        return false;
      }
      if (!input.validity.valid) {
        total.textContent = max ? t(`请输入 1 到 ${max} 的整数。`,`Enter a whole number from 1 to ${max}.`) : t('可交易数量为 0。','No units available.');
        return false;
      }
      const cost = buy ? payment(n,cents) : Math.floor(n*cents/100);
      total.innerHTML = `<strong>${buy?t('预计支付','Total cost'):t('预计获得','Proceeds')} ${number(cost)}</strong>
        <div>${t('库存','Stock')} ${number(c.stock[key])} → ${number(c.stock[key]+(buy?n:-n))} / ${number(c.capacities[key])}</div>
        <div>${t('资金','Funds')} ${money(c.stock.money)} → ${money(c.stock.money+(buy?-cost:cost))}</div>`;
      return true;
    }, p => act('shop',{cityId:city.id,resource:key,side,amount:Number(p.amount),expectedCents:initial.cents},t('交易完成','Trade completed')));
  }

  function offerDialog() {
    const city = current(), {trade, rules, prices} = getState().settings;
    const categoryIndex = Math.max(0,group);
    const keys = i => groups[i][2].filter(k=>k!=='power' && Object.hasOwn(prices,k));
    const selected = keys(categoryIndex).find(k=>city.stock[k]>=1) || keys(categoryIndex)[0];
    const suggest = key => Math.max(trade.minUnitPrice, Math.min(trade.maxUnitPrice, prices[key]));
    const kind = ['capacity','bid'].includes(tab)?tab:'spot';
    openDialog(`<form id="offer-form" data-no-i18n>
      <h2>${t('发布贸易订单','Post an offer')}</h2>
      <div class="trade-kind" role="group" aria-label="${t('订单类型','Order type')}">
        ${[['spot',t('出售现货','Sell stock')],['bid',t('发布求购','Buy order')],['capacity',t('未来产能','Futures')]].map(([k,label])=>
          `<button type="button" data-trade-kind="${k}" aria-pressed="${kind===k}">${label}</button>`).join('')}
      </div>
      <input type="hidden" name="kind" value="${kind}">
      <input type="hidden" name="resource" value="${selected}">
      <div class="row-between trade-picker-head">
        <div class="trade-filter">${groups.map(([zh,en],i)=>`<button type="button" data-goods-group="${i}">${t(zh,en)}</button>`).join('')}</div>
        <strong id="order-city"></strong>
      </div>
      <div class="trade-picker" role="group" aria-label="${t('物资','Resource')}"></div>
      <div class="form-grid">
        <label><span id="offer-amount"></span><input name="amount" type="number" inputmode="numeric" min="1" max="${trade.maxAmount}" value="${Math.min(20,trade.maxAmount)}" required></label>
        <label><span id="unit-label"></span><input name="price" type="number" inputmode="decimal" min="${trade.minUnitPrice}" max="${trade.maxUnitPrice}" step="0.01" value="${suggest(selected)}" required></label>
        <div class="wide" id="cycles-label">
          <label>${t(`供货期数（每期 ${rules.cycleSeconds} 秒）`,`Cycles (${rules.cycleSeconds}s each)`)}
            <input name="cycles" type="number" min="1" max="${trade.maxCycles}" value="${Math.min(5,trade.maxCycles)}" required>
          </label>
          <label class="trade-partial"><input type="checkbox" name="allowPartial">
          ${t('允许部分履约，缺额按比例退款并赔付。','Allow partial deliveries with proportional refunds and penalties.')}</label>
        </div>
      </div>
      <div class="form-note" id="offer-summary" aria-live="polite"></div>
      <button class="primary full" type="submit">${t('发布订单','Post offer')}</button>
    </form>`);
    const form = $('#offer-form'), fields = form.elements;
    function picker(i) {
      for (const b of form.querySelectorAll('[data-goods-group]')) b.setAttribute('aria-pressed',String(+b.dataset.goodsGroup===i));
      form.querySelector('.trade-picker').innerHTML = keys(i).map(k=>
        `<button type="button" data-goods="${k}" aria-pressed="${k===fields.resource.value}">${resourceIcon(k)}<span>${name(k)}<small></small></span></button>`).join('');
    }
    picker(categoryIndex);
    form.onclick = event=>{
      const b = event.target.closest('button[type=button]');
      if (!b) return;
      if (b.dataset.tradeKind) {
        fields.kind.value = b.dataset.tradeKind;
        for (const button of form.querySelectorAll('[data-trade-kind]')) button.setAttribute('aria-pressed',String(button===b));
      } else if (b.dataset.goodsGroup) {
        picker(Number(b.dataset.goodsGroup));
      } else if (b.dataset.goods) {
        fields.resource.value = b.dataset.goods;
        fields.price.value = suggest(fields.resource.value);
        for (const button of form.querySelectorAll('[data-goods]')) button.setAttribute('aria-pressed',String(button===b));
      }
      updateDialog();
    };
    bindForm('#offer-form', () => {
      const c = current(), future = fields.kind.value==='capacity', bid = fields.kind.value==='bid', key = fields.resource.value;
      const total = $('#offer-summary');
      $('#cycles-label').hidden = fields.cycles.disabled = fields.allowPartial.disabled = !future;
      $('#order-city').textContent = (bid?t('收货城','Receive in'):t('发货城','Ship from'))+' · '+c.name;
      $('#offer-amount').textContent = name(key)+' · '+(future?t('每期数量','Per cycle'):t('数量','Quantity'));
      $('#unit-label').textContent = bid?t('求购单价上限','Bid price per unit'):t('出售单价','Ask price per unit');
      for (const b of form.querySelectorAll('[data-goods]')) {
        const resource = b.dataset.goods;
        b.querySelector('small').textContent = bid?t('可收 ','Room ')+number(c.rooms[resource]):t('持有 ','Own ')+number(c.stock[resource]);
      }
      if (c.id !== city.id || !form.checkValidity()) {
        total.textContent = t('请检查价格和数量。','Check price and quantity.');
        return false;
      }
      const n = fields.amount.valueAsNumber, cents = priceCents(fields.price.valueAsNumber);
      const value = bid ? n*cents/100 : payment(n,cents) * (future ? fields.cycles.valueAsNumber : 1);
      const collateral = Math.ceil(value * getState().settings.economy.collateralRate);
      const available = bid?c.stock.money>=value:future?c.stock.money>=collateral:c.stock[key]>=n;
      total.innerHTML = `<strong>${name(key)} · ${bid?t('托管货款','Escrow'):t('总货款','Order value')} ${money(value)}</strong><br>` +
        (future
          ? t(`冻结保证金 ${money(collateral)}，每期由你负责发货并支付运费。`,
              `Reserve ${money(collateral)} as collateral. You ship and pay freight each cycle.`)
          : bid ? t(`供货方承担运输。当前可接收 ${number(c.rooms[key])}，发货时复核仓储。撤单退还余额。`,
              `Supplier covers transport. Room for ${number(c.rooms[key])}, checked at dispatch. Cancel to reclaim the balance.`)
          : t(`托管 ${number(n)} 单位。当前持有 ${number(c.stock[key])}，买方负责运输。`,
              `Reserve ${number(n)} of ${number(c.stock[key])} in stock. Buyer handles freight.`)) +
        (available?'':`<div class="danger">${bid||future?t('资金不足','Insufficient funds'):t('库存不足','Not enough stock')}</div>`);
      return available;
    }, async p => {
      const ok = await act('offer',{cityId:city.id,...p,amount:Number(p.amount),price:Number(p.price),cycles:Number(p.cycles||1),
        allowPartial:p.allowPartial==='on'},t('订单已发布','Offer posted'));
      if (ok) { tab = p.kind; group = -1; mine = true; render(); }
      return ok;
    });
  }

  function orderDialog(o) {
    const city = current(), own = o.owner===owner, future = o.kind==='capacity';
    const cents = alliancePrice(getState(),o,owner), cost = payment(o.amount,cents)*o.cycles;
    const heading = own ? t('撤销订单','Cancel offer') : t('购买未来产能','Buy futures');
    const origin = escape(cityBy(o.cityId)?.name);
    const refund = o.kind==='spot'
      ? t(`退回剩余 ${number(o.amount)} 单位托管物资。`,`Return ${number(o.amount)} remaining units to the seller.`)
      : o.kind==='bid'
        ? t(`退回托管余额 ${money(o.escrow)}。`,`Return ${money(o.escrow)} in unused funds.`)
        : t(`退回保证金 ${money(o.collateral)}。`,`Refund ${money(o.collateral)} in collateral.`);
    const terms = o.allowPartial
      ? t('允许部分履约。卖方负责运输，未发货部分按比例退款并赔付。','Partial deliveries allowed. Seller covers freight. Refunds and penalties apply to the shortfall.')
      : t('须全额履约。卖方负责运输，未交付时退还当期货款并按约赔付。','Full deliveries required. Seller covers freight. Missed deliveries are refunded with a penalty.');
    openDialog(`<form id="market-order" data-no-i18n>
      <h2>${heading}</h2>
      <p>${origin}${own?'':' → '+escape(city.name)}</p>
      <p>${name(o.resource)} × ${number(o.amount)}${future?' × '+o.cycles+t(' 期',' cycles'):''} · ${t('单价','Unit price')} ${price(cents)}</p>
      <div class="form-note">
        ${own?refund:`<strong>${t('预付货款','Prepayment')} ${money(cost)}</strong><br>${terms}<br>${t('供应方信用','Supplier history')} · ${credit(o.owner)}`}
      </div>
      <p class="danger" role="alert"></p>
      <button id="${own?'cancel-offer':'buy-offer'}" class="primary full" type="submit">${own?t('确认撤单','Confirm cancellation'):t('确认购买','Confirm purchase')}</button>
    </form>`);
    bindForm('#market-order', form => {
      const state = getState(), listing = state.offers.find(v=>v.id===o.id);
      const valid = listing && current().id===city.id && listing.amount===o.amount && alliancePrice(state,listing,owner)===cents;
      form.querySelector('[role=alert]').textContent = valid ? '' : t('订单或价格已变化，请重新选择。','Offer or price changed. Please review again.');
      return valid;
    }, () => own
      ? act('cancelOffer',{cityId:o.cityId,offerId:o.id,expectedRemaining:o.amount},t('挂单已撤回','Offer canceled'))
      : act('buyOffer',{cityId:city.id,offerId:o.id,expectedCents:cents,expectedTotal:cost},t('合约已生效','Contract started')));
  }

  return {render};
}

// Shared 16px illustrations for the map, warehouse and market. Each sprite uses
// the same outline and lighting, with a tint per metal for raw and refined stock.
const metals = {
  iron:['#536888','#9aaec2','#dfeef5'], copper:['#8e493b','#e78b52','#ffd392'],
  gold:['#aa571e','#ffb21b','#ffec70'], silver:['#7992a4','#c8dfed','#f8ffff'],
  rare:['#643f8a','#af73dc','#f1c1ff'], coal:['#30303d','#454b65','#858da3'],
  stone:['#737284','#aba9b0','#dfdace']
};
const icons = new Map();
export function resourceIcon(key) {
  if (icons.has(key)) return icons.get(key);
  const ink = '#302d42', cream = '#fff9d3';
  const layer = (color,d) => `<path fill="${color}" d="${d}"/>`;
  let art;
  const metal = key.replace(/Ore$/,'');
  if (metals[metal]) {
    const [dark,base,light] = metals[metal];
    if (metal!==key || key==='stone' || key==='coal') {
      art = layer(ink,'M1 9H2V7H4V4H6V2H11V3H13V6H14V8H15V13H13V14H3V13H1Z')
        + layer(dark,'M2 10H4V8H5V5H7V3H10V4H12V7H13V9H14V12H12V13H4V12H2Z')
        + layer(base,'M2 10H4V8H5V5H7V3H10V4H12V7H10V9H7V12H2ZM10 9H13V11H10Z')
        + layer(light,'M5 6V5H7V3H10V4H8V6ZM2 10H4V8H7V9H5V11H2Z');
    } else {
      art = layer(ink,'M0 11H1V9H2V7H4V5H6V4H8V3H14V5H15V7H16V10H14V11H12V12H10V13H8V14H0Z')
        + layer(dark,'M1 12H2V10H3V8H5V6H7V5H9V4H13V6H14V8H15V9H13V10H11V11H9V12H7V13H1Z')
        + layer(base,'M1 11H2V9H3V8H6V10H7V13H1ZM8 8H10V7H12V6H13V8H11V9H9V10H8Z')
        + layer(light,'M3 7H5V6H7V5H9V4H13V5H11V6H9V7H7V8H3Z')
        + layer(cream,'M2 9H3V8H4V10H2Z');
    }
  } else if (key==='steel') {
    art = layer(ink,'M0 5H2V4H4V3H6V2H8V1H16V5H14V9H16V11H14V12H12V13H10V14H8V15H0V11H2V9H0Z')
      + layer('#426489','M4 8H7L13 5V9L6 13H4Z')
      + layer('#80abd1','M1 6H8V8H5V12H8V14H1V12H3V8H1ZM8 12L15 9V10L8 14Z')
      + layer('#c0e7fa','M2 5L8 2H15L8 6H2ZM8 7L15 3V4L8 8ZM1 12H5V13H1Z')
      + layer(cream,'M1 6H7V7H1ZM3 8H4V11H3Z');
  } else if (key==='machinery') {
    art = layer(ink,'M6 0H10V2H11V1H13V2H14V3H15V5H14V6H16V10H14V11H15V13H14V14H13V15H11V14H10V16H6V14H5V15H3V14H2V13H1V11H2V10H0V6H2V5H1V3H2V2H3V1H5V2H6Z')
      + layer('#bd5f24','M7 1H9V3H11V2H13V4H14V5H13V7H15V9H13V11H14V13H12V14H11V13H9V15H7V13H5V14H4V13H2V11H3V9H1V7H3V5H2V3H3V2H5V3H7Z')
      + layer('#ffb731','M7 1H9V3H11V2H12V3H13V5H12V7H14V8H12V10H11V11H10V12H8V14H7V12H5V13H4V12H2V11H3V9H1V7H3V5H2V3H3V2H5V3H7Z')
      + layer(cream,'M7 1H9V2H7ZM3 2H5V3H3ZM1 7H3V8H1ZM4 6H5V5H6V4H10V5H6V6H5V8H4Z')
      + layer(ink,'M5 6H6V5H10V6H11V10H10V11H6V10H5Z')
      + layer('#92aaba','M6 7H7V6H9V7H10V9H9V10H7V9H6Z');
  } else if (key==='equipment') {
    art = layer(ink,'M1 2H5V1H11V2H15V10H13V12H11V14H9V15H7V14H5V12H3V10H1Z')
      + layer('#f5ae38','M2 3H6V2H10V3H14V9H12V11H10V13H6V11H4V9H2Z')
      + layer('#277779','M3 4H6V3H10V4H13V9H11V10H10V11H9V12H7V11H6V10H5V9H3Z')
      + layer('#38ae9b','M3 4H6V3H8V11H6V10H5V9H3Z')
      + layer(cream,'M7 4H9V6H11V8H9V10H7V8H5V6H7Z');
  } else if (key==='chips') {
    art = layer(ink,'M2 2H14V14H2Z')
      + [4,7,10].map(p => layer('#c77b22',`M${p} 0h2v16h-2ZM0 ${p}h16v2H0Z`)).join('')
      + layer('#146455','M2 2H14V14H2Z')
      + layer('#2bc897','M3 3H13V4H4V12H3ZM5 12H7V13H5ZM12 5H13V7H12Z')
      + layer(ink,'M5 5H11V11H5Z')
      + layer('#6888b4','M6 6H10V10H6Z')
      + layer(cream,'M6 6H9V7H7V9H6ZM11 11H13V13H11Z');
  } else if (key==='money') {
    art = layer(ink,'M1 5H2V3H4V2H6V1H10V2H12V3H14V5H15V11H14V13H12V14H10V15H6V14H4V13H2V11H1Z')
      + layer('#d67b24','M2 5H3V4H4V3H6V2H10V3H12V4H13V5H14V11H13V12H12V13H10V14H6V13H4V12H3V11H2Z')
      + layer('#ffdd3e','M2 5H3V4H4V3H6V2H10V3H12V4H13V10H12V11H11V12H9V13H6V12H4V11H3V10H2Z')
      + layer('#c9741b','M5 5H6V4H10V5H11V10H10V11H6V10H5Z')
      + layer('#ffca24','M6 6H7V5H9V6H10V10H6Z')
      + layer(cream,'M3 5H4V4H6V5H5V6H4V7H3ZM6 2H9V3H6ZM7 6H8V9H7ZM11 10H12V11H11Z');
  } else if (key==='power') {
    art = layer(ink,'M7 0H14V2H13V3H12V4H11V6H15V8H14V9H13V10H12V11H11V12H10V13H9V14H8V15H7V16H4V14H5V12H6V10H1V8H2V7H3V6H4V5H5V3H6V2H7Z')
      + layer('#f39823','M8 1H13L9 7H14L5 15L8 9H2Z')
      + layer('#ffe238','M8 1H11L8 7H12L7 12L8 8H4Z')
      + layer(cream,'M8 2H10L6 7H5Z');
  } else if (key==='water'||key==='oil') {
    const water = key==='water';
    art = layer(ink,'M7 0H9V2H10V4H11V5H12V7H13V8H14V13H13V14H11V15H5V14H3V13H2V8H3V7H4V5H5V4H6V2H7Z')
      + layer(water?'#2473bf':'#3d3450','M3 8H4V7H5V5H6V4H7V2H9V4H10V5H11V7H12V8H13V12H12V13H10V14H6V13H4V12H3Z')
      + layer(water?'#53d3fb':'#585678','M3 8H4V7H5V5H6V4H7V2H9V4H10V6H11V11H10V12H8V13H6V12H4V11H3Z')
      + layer(water?'#e2ffff':'#c1bad7','M4 9H5V7H6V6H7V8H6V10H4ZM6 11H7V12H6Z');
  } else if (key==='wood') {
    art = layer(ink,'M1 7H2V6H4V5H5V4H7V3H9V2H13V3H14V4H15V9H14V10H12V11H11V12H9V13H7V14H6V15H2V14H1V13H0V8H1Z')
      + layer('#884730','M1 9H2V7H4V6H6V5H8V4H10V3H13V4H14V9H12V10H10V11H9V12H7V13H5V14H2V13H1Z')
      + layer('#cc7841','M4 6H6V5H8V4H10V3H13V4H11V5H9V6H7V7H4ZM8 9H10V8H12V7H14V8H12V9H10V10H8Z')
      + layer('#ffc370','M1 9H2V8H3V7H5V8H6V9H7V12H6V13H5V14H3V13H2V12H1Z')
      + layer('#ad572c','M2 9H3V8H5V9H6V12H5V13H3V12H2Z')
      + layer('#ffe39b','M3 9H5V12H3ZM7 5H9V6H7Z');
  } else if (key==='food') {
    art = layer(ink,'M1 14L4 11H3V9H2V5H5V6H6V2H9V4H10V2H12V1H15V6H13V7H15V10H13V11H11V13H6L3 16H1Z')
      + layer('#cf761d','M2 15L5 11H4V9H3V6H5V8H6V10L8 8H7V3H8V5H10V4H11V3H13V2H14V5H12V6H11L9 8H14V9H12V10H9V12H6L3 15Z')
      + layer('#ffe046','M3 6H5V9H4V8H3ZM7 3H8V5H9V7H7ZM11 4H12V3H14V5H11ZM10 8H14V9H10ZM6 11H9V12H6Z');
  } else if (key==='goods') {
    art = layer(ink,'M0 9H1V7H2V6H4V5H5V4H7V3H9V2H13V3H15V5H16V9H15V10H13V11H11V12H9V13H7V14H2V13H0Z')
      + layer('#b66725','M1 9H2V7H4V6H6V5H8V4H10V3H13V4H14V5H15V9H13V10H11V11H9V12H7V13H2V12H1Z')
      + layer('#f4ac3c','M1 9H2V7H4V6H6V5H8V4H10V3H13V4H14V5H15V7H13V8H11V9H9V10H7V11H5V12H2V11H1Z')
      + layer('#fff3ad','M3 8H4V7H5V8H6V10H5V9H3ZM6 6H7V5H8V6H9V8H8V7H6ZM9 4H10V3H11V4H12V6H11V5H9Z');
  } else if (key==='vegetables') {
    art = layer(ink,'M9 1H12V3H13V2H16V5H14V7H15V9H12V11H10V12H8V13H6V14H4V15H1V12H2V10H3V8H4V6H5V5H6V4H9Z')
      + layer('#de551d','M2 14V11H3V9H4V7H5V6H6V5H9V6H10V7H11V10H9V11H7V12H5V13Z')
      + layer('#ff992c','M2 13V11H3V9H4V7H5V6H6V5H9V8H7V9H6V10H5V11H4V12Z')
      + layer('#76ba42','M10 2H11V5H13V4H14V3H15V5H13V6H12V7H14V8H11V6H10Z')
      + layer(cream,'M5 7H7V8H5ZM3 10H4V11H3Z');
  } else if (key==='clothing') {
    art = layer(ink,'M4 2H6V3H10V2H12V3H14V4H15V5H16V8H15V9H12V15H4V9H1V8H0V5H1V4H2V3H4Z')
      + layer('#476fb4','M4 3H6V4H10V3H12V4H14V5H15V8H12V7H11V14H5V7H4V8H1V5H2V4H4Z')
      + layer('#80d3ed','M4 3H5V4H6V5H10V4H11V3H12V4H14V6H10V12H5V6H2V4H4Z')
      + layer(cream,'M5 5H6V6H10V5H11V7H5Z');
  } else if (key==='fuel') {
    art = layer(ink,'M3 1H12V3H14V15H2V4H3Z')
      + layer('#bc3c2e','M4 2H11V4H13V14H3V5H4Z')
      + layer('#f56c36','M4 5H12V12H4Z')
      + layer(ink,'M4 2H9V4H4ZM11 1H14V3H11Z')
      + layer('#ffdf70','M5 6H6V7H7V8H9V7H10V6H11V8H10V9H11V11H10V10H9V9H7V10H6V11H5V9H6V8H5Z');
  } else {
    const cooked = key==='meatProducts';
    art = layer(ink,'M0 7H1V5H3V3H5V2H10V3H12V5H13V8H15V9H16V12H15V14H11V13H10V11H8V12H6V13H2V12H1V11H0Z')
      + layer(cream,'M9 8H11V9H13V10H15V11H14V13H12V12H11V10H9Z')
      + layer(cooked?'#933d27':'#c43f4a','M1 7H2V5H4V4H5V3H10V4H11V5H12V8H10V10H8V11H6V12H2V11H1Z')
      + layer(cooked?'#de7436':'#fc7978','M1 7H2V5H4V4H5V3H10V4H11V6H9V7H7V9H5V11H2V10H1Z')
      + layer('#ffe0b9','M3 6H4V5H5V4H7V5H5V7H3ZM3 8H5V10H3Z');
  }
  const svg = `<svg class="resource-icon" width="24" height="24" viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges">${art}</svg>`;
  icons.set(key,svg);
  return svg;
}
