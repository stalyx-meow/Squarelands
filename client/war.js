import { WAR_LIMITS, WAR_PRICE, WAR_RATIONS, WAR_REWARD, warActive } from '/shared/war.js';

const time=(n,language)=>new Date(n).toLocaleString(language,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
const input=(key,label,value,min,max,step=1)=>`<label>${label}<input name="${key}" type="number" required value="${value}" min="${min}" max="${max}" step="${step}"></label>`;
const option=(id,name)=>`<option value="${id}">${name}</option>`;
const check=(key,value,label,checked=false)=>`<label class="war-check"><input type="checkbox" name="${key}" value="${value}" ${checked?'checked':''}>${label}</label>`;
const numbers=(f,keys)=>Object.fromEntries(keys.map(key=>[key,Number(f.get(key))]));

export function installWarAdmin({$,act,language,openDialog,closeDialog,getState,renderAdmin}) {
  const t=(zh,en)=>language()==='en'?en:zh;
  const {war,military,paused}=getState();
  if (!war || !military.enabled) return;
  const title=t('有限联盟战争','Limited alliance wars');
  const enabled=war.enabled;
  const labels={preparation:t('准备 · 现实秒','Preparation · real s'),window:t('交战 · 现实秒','Window · real s'),
    capture:t('控制 · 模拟秒','Capture · sim s'),cooldown:t('冷却 · 现实秒','Cooldown · real s')};
  $('#world-mode').insertAdjacentHTML('afterend',`<section id="war-controls" class="info-card" data-no-i18n>
    <div class="row-between"><h3>${title} <span class="tag">${enabled?t('已开启','Enabled'):t('未开启','Disabled')}</span></h3>
    <button class="outline" id="war-mode" ${paused?'disabled':''}>${enabled?t('设置战争规则','War settings'):t('开启联盟战争','Enable wars')}</button></div>
    <p>${t('双方签约后，仅获授权的军团可在指定据点交战。所有玩家城市始终受保护。','Both sides must sign. Only pledged corps can fight at the chosen outpost. All cities remain protected.')}</p></section>`);
  $('#war-mode').onclick=()=>{
    openDialog(`<form class="mil-dialog war-form" data-no-i18n id="war-settings"><h2>${title}</h2>
      <p>${t('以下时限只适用于新提案。加速只影响行军、战斗、控制和收益。','New proposals use these settings. Speed changes only affect marches, combat, control and income.')}</p>
      <div class="mil-fields">${Object.keys(WAR_LIMITS).map(k=>input(k,labels[k],war.rules[k],...WAR_LIMITS[k])).join('')}</div>
      <p class="mil-note">${t('关闭前须结清提案、战事和据点收益。暂停期间不能更改规则。','Close all proposals, wars and income terms before disabling. Resume the world before changing settings.')}</p>
      <div class="row-between">${enabled?`<button class="outline danger" id="war-disable" type="button">${t('关闭战争','Disable wars')}</button>`:''}
      <button class="primary" id="war-save">${enabled?t('保存规则','Save rules'):t('确认开启','Enable wars')}</button></div></form>`);
    async function update(active) {
      const form=$('#war-settings');
      if (form.inert) return;
      const rules=numbers(new FormData(form),Object.keys(WAR_LIMITS));
      form.inert=true;
      try {
        if (await act('warMode',{enabled:active,...(active&&{rules})},t('战争规则已更新','War settings updated'))) {
          closeDialog();await renderAdmin();
        }
      } finally {form.inert=false;}
    }
    $('#war-settings').onsubmit=e=>{e.preventDefault();update(true);};
    if (enabled) $('#war-disable').onclick=()=>update(false);
  };
}

export function installWar({$,getState,t,escape:esc,language,ownCities,cityBy,api,toast,openDialog,showTab,send,focus,targetName,row,cost,reason}) {
  const war=()=>getState().war;
  const mine=m=>m.sides.find(s=>s.allianceId===war().allianceId);
  const ally=id=>getState().alliances.find(a=>a.id===id);
  const user=()=>getState().user.id;
  const when=ts=>time(ts,language());
  const remaining=ts=>Math.max(0,Math.ceil((ts-war().wallTime)/1000))+' s';
  const money=n=>Number(n||0).toLocaleString(language());
  const cities=()=>ownCities().filter(c=>!c.readyAt && !c.salePrice);
  const depots=()=>cities().filter(c=>c.level>=2);
  const available=()=>getState().military.corps.filter(c=>c.status==='idle' && cityBy(c.cityId)?.level>=2);
  const buttons=(...actions)=>`<div class="mil-actions">${actions.join('')}</div>`;
  const button=(action,text,m=null,extra='',style='outline',blocked=false)=>`<button class="${style}" data-war="${action}" ${m?`data-match="${m.id}"`:''} ${extra}
    ${blocked || (getState().paused && !['map','alliance','reports'].includes(action))?'disabled':''}>${text}</button>`;
  const rules=r=>`${t('准备','Prepare')} ${r.preparation} s · ${t('交战','Battle')} ${r.window} s · ${t('独占','Hold')} ${r.capture} s · ${t('冷却','Cooldown')} ${r.cooldown} s`;
  const reward=()=>t(`胜方每 ${WAR_REWARD.interval} 模拟秒获得 ${WAR_REWARD.amount}，共 ${WAR_REWARD.payments} 期。`,
    `Winners earn ${WAR_REWARD.amount} every ${WAR_REWARD.interval} simulated seconds for ${WAR_REWARD.payments} payments.`);
  const status=m=>({proposed:t('等待确认','Pending'),preparing:t('准备期','Staging'),active:t('交战期','Battle'),
    capture:t('夺取据点','Captured'),loss:t('失守','Lost'),moved:t('据点迁移','Relocated'),truce:t('协议停战','Truce'),
    cancel:t('未签约','Unsigned'),draw:t('到期平局','Draw')})[m.result||m.status];

  function overview() {
    const {officer,allianceId,rules:r,matches,targets,opponents}=war();
    const signed=matches.some(m=>m.status!=='ended' && mine(m)?.cityId);
    const message=!allianceId?t('加入联盟后可供货，或自愿派出军团。','Join an alliance to supply or volunteer corps.'):
      !officer?t('由盟主或管理员签署协议。成员可独立决定供货、参战和指挥授权。','An officer signs for your alliance. Each member chooses whether to supply, participate or delegate.'):
      signed?t('协议已提交。每个联盟同时只能签署一份战争协议。','Your alliance can sign one war agreement at a time.'):
      !depots().length?t('须有一座已建成、未挂牌的二级城市作为补给站。','A completed level 2+ city off the market is required as a depot.'):
      !ally(allianceId).treasury?t('请先向联盟金库捐款，用于军费与补给。','Fund your alliance treasury first for upkeep and supplies.'):
      !opponents.length?t('等待其他联盟的盟主或管理员建成二级城市。','Another alliance needs an officer with a level 2+ city.'):
      !targets.length?t('暂无空闲据点，等待中立任务或其他战事结束。','All camps are busy. Wait for existing missions or wars to end.') : '';
    return `<header class="mil-base war-intro"><div class="mil-grow"><h3>${t('据点争夺','Outpost campaign')}</h3>
      <p>${rules(r)}</p></div>${!message?button('propose',t('发起提案','New proposal'),null,'','primary'):
        !allianceId || (officer&&!ally(allianceId).treasury)?button('alliance',t('前往联盟','Alliance')):''}
      <div class="mil-note">${message?`<p>${message}</p>`:''}
      ${t('只在双方确认的据点自动交战，城市始终安全。准备、交战与冷却按现实计时，独占按模拟计时。','Automatic battles are confined to the agreed camp. Cities stay safe. Preparation, battle windows and cooldowns use real time. Control uses simulated time.')} ${reward()}</div></header>`;
  }
  function scores(m) {
    return `<div class="war-teams">${m.sides.map(s=>{
      const held=(s.heldMs||0)/1000;
      return `<div><div class="row-between"><strong>${esc(s.name)}</strong>${m.winner===s.allianceId?`<span class="tag">${t('胜方','Winner')}</span>`:''}
        <span>${held.toFixed(1)} / ${m.rules.capture} s</span></div>
        <progress aria-label="${esc(s.name)}" value="${held}" max="${m.rules.capture}"></progress>
        <small>${t('损兵','Losses')} ${s.losses||0} · ${t('军费','Upkeep')} ${money(s.upkeep)} · ${t('补给','Supplies')} ${money(s.supplies)}</small>
        ${m.status==='ended'?`<small>${t('预算','Cap')} ${money(s.budget)} · ${t('退回','Refund')} ${money(s.refund)} · ${t('赔款收支','Reparations')} ${money(s.compensation)} · ${t('收益','Income')} ${money(s.income)}</small>`:''}</div>`;
    }).join('')}</div>`;
  }
  function field(m,side) {
    const officer=war().officer;
    const approved=side.roster.includes(user());
    const standby=available().filter(c=>!side.pledges.some(p=>p.corpsId===c.id));
    const own=side.pledges.filter(p=>p.owner===user());
    const supply=side.supplyBudget-side.supplies>=WAR_PRICE && side.balance>=WAR_PRICE;
    const truce=m.offer;
    const requested=truce?.from===side.allianceId;
    const offered=truce && !requested;
    return `<section class="war-field"><div class="row-between"><h3>${t('本盟军需','War chest')} · ${esc(side.cityName)}</h3>
      ${supply && cities().length?button('supply',t('供应粮食','Supply grain'),m):''}</div>
      <p>${t('军费余额','Balance')} <b>${money(side.balance)} / ${money(side.budget)}</b> · ${t('已购补给','Supply spend')} ${money(side.supplies)} / ${money(side.supplyBudget)} · ${t('储粮','Rations')} ${side.rations}</p>
      <div class="row-between"><h3>${t('参战军团','Pledged corps')} · ${side.pledges.length}</h3>
      ${approved && standby.length?button('pledge',t('选择军团','Volunteer corps'),m,'','primary'):''}</div>
      ${side.pledges.map(p=>`<div class="row-between war-pledge"><div class="mil-grow"><strong>${esc(p.name)}</strong> · ${esc(p.ownerName)}
        <small>${p.delegate?t('已授权盟主和管理员','Command delegated'):t('仅本人指挥','Owner command')} · ${{idle:t('待命','Ready'),march:t('行军','Marching'),guard:t('驻守','Holding'),fight:t('交战','Fighting')}[p.status]||'—'}</small></div>
        ${p.status==='idle' && (p.owner===user()||officer&&p.delegate)?button('deploy',t('出发','Deploy'),m,`data-corps="${p.corpsId}"`,'primary'):''}
        ${officer || p.owner===user()?button('revoke',t('撤销授权','Revoke'),m,`data-corps="${p.corpsId}"`):''}</div>`).join('')}
      ${!approved?`<small>${t('你未列入作战名单，仍可承担补给。','You are outside the combat roster and can still deliver supplies.')}</small>`:
        !own.length && !standby.length?`<small>${t('需要二级以上城市的待命军团。可在「我的军团」征兵和设置撤退条件。','Recruit an idle corps at a level 2+ city and set withdrawal limits in Corps.')}</small>`:''}
      ${truce?`<p class="notice">${requested?t('我方提出停战，要求赔款','We requested a truce and compensation of'):t('对方提出停战，要求我方赔款','The opponent seeks a truce and asks us to pay')} ${money(truce.amount)}</p>`:''}
      ${officer?buttons(`<span class="mil-grow mil-note">${t('自动接受赔款上限','Auto-truce ceiling')} · ${side.autoTruce===null?t('手动确认','Manual'):money(side.autoTruce)}</span>`,
        offered?button('acceptTruce',t('同意停战','Accept truce'),m,'','primary',truce.amount>side.balance):'',
        truce?button('cancelTruce',requested?t('撤回提议','Withdraw offer'):t('拒绝','Decline'),m):button('truce',t('提议停战','Seek truce'),m)):''}
    </section>`;
  }
  function card(m) {
    const side=mine(m), ended=m.status==='ended', proposed=m.status==='proposed';
    const officer=war().officer;
    const canAccept=officer && !side?.cityId && depots().length && ally(war().allianceId).treasury>0;
    const countdown=proposed?m.expiresAt:m.status==='preparing'?m.startAt:m.endAt;
    return `<article class="info-card war-card" id="war-${m.id}"><header class="row-between">
      <h3><span class="tag ${m.status==='active'?'mil-warn':''}">${status(m)}</span> ${targetName(m.target)}</h3>
      ${button('map',t('定位','Map')+` (${m.target.x}, ${m.target.y})`,m)}</header>
      ${!ended?`<p><b>${proposed?t('提案有效期','Expires in'):m.status==='preparing'?t('距开战','Opens in'):t('距截止','Closes in')} ${remaining(countdown)}</b>
        ${!proposed?` · ${when(m.startAt)} – ${when(m.endAt)}`:''}</p>`:`<p>${when(m.endedAt)} ${m.cooldownUntil>war().wallTime?' · '+t('冷却','Cooldown')+' '+remaining(m.cooldownUntil):''}</p>`}
      ${proposed || m.result==='cancel'?`<p>${m.sides.map(s=>esc(s.name)).join(' × ')} · ${t('发起方预算','Proposer budget')} ${money(m.sides[0].budget)}</p>`:scores(m)}
      ${proposed?`<small>${rules(m.rules)}</small>${officer?buttons(button('cancel',side.cityId?t('撤回提案','Withdraw'):t('拒绝','Decline'),m),
        !side.cityId?button('accept',t('确认参战','Join war'),m,'','primary',!canAccept):''):''}`:''}
      ${warActive(m)?`<small>${t('双方在场时暂停计时。先达到独占时长的一方获胜。','Both sides present pauses control. The first side to reach the target wins.')} ${reward()}</small>${side?field(m,side):''}`:''}
      ${m.payments?`<p class="mil-gain">${t('剩余收益','Income remaining')} · ${money(WAR_REWARD.amount)} × ${m.payments}</p>`:''}</article>`;
  }
  function html() {
    const matches=war().matches, live=matches.filter(m=>m.status!=='ended'), past=matches.filter(m=>m.status==='ended');
    return `<div class="war-list">${overview()}${live.length?live.map(card).join(''):`<p class="mil-empty">${t('目前没有进行中的战争。','No open wars.')}</p>`}
      ${past.length?`<h3>${t('战果与结算','Results and settlements')}</h3>${past.map(card).join('')}`:''}</div>`;
  }

  function form(title,content,submit,action,params,confirmation) {
    openDialog(`<form class="mil-dialog war-form" data-no-i18n id="war-form"><h2>${title}</h2>${content}
      <button class="primary full" id="war-confirm">${submit}</button></form>`);
    const form=$('#war-form');
    form.onsubmit=event=>{
      event.preventDefault();
      const data=params(new FormData(form));
      if (data) send($('#war-confirm'),action,data,confirmation||t('指令已执行','Order accepted'));
    };
    return form;
  }
  function agreement(m) {
    const {roster,allianceId,targets,opponents}=war();
    const balance=ally(allianceId).treasury;
    const budget=Math.min(Math.floor(balance),500), max=Math.min(Math.floor(balance),1000000);
    const proposed=m?`<h3>${esc(m.sides[0].name)} × ${esc(m.sides[1].name)} · ${targetName(m.target)}</h3>`:
      `<label>${t('对方联盟','Opponent')}<select name="opponentId" required>${opponents.map(id=>option(id,esc(ally(id).name))).join('')}</select></label>
      <label>${t('目标据点','Outpost')}<select name="targetId" required>${targets.map(p=>option(p.id,`${targetName(p)} (${p.x}, ${p.y})`)).join('')}</select></label>`;
    form(t('军事协议','Military agreement'),`${proposed}<p class="mil-quote">${rules(m?.rules||war().rules)}<br>${reward()}</p>
      <label>${t('本盟补给站','Alliance depot')}<select name="cityId">${depots().map(c=>option(c.id,esc(c.name))).join('')}</select></label>
      <p>${t('可用金库','Treasury available')} <strong>${money(balance)}</strong></p>
      <div class="mil-fields">${input('budget',t('军费总额','Total war funds'),budget,1,max)}
        ${input('supplyBudget',t('其中补给上限','Supply sublimit'),Math.floor(budget/300)*100,0,max,100)}</div>
      <small>${t('军费从联盟金库冻结，结算退回余额。每单补给 100。','Funds are reserved from the treasury. Unused funds are returned. Each delivery costs 100.')}</small>
      <label>${t('自动接受赔款上限，留空须逐次确认','Auto-truce payment limit. Blank for manual approval')}<input name="autoTruce" type="number" min="0" max="${max}" placeholder="${t('手动确认','Manual approval')}"></label>
      <h3>${t('批准参战名单','Approved combat roster')}</h3><div class="war-checks">${roster.map(id=>check('roster',esc(id),esc(getState().cities.find(c=>c.owner===id)?.ownerName||id),true)).join('')}</div>
      <small>${t('参战成员仍须逐支授权。供货与捐款不会授予任何指挥权。停战后双方全部撤回。','Each corps needs owner consent. Supplies and donations confer no command. Both armies withdraw after a truce.')}</small>`,
      m?t('签署并开始准备','Sign and start staging'):t('冻结预算并邀请对方','Reserve funds and invite'),m?'warAccept':'warPropose',f=>({
        ...(m?{warId:m.id}:{opponentId:f.get('opponentId'),targetId:f.get('targetId')}),
        cityId:f.get('cityId'),...numbers(f,['budget','supplyBudget']),roster:f.getAll('roster'),autoTruce:f.get('autoTruce')===''?null:Number(f.get('autoTruce'))
      }));
  }
  function supply(m,side) {
    let quote;
    const dialog=form(t('军粮补给','Supply grain'),`${cost(WAR_RATIONS)}${row(t('补给站','Depot'),esc(side.cityName))}
      <label>${t('发货城市','Source city')}<select name="cityId">${cities().map(c=>option(c.id,`${esc(c.name)} · ${t('粮食','Food')} ${money(c.stock.food)}`)).join('')}</select></label>
      <div class="mil-quote" id="war-quote"></div><small>${t('发货后获得货款并支付运费。停战时剩余军粮归入补给站。','Your city receives payment and pays freight at dispatch. Remaining rations go to the depot at settlement.')}</small>`,
      t('确认供货','Dispatch'),'warSupply',f=>quote && ({warId:m.id,cityId:f.get('cityId'),expectedFee:quote.fee,expectedMode:quote.mode}));
    const select=dialog.elements.cityId, submit=$('#war-confirm'), result=$('#war-quote');
    let sequence=0;
    select.onchange=async()=>{
      const id=++sequence;
      submit.disabled=true;quote=null;result.textContent=t('查询运费…','Calculating freight…');
      try {
        const q=(await api('/api/action',{action:'warSupplyQuote',warId:m.id,cityId:select.value})).result;
        if (id!==sequence) return;
        quote=q;
        result.innerHTML=row(t('货款','Payment'),'+'+money(q.reward))+row(t('运费','Freight'),money(q.fee))+
          row(t('运力与时长','Crew and duration'),`${q.workers} · ${q.seconds} s`)+row(t('资金净变化','Net cash'),money(q.reward-q.fee));
        submit.disabled=false;
      } catch(error) { if (id===sequence) result.innerHTML=reason(error.message); }
    };
    select.onchange();
  }
  function click(b) {
    const {war:action,match,corps:corpsId}=b.dataset;
    if (action==='alliance') return showTab('alliance');
    if (action==='propose') return agreement();
    const m=war().matches.find(row=>row.id===match);
    if (!m) return toast(t('战事已变更','War changed'),true);
    const side=mine(m), other=m.sides.find(s=>s!==side);
    const warId=m.id;
    if (action==='map') return focus(m.target);
    if (action==='accept') return agreement(m);
    if (action==='supply') return supply(m,side);
    if (action==='pledge') {
      const standby=available().filter(c=>!side.pledges.some(p=>p.corpsId===c.id));
      return form(t('授权参战','Volunteer corps'),`<label>${t('军团','Corps')}<select name="corpsId" required>${standby.map(c=>option(c.id,`${esc(c.name)} · ${c.count} / ${c.capacity}`)).join('')}</select></label>
        ${check('delegate','yes',t('允许盟主和管理员调动这支军团','Delegate this corps to alliance officers'))}
        <p>${t('授权仅限本次争夺，可随时撤销并撤军。军团按自己的撤退方针行动。','Consent covers this campaign only. You can revoke it and recall at any time. The corps follows its own retreat policy.')}</p>`,
        t('确认授权','Confirm pledge'),'warPledge',f=>({warId,corpsId:f.get('corpsId'),delegate:f.has('delegate')}));
    }
    if (action==='truce') return form(t('提议停战','Seek truce'),`${input('amount',t('要求对方支付的赔款','Compensation requested'),0,0,other.budget)}
      <p>${t('填 0 可提议无偿停战。若对方已预先同意，将立即停止战斗并撤回全部军团。','Choose 0 for a free truce. Preapproved offers immediately end combat and recall both armies.')}</p>`,
      t('发送提议','Send offer'),'warTruce',f=>({warId,amount:Number(f.get('amount'))}));
    const pledge=side.pledges.find(p=>p.corpsId===corpsId);
    const actions={
      deploy:['warDeploy',t('派往据点','Deploy to outpost'),t('行军与驻守消耗联盟军费和随军粮食。交战时按军团方针自动战斗或撤退。','The march and garrison use alliance funds and carried rations. Corps fight or retreat under their saved policy.')],
      revoke:['warRevoke',t('撤销参战授权','Revoke pledge'),t('已出动的军团会立即开始返程。','Any deployed corps will begin returning home.')],
      cancel:['warCancel',t('取消军事协议','Cancel agreement'),t('冻结的预算将全部退回。','All reserved funds will be returned.')],
      acceptTruce:['warTruceAccept',t('同意停战','Accept truce'),t(`我方将支付 ${m.offer?.amount}，双方立即撤军。`,`Your alliance pays ${m.offer?.amount}. Both armies immediately withdraw.`)],
      cancelTruce:['warTruceCancel',t('取消停战提议','Dismiss truce offer'),t('本次战事继续。','The battle continues.')]
    };
    const [command,title,description]=actions[action];
    form(title,`<h3>${targetName(m.target)}${pledge?' · '+esc(pledge.name):''}</h3><p>${description}</p>`,title,command,()=>({warId,corpsId,offerId:m.offer?.id}));
  }
  return {html,click};
}
