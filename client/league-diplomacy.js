import { LANDMARKS, TREATIES, shortfall } from '/shared/league.js';
const partner=(t,a)=>t.from===a.id?t.to:t.from;
export function renderDiplomacy(ctx){
  const {ui,s,a,league,manager,t,group,left,select,form,button,move}=ctx;
  const {act}=ui;
  const others=s.alliances.filter(b=>b.id!==a.id);
  const titles={...TREATIES,blockade:{name:["经济封锁","Blockade"],effect:['立即停止双方的新交易与运输，终止已有协议并退回定向订单预算。已发车货物继续运输。','Blocks new orders and shipments. Existing agreements end and reserved tenders are refunded. Cargo in transit continues.']}};
  function draft(block=false){
    const choices=block?['blockade']:Object.keys(TREATIES);
    const node=form(block?t('实施经济封锁','Impose a blockade'):t('发起谈判','Negotiate'),
      select(t('目标联盟','Partner'),'targetId',others.map(b=>`<option value="${b.id}">${group(b.id)}</option>`).join(''))+
      select(t('协议类型','Agreement'),'kind',choices.map(k=>`<option value="${k}">${t(...titles[k].name)}</option>`).join(''))+
      `<p id="lg-effect" class="lg-notice"></p><p>${block?t('单方面生效，只有发起方可以提前解除。','Takes effect immediately. Only the initiator can lift it early.'):t('对方管理者同意后生效，双方均可终止。','The partner must approve. Either side may terminate.')}
      ${t('有效期为 1 小时游戏时间。','Valid for one hour of game time.')}</p>`,block?t('确认封锁','Confirm blockade'):t('发送提案','Send proposal'),data=>act('leagueTreaty',data),block?'outline danger':'primary');
    const update=()=>node.querySelector('#lg-effect').textContent=t(...titles[node.elements.kind.value].effect);
    node.elements.kind.onchange=update;update();
  }
  function row(r){
    const pending=r.status==='proposed',incoming=r.to===a.id,args={treatyId:r.id};
    const controls=[];
    if(manager&&pending&&incoming)controls.push(button(t('同意','Accept'),()=>act('leagueRespond',{...args,approve:true}),'primary'),button(t('拒绝','Decline'),()=>act('leagueRespond',{...args,approve:false})));
    else if(manager&&(!incoming||r.kind!=='blockade')){
      const title=pending?t('撤回提案','Withdraw proposal'):t('提前终止','Terminate early');
      controls.push(button(title,()=>form(title,`<h3>${t(...titles[r.kind].name)} · ${group(partner(r,a))}</h3><p>${t('终止供应协议会同时撤销定向招标并退还预算。','Ending a supply agreement cancels and refunds its reserved tenders.')}</p>`,t('确认','Confirm'),()=>act('leagueRevoke',args),'outline danger')));
    }
    return `<article class="shipment"><div class="lg-title"><h3>${group(partner(r,a))} · ${t(...titles[r.kind].name)}</h3><strong>${pending?(incoming?t('待答复','Review'):t('已发出','Sent')):t('已生效','Active')} · ${left(r.expiresAt)}</strong></div>
      <p>${t(...titles[r.kind].effect)}</p><div class="lg-actions">${controls.join('')}</div></article>`;
  }
  const records=league.treaties.filter(r=>[r.from,r.to].includes(a.id)&&['proposed','active'].includes(r.status));
  return `<div class="lg-title"><h3>${t('外交协定','Diplomatic agreements')}</h3><div class="lg-actions">${manager?button(t('发起谈判','Negotiate'),()=>draft(),'primary',!others.length)+button(t('经济封锁','Blockade'),()=>draft(true),'outline danger',!others.length):''}</div></div>
    ${records.map(row).join('')||`<p class="muted">${!others.length?t('当前世界还没有其他联盟。','No other alliances in this world yet.'):t('暂无协议。管理者可协商供应、铁路通行权与自由贸易区。','No agreements. Managers can negotiate supply, rail access and free trade.')}</p>`}
    ${league.contacts.length?`<h3 class="spaced">${t('近期贸易伙伴','Recent trade partners')}</h3><p class="muted">${t('依赖度按全部对外货量占比计算。友好度受贸易、协议、合约履约和制裁影响。','Dependence is a share of all cross-player cargo. Trade, agreements, fulfillment and sanctions affect trust.')}</p>
    <ul class="lg-rows">${league.contacts.map(v=>`<li><div><b>${ctx.username(v.other)}</b><small>${new Date(v.lastAt).toLocaleString(ui.language())} · ${t('交付','Deliveries')} ${v.deliveries}</small></div><div>${t('友好度','Trust')} ${v.trust}/100 · ${t('依赖度','Dependence')} ${v.dependence}%<small>${t('对方履约 / 未足额','Full / short')} ${v.completed} / ${v.defaults}</small></div></li>`).join('')}</ul>`:''}
    <h3 class="spaced">${t('其他合作渠道','More ways to cooperate')}</h3>
    <div class="lg-actions">${button(t('个人关税与制裁','Individual sanctions'),()=>move('members'))}${button(t('技术授权','Tech licensing'),ui.openResearch)}${button(t('产业投资','Industrial investment'),()=>ui.openWorld('bank'))}${button(t('政府订单','Public tenders'),()=>move('orders'))}</div>`;
}

export function renderTenders(ctx){
  const {ui,s,a,league,me,manager,members,mine,t,esc,group,username,res,left,input,select,form,choose,options,button}=ctx;
  const {act}=ui;
  const lots=p=>Object.keys(p.cost).filter(k=>k!=='money'&&shortfall(p,k)>0);
  function create(){
    const projects=league.projects.filter(p=>p.allianceId===a.id&&p.status==='funding'&&lots(p).length);
    const suppliers=league.treaties.filter(r=>r.status==='active'&&r.kind==='supply'&&[r.from,r.to].includes(a.id)).map(r=>partner(r,a));
    const node=form(t('发布招标','Issue tender'),
      select(t('订单用途','Purpose'),'projectId',`<option value="city">${t('政府采购 · 运抵城市','Government order · ship to city')}</option>`+projects.map(p=>`<option value="${p.id}">${t('工程承包','Construction')} · ${t(...LANDMARKS[p.type].name)} · ${esc(p.host)}</option>`).join(''))+
      select(t('投标资格','Eligibility'),'targetId',`<option value="public">${t('公开 · 限外部供应商','Open · external suppliers only')}</option>`+suppliers.map(id=>`<option value="${id}">${group(id)}</option>`).join(''))+
      `<div class="form-grid">${choose(members,t('收货城市','Recipient'))}${select(t('物资','Goods'),'resource','')}${input(t('数量','Quantity'),'amount',s.settings.trade.maxAmount)}${input(`${t('预算','Budget')} ≤ ${a.treasury}`,'budget',Math.min(1000000,Math.floor(a.treasury)))}</div>
      <p id="lg-delivery" class="lg-notice"></p><p>${t('预扣联盟金库预算。15 分钟内由管理者选择承包商，剩余资金自动退回。','Budget held in escrow for 15 minutes. Managers select a bid. Unspent funds return automatically.')}</p>`,
      t('冻结预算并发布','Reserve funds and publish'),data=>act('leagueTender',{...data,projectId:data.projectId==='city'?null:data.projectId,targetId:data.targetId==='public'?null:data.targetId}));
    const fields=node.elements;
    const limit=()=>{
      const p=projects.find(v=>v.id===fields.projectId.value);
      const max=Math.min(s.settings.trade.maxAmount,p?shortfall(p,fields.resource.value):Infinity);
      fields.amount.max=max;fields.amount.placeholder=`≤ ${max}`;
    };
    const update=()=>{
      const p=projects.find(v=>v.id===fields.projectId.value);
      fields.cityId.innerHTML=options(members.filter(c=>!p||p.cityId===c.id));
      fields.resource.innerHTML=(p?lots(p):Object.keys(s.settings.prices).filter(k=>k!=='power')).map(k=>`<option value="${k}">${res(k)}</option>`).join('');
      node.querySelector('#lg-delivery').textContent=p?t('授标后直接交付工地，承包商列入建设者名单。','Deliver to the site on award. The contractor receives builder credit.'):t('中标方承担运输费用。需有在筹工程且仍缺物资，才能发布工程承包标。','Supplier pays freight. A project must be collecting materials to invite contractors.');
      limit();
    };
    fields.projectId.onchange=update;fields.resource.onchange=limit;update();
  }
  function bid(order,myBid){
    const node=form(t('投标报价','Submit bid'),`<h3>${esc(order.allianceName)} · ${res(order.resource)} × ${order.amount}</h3>${choose(mine,t('供货城市','Supplier city'))}
      ${input(`${t('总报价','Total price')} ≤ ${order.budget}`,'price',order.budget,myBid?.price||'')}
      <p class="lg-notice">${order.projectId?t('中标后直接从供货城扣货交付工地，计入建设贡献。','On award the site takes your goods and you receive builder credit.'):t('中标时从供货城扣货并支付运费，发车后收款。运费上涨时须重新报价。','You pay freight, dispatch goods and receive payment on award. Rebid if freight increases.')}</p>
      <p>${t('每位供应商保留一份最新报价，授标前可撤回。','Only the latest bid is retained. You can withdraw it before award.')}</p>`,
      t('确认报价','Submit bid'),data=>act('leagueBid',{...data,tenderId:order.id}));
    if(myBid&&mine.some(c=>c.id===myBid.cityId))node.elements.cityId.value=myBid.cityId;
  }
  function card(o){
    const mineOrder=o.allianceId===a?.id,ownBid=o.bids.find(b=>b.owner===me),open=o.status==='open';
    const status={awarded:t('已授标','Awarded'),canceled:t('已撤销','Canceled'),expired:t('已到期','Expired')};
    const args={tenderId:o.id};
    const confirm=(title,detail,action,params)=>form(title,`<p>${res(o.resource)} × ${o.amount} · ${detail}</p>`,t('确认','Confirm'),()=>act(action,{...args,...params}));
    const controls=[];
    if(open&&mineOrder&&manager)controls.push(button(t('撤标退款','Cancel and refund'),()=>confirm(t('撤标退款','Cancel and refund'),`◈ ${o.budget}`,'leagueCancelTender'),'outline danger'));
    if(open&&!mineOrder&&(!o.targetId||o.targetId===a?.id))controls.push(button(ownBid?t('修改报价','Change bid'):t('投标','Bid'),()=>bid(o,ownBid),'primary',!mine.length));
    if(ownBid&&open)controls.push(button(t('撤回报价','Withdraw bid'),()=>act('leagueWithdraw',args)));
    return `<article class="shipment"><div class="lg-title"><h3>${esc(o.allianceName)} · ${o.projectId?t('工程承包','Construction'):t('政府采购','Public order')}</h3><strong>${open?left(o.expiresAt):status[o.status]}</strong></div>
      <p>${esc(o.cityName)}${o.targetId?` · ${t('定向','Reserved')} ${group(o.targetId)}`:''}</p>
      <h3>${res(o.resource)} × ${o.amount} · ${t('预算','Budget')} ◈ ${o.budget}</h3>
      ${o.winner?`<p>${t('中标方','Winner')} ${username(o.winner)} · ◈ ${o.price}</p>`:''}
      ${open&&o.bids.length?`<ul class="lg-rows">${o.bids.map(b=>`<li><span>${username(b.owner)} · ${esc(b.cityName)} · ◈ ${b.price} ${b.fee?`(${t('运费','Freight')} ${b.fee})`:''}</span>${manager&&mineOrder?button(t('授标','Award'),()=>confirm(t('确认授标','Confirm award'),`${username(b.owner)} · ◈ ${b.price}`,'leagueAward',{bidId:b.id})):''}</li>`).join('')}</ul>`:''}
      <div class="lg-actions">${controls.join('')}</div></article>`;
  }
  const open=league.tenders.filter(o=>o.status==='open');
  const history=league.tenders.filter(o=>o.status!=='open'&&(o.allianceId===a?.id||o.bids.some(b=>b.owner===me)));
  return `<div class="lg-title"><h3>${t('政府采购与国际工程','Supply and construction')}</h3>${manager?button(t('＋ 发布招标','＋ Issue tender'),create,'primary',!members.length||a.treasury<1):''}</div>
    <p class="muted">${manager&&a.treasury<1?t('请先向金库存入招标预算。','Deposit a tender budget in the treasury first.'):t('公开订单面向联盟外的供应商。协议伙伴可发布定向招标。','Public orders accept external suppliers. Supply partners can reserve tenders.')}</p>
    ${open.map(card).join('')||`<p>${t('暂无可投标订单','No open tenders')}</p>`}${history.length?`<h3 class="spaced">${t('过往订单','Past orders')}</h3>${history.map(card).join('')}`:''}`;
}
