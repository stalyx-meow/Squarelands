import { RESOURCES } from '/shared/config.js';
import { CHOICES,isOpen } from '/shared/league.js';
import { renderProjects } from './league-projects.js';
import { renderDiplomacy,renderTenders } from './league-diplomacy.js';

export function installLeague(ui){
  const {$,getState,language,escape:esc,act,openDialog,closeDialog,current,now}=ui;
  const t=(zh,en)=>language()==='en'?en:zh;
  const res=k=>language()==='en'?(globalThis.SquarelandsI18n.entries[RESOURCES[k][0]]||k):RESOURCES[k][0];
  const cost=values=>Object.entries(values).map(([k,n])=>`${res(k)} × ${n}`).join(' · ');
  const left=at=>{const n=Math.ceil((at-now())/1000);return n<=0?t('已到期','Expired'):n<60?n+'s':`${Math.floor(n/60)}m ${n%60}s`;};
  const input=(label,name,max,value='',min=1,step=1)=>`<label>${label}<input type="number" inputmode="${step<1?'decimal':'numeric'}" name="${name}" required min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
  const select=(label,name,options)=>`<label>${label}<select name="${name}" required>${options}</select></label>`;
  function form(title,body,submit,run,klass='primary'){
    openDialog(`<form id="league-form" data-no-i18n><h2>${title}</h2>${body}<button type="submit" class="${klass} full">${submit}</button></form>`);
    const node=$('#league-form');
    node.onsubmit=async e=>{
      e.preventDefault();if(node.inert)return;
      const data=Object.fromEntries(new FormData(node));
      for(const field of node.querySelectorAll('input[type=number]'))data[field.name]=field.valueAsNumber;
      node.inert=true;
      try{if(await run(data))closeDialog();}finally{node.inert=false;}
    };
    return node;
  }
  let tab='members',identity='',page=0;
  return function render(panel,a){
    const s=getState(),{league,user}=s;
    const me=user.id;
    if(identity!==`${me}-${a?.id}`){tab='members';identity=`${me}-${a?.id}`;page=0;}
    const manager=!!a&&[a.founder,...a.admins].includes(me);
    const member=c=>a?.members.includes(c.owner);
    const available=s.cities.filter(c=>!c.readyAt&&!c.salePrice);
    const mine=available.filter(c=>c.owner===me),members=available.filter(member);
    const username=id=>esc(s.players.find(p=>p.id===id)?.username||id||t('系统','System'));
    const group=id=>esc(s.alliances.find(v=>v.id===id)?.name||t('已解散','Disbanded'));
    const options=(cities=mine)=>cities.map(c=>`<option value="${c.id}" ${c.id===current()?.id?'selected':''}>${esc(c.name)} · ${username(c.owner)}</option>`).join('');
    const choose=(cities=mine,label=t('城市','City'))=>select(label,'cityId',options(cities));
    const profile=panel.firstElementChild;
    const wrap=document.createElement('section');wrap.className='lg';wrap.dataset.noI18n='';panel.prepend(wrap);
    const actions=[];
    const button=(label,onClick,klass='outline',disabled=false)=>`<button type="button" data-lg-action="${actions.push(onClick)-1}" class="${klass}" ${disabled?'disabled':''}>${label}</button>`;
    const move=key=>{tab=key;page=0;paint();panel.scrollTop=0;};
    const context={ui,s,a,league,me,manager,mine,members,username,group,t,esc,res,cost,left,input,select,form,choose,options,button,move};
    function account(grant){
      const cities=grant?members:mine;
      const title=grant?t('发放补助','Make a grant'):t('存入金库','Deposit');
      const node=form(title,`${choose(cities,grant?t('收款城市','Recipient'):t('出资城市','Source'))}<p class="muted" id="lg-limit"></p>${input(t('金额','Amount'),'amount',1000000,'',.01,.01)}`,
        title,p=>act(grant?'leagueGrant':'leagueDeposit',{...p,expectedBalance:a.treasury}));
      const update=()=>{
        const balance=grant?a.treasury:cities.find(c=>c.id===node.elements.cityId.value)?.stock.money;
        $('#lg-limit').textContent=`${t('可用余额','Available')}  ◈ ${balance}`;
        node.elements.amount.max=Math.min(1000000,balance);
      };
      node.elements.cityId.onchange=update;update();
    }
    function treasury(){
      const log=league.ledger;
      const row=v=>`<li><div><strong>${esc(Array.isArray(v.reason)?t(...v.reason):v.reason)}</strong>
        <small>${new Date(v.at).toLocaleString()} · ${username(v.playerId)}${v.memberId?` → ${username(v.memberId)}`:''}</small>
        ${v.cost||v.workers||v.choice?`<span>${cost(v.cost||{})}${v.workers?` · ${t('工人','Workers')} × ${v.workers}`:''}${v.choice?t(...CHOICES[v.choice]):''}${v.price?` · ◈ ${v.price}`:''}</span>`:''}</div>
        ${v.delta?`<div class="lg-value"><strong class="${v.delta>0?'positive':'negative'}">${v.delta>0?'+':''}${v.delta}</strong><small>${t('余额','Balance')} ${v.balance}</small></div>`:''}</li>`;
      const pages=Math.ceil(log.length/12);
      return `<div class="lg-balance"><div>${t('可用金库余额','Available treasury')}<strong>◈ ${a.treasury}</strong></div><div class="lg-actions">${button(t('存入','Deposit'),()=>account(false),'primary',!mine.length)}
        ${manager?button(t('补助','Grant'),()=>account(true),'outline',!members.length||!a.treasury):''}${button(t('工程债券','Bonds'),()=>ui.openWorld('bank'))}</div></div>
        <p class="muted">${t('成员可存入资金。仅创建者和管理员可以支出。解散前请分配余额并结清工程与债券。','Members can deposit. Founders and managers approve spending. Settle projects, bonds and the remaining balance before disbanding.')}</p>
        <div class="lg-title"><h3>${t('联盟账本','Alliance ledger')}</h3>${pages>1?`<div>${button('←',()=>{page--;paint();},'outline',!page)} ${page+1}/${pages} ${button('→',()=>{page++;paint();},'outline',page>=pages-1)}</div>`:''}</div>
        <ul class="lg-rows">${log.slice(page*12,page*12+12).map(row).join('')||`<li>${t('尚无收支记录','No entries yet')}</li>`}</ul>`;
    }
    function paint(){
      actions.length=0;
      profile.hidden=tab!=='members';
      const sections=[['members',t('成员与政策','Members')],['projects',t('联合工程','Projects')],...(a?[['treasury',t('金库','Treasury')],['diplomacy',t('外交','Diplomacy')]]:[]),['orders',t('招标','Tenders')]];
      const counts={projects:league.projects.filter(p=>isOpen(p)).length,orders:league.tenders.filter(o=>o.status==='open').length,
        diplomacy:league.treaties.filter(v=>v.to===a?.id&&v.status==='proposed').length};
      wrap.innerHTML=`<nav class="tabs">${sections.map(([key,label])=>`<button data-lg-tab="${key}" class="${key===tab?'active':''}" aria-pressed="${key===tab}">${label}${counts[key]?` · ${counts[key]}`:''}</button>`).join('')}</nav>
        ${tab==='projects'?renderProjects(context):tab==='treasury'?treasury():tab==='diplomacy'?renderDiplomacy(context):tab==='orders'?renderTenders(context):''}`;
    }
    wrap.onclick=e=>{
      const node=e.target.closest('button');if(!node||node.disabled)return;
      if(node.dataset.lgTab)move(node.dataset.lgTab);else actions[node.dataset.lgAction]?.();
    };
    paint();
  };
}
