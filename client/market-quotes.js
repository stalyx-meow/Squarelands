// Quotes and history are read on demand, never recalculated in the browser.
// The preview and settlement both use the same quantity, route and fee model.
const ranges = {'1h':3600000,'1d':86400000,'1w':604800000};

export function installQuotes(ui) {
  const { $, t, act, api, item, getState, current, cityBy, name, escape, money, openDialog, bindForm, translate } = ui;

  function historyChart(history, range, now) {
    const series = [
      ['buy',t('商城买入','Shop buy')],
      ['sell',t('商城卖出','Shop sell')],
      ['player',t('玩家成交','Player trades')]
    ];
    const values = series.flatMap(([key])=>history[key].map(p=>p.priceCents));
    if (!values.length) return `<p class="muted">${t('这段时间还没有成交记录。','No trades in this period yet.')}</p>`;
    const low = Math.min(...values), high = Math.max(...values);
    const span = high - low || 1;
    const x = point => Math.max(0, Math.min(100, 100 - 100*(now-point.at)/ranges[range])).toFixed(2);
    const y = point => (low===high?50:95-90*(point.priceCents-low)/span).toFixed(2);
    const paths = series.map(([key])=>{
      const points = history[key];
      if (!points.length) return '';
      const line = points.map(p=>`${x(p)},${y(p)}`).join(' ');
      // Single transactions get a dot. Never extrapolate a price to an empty period.
      const dots = points.map(p=>{
        const at = new Date(p.at).toLocaleString(t('zh-CN','en'));
        return `<circle cx="${x(p)}" cy="${y(p)}" r=".01" vector-effect="non-scaling-stroke"><title>${at} · ${money(p.priceCents/100)} · ${t('成交量','Volume')} ${p.amount}</title></circle>`;
      }).join('');
      return `<g class="history-${key}"><polyline points="${line}" vector-effect="non-scaling-stroke"/>${dots}</g>`;
    }).join('');
    const legend = series.map(([key,label])=>{
      const recent = history[key].at(-1);
      return `<span class="history-${key}">${label} <b>${recent?money(recent.priceCents/100):'—'}</b></span>`;
    }).join('');
    const start = {'1h':t('1 小时前','1 h ago'),'1d':t('1 天前','1 day ago'),'1w':t('7 天前','7 days ago')};
    return `<div class="history-legend">${legend}</div>
      <div class="history-chart">
        <div class="history-axis">${low===high?`<span>${money(low/100)}</span>`:`<span>${money(high/100)}</span><span>${money(low/100)}</span>`}</div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="${t('成交单价走势','Unit price history')}">${paths}</svg>
        <div class="row-between"><span>${start[range]}</span><span>${t('当前模拟时间','Simulation time')}</span></div>
      </div>`;
  }

  function priceHistory(form, resource) {
    const plot = form.querySelector('.history-plot');
    let request = 0;
    async function load(range) {
      const seq = ++request;
      for (const b of form.querySelectorAll('[data-range]')) b.setAttribute('aria-pressed',String(range===b.dataset.range));
      plot.textContent = t('正在读取成交记录…','Loading history…');
      try {
        const {result} = await api('/api/action',{action:'priceHistory',resource,range});
        if (seq===request && form.isConnected) plot.innerHTML = historyChart(result,range,getState().serverTime);
      } catch(error) {
        if (seq===request && form.isConnected) plot.innerHTML = translate(error.message);
      }
    }
    for (const b of form.querySelectorAll('[data-range]')) b.onclick=()=>load(b.dataset.range);
    load('1h');
  }

  function quoteRow(row, index, selected) {
    const shop = row.kind==='shop', bid = row.kind==='bid';
    const source = cityBy(row.cityId);
    const mode = {air:t('航空','Air'),sea:t('海运','Sea'),rail:t('铁路','Rail'),road:t('普通','Road')};
    const origin = shop ? t('官方商城','Official shop') : escape(source?.name);
    const carrier = shop ? t('即时交付','Instant') : `${mode[row.mode]||''} · ${row.seconds} s · ${row.workers} ${t('人','crew')}`;
    const priced = Number.isFinite(row.total);
    return `<button type="button" class="trade-quote" data-quote="${index}" aria-pressed="${selected}" ${row.error?'disabled':''}>
      <span><b>${origin}</b>${shop?'':`<small>${escape(source?.ownerName)}</small>`}</span>
      ${priced?`<span>${t('货款','Goods')} ${money(row.goods)} · ${t('运费','Freight')} ${money(row.freight)} · ${t('服务费','Service')} ${money(row.serviceFee||0)} · ${t('关税','Tariff')} ${money(row.tariff)}
        <small>${carrier}</small></span>
      <span>${selected?'✓ ':''}${bid?t('净得','Net'):t('到岸价','Landed')} <b>${money(row.total)}</b>
        <small>${t('单价','Unit price')} ${money(row.priceCents/100)}</small></span>`:''}
      ${row.error?`<span class="danger">${translate(row.error)}</span>`:''}
    </button>`;
  }

  function open(key, offer) {
    const city = current(), bid = offer?.kind==='bid', compare = !offer;
    const heading = compare?t('比价与行情','Prices & trends'):bid?t('向求购单供货','Fill a buy order'):t('购买现货','Buy spot goods');
    const room = Math.floor(city.rooms[key]);
    const max = Math.min(getState().settings.trade.maxAmount,offer?.amount??Infinity);
    const qty = Math.max(1,Math.min(max,offer?.amount??20,bid?Math.floor(city.stock[key]):room));
    openDialog(`<form id="market-order" data-no-i18n>
      <h2>${heading} · ${name(key)}</h2>
      <div class="quote-controls">
        <div>${item(key)}<small>${escape(city.name)} · ${bid?t('持有','Owned'):t('可接收','Room')} ${money(bid?Math.floor(city.stock[key]):room)}</small></div>
        <label>${t('数量','Units')}<input required name="amount" type="number" inputmode="numeric" min="1" step="1" max="${max}" value="${qty}"></label>
        <button type="button" id="refresh-quotes" class="outline">${t('刷新报价','Refresh')}</button>
      </div>
      ${compare?`<div class="row-between">
        <small>${t('仅比较可一次购足的现货与商城报价','Full-quantity offers and the shop')}</small>
        <div class="trade-filter"><button type="button" data-sort="total" aria-pressed="true">${t('到岸价 ↑','Cost ↑')}</button><button type="button" data-sort="seconds" aria-pressed="false">${t('耗时 ↑','Time ↑')}</button></div>
      </div>`:`<p class="muted">${t('订单剩余','Remaining')} ${money(offer.amount)} · ${bid?t('你承担运费、服务费、关税与运输用工。','You cover freight, fees, tariffs and crew.'):t('买方承担运费、服务费、关税与运输用工。','Buyer covers freight, fees, tariffs and crew.')}</p>`}
      <div id="market-quotes" aria-live="polite"></div>
      <p id="market-approval"></p>
      <p id="market-loss" class="danger" role="alert" hidden>${t('运费、服务费和关税已达到或超过货款。继续供货将没有净收入，并可能产生亏损。','Freight, fees and tariffs meet or exceed the payment. You could lose funds by supplying this order.')}</p>
      <p id="market-updated" role="alert" class="danger"></p>
      <button class="primary full" type="submit" id="buy-offer" disabled>${bid?t('确认供货','Confirm supply'):t('确认购买','Confirm purchase')}</button>
      <section class="trade-history">
        <div class="row-between">
          <h3>${t('价格走势','Price history')}</h3>
          <div class="trade-filter">${[['1h',t('1 小时','1 h')],['1d',t('1 天','1 d')],['1w',t('1 周','1 wk')]].map(([range,label])=>`<button type="button" data-range="${range}">${label}</button>`).join('')}</div>
        </div>
        <div class="history-plot" aria-live="polite"></div>
        <small>${t('商城显示买卖报价，玩家显示按成交量加权的平均单价。','Shop quotes and volume-weighted player prices.')}</small>
      </section>
    </form>`);
    const form = $('#market-order'), input = form.elements.amount, list = $('#market-quotes');
    let quotes = [], chosen, sort = 'total', request = 0, timer;
    function draw() {
      quotes.sort((a,b)=>Number(!!a.error)-Number(!!b.error)||a[sort]-b[sort]||a.total-b.total);
      list.innerHTML = quotes.map((row,i)=>quoteRow(row,i,row===chosen)).join('') || t('暂无报价。','No quotes.');
    }
    async function load(seq, amount) {
      if (seq!==request || !form.isConnected || !form.closest('dialog').open) return;
      try {
        const { result } = await api('/api/action',{action:'quoteMarket',cityId:city.id,resource:key,amount,offerId:offer?.id});
        if (seq!==request || !form.isConnected || !form.closest('dialog').open) return;
        quotes = result.map(row=>({...row,remaining:getState().offers.find(o=>o.id===row.offerId)?.amount}));
        if (!compare || quotes.length===1) chosen = quotes.find(o=>!o.error);
        draw();
        check();
      } catch (error) {
        if (seq===request && form.isConnected) list.innerHTML = translate(error.message);
      }
    }
    function refresh(delay) {
      const seq = ++request;
      clearTimeout(timer);
      quotes = [];
      chosen = null;
      list.textContent = input.validity.valid ? t('计算路线与费用…','Checking routes and fees…') : t(`请输入 1 至 ${max} 的整数。`,`Enter 1 to ${max} units.`);
      check();
      if (input.validity.valid) timer=setTimeout(()=>load(seq,input.valueAsNumber),delay);
    }
    const check = bindForm('#market-order',()=>{
      const qty = input.valueAsNumber, visible = current().id===city.id && input.validity.valid;
      const selected = chosen && visible && chosen.amount===qty;
      const live = selected && (chosen.kind==='shop' ? getState().shop.buyCents[key]===chosen.priceCents :
        getState().offers.some(o=>o.id===chosen.offerId && o.amount===chosen.remaining && o.amount>=qty));
      form.querySelector('#market-updated').textContent = selected && !live?t('报价已变化，请刷新。','Quote changed. Please refresh.'):'';
      form.querySelector('#market-loss').hidden = !live || !bid || chosen.total>0;
      form.querySelector('#market-approval').textContent = live
        ? `${bid?t('预计净得','Net proceeds'):t('预计支付','Total cost')} ${money(chosen.total)} · ${name(key)} × ${money(qty)}`
        : !selected && quotes.some(q=>!q.error) ? t('请选择一份报价。','Choose a quote.') : '';
      return live;
    }, p => {
      const args = {cityId:city.id,amount:Number(p.amount),expectedCents:chosen.priceCents};
      return chosen.kind==='shop'
        ? act('shop',{...args,resource:key,side:'buy'},t('交易完成','Trade completed'))
        : act('buyOffer',{...args,offerId:chosen.offerId,expectedTotal:chosen.total,expectedRemaining:chosen.remaining,
          expectedMode:chosen.mode,expectedService:chosen.serviceFee,expectedTariff:chosen.tariff,expectedWorkers:chosen.workers,expectedSeconds:chosen.seconds},t('货物已发车','Goods dispatched'));
    });
    input.oninput = ()=>refresh(220);
    $('#refresh-quotes').onclick=()=>refresh(0);
    list.onclick = e=>{
      const b = e.target.closest('[data-quote]');
      if (!b || b.disabled) return;
      chosen=quotes[Number(b.dataset.quote)];
      draw();
      list.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
      check();
    };
    for (const b of form.querySelectorAll('[data-sort]')) b.onclick=()=>{
      sort=b.dataset.sort;
      for (const other of form.querySelectorAll('[data-sort]')) other.setAttribute('aria-pressed',String(other===b));
      if (quotes.length) draw();
    };
    refresh(0);
    priceHistory(form,key);
  }
  return {open};
}
