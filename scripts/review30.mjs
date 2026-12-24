// A disposable single-host world. Only the extracted ZIP and its own database are used.
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile, execFileSync, fork } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL, fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const dir=mkdtempSync(join(tmpdir(),'squarelands-review30-'));
const here=dirname(fileURLToPath(import.meta.url));
const bundled=process.argv[1].endsWith('/review.mjs');
const rootDir=bundled?dir:resolve(process.env.SQUARELANDS_WEB_ROOT||join(here,'..'));
const entry=join(rootDir,'server/index.js');
let child, password;
const check=process.argv.includes('--check');
async function start(){
  const env={...process.env,HOST:'127.0.0.1',TCP_HOST:'127.0.0.1',DATA_DIR:dir,PORT:'0',TCP_PORT:'0',COOKIE_SECURE:'0'};
  delete env.ROOT_PASSWORD;
  child=fork(entry,[],{cwd:dir,env,stdio:['ignore','ignore','inherit','ipc']});
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('试玩世界未能按时启动')),15000);
    child.on('message',m=>{
      if(m.type==='bootstrap')password=m.password;
      if(m.type==='ready'){clearTimeout(timer);resolve(m.url);}
    });
    child.once('error',reject);
    child.once('exit',code=>{clearTimeout(timer);reject(new Error(`启动中断 ${code}`));});
  });
}
async function stop(){
  if(!child||child.exitCode!==null||child.signalCode!==null)return;
  const closed=once(child,'exit');
  if(child.connected)child.send({type:'shutdown'});
  await closed;
}
for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.once(signal,()=>void stop());
function prepare(g,root,rival,check,editTile){
  g.refreshShop();
  Object.assign(g.config.rules,{cycleSeconds:8,tickSeconds:1});
  g.action(root,'botSettings',{enabled:true,stewardship:false});
  const id=g.action(root,'botAdd',{name:'云岫商会',profile:'transport',difficulty:3,trade:true,expand:false,maxCities:1});
  const bot=g.state.bots.factions[id],operator={id,username:bot.username,role:'player'};
  g.state.profiles[root.id]={color:'#efb437'};
  g.state.profiles[id]={color:'#51c6bf'};
  g.state.research={[root.id]:{known:['railway','aviation','highSpeedRail','smelting','mechanics','automation'],licensed:[],active:null,held:{},offers:[]}};
  for(const tile of g.state.world.tiles){
    if(tile.x>=9&&tile.x<=29&&tile.y>=11&&tile.y<=17){
      editTile(g,{x:tile.x,y:tile.y,terrain:tile.y===17?'river':tile.y===11?'hill':'plain',deposit:null});
    }
  }
  for(const {x,y} of g.state.world.tiles)if(Math.abs(x-19)<=3&&Math.abs(y-22)<=3)editTile(g,{x,y,terrain:'plain',deposit:null});
  g.state.events=[];
  const towns=[];
  for(const [owner,x,name] of [[root,12,'青岚工业城'],[operator,19,'云岫枢纽'],[root,26,'东洲港']]){
    const c=g.city(owner,g.found(owner,{name,x,y:14,sourceCityId:towns[0]?.id}));
    Object.assign(c,{level:3,population:208,readyAt:null,autoSupply:false});
    if(c.foundingSource){towns[0].transportWorkers=0;delete c.foundingSource;}
    g.claim(c);towns.push(c);
    Object.assign(c.stock,{money:25000,wood:570,stone:580,iron:480,steel:280,machinery:150,copper:260,chips:100,food:320,water:460,goods:172,vegetables:150,meat:50,meatProducts:75,clothing:300,coal:250});
  }
  g.action(root,'militaryMode',{enabled:true});
  for(const [i,c] of towns.entries()){
    const owner=i===1?operator:root;
    const sites=[['wind',-2,-3,4],['battery',-3,-3],['waterworks',0,2,2],['farm',1,2,2],['stapleMill',1,1],['meatPlant',2,1],['vegetableFarm',-1,2],['housing',-1,0,2],['park',-1,1],['ranch',2,2],['station',i===0?1:-2,-1],['warehouse',-2,0],['granary',-3,1],['textile',-2,2]];
    if(i===0)sites.push(['barracks',0,-1],['armory',-1,-1],['steelworks',0,-2],['machineFactory',1,-2],['school',1,0],['laboratory',2,0]);
    if(i===1)sites.push(['station',2,-1],['mall',1,0]);
    if(i===2)sites.push(['farm',-3,2],['lumber',2,-2],['quarry',3,-3]);
    for(const [type,dx,dy,level=1] of sites){
      g.build(owner,{cityId:c.id,type,x:c.x+dx,y:c.y+dy});
      Object.assign(c.buildings.at(-1),{level,readyAt:null});
    }
    for(let x=c.x-3;x<=c.x+3;x++){
      if(x<13 || x>24 || x>=18&&x<=20)continue;
      g.action(owner,'rail',{cityId:c.id,x,y:13});
    }
    if(i===1){
      g.action(owner,'railPolicy',{cityId:c.id,access:'public',fee:3});
      g.action(owner,'railUpgrade',{cityId:c.id,level:2});
      c.policy.tariff=2;
    }
    Object.assign(c.stock,{wood:i===2?30:780,stone:i===2?30:770,food:760,goods:178,water:750,equipment:i===0?75:0});
  }
  const [a,,b]=towns;
  g.action(root,'militaryRecruit',{cityId:a.id,name:'青岚卫队',count:16});
  g.tick(g.state.lastTick+1000);
  g.action(root,'railSchedule',{cityId:a.id,to:b.id,capacity:16,minLoad:5,interval:15,feeCap:35,items:[{resource:'wood',amount:10},{resource:'stone',amount:6}]});
  g.state.railway.schedules[0].nextAt=g.now()+1000;
  g.tick(g.state.lastTick+2000);
  const trip=g.state.shipments.find(sh=>sh.lineId);
  assert.equal(trip?.mode,'rail');
  assert.equal(trip.path.filter(t=>t.transfer).length,1);
  assert.equal(trip.serviceFee,3);
  const d=g.city(rival,g.found(rival,{x:19,y:22,name:'南湾商埠'}));
  Object.assign(d,{level:3,population:170,readyAt:null,autoSupply:false});g.claim(d);
  Object.assign(d.stock,{money:16000,wood:560,stone:560,food:330,goods:160,clothing:160,vegetables:120,water:550,iron:130,steel:38,equipment:50});
  for(const [type,x,y] of [['barracks',18,22],['housing',20,22],['wind',21,21],['textile',20,21],['park',18,21]]){
    g.build(rival,{type,cityId:d.id,x,y});d.buildings.at(-1).readyAt=null;
  }
  g.action(rival,'militaryRecruit',{cityId:d.id,name:'南湾卫队',count:12});
  for(const [actor,c,name] of [[root,a,'青岚同盟'],[rival,d,'南湾公约']]) {
    g.action(actor,'allianceCreate',{name});
    g.action(actor,'leagueDeposit',{cityId:c.id,amount:3200});
  }
  const [north]=g.state.alliances;
  const {projectId}=g.action(root,'leagueProject',{cityId:b.id,type:'port'});
  const port=g.state.league.projects[0];
  Object.assign(b.stock,{wood:160,steel:35,machinery:25});
  g.action(root,'leagueContribute',{projectId,cityId:b.id,cost:port.cost,workers:port.workers});
  g.tick(g.state.lastTick+62000);
  assert.equal(port.status,'complete');
  const dam=g.action(root,'leagueProject',{cityId:a.id,type:'dam'});
  g.action(root,'leagueContribute',{...dam,cityId:a.id,cost:{stone:50,steel:10},workers:2});
  g.action(root,'financeIssue',{...dam,amount:200});
  g.action(rival,'financeList',{cityId:d.id,kind:'factory',buildingId:d.buildings.find(v=>v.type==='textile').id,amount:100});
  g.action(rival,'leagueTreaty',{targetId:north.id,kind:'trade'});
  g.action(rival,'leagueTender',{cityId:d.id,resource:'steel',amount:6,budget:200});
  const offerId=g.action(root,'offer',{cityId:a.id,resource:'food',kind:'spot',price:1,amount:30});
  d.stock.food=150;
  g.action(rival,'buyOffer',{cityId:d.id,offerId});
  g.action(root,'seasonGoal',{goal:'industry'});
  g.action(root,'warMode',{enabled:true,rules:{preparation:12,window:180,capture:30,cooldown:30}});
  const targetId=g.state.military.targets.find(t=>!g.state.claims[t.x+','+t.y]).id;
  g.action(rival,'warPropose',{cityId:d.id,targetId,opponentId:north.id,budget:500,autoTruce:50});
  g.state.living.nextAt=g.now()+500;g.state.living.censusAt=g.now()+500;
  g.tick(g.state.lastTick+1000);
  g.state.seasons.endAt=g.now()+(check?17000:120000);
  assert.ok(g.state.living.active);
}
async function inspect(url,version){
  const {chromium}=await import('playwright-core');
  const browser=await chromium.launch({channel:'chrome'});
  const errors=[];
  try{
    const page=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:900}});
    const state=async()=>(await page.request.get(url+'/api/state')).json();
    page.on('pageerror',e=>{console.error(e);errors.push(e.message);});
    page.on('response',r=>{if(r.status()>=400&&!r.url().endsWith('/api/state'))console.log(r.status(),r.url());});
    page.setDefaultTimeout(8000);
    const click=selector=>page.locator(selector).first().click();
    const snap=async name=>{
      await page.mouse.move(0,0);
      await page.waitForTimeout(200);
      const overflow=await page.locator('.tab-panel:visible').evaluateAll(items=>items.filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.id));
      assert.deepEqual(overflow,[],name);
      if(process.env.REVIEW_SHOTS)await page.screenshot({path:join(process.env.REVIEW_SHOTS,name+'.png'),animations:'disabled',style:'#toasts{visibility:hidden!important}'});
    };
    const confirm=async id=>{await click(id);await page.locator('#dialog').waitFor({state:'hidden'});};
    await page.goto(url);
    await page.locator('#user').fill('root');
    await page.locator('#pass').fill(password);
    await click('#auth-submit');
    await page.locator('#current-city strong').waitFor();
    if(await page.locator('[data-trail-stop]').isVisible())await click('[data-trail-stop]');
    assert.equal((await state()).version,version);
    await click('[data-tab=atlas]');
    await page.locator('[data-living-deliver=goods]').waitFor();
    await snap('living');
    await click('#living-policy');
    await click('input[name=tax][value=low] + span');
    await confirm('#living-policy-save');
    await click('[data-living-deliver=goods]');
    await confirm('#living-order-submit');
    assert.ok((await state()).living.active.earnings>0);
    await click('[data-world-section=bank]');
    await snap('bank');
    await click('[data-bank^="buy-"]');await confirm('#bank-submit');
    await click('[data-bank^="invest-"]');await confirm('#bank-submit');
    await click('[data-bank=loan]');await confirm('#bank-submit');
    const f=(await state()).finance;
    assert.equal(f.loans.length,1);assert.equal(f.bonds[0].raised,100);assert.equal(f.investments[0].status,'active');
    await click('[data-tab=alliance]');
    await click('[data-lg-tab=projects]');await snap('projects');
    await page.getByRole('button',{name:'投入资源与工人',exact:true}).click();
    for(const input of await page.locator('#lg-gifts input').all())await input.fill(await input.getAttribute('max'));
    await confirm('#league-form button[type=submit]');
    assert.ok((await state()).league.projects.some(p=>p.type==='dam'&&p.status==='building'));
    await page.getByRole('button',{name:'＋ 提出工程'}).click();
    await snap('catalog');await click('[data-lg-kind=rail]');
    await confirm('#league-form button[type=submit]');
    assert.ok((await state()).league.projects.some(p=>p.type==='rail'&&p.status==='funding'));
    await click('[data-lg-tab=treasury]');await snap('treasury');
    await click('[data-lg-tab=diplomacy]');await snap('diplomacy');
    await page.getByRole('button',{name:'同意',exact:true}).click();
    await page.getByRole('button',{name:'提前终止',exact:true}).waitFor();
    await click('[data-lg-tab=orders]');await snap('orders');
    await page.getByRole('button',{name:'投标',exact:true}).click();
    await page.locator('#league-form [name=price]').fill('180');
    await confirm('#league-form button[type=submit]');
    assert.ok((await state()).league.tenders.some(t=>t.bids.some(b=>b.price===180)));
    await click('[data-tab=military]');await click('[data-mil-tab=war]');
    await snap('war');
    await click('[data-war=accept]');await confirm('#war-confirm');
    await click('[data-war=supply]');await confirm('#war-confirm');
    await click('[data-war=pledge]');await confirm('#war-confirm');
    await click('[data-war=deploy]');await confirm('#war-confirm');
    await page.setViewportSize({width:390,height:844});await snap('war-mobile');
    await click('[data-tab=atlas]');
    for(const key of ['living','bank','honors','history']){await click('[data-world-section='+key+']');await snap(key+'-mobile');}
    await click('[data-world-section=honors]');
    await page.locator('#wear-title').waitFor({timeout:24000});
    await click('#wear-title');await confirm('[data-badge=builder]');
    await page.setViewportSize({width:1440,height:900});await snap('honors');
    await click('[data-world-section=history]');await snap('history');
    await page.locator('.world-entry').filter({hasText:'国际贸易港'}).first().locator('[data-visit]').click();
    await click('#monument');await snap('landmark');
    assert.match(await page.locator('#dialog-content').textContent(),/root/);
    await click('#close-dialog');
    await page.setViewportSize({width:390,height:844});
    await click('#profile');await click('#user-menu .language');
    await page.locator('html[lang=en]').waitFor({state:'attached'});
    await click('[data-tab=atlas]');
    for(const key of ['living','bank','honors','history']){await click('[data-world-section='+key+']');await snap(key+'-en');}
    await click('[data-tab=alliance]');await click('[data-lg-tab=projects]');await snap('projects-en');
    await click('[data-tab=military]');await click('[data-mil-tab=war]');await snap('war-en');
    assert.deepEqual(errors,[]);
    const paused=await page.request.post(url+'/api/admin',{data:{op:'pause',value:true}});
    assert.equal(paused.status(),200);
    const before=await state();
    assert.equal(before.seasons.badges[before.user.id],'builder');
    assert.equal(before.seasons.archives.length,1);
    await stop();
    url=await start();
    const login=await page.request.post(url+'/api/login',{data:{username:'root',password}});
    assert.equal(login.status(),200);
    const after=await state();
    assert.equal(after.paused,true);
    for(const key of ['badges','archives','history'])assert.deepEqual(after.seasons[key],before.seasons[key]);
    assert.deepEqual(after.cities.map(c=>[c.id,c.stock]),before.cities.map(c=>[c.id,c.stock]));
    assert.deepEqual(after.league.projects,before.league.projects);
    console.log('3.0 试玩验证通过（民生、订单、金融、工程、外交、战争、跨季授勋、地标与停服重启）');
  }finally{await browser.close();}
}
try{
  if(bundled)execFileSync('/usr/bin/unzip',['-q',join(here,'Squarelands-Web.zip'),'-d',dir]);
  const {Game,createState}=await import(pathToFileURL(join(rootDir,'server/game.js')));
  const {editTile}=await import(pathToFileURL(join(rootDir,'server/admin-tools.js')));
  const {VERSION}=await import(pathToFileURL(join(rootDir,'shared/release.js')));
  const initial=await start();
  const created=await fetch(initial+'/api/register',{method:'POST',body:JSON.stringify({username:'SouthBay',password})});
  assert.equal(created.status,200);
  await stop();assert.ok(password);
  const db=new DatabaseSync(join(dir,'game.sqlite'));
  try{
    const root=db.prepare("SELECT id,username,role FROM users WHERE role='root'").get();
    const g=new Game(createState(240));
    const rival=db.prepare("SELECT id,username,role FROM users WHERE username='SouthBay'").get();
    prepare(g,root,rival,check,editTile);
    db.prepare('UPDATE saves SET state=? WHERE id=1').run(JSON.stringify(g.state));
  }finally{db.close();}
  const url=await start();
  if(check)await inspect(url,VERSION);
  else{
    console.log(`\n方域 ${VERSION} · 独立试玩世界 · 每周期 8 秒\n\n  网页    ${url}\n  账号    root 和 SouthBay（同一临时密码）\n  密码    ${password}\n\n「世界」接展会订单、投资、认购债券，首季约两分钟后结算。\n「联盟」续建水坝、审议自由贸易提案、参与招标。\n「军团 → 联盟战争」签署协议，授权并派遣青岚卫队。可用另一浏览器登录 SouthBay 参战。\n仅本机可访问。按 Control + C 停服并丢弃试玩进度，下次重新开局。\n`);
    execFile('/usr/bin/open',[url],e=>{if(e)console.log('请手动打开上方网址。');});
    await once(child,'exit');
  }
}finally{await stop();rmSync(dir,{recursive:true,force:true,maxRetries:3});}
