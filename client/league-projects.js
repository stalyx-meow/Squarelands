import { PROGRAMS, RESEARCH_GOAL, CHOICES, LANDMARKS, LAUNCH_COST, isOpen, projectTerms, shortfall, staffing } from '/shared/league.js';
import { landmark } from './league-art.js';

export function renderProjects(ctx){
  const {ui,s,a,league,me,manager,mine,members,t,esc,res,cost,input,select,form,choose,options,button,move}=ctx;
  const {act,openDialog,locate,now}=ui;
  const worker=t('施工人员','Builders');
  const rules=`<p class="lg-notice">${t('成员过半同意后开放筹建。物资和工人到齐即开工，超期保留进度。完工前，管理者或两端城主可取消。捐助退回原城，拨款退回金库，外包材料归主办城，工人自动归队。','Funding opens on a majority vote. Work starts when fully funded and staffed. Delays keep progress. Before completion, managers and host or terminal owners can cancel. Donations and grants return to their sources, purchased materials go to the host and crews return home.')}</p>`;
  const terms=(type,route,compact)=>{
    const info=projectTerms(type,route,compact);
    return `<p class="lg-estimate">${cost(info.cost)}<br>${worker} × ${info.workers} · ${info.required}s ${compact?t('· 小联盟半价','· Small alliance, half cost'):''}</p>`;
  };
  const heading=type=>`<div class="lg-heading">${landmark(type)}<h3>${t(...LANDMARKS[type].name)}</h3></div>`;
  function propose(type){
    const rail=type==='rail';
    const node=form(t('新建工程提案','Propose a project'),`${heading(type)}<p>${t(...LANDMARKS[type].benefit)}</p>
      <div class="form-grid">${choose(mine,t('主办城市','Host city'))}${select(t('工程地块','Site'),'site','')}
      ${rail?select(t('终点城市','Destination'),'to',''):''}</div>
      ${rail?`<div class="lg-choices">${['valley','tunnel'].map((route,i)=>`<label><span><input type="radio" name="route" value="${route}" ${i?'':'checked'}>${t(...CHOICES[route])}</span>${terms(type,route,a.members.length<=2)}</label>`).join('')}</div>`:terms(type,null,a.members.length<=2)}
      ${rules}<p class="muted">${t('提案自带一票。1–2 位成员时自动采用简化预算。','Your proposal includes your vote. Alliances of 1–2 members automatically use a smaller budget.')}</p>`,
      t('提交表决','Submit for vote'),({site,...args})=>{const [x,y]=site.split(',').map(Number);return act('leagueProject',{...args,type,x,y});});
    const update=()=>{
      const c=mine.find(c=>c.id===node.elements.cityId.value);
      const center=`${c.x},${c.y}`;
      const sites=Object.keys(s.claims).filter(k=>s.claims[k]===c.id&&!league.projects.some(p=>p.status!=='canceled'&&k===`${p.x},${p.y}`));
      node.elements.site.innerHTML=sites.map(k=>`<option value="${k}" ${k===center?'selected':''}>${k===center?t('城心 ','Center '):''}(${k})</option>`).join('')||`<option value="">${t('无可选地块','No free sites')}</option>`;
      if(rail)node.elements.to.innerHTML=options(members.filter(city=>city!==c))||`<option value="">${t('需另一座盟城','Need a second city')}</option>`;
    };
    node.elements.cityId.onchange=update;update();
  }
  function catalog(){
    openDialog(`<section class="lg-catalog" data-no-i18n><h2>${t('选择联合工程','Choose a joint project')}</h2>
      <p class="muted">${t('选定工程后选择主办城与地块，查看准确预算。','Choose a project, then select a city and a site to see the full budget.')}</p>
      <div>${Object.entries(LANDMARKS).map(([key,w])=>{
        const conflict=league.projects.some(p=>p.allianceId===a.id&&p.type===key&&p.status!=='canceled'&&['expo','university','space'].includes(key));
        const issue=conflict?t('已有同类工程','Already proposed'):key==='rail'&&members.length<2?t('需要两座盟城','Needs two cities'):'';
        return `<button type="button" class="outline" data-lg-kind="${key}" ${issue?'disabled':''}>${heading(key)}<small>${t(...w.benefit)}</small>
          <strong>${issue||`${t('起始预算','From')} ◈ ${projectTerms(key,'valley',a.members.length<=2).cost.money} →`}</strong></button>`;
      }).join('')}</div></section>`);
    for(const b of document.querySelectorAll('[data-lg-kind]'))b.onclick=()=>propose(b.dataset.lgKind);
  }
  function give(p,treasury=false){
    const label=treasury?t('金库拨款','Allocate treasury funds'):t('投入资源与工人','Contribute goods and labor');
    const node=form(label,`${heading(p.type)}${treasury?`<p>${t('金库余额','Treasury')} ◈ ${a.treasury}</p>${input(t('拨款','Grant'),'treasury',Math.min(shortfall(p,'money'),a.treasury),Math.min(shortfall(p,'money'),a.treasury),.01,.01)}`:
      `${choose(mine,t('出资城市','Contributor city'))}<div id="lg-gifts" class="form-grid"></div><p class="muted">${t('每项显示可投入上限。投入后该城暂不能出售或拆除，退出联盟仍保留投入。','Each field shows its maximum. Contributions stay committed after leaving. You cannot sell or abandon this city until release.')}</p>`}`,
      t('确认投入','Confirm contribution'),({cityId,workers,treasury,...goods})=>act('leagueContribute',{projectId:p.id,cityId,workers,treasury,cost:Object.fromEntries(Object.entries(goods).filter(([,n])=>n>0))}));
    if(treasury)return;
    const update=()=>{
      const city=mine.find(c=>c.id===node.elements.cityId.value);
      const fields=Object.keys(p.cost).filter(k=>shortfall(p,k)>0).map(k=>[k,res(k),Math.floor(Math.min(shortfall(p,k),city.stock[k]))]);
      if(staffing(p)<p.workers)fields.push(['workers',worker,Math.min(p.workers-staffing(p),city.constructionAvailable)]);
      node.querySelector('#lg-gifts').innerHTML=fields.map(([k,label,max])=>input(`${label} ≤ ${max}`,k,max,0,0)).join('');
    };
    node.elements.cityId.onchange=update;update();
  }
  function details(p){
    openDialog(`<section class="lg-breakdown" data-no-i18n><h2>${t(...LANDMARKS[p.type].name)}</h2>
      <p>${esc(p.allianceName)} · ${esc(p.host)} (${p.x}, ${p.y}) ${p.destination?`→ ${esc(p.destination)}`:''}</p>
      <p>${t(...LANDMARKS[p.type].benefit)}</p>
      <h3>${t('项目预算','Budget')}</h3>${terms(p.type,p.route,p.compact)}
      ${p.votes?`<h3>${t('票决记录','Ballot')}</h3><p>${Object.entries(p.votes).map(([id,v])=>`${ctx.username(id)} · ${t(...CHOICES[v])}`).join(' / ')}</p>`:''}
      <h3>${t('建设者','Builders')}</h3><ul class="lg-rows">${p.treasury?`<li>${t('联盟金库','Treasury')} <b>◈ ${p.treasury}</b></li>`:''}
      ${p.contributors.map(c=>`<li><div><strong>${esc(c.name)} · ${esc(c.cityName)} ${c.contract?t(' · 承包商',' · Contractor'):''}</strong><small>${cost(c.cost)} ${c.workers?` · ${worker} × ${c.workers}`:''}</small></div></li>`).join('')}</ul>
      ${isOpen(p)?rules:''}</section>`);
  }
  function controls(p){
    if(p.allianceId!==a?.id)return '';
    const args={projectId:p.id};
    let commands='';
    if(p.status==='voting'){
      const choices=p.type==='rail'?['valley','tunnel','no']:['yes','no'];
      commands+=`<p>${t('通过所需票数','Votes needed')} ${Math.floor(a.members.length/2)+1}</p><div class="lg-actions">${choices.map(key=>{
        const count=Object.values(p.votes).filter(v=>v===key).length;
        return button(`${p.votes[me]===key?'✓ ':''}${t(...CHOICES[key])} · ${count}`,()=>act('leagueVote',{...args,choice:key}),'outline',p.votes[me]===key);
      }).join('')}</div>`;
    }
    const cmds=[];
    if(p.status==='funding'){
      cmds.push(button(t('投入资源与工人','Contribute'),()=>give(p),'primary',!mine.length));
      if(manager&&shortfall(p,'money')>0)cmds.push(button(t('金库拨款','Allocate funds'),()=>give(p,true),'outline',!a.treasury),button(t('发债筹资','Issue bonds'),()=>ui.openWorld('bank')));
      if(manager)cmds.push(button(t('招标采购','Find a contractor'),()=>move('orders')));
    }
    if(isOpen(p)&&(manager||mine.some(c=>[p.cityId,p.to].includes(c.id))))cmds.push(button(t('取消工程','Cancel project'),()=>form(t('取消工程','Cancel project'),heading(p.type)+rules,t('取消并退款','Cancel and refund'),()=>act('leagueCancel',args),'outline danger'),'outline danger'));
    if(p.type==='university'&&p.status==='complete') {
      const labs=mine.filter(c=>c.buildings.some(b=>b.type==='laboratory'&&!b.readyAt));
      for(const [topic,info] of Object.entries(PROGRAMS)){
        const study=p.programs?.[topic];
        const available=labs.filter(c=>!Object.values(p.programs||{}).some(v=>!v.completedAt&&v.teams[c.id]));
        const title=t(...info.name),label=study?.completedAt?t('已完成','Completed'):Math.floor(study?.progress||0)+' / '+RESEARCH_GOAL;
        commands+=`<p><b>${title} · ${label}</b>　${t(...info.effect)}</p>`;
        if(!study?.completedAt)cmds.push(button(title,()=>form(title,choose(available)+'<p>'+t('投入 60 资金和 1 芯片。各城每级运转中的实验室每秒贡献 1 点，单城每秒最多 3 点。每城同时限一个联合课题。','Contribute 60 funds and 1 chip. Each active lab level adds one point per second, up to 3 per city. One joint topic per city at a time.')+'</p>',t('参与研究','Join research'),v=>act('leagueStudy',{...args,...v,topic})),'outline',!available.length));
      }
      if(!labs.length)commands+='<p>'+t('建成实验室后即可参与研究。','Build a laboratory to contribute.')+'</p>';
    }
    if(p.type==='space'&&p.status==='complete'){
      const cooling=p.launchAt>now();
      cmds.push(button(cooling?ctx.left(p.launchAt):t('发射卫星','Launch satellite'),()=>form(t('发射卫星','Launch satellite'),`${choose()}<p>${cost(LAUNCH_COST)}</p><p>${t('联盟金库获得 1,400。','The treasury receives 1,400.')}</p>`,t('确认发射','Launch'),v=>act('leagueLaunch',{...args,...v})),'primary',cooling||!mine.length));
    }
    return commands+`<div class="lg-actions">${cmds.join('')}</div>`;
  }
  function card(p){
    const phase={voting:t('表决中','Voting'),funding:t('筹建中','Funding'),building:p.progress<p.required/3?t('地基施工','Foundations'):p.progress<2*p.required/3?t('主体施工','Construction'):t('竣工验收','Inspection'),complete:t('已竣工','Complete'),canceled:t('已取消','Canceled')};
    return `<article class="shipment lg-work"><div class="lg-title">${heading(p.type)}<strong>${phase[p.status]}${p.route?' · '+t(...CHOICES[p.route]):''}</strong></div>
      <div>${esc(p.allianceName)} · ${esc(p.host)}${p.destination?` → ${esc(p.destination)}`:''} ${button(`(${p.x}, ${p.y}) ↗`,()=>locate(p.x,p.y),'')}</div>
      <p>${t(...LANDMARKS[p.type].benefit)}</p>
      ${p.status==='voting'?(p.type==='rail'?['valley','tunnel'].map(k=>`<b>${t(...CHOICES[k])}</b>${terms(p.type,k,p.compact)}`).join(''):terms(p.type,null,p.compact)):''}
      ${p.status==='funding'?`<div class="lg-gaps">${[...Object.entries(p.cost),['workers',p.workers]].map(([k,n])=>{
        const given=k==='workers'?staffing(p):p.paid[k]||0;
        return `<span class="${given===n?'funded':''}">${k==='workers'?worker:res(k)} ${given}/${n}</span>`;
      }).join('')}</div>`:''}
      ${p.status==='building'?`<progress max="${p.required}" value="${p.progress}"></progress><p>${Math.floor(p.progress/p.required*100)}% · ${Math.ceil(p.required-p.progress)}s</p>`:''}
      ${isOpen(p)&&p.dueAt<now()?`<p class="negative">${t('已延期，保留全部进度','Delayed. All progress retained.')}</p>`:''}
      ${controls(p)}${button(t('预算、票决与建设者','Budget, votes and builders'),()=>details(p),'')}</article>`;
  }
  const active=league.projects.filter(isOpen),closed=league.projects.filter(p=>!isOpen(p));
  return `<div class="lg-title"><h3>${t('联合工程','Joint projects')}</h3>${a?button(t('＋ 提出工程','＋ Propose a project'),catalog,'primary',!mine.length):button(t('加入联盟','Join an alliance'),()=>move('members'))}</div>
    ${!a||!mine.length?`<p>${t('加入联盟并建成城市后，即可发起工程。','Join an alliance and complete a city to propose a project.')}</p>`:''}
    ${active.map(card).join('')||`<p class="muted">${t('当前没有在建工程。铁路、水坝、港口、联合大学、博览会和航天中心可供选择。','No active projects. Propose a railway, dam, port, university, expo or space center.')}</p>`}
    ${closed.length?`<h3 class="spaced">${t('世界地标与工程记录','Landmarks and past projects')}</h3>${closed.map(card).join('')}`:''}`;
}
