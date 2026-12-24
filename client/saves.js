import { sprite } from './icons.js';
import { drawTile, tileColor } from './atlas.js';

const maxUpload=64*1024*1024;

export function installSaves({$,escape,language,api,toast,openDialog,worldChanged,getState}) {
  const t=(zh,en)=>language()==='en'?en:zh;
  const kindLabel=kind=>({manual:t('手动','Manual'),auto:t('自动','Auto'),
    safety:t('保护','Safety'),import:t('导入','Imported')})[kind];
  function slotName(slot){
    if(slot.kind==='auto')return t('自动备份','Automatic backup');
    if(slot.kind==='safety')return t('切换前的世界','Before world switch');
    return escape(slot.name);
  }
  function slotNote(slot){
    if(slot.kind==='safety'&&language()==='en'){
      return escape(slot.note.replace(/^管理员新建世界「(.+)」$/,'Started “$1”').replace(/^管理员载入存档「(.+)」$/,'Loaded “$1”'));
    }
    return escape(slot.note);
  }
  const date=value=>new Date(value).toLocaleString(t('zh-CN','en-GB'),{
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  });
  const count=value=>Number(value).toLocaleString(t('zh-CN','en-US'));
  const generatorLabel=version=>Number(version)>=2?t('山河与资源','Rivers & resources'):t('经典地图','Classic map');
  const worldMeta=row=>`<span class="save-map-meta"><b>${t('种子','Seed')}</b> ${Number(row.seed)>>>0} · ${generatorLabel(row.generatorVersion)}</span>`;
  const visible=panel=>panel.isConnected && $('#dialog').open;
  function preview(row) {
    return `<div class="save-stats"><span>${t('城市','Cities')} <b>${count(row.cities)}</b></span>
      <span>${t('人口','Population')} <b>${count(row.population)}</b></span>
      <span>${t('玩家','Players')} <b>${count(row.players)}</b></span></div>
      <small>${t('世界时间','World time')} ${date(row.worldTime)} · ${row.paused?t('已暂停','Paused'):escape(row.scale)+'×'}</small>
      <small>${worldMeta(row)}</small>`;
  }
  function entry(slot,index) {
    return `<article data-save-kind="${escape(slot.kind)}" data-index="${index}">
      <div class="save-info"><div class="save-heading"><span>${kindLabel(slot.kind)}</span><strong>${slotName(slot)}</strong></div>
        <small>${escape(slot.worldName)} · ${t('保存于','Saved')} ${date(slot.createdAt)}</small>
        ${slot.note?`<p class="save-note">${slotNote(slot)}</p>`:''}
      </div>
      <div>${preview(slot)}</div>
      <div class="save-actions">
        <button class="outline" data-save-action="load">${t('载入','Load')}</button>
        <a class="outline" data-save-action="export" href="/api/saves/export?id=${encodeURIComponent(slot.id)}" download>${t('导出','Export')}</a>
        <button class="danger" data-save-action="delete">${t('删除','Delete')}</button>
      </div>
    </article>`;
  }
  async function open() {
    openDialog(`<section id="saves-panel" data-no-i18n><h2>${t('存档管理','World saves')}</h2><p role="status">${t('正在读取存档…','Loading saves…')}</p></section>`);
    const panel=$('#saves-panel');
    try {
      const data=await api('/api/saves');
      if(visible(panel))list(data);
    } catch(error) {
      if(!visible(panel))return;
      panel.innerHTML=`<p role="alert">${escape(error.message)}</p><button class="outline">${t('重试','Retry')}</button>`;
      panel.querySelector('button').onclick=open;
    }
  }
  function list(data) {
    const {slots,current,settings}=data;
    const {enabled,intervalMinutes,keep}=settings;
    const schedule=enabled?t(`每 ${intervalMinutes} 分钟，保留最近 ${keep} 份`,`Every ${intervalMinutes} min, keep the last ${keep}`):t('已关闭','Off');
    openDialog(`<section id="saves-panel" data-no-i18n>
      <h2>${t('存档管理','World saves')}</h2>
      <div class="save-world">${sprite('world')}<div><small>${t('当前世界','Current world')}</small><h3>${escape(current.worldName)}</h3></div>
        <div>${preview(current)}</div></div>
      <div class="save-tools">
        <button class="primary" id="save-manual">${t('手动存档','Save game')}</button>
        <button class="outline" id="save-import">${t('导入存档','Import save')}</button>
        <button class="outline" id="save-new">${t('新建世界','New world')}</button>
      </div>
      <div class="save-auto"><div><b>${t('自动备份','Auto backup')}</b><span>${escape(schedule)}</span></div>
        <button id="save-settings">${t('设置','Settings')}</button></div>
      <div class="save-list-title"><h3>${t('存档记录','Saved games')} (${slots.length})</h3><button id="save-refresh">${t('刷新','Refresh')}</button></div>
      ${slots.length?`<small>${t('导出文件含玩家城市与消息等私密数据，请妥善保管。','Keep exports private. They contain player cities and messages.')}</small>
        <div class="save-list">${slots.map(entry).join('')}</div>`:
        `<p class="save-empty">${t('当前进度会自动保存。点击「手动存档」，保留一份能随时载入的副本。','Progress saves as you play. Choose Save game to keep a copy you can return to.')}</p>`}
    </section>`);
    $('#save-refresh').onclick=open;
    $('#save-manual').onclick=()=>form(data,'save');
    $('#save-import').onclick=()=>form(data,'import');
    $('#save-new').onclick=()=>form(data,'new');
    $('#save-settings').onclick=()=>form(data,'settings');
    $('#saves-panel').onclick=e=>{
      const button=e.target.closest('button[data-save-action]');
      if(button)form(data,button.dataset.saveAction,slots[button.closest('article').dataset.index]);
    };
  }
  function form(data,op,slot) {
    const {settings,current}=data;
    const [title,confirm]=({
      save:[t('手动存档','Save game'),t('保存存档','Save')],
      settings:[t('自动备份','Auto backup'),t('保存设置','Save settings')],
      import:[t('导入存档','Import save'),t('确认导入','Import')],
      new:[t('新建世界','New world'),t('创建并切换','Create and switch')],
      load:[t('载入存档','Load save'),t('确认载入','Load save')],
      delete:[t('删除存档','Delete save'),t('确认删除','Delete save')]
    })[op];
    const switching=op==='load'||op==='new';
    const backTo=$('#dialog-content').scrollTop;
    let fields='';
    if(op==='save'||op==='new')fields=`<label>${op==='save'?t('存档名称','Save name'):t('世界名称','World name')}
      <input required name="name" autocomplete="off" maxlength="40" placeholder="${op==='save'?t('例如，铁路通车前','Before opening the railway'):t('为新世界取名','Name the world')}"></label>`;
    if(op==='new')fields+=newWorldFields();
    if(op==='save')fields+=`<label>${t('备注（可选）','Notes (optional)')}<textarea rows="3" maxlength="200" name="note"></textarea></label>`;
    if(op==='import')fields=`<p>${t('仅选择可信来源的方域 JSON 存档。导入后会新增一条记录，当前世界保持不变。','Use a trusted Squarelands JSON file. Import adds a save and keeps your current world running.')}</p>
      <label>${t('存档文件','Save file')} · ${t('最大 64 MiB','64 MiB max')}<input type="file" id="save-file" accept=".json,application/json" required></label>
      <p class="muted">${t('跨服迁移玩家城市时，请一并迁移账号库。同名账号无法自动继承城市。','To move player cities to a new server, migrate the account database too. Matching names alone do not transfer ownership.')}</p>`;
    if(op==='settings')fields=`<label class="save-enabled"><input type="checkbox" name="enabled" ${settings.enabled?'checked':''}>${t('启用自动备份','Enable auto backup')}</label>
      <div class="save-options"><label>${t('间隔（分钟）','Interval (minutes)')}<input type="number" name="intervalMinutes" required min="1" max="1440" value="${settings.intervalMinutes}"></label>
      <label>${t('保留份数','Copies to keep')}<input type="number" name="keep" required min="1" max="100" value="${settings.keep}"></label></div>
      <p class="muted">${t('间隔 1 至 1440 分钟，按现实时间计算。世界暂停时跳过备份。保留 1 至 100 份，调低上限会立即删除超出的旧自动备份。其他存档均保留。','Back up every 1–1440 real minutes while the world is running. Keep 1–100 copies. Lowering the limit immediately deletes excess automatic backups, oldest first. Other saves stay intact.')}</p>`;
    if(slot)fields=`<div class="save-target"><strong>${slotName(slot)}</strong><small>${escape(slot.worldName)} · ${date(slot.createdAt)}</small>${slot.note?`<p class="save-note">${slotNote(slot)}</p>`:''}${preview(slot)}</div>`;
    if(op==='delete')fields+=`<p class="danger">${t('删除后无法恢复。当前世界的进度不受影响。','Deleting this save is permanent. The current world is unaffected.')}</p>`;
    if(switching)fields+=`<p class="switch-warning">${t(`切换前会自动备份「${escape(current.worldName)}」。所有玩家将一起切换世界，服务器账号和密码保留。`,`“${escape(current.worldName)}” will be backed up. Everyone switches worlds. Accounts and passwords stay the same.`)}</p>`;
    openDialog(`<section id="saves-panel" data-no-i18n><h2>${title}</h2>
      <form id="save-form">${fields}
        <p id="save-error" role="alert" class="danger" hidden></p>
        <div class="save-buttons"><button class="outline" type="button" id="save-cancel">${t('返回','Back')}</button>
        <button class="${op==='delete'?'outline danger':'primary'}" type="submit" id="save-confirm">${confirm}</button></div>
      </form></section>`);
    const panel=$('#saves-panel'),editor=$('#save-form'),cancel=$('#save-cancel'),submit=$('#save-confirm'),error=$('#save-error');
    const stopPreview=op==='new'?installNewWorldPreview(editor):()=>{};
    cancel.onclick=()=>{stopPreview();list(data);$('#dialog-content').scrollTop=backTo;};
    if(slot)cancel.focus();
    else if(!matchMedia('(pointer: coarse)').matches)editor.querySelector('input').focus();
    editor.onsubmit=async event=>{
      event.preventDefault();
      if(submit.disabled)return;
      submit.disabled=cancel.disabled=true;
      submit.textContent=t('处理中…','Working…');
      error.hidden=true;
      try {
        const values=new FormData(editor);
        const name=values.get('name')?.trim();
        if(values.has('name')&&!name)throw new Error(t('请输入名称','Enter a name'));
        if(op==='import')await upload($('#save-file').files[0]);
        else {
          const params={op};
          if(slot)Object.assign(params,{id:slot.id,confirm:slot.name});
          if(op==='new'){
            const seed=readSeed(values.get('seed')),map=$('#seed-map').dataset;
            if(map.seed!==String(seed))throw new Error(t('请等待地图预览','Wait for the map preview'));
            Object.assign(params,{name,seed,width:Number(map.width),height:Number(map.height),confirm:'NEW'});
            editor.elements.seed.disabled=$('#seed-reroll').disabled=true;
          }
          if(op==='save')Object.assign(params,{name,note:values.get('note').trim()});
          if(op==='settings')Object.assign(params,{enabled:values.has('enabled'),intervalMinutes:Number(values.get('intervalMinutes')),keep:Number(values.get('keep'))});
          await api('/api/saves',params);
        }
        stopPreview();
        if(switching)await worldChanged();
        else if(visible(panel))await open();
        toast(({save:t('已保存存档','Game saved'),settings:t('已更新自动备份设置','Backup settings saved'),
          import:t('已导入，可在存档记录中载入','Imported. Load it from Saved games.'),new:t('已创建新世界','New world created'),
          delete:t('已删除存档','Save deleted'),load:t('已载入存档','Save loaded')})[op]);
      }catch(e){
        if(!visible(panel))return toast(e.message,true);
        if(op==='new')editor.elements.seed.disabled=$('#seed-reroll').disabled=false;
        error.textContent=e.message;error.hidden=false;
        submit.disabled=cancel.disabled=false;submit.textContent=confirm;
      }
    };
  }
  const randomSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0];
  function readSeed(value) {
    const text=String(value??'').trim();
    if(!/^\d+$/.test(text)||Number(text)>0xffffffff)throw new Error(t('种子须为 0 至 4294967295 的整数','Seed must be an integer from 0 to 4294967295'));
    return Number(text);
  }
  function newWorldFields() {
    const seed=randomSeed();
    return `<section class="world-forge" aria-labelledby="world-forge-title">
      <div class="world-forge-head"><h3 id="world-forge-title">${t('地图工坊','Map workshop')}</h3>
        <button class="outline seed-reroll" type="button" id="seed-reroll">${t('换一张','Reroll')}</button></div>
      <label class="seed-field"><span>${t('地图种子','Map seed')}</span><input required name="seed" inputmode="numeric" pattern="[0-9]*" value="${seed}" autocomplete="off" aria-describedby="seed-help"><small id="seed-help">${t('0 至 4294967295，可分享给其他服主复现同一张地图。','0–4294967295. Share to replay this map.')}</small></label>
      <div class="world-preview" aria-live="polite"><div class="preview-stage"><canvas id="seed-map" aria-label="${t('新世界地图预览','New world map preview')}"></canvas><div class="preview-loading">${t('正在勘察…','Surveying…')}</div></div>
        <div class="preview-report"><p class="preview-status" role="status">${t('正在生成地图预览…','Generating map preview…')}</p><div class="preview-facts"></div><div class="preview-ores"></div></div></div>
    </section>`;
  }
  function installNewWorldPreview(editor) {
    const input=editor.elements.seed,reroll=$('#seed-reroll'),canvas=$('#seed-map'),loading=editor.querySelector('.preview-loading');
    const status=editor.querySelector('.preview-status'),facts=editor.querySelector('.preview-facts'),ores=editor.querySelector('.preview-ores');
    const dialog=$('#dialog'),submit=$('#save-confirm'),error=$('#save-error');
    let timer,controller;
    const stop=()=>{clearTimeout(timer);controller?.abort();dialog.removeEventListener('close',stop);};
    dialog.addEventListener('close',stop,{once:true});
    const fail=message=>{loading.hidden=true;status.classList.add('danger');status.textContent=message;};
    async function update(seed,signal) {
      try {
        const response=await fetch(`/api/saves/preview?seed=${seed}`,{signal});
        const result=await response.json().catch(()=>null);
        if(!response.ok)throw new Error(result?.error||t('地图预览失败','Map preview failed'));
        if(signal.aborted||!visible(editor))return;
        drawSeedMap(canvas,result);renderMapFacts(status,facts,ores,result);loading.hidden=true;
        canvas.hidden=false;submit.disabled=false;
      } catch(e) { if(!signal.aborted)fail(e.message); }
    }
    function requestPreview(delay=0) {
      clearTimeout(timer);controller?.abort();
      error.hidden=canvas.hidden=submit.disabled=true;
      delete canvas.dataset.seed;
      facts.replaceChildren();ores.replaceChildren();status.classList.remove('danger');
      let seed;
      try { seed=readSeed(input.value); } catch(e) { fail(e.message);return; }
      loading.hidden=false;status.textContent=t('正在生成地图预览…','Generating map preview…');
      controller=new AbortController();
      timer=setTimeout(()=>update(seed,controller.signal),delay);
    }
    input.addEventListener('input',()=>requestPreview(240));
    reroll.onclick=()=>{input.value=randomSeed();requestPreview();input.focus();input.select();};
    requestPreview();
    return stop;
  }
  function drawSeedMap(canvas,map) {
    const scale=Math.min(16,Math.max(1,Math.floor(640/Math.max(map.width,map.height))));
    canvas.width=map.width*scale;canvas.height=map.height*scale;
    const context=canvas.getContext('2d',{alpha:false});context.imageSmoothingEnabled=false;
    const at=(x,y)=>x>=0&&x<map.width&&y>=0&&y<map.height?map.tiles[y*map.width+x]:null;
    for(const tile of map.tiles){
      const {x,y}=tile;
      if(scale>=8)drawTile(context,tile,x*scale,y*scale,scale,scale,(dx,dy)=>at(x+dx,y+dy),true);
      else {context.fillStyle=tileColor(tile);context.fillRect(x*scale,y*scale,scale,scale);}
    }
    Object.assign(canvas.dataset,{seed:map.seed,width:map.width,height:map.height});
  }
  function renderMapFacts(status,facts,ores,map) {
    const total=map.tiles.length||1,number=value=>`${Math.round(value/total*100)}%`;
    const buildable=map.tiles.filter(tile=>['plain','hill','plateau'].includes(tile.terrain)).length;
    const fresh=map.tiles.filter(tile=>['river','lake'].includes(tile.terrain)).length;
    const resources={iron:t('铁矿','Iron'),coal:t('煤矿','Coal'),copper:t('铜矿','Copper'),oil:t('原油','Oil'),gold:t('金矿','Gold'),silver:t('银矿','Silver'),rare:t('稀土','Rare earth')};
    const counts={};
    let deposits=0;
    for(const {deposit} of map.tiles)if(deposit){deposits++;counts[deposit]=(counts[deposit]||0)+1;}
    const biomeCounts=map.tiles.reduce((all,tile)=>(tile.biome&&(all[tile.biome]=(all[tile.biome]||0)+1),all),{});
    const dominant=Object.entries(biomeCounts).sort((a,b)=>b[1]-a[1])[0]?.[0];
    const biomeName={forest:t('森林','Forest'),grassland:t('草原','Grassland'),desert:t('沙漠','Desert'),snow:t('雪原','Snow'),wetland:t('湿地','Wetland')}[dominant];
    status.textContent=t(`种子 ${map.seed} · 已勘察 ${map.width} × ${map.height} 格`,`Seed ${map.seed} · surveyed ${map.width} × ${map.height} tiles`);
    facts.innerHTML=`<span><b>${number(buildable)}</b>${t('可建城','Buildable')}</span><span><b>${number(fresh)}</b>${t('淡水','Fresh water')}</span><span><b>${number(deposits)}</b>${t('有矿藏','Deposits')}</span>${biomeName?`<span><b>${biomeName}</b>${t('主要生态','Main biome')}</span>`:''}`;
    ores.innerHTML=`<details ${matchMedia('(min-width:601px)').matches?'open':''}><summary>${t('矿藏分布（格）','Deposit tiles')}</summary><div>${Object.entries(resources).map(([key,name])=>`<span>${name}<b>${count(counts[key]||0)}</b></span>`).join('')}</div></details>`;
  }
  async function upload(file) {
    if(!file?.size || file.size>maxUpload)throw new Error(t('请选择非空且不超过 64 MiB 的存档','Choose a nonempty save up to 64 MiB'));
    const res=await fetch('/api/saves/import',{method:'POST',headers:{'Content-Type':'application/json','X-Squarelands-World':getState().worldEpoch},body:file});
    if(!res.ok){
      const result=await res.json().catch(()=>null);
      throw new Error(result?.error||t('导入失败，请检查文件格式和大小','Import failed. Check the file type and size.'));
    }
  }
  return {open};
}
