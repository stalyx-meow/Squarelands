// The seller and buyer act for the cities on the agreement, regardless of the
// currently selected city. A root observer gets the same read-only history.
export function installContracts(ui) {
  const { t, escape, getState, item, money, timeLeft, name, cityBy, openDialog, bindForm, translate } = ui;
  const decisions = {
    propose: () => t('发起续约','Propose renewal'),
    accept: () => t('同意续约','Accept renewal'),
    decline: () => t('拒绝续约','Decline renewal'),
    withdraw: () => t('撤回续约','Withdraw request')
  };
  const status = key => ({
    full:t('全额履约','Filled'), partial:t('部分履约','Partial'), default:t('违约','Default')
  })[key];
  const terms = ct => ct.renewal || ct.renewalTerms;
  function side(ct) {
    const id = getState().user.id;
    if (ct.sellerOwner===id) return ct.seller;
    if (ct.buyerOwner===id) return ct.buyer;
  }
  function actions(ct) {
    if (!terms(ct) || !side(ct) || ct.renewedId) return [];
    if (!ct.renewal) return ['propose'];
    return ct.renewal.by===getState().user.id ? ['withdraw'] : ['decline','accept'];
  }

  // A world may retain hundreds of agreements. Only build cycle rows where
  // the player opened a statement, preserving scroll position on refresh.
  function bindHistory(panel, expanded) {
    for (const details of panel.querySelectorAll('[data-contract-history]')) {
      const id = details.dataset.contractHistory;
      const fill = ()=>{
        if (!details.open || details.childElementCount>1) return;
        const ct = getState().contracts.find(c=>c.id===id);
        if (ct) details.insertAdjacentHTML('beforeend',cycleRows(ct));
      };
      if (expanded.has(id)) {
        details.open=true;
        fill();
        details.scrollTop=expanded.get(id);
      }
      details.ontoggle=fill;
    }
  }

  function cycleRows(ct) {
    return [...ct.history].reverse().map(h=>`<div class="trade-cycle">
      <b>${t(`第 ${h.cycle} 期`,`Cycle ${h.cycle}`)} · ${status(h.status)} · ${h.amount} / ${ct.amount}</b>
      <span>${t('货款','Paid')} ${money(h.paid)} · ${t('运费','Freight')} ${money(h.freight)}${h.serviceFee!=null?` · ${t('服务费','Service')} ${money(h.serviceFee)} · ${t('关税','Tariff')} ${money(h.tariff)}`:''}
      · ${t('退款','Refund')} ${money(h.refund)} · ${t('赔付','Penalty')} ${money(h.penalty)}</span>
      <small>${t('期末托管','Escrow left')} ${money(h.escrow)} · ${t('保证金','Collateral')} ${money(h.collateral)}${h.released?' · '+t('解冻','Released')+' '+money(h.released):''}</small>
      ${h.reason?`<small class="danger">${escape(t(h.reason,h.reasonEn || h.reason))}</small>`:''}
    </div>`).join('');
  }

  function row(ct) {
    const latest = ct.history?.at(-1), buttons = actions(ct);
    const active = ct.status==='active';
    const label = ct.waitingFor ? t('续约待生效','Renewal queued') : active ? t('下期交付 ','Next dispatch ') + timeLeft(ct.nextAt)
      : ct.status==='cancelled' ? t('已取消','Cancelled') : t('已结束','Finished');
    const seller = escape(cityBy(ct.seller)?.name ?? ct.sellerName);
    const buyer = escape(cityBy(ct.buyer)?.name ?? ct.buyerName);
    const total = ct.totalCycles ?? (ct.delivered + ct.defaults + (ct.partial || 0) + ct.remaining);
    const history = ct.history?.length ? `<details data-contract-history="${escape(ct.id)}">
      <summary>${t('逐期记录','Dispatch history')} · ${ct.history.length}</summary>
    </details>` : '';
    return `<article class="shipment trade-contract">
      <div class="row-between">${item(ct.resource)}
        <strong>${seller} → ${buyer}</strong>
        <span class="tag">${label}</span>
      </div>
      <p>${t('每期','Per cycle')} ${ct.amount} × ${money(ct.price)} · ${ct.allowPartial?t('允许部分履约','Partial delivery allowed'):t('须全额履约','Full delivery required')}
        · ${t('剩余','Remaining')} ${ct.remaining} / ${total} ${t('期','cycles')}</p>
      <div class="progress"><span style="width:${total?Math.round(100*(total-ct.remaining)/total):0}%"></span></div>
      <p>${t('全额','Full')} ${ct.delivered} · ${t('部分','Partial')} ${ct.partial||0} · ${t('违约','Default')} ${ct.defaults}
        · ${t('托管货款','Escrow')} ${money(ct.escrow)} · ${t('剩余保证金','Collateral')} ${money(ct.collateral)}</p>
      ${latest?`<p>${t('上期结果','Last cycle')} · ${status(latest.status)} · ${t('发货','Sent')} ${latest.amount} · ${t('退款','Refund')} ${money(latest.refund)} · ${t('赔付','Penalty')} ${money(latest.penalty)}</p>`:''}
      ${latest?.reason || ct.lastFailure?`<div class="danger">${latest?.reason?escape(t(latest.reason,latest.reasonEn || latest.reason)):translate(ct.lastFailure)}</div>`:''}
      ${ct.warning?`<div class="form-note">${t('下期预警','Next delivery at risk')} · ${escape(t(ct.warning,ct.warningEn || ct.warning))}</div>`:''}
      ${history}
      ${ct.renewedId?`<span class="tag">${t('已续约','Renewed')}</span>`:''}
      ${buttons.length?`<footer>
        <span>${ct.renewal ? (ct.renewal.by===getState().user.id?t('等待对方确认','Waiting for response'):t('对方申请续约','Renewal requested')):t('沿用原价与期数','Same price and duration')}</span>
        ${buttons.map(key=>`<button class="${key==='accept'?'primary':'outline'}" data-renew="${key}" data-contract="${escape(ct.id)}">${decisions[key]()}</button>`).join('')}
      </footer>`:''}
    </article>`;
  }

  function renew(id, decision) {
    const find = () => getState().contracts.find(c=>c.id===id);
    const ct = find();
    if (!ct || !actions(ct).includes(decision)) return;
    const cityId = side(ct), {escrow,collateral,cycles} = terms(ct), renewalId = ct.renewal?.id;
    const title = decisions[decision]();
    const hint = decision==='accept'
      ? t('双方资金将立即冻结。新约在原约结束后开始履行。','Both deposits lock now. Deliveries start after the original agreement.')
      : decision==='propose'
        ? t('对方同意后，系统会复核并冻结双方资金。','Funds are checked and reserved only when the other party accepts.')
        : t('原合约保持不变。','The original agreement stays unchanged.');
    openDialog(`<form id="renew-form" data-no-i18n>
      <h2>${title}</h2><p>${escape(cityBy(ct.seller)?.name)} → ${escape(cityBy(ct.buyer)?.name)}</p>
      <p>${name(ct.resource)} · ${t('每期','Per cycle')} ${ct.amount} × ${money(ct.price)} · ${cycles} ${t('期','cycles')}</p>
      <div class="form-note">${t('买方预付款','Buyer escrow')} ${money(escrow)} · ${t('卖方保证金','Seller collateral')} ${money(collateral)}<br>${hint}</div>
      <p role="alert" class="danger"></p>
      <button type="submit" class="primary full">${title}</button></form>`);
    bindForm('#renew-form', form=>{
      const live = find();
      const valid = live && actions(live).includes(decision) && side(live)===cityId && live.renewal?.id===renewalId &&
        terms(live).escrow===escrow && terms(live).collateral===collateral && terms(live).cycles===cycles;
      form.querySelector('[role=alert]').textContent = valid?'':t('续约条件已变，请重新查看。','Terms changed. Please review again.');
      return valid;
    },()=>ui.act('renewContract',{cityId,contractId:id,decision,renewalId},t('续约状态已更新','Renewal updated')));
  }

  function list() {
    const contracts = getState().contracts;
    if (!contracts.length) return ui.empty(t('还没有产能合约。在未来产能市场购买或发布订单。','Buy or post a futures offer to start a contract.'));
    return [...contracts].reverse().map(row).join('');
  }
  return {list,renew,bindHistory};
}
