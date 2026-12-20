import { FINANCE as F, INVESTMENTS, funds } from '/shared/finance.js';
import { LANDMARKS, shortfall } from '/shared/league.js';
import { RESOURCES } from '/shared/config.js';

export function installBank({getState,current,language,escape:esc,act,openDialog,closeDialog,now,$,showTab}) {
  const t=(zh,en)=>language()==='en'?en:zh;
  const tr=zh=>globalThis.SquarelandsI18n.translate(zh,language());
  const money=n=>Number(n).toLocaleString(language(),{maximumFractionDigits:2});
  const building=type=>type?tr(getState().settings.buildings[type].name):t('城池','City');
  const asset=i=>i.kind==='factory'?building(i.type):t(...INVESTMENTS[i.kind]);
  const minutes=time=>Math.max(0,Math.ceil((time-now())/60000))+' min';
  const repayment=l=>l.remaining?`${money(l.remaining)} / ${money(l.total)} · ${l.overdue?t('逾期','Overdue'):minutes(l.due)}`:t('已结清','Settled');
  const button=(id,text,disabled=false)=>`<button type="button" class="outline" data-bank="${id}" ${disabled?'disabled':''}>${text}</button>`;
  const row=(main,sub,controls='')=>`<div class="bank-row"><div><b>${main}</b><small>${sub}</small></div>${controls}</div>`;
  const costs=cost=>Object.entries(cost).map(([k,n])=>`${tr(RESOURCES[k][0])} ${money(n)}`).join(' · ');
  const investTerms=()=>t('本金交给运营方，未来 30 分钟按实收金额分红 20%，累计上限为本金的 150%。到期停止分红，可能亏损，本金不另行返还。','Capital goes to the operator. Earn 20% of actual revenue for 30 minutes, capped at 150% of capital. Losses are possible. No separate principal refund.');
  function confirm(title,action,p,info,{min=1,max,preview=()=>'',options}={}) {
    openDialog(`<form data-no-i18n id="bank-form"><h2>${title}</h2>${info}
      ${options?`<label>${t('项目','Project')}<select name="target">${options.map(({title},i)=>`<option value="${i}">${title}</option>`).join('')}</select></label>`:''}
      ${max?`<label>${t('金额','Amount')}<input name="amount" min="${min}" max="${max}" type="number" step="1" value="${Math.min(100,max)}" required></label>`:''}
      <p class="form-note" id="bank-summary"></p><button id="bank-submit" class="primary full">${t('确认','Confirm')} · ${title}</button></form>`);
    const form=$('#bank-form');
    function read() {
      const choice=options?.[Number(form.elements.target?.value)];
      const input=form.elements.amount;
      if(choice?.max)input.max=choice.max;
      return {...p,...choice?.params,...(input?{amount:input.valueAsNumber}:{})};
    }
    form.oninput=()=>{
      const payload=read();
      $('#bank-summary').innerHTML=preview(payload);
      $('#bank-submit').disabled=!form.checkValidity();
    };
    form.elements.target?.addEventListener('input',()=>{const choice=options[Number(form.elements.target.value)];if(choice.max)form.elements.amount.value=choice.max;});
    form.oninput();
    form.onsubmit=async e=>{
      e.preventDefault();
      const submit=$('#bank-submit');
      submit.disabled=true;
      try{if(await act(action,read()))closeDialog();}finally{submit.disabled=false;}
    };
  }
  function render(panel) {
    const state=getState(),f=state.finance,c=current(),cityId=c?.id,credit=f.cities[cityId],user=state.user.id;
    if(!credit){panel.innerHTML=`<p>${t('先建成一座城市，再办理金融业务。','Finish a city before using the bank.')}</p>`;return;}
    const loans=f.loans.filter(l=>l.cityId===cityId), loan=loans.find(l=>l.remaining);
    const pool=state.league.projects.filter(p=>p.status==='funding'&&shortfall(p,'money')>=1&&!f.bonds.some(b=>b.projectId===p.id&&!b.closed));
    const listings=f.investments.filter(i=>i.status==='open'||i.status==='active');
    const upgrades=credit.upgrades.filter(u=>u.cost.money>0).map(u=>({title:`${building(u.type)}${u.type?' · '+c.buildings.find(b=>b.id===u.buildingId).x+','+c.buildings.find(b=>b.id===u.buildingId).y:''}　Lv.${u.level} → ${u.level+1}`,
      max:Math.min(credit.limit,u.cost.money),params:{level:u.level,buildingId:u.buildingId,expectedCost:u.cost.money},cost:u.cost}));
    const assets=credit.assets.filter(v=>!listings.some(i=>i.cityId===c.id&&i.kind===v.kind)).map(v=>({title:asset(v),params:{kind:v.kind,buildingId:v.buildingId}}));
    const notes=f.bonds.flatMap(b=>b.notes.map(n=>({...n,b})));
    const records=[...f.loans.map(l=>({at:l.at,html:row(esc(l.city)+' · '+building(l.type),`${t('贷款','Loan')} ${money(l.amount)} · ${repayment(l)} · ${t('展期','Extensions')} ${l.extensions}`)})),
      ...notes.map(n=>({at:n.at,html:row(esc(n.b.issuer)+' · '+t(...LANDMARKS[n.b.type].name),`${t('债券','Bond')} ${money(n.amount)} · ${repayment(n)}${n.canceled?' · '+t('提前兑付','Early redemption'):''}`)})),
      ...f.investments.filter(i=>i.status==='expired'||i.status==='settled').map(i=>({at:i.at,html:row(esc(i.city)+' · '+asset(i),`${t('已结束 · 投入','Closed · Capital')} ${money(i.amount)} · ${t('累计分红','Dividends')} ${money(i.paid)}`)}))];
    const can=!(state.paused||c.salePrice);
    panel.innerHTML=`<div class="world-banner"><div><small>${esc(c.name)} · ${t('可用资金','Balance')}</small><h2>${money(c.stock.money)}</h2></div>
      <div><small>${t('建设授信','Upgrade credit')}</small><h2>${money(loan?0:credit.limit)}</h2></div><div><small>${t('贷款待还','Loan due')}</small><h2>${money(loan?.remaining||0)}</h2></div></div>
      <div class="bank-grid"><article class="info-card"><h3>${t('建设贷款','Construction loan')}</h3>
      <p>${t('额度按人口和税收核定，每城一笔。贷款直接用于城池或建筑升级。利息固定 5%，每次用至多 25% 的税收还款，留存 50 资金。','Credit depends on population and taxes. One loan per city, applied directly to upgrades. Fixed 5% interest. Up to 25% of tax receipts repays the loan, with 50 kept in reserve.')}</p>
      ${loan?row(`${building(loan.type)} · Lv.${loan.level}`,repayment(loan),button('repay',t('提前结清','Repay'),!can||c.stock.money<loan.remaining)):button('loan',t('贷款升级','Finance upgrade'),!can||!upgrades.length||!credit.limit)}
      <small>${t('60 分钟后未还清的部分自动展期，不加息、不没收城市。','Balances extend after 60 minutes without extra interest or foreclosure.')}</small></article>
      <article class="info-card"><h3>${t('联盟工程债券','Alliance bonds')}</h3>
      <p>${t('认购款直接投向工程，联盟金库每分钟兑付一期，10 期合计本息 108%。金库不足会延期。工程取消时返还尚未兑付的本金。','Proceeds fund construction. The treasury pays 108% over 10 one-minute installments. A shortfall delays repayment. Cancellation returns outstanding principal.')}</p>
      ${f.manager&&pool.length?button('issue',t('发行债券','Issue bond'),!can):button('league',t('查看联盟工程','Alliance works'))}
      ${f.bonds.filter(b=>b.available||b.notes.some(n=>n.remaining)).map(b=>row(`${esc(b.issuer)} · ${t(...LANDMARKS[b.type].name)}`,`${t('已募集','Raised')} ${b.raised} / ${b.amount} · ${t('可认购','Available')} ${b.available}`,
        `${b.available?button('buy-'+b.id,t('认购','Subscribe'),!can):''}${b.ours&&b.available&&f.manager?button('close-'+b.id,t('停止募集','Close'),!can):''}`)).join('')}</article></div>
      <article class="info-card spaced"><div class="row-between"><h3>${t('产业投资','Investment exchange')}</h3>${button('list',t('发布融资','List project'),!can||!assets.length)}</div>
      <p>${investTerms()}</p><small>${t('收入按本城对应工厂产品的玩家销售款、铁路服务费或港口服务费计算，每类同时限一项。','Eligible revenue includes player sales of the selected factory’s products or municipal rail or port fees. One listing per sector per city.')}</small>
      ${listings.map(i=>row(`${esc(i.city)} · ${asset(i)} · ${esc(i.name)}`,i.status==='active'?`${t('分红','Paid')} ${money(i.paid)} / ${money(i.cap)} · ${minutes(i.ends)}`:`${t('募集','Capital')} ${money(i.amount)} · ${t('分红上限','Cap')} ${money(i.cap)}`,
        i.status!=='open'?'':i.owner===user?button('cancel-'+i.id,t('撤回','Withdraw')):button('invest-'+i.id,t('投资','Invest'),!can||c.stock.money<i.amount))).join('')||`<p class="muted">${t('暂无融资项目。建成工厂、火车站或国际贸易港即可发布。','No listings yet. Build a factory, station or port to list one.')}</p>`}</article>
      <h2 class="panel-title spaced">${t('履约记录','Payment history')}</h2>${records.sort((a,b)=>b.at-a.at).map(r=>r.html).join('')||t('暂无记录','No records yet')}`;
    panel.onclick=e=>{
      const b=e.target.closest('[data-bank]');if(!b)return;
      const key=b.dataset.bank, title=b.textContent, id=key.slice(key.indexOf('-')+1);
      const bond=f.bonds.find(v=>v.id===id), i=f.investments.find(v=>v.id===id);
      if(key==='league')return showTab('alliance');
      if(key==='loan')confirm(title,'financeLoan',{cityId},`<p>${esc(c.name)} · ${t('升级后欠款按税收分期扣除。贷款结清前不能交易或弃城。','Repayment comes from tax receipts. Settle before selling or abandoning this city.')}</p>`,{
        options:upgrades,max:upgrades[0].max,preview:({buildingId,amount})=>{
          const u=upgrades.find(v=>v.params.buildingId===buildingId);
          return `${costs(u.cost)}<br>${t('最高可贷','Maximum')} ${u.max} · ${t('自付','Out of pocket')} ${Math.max(0,u.cost.money-amount)} · ${t('本息合计','Total due')} ${money(funds(amount*(1+F.loanRate)))}`;
        }});
      if(key==='repay')confirm(title,'financeRepay',{cityId,loanId:loan.id},`<p>${esc(c.name)} · ${t('一次还清剩余本息','Pay remaining balance')} ${money(loan.remaining)}</p>`);
      if(key==='issue')confirm(title,'financeIssue',{},`<p>${t('由联盟金库承担还本付息义务。','The alliance treasury is responsible for repayment.')}</p>`,{
        options:pool.map(p=>({title:`${t(...LANDMARKS[p.type].name)} · ${esc(p.host)}`,max:Math.floor(shortfall(p,'money')),params:{projectId:p.id}})),max:Math.floor(shortfall(pool[0],'money')),
        preview:p=>`${t('最高募集','Maximum')} ${Math.floor(shortfall(pool.find(v=>v.id===p.projectId),'money'))} · ${t('满额本息','Total due')} ${money(funds(p.amount*(1+F.bondRate)))}`});
      if(key.startsWith('buy-'))confirm(title,'financeSubscribe',{cityId,bondId:id},`<p>${esc(bond.issuer)} · ${t(...LANDMARKS[bond.type].name)} · ${t('可认购','Available')} ${bond.available}</p>`,{max:bond.available,preview:p=>`${esc(c.name)} · ${t('应收本息','Expected total')} ${money(funds(p.amount*(1+F.bondRate)))}`});
      if(key.startsWith('close-'))confirm(title,'financeClose',{bondId:id},`<p>${t('已售部分继续偿付。','Sold notes remain payable.')}</p>`);
      if(key==='list')confirm(title,'financeList',{cityId},`<p>${esc(c.name)} · ${investTerms()}</p>`,{options:assets,min:F.minInvestment,max:F.maxInvestment,preview:p=>`${t('分红上限','Payout limit')} ${money(p.amount*F.cap)}`});
      if(key.startsWith('cancel-'))act('financeCancel',{investmentId:id,cityId:i.cityId});
      if(key.startsWith('invest-'))confirm(title,'financeInvest',{cityId,investmentId:id,amount:i.amount},`<p>${esc(c.name)} → ${esc(i.city)} · ${asset(i)} · ${money(i.amount)}</p><p>${investTerms()}</p>`);
    };
  }
  return {render};
}
