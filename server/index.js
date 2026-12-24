import { SaveSlots, MAX_IMPORT_BYTES } from './save-slots.js';
import { quoteFoundingSupply, quotePlanSupply } from './planning.js';
import { ensureRoom } from './storage.js';
import { clockDue, controlClock, restartClock } from './clock.js';
import {VERSION} from '../shared/release.js';
import http from 'node:http';
import { once } from 'node:events';
import {createGameTcpServer} from './tcp.js';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configured, applySettings, settingFields } from './settings.js';
import { inside, readBody, proxyResolver } from './http-utils.js';
import { Game, createState } from './game.js';
import {editTile} from './admin-tools.js';
import { PRICES, RESOURCES } from '../shared/config.js';
import { startupOptions, localUrl, openBrowser } from './web-start.js';
let options;
try {
  options = startupOptions();
} catch (error) {
  console.error(`启动参数错误：${error.message}\n用法：node server/index.js [--open]`);
  process.exit(1);
}

// Reserve both ports before opening a save. HTTP may receive requests while TCP resolves its host.
let ready = false;
const server = http.createServer(dispatch);
const tcp = createGameTcpServer({ dispatch, version: VERSION });
const host = process.env.HOST || '127.0.0.1';
async function listen(listener, service, port, address) {
  try {
    await once(listener.listen(port, address), 'listening');
  } catch (error) {
    await new Promise(resolve => process.stderr.write(`${service} 启动失败：${error.message}\n`, resolve));
    process.exit(1);
  }
}
await listen(server, 'HTTP', options.port, host);
await listen(tcp, 'TCP', options.tcpPort, process.env.TCP_HOST || host);

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const dataDir=resolve(process.env.DATA_DIR||resolve(root,'data')); mkdirSync(dataDir,{recursive:true,mode:0o700});
const db=new DatabaseSync(resolve(dataDir,'game.sqlite'));db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, salt TEXT, hash TEXT, role TEXT, banned INTEGER DEFAULT 0); CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT, expires INTEGER); CREATE TABLE IF NOT EXISTS saves (id INTEGER PRIMARY KEY, state TEXT);');
const hash=(password,salt)=>scryptSync(password,salt,64).toString('hex');
const newUser=(username,password,role='player')=>{const id=randomBytes(16).toString('hex'),salt=randomBytes(16).toString('hex');db.prepare('INSERT INTO users (id,username,salt,hash,role) VALUES (?,?,?,?,?)').run(id,username,salt,hash(password,salt),role);return {id,username,role};};
if(!db.prepare('SELECT id FROM users WHERE role=?').get('root')){const password=process.env.ROOT_PASSWORD||randomBytes(12).toString('base64url');newUser('root',password,'root');if(process.send){process.send({type:'bootstrap',password});console.log('首次创建 root 账号，初始密码已发送至本机服务端控制台。');}else{process.stdout.write(`\n首次创建 root 账号，密码：${password}\n请保存此密码，并在管理界面修改。\n\n`);}}
const saved=db.prepare('SELECT state FROM saves WHERE id=1').get();
const previousWorld=saved && JSON.parse(saved.state);
if(saved&&(previousWorld.schemaVersion??1)<2){writeFileSync(resolve(dataDir,`backup-before-v2-${Date.now()}.json`),saved.state,{mode:0o600});}
if(saved&&(previousWorld.featureVersion??0)<3){db.prepare('VACUUM INTO ?').run(resolve(dataDir,`backup-before-v130-${Date.now()}.sqlite`));}
if(saved && !previousWorld.storageVersion) {
  db.prepare('VACUUM INTO ?').run(resolve(dataDir,`backup-before-v210-${Date.now()}.sqlite`));
}
if (saved && previousWorld.storageVersion && !previousWorld.marketVersion) {
  db.prepare('VACUUM INTO ?').run(resolve(dataDir,`backup-before-v220-${Date.now()}.sqlite`));
}
if (saved && previousWorld.marketVersion && !previousWorld.industryVersion) {
  db.prepare('VACUUM INTO ?').run(resolve(dataDir,`backup-before-v230-${Date.now()}.sqlite`));
}
if (saved && previousWorld.industryVersion && !previousWorld.continentVersion) {
  db.prepare('VACUUM INTO ?').run(resolve(dataDir,`backup-before-v240-${Date.now()}.sqlite`));
}
if (saved && previousWorld.continentVersion && !previousWorld.livingVersion) {
  db.prepare('VACUUM INTO ?').run(resolve(dataDir,`backup-before-v300-${Date.now()}.sqlite`));
}
if (saved && previousWorld.livingVersion && previousWorld.world.generatorVersion===undefined) {
  db.prepare('VACUUM INTO ?').run(resolve(dataDir,`backup-before-v310-${Date.now()}.sqlite`));
}
const game=new Game(previousWorld??createState());
restartClock(game.state);
const save=()=>db.prepare('INSERT INTO saves (id,state) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state').run(JSON.stringify(game.state));
if(!saved)game.refreshShop();
save();
const archives=new SaveSlots(db,game);
const epoch=()=>game.state.worldEpoch??'initial';
const publicUser=u=>({id:u.id,username:u.username,role:u.role});
const sessions=db.prepare('SELECT users.*, sessions.expires FROM sessions JOIN users ON users.id=sessions.user_id WHERE token=?');
const attempts=new Map();
const clientIP=proxyResolver(process.env.TRUSTED_PROXIES||'');
const limiter=(key,max=20)=>{const now=Date.now(),a=attempts.get(key)||{count:0,reset:now+60000};if(now>a.reset){a.count=0;a.reset=now+60000;}a.count++;attempts.set(key,a);if(a.count>max){const e=new Error('操作频繁，请稍后再试');e.status=429;e.retryAfter=Math.max(1,Math.ceil((a.reset-now)/1000));throw e;}};
const cleanUser=u=>({id:u.id,username:u.username,role:u.role,banned:!!u.banned});
const admin=(user,p)=>{
  if(user.role!=='root')throw new Error('需要 root 权限');
  if(p.op==='pause'||p.op==='timeScale')controlClock(game,user,p);
  else if(p.op==='grant'){const c=game.state.cities.find(c=>c.id===p.cityId);if(!c||typeof p.resource!=='string'||!Object.hasOwn(RESOURCES,p.resource)||!Number.isFinite(p.amount)||p.amount<1||p.amount>1000000)throw new Error('城市、资源或数量无效');ensureRoom(game,c,{[p.resource]:p.amount});game.credit(c,p.resource,p.amount,'grant');game.log(`管理员向 ${c.name} 发放 ${p.amount} ${RESOURCES[p.resource][0]}`);}
  else if(p.op==='ban'){const target=db.prepare('SELECT * FROM users WHERE id=?').get(p.userId);if(!target||target.role==='root')throw new Error('无法操作此账号');db.prepare('UPDATE users SET banned=? WHERE id=?').run(p.value?1:0,p.userId);if(p.value){db.prepare('DELETE FROM sessions WHERE user_id=?').run(p.userId);game.state.pendingActions=game.state.pendingActions.filter(a=>a.user.id!==p.userId);for(const [id,grant] of Object.entries(game.state.bots?.stewards||{}))if(grant.owner===p.userId)delete game.state.bots.stewards[id];}game.log(`管理员${p.value?'封禁':'解封'}了 ${target.username}`);}
  else if(p.op==='tile')editTile(game,p);
  else if(p.op==='account'){
    const target=db.prepare('SELECT * FROM users WHERE id=?').get(p.userId);if(!target)throw new Error('账号不存在');
    if(p.username!==undefined){if(typeof p.username!=='string'||!/^[\p{L}\p{N}_-]{2,20}$/u.test(p.username)||(p.username.toLowerCase()==='root'&&target.role!=='root')||(target.role==='root'&&p.username!=='root'))throw new Error('用户名无效');const taken=db.prepare('SELECT id FROM users WHERE username=?').get(p.username);if(taken&&taken.id!==target.id)throw new Error('用户名已存在');db.prepare('UPDATE users SET username=? WHERE id=?').run(p.username,target.id);for(const c of game.state.cities)if(c.owner===target.id)c.ownerName=p.username;for(const o of game.state.offers)if(o.owner===target.id)o.seller=p.username;for(const a of game.state.pendingActions)if(a.user.id===target.id)a.user.username=p.username;}
    if(p.password!==undefined){if(typeof p.password!=='string'||p.password.length<10||p.password.length>128)throw new Error('新密码长度为 10–128 位');const salt=randomBytes(16).toString('hex');db.prepare('UPDATE users SET salt=?,hash=? WHERE id=?').run(salt,hash(p.password,salt),target.id);}
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);game.log('管理员更新了用户账号');
  }
  else if(p.op==='settings'){game.state.settings=p.reset?configured():applySettings(game.config,p.values);game.log('管理员更新了世界参数');}
  else if(p.op==='reset'){
    if(p.confirm!=='重置世界')throw new Error('请输入“重置世界”确认');
    archives.perform({op:'new',name:game.state.worldName??'方域',confirm:'NEW'});
  }
  else if(p.op==='refreshShop'){game.refreshShop();}
  else if(p.op==='password'){if(typeof p.password!=='string'||p.password.length<10||p.password.length>128)throw new Error('新密码长度为 10–128 位');const salt=randomBytes(16).toString('hex');db.prepare('UPDATE users SET salt=?,hash=? WHERE id=?').run(salt,hash(p.password,salt),user.id);db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);}
  else throw new Error('未知管理操作');
};
const body=readBody;
async function dispatch(req,res){
  if (!ready) return res.writeHead(503, { Connection: 'close' }).end();
  const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname.startsWith('/api/')){
      if(req.method==='GET'&&url.pathname==='/api/health')return json(200,{service:'squarelands',protocol:1,version:VERSION});
      if(req.method==='POST'&&req.headers.origin&&req.headers.origin!==`http://${req.headers.host}`&&req.headers.origin!==`https://${req.headers.host}`)return json(403,{error:'请求来源不受信任'});
      if(req.method==='POST')limiter(`overall:${clientIP(req)}`,600);
      if(url.pathname==='/api/login'||url.pathname==='/api/register'){
        if(req.method!=='POST')return json(405,{error:'需要 POST 请求'});
        const p=await body(req);if(typeof p.username!=='string'||!/^[\p{L}\p{N}_-]{2,20}$/u.test(p.username)||typeof p.password!=='string'||p.password.length<8||p.password.length>128)throw new Error('用户名需为 2–20 位文字、数字、下划线；密码需为 8–128 位');
        limiter(`auth:${clientIP(req)}:${p.username.toLowerCase()}`,15);limiter(`auth-account:${p.username.toLowerCase()}`,60);
        let user;if(url.pathname==='/api/register'){if(p.username.toLowerCase()==='root'||db.prepare('SELECT id FROM users WHERE username=?').get(p.username))throw new Error('用户名已存在');if(db.prepare('SELECT count(*) AS count FROM users').get().count>=5000)throw new Error('服务器注册人数已满');user=newUser(p.username,p.password);}
        else {user=db.prepare('SELECT * FROM users WHERE username=?').get(p.username);const salt=user?.salt||'invalid-user-salt';const candidate=Buffer.from(hash(p.password,salt),'hex');if(!user||!timingSafeEqual(candidate,Buffer.from(user.hash,'hex')))return json(401,{error:'用户名或密码不正确'});if(user.banned)return json(403,{error:'账号已被封禁'});}
        const token=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(token,user.id,Date.now()+7*86400000);res.setHeader('Set-Cookie',`session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${process.env.COOKIE_SECURE==='1'?'; Secure':''}`);return json(200,{user:publicUser(user)});
      }
      const token=req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith('session='))?.slice(8);
      const user=token?sessions.get(token):null;if(!user||user.banned||user.expires<Date.now())return json(401,{error:'请先登录'});
      if(req.method==='GET'&&url.pathname==='/api/state')return json(200,{user:publicUser(user),worldEpoch:epoch(),...game.view(user,url.searchParams.get('world')),players:[...db.prepare('SELECT id,username FROM users WHERE banned=0').all(),...Object.values(game.state.bots?.factions||{}).map(({id,username})=>({id,username,bot:true}))]});
      if(req.method==='GET'&&url.pathname==='/api/admin'){if(user.role!=='root')return json(403,{error:'需要 root 权限'});return json(200,{settings:game.config,settingFields:settingFields(game.config),users:db.prepare('SELECT id,username,role,banned FROM users').all().map(cleanUser),stats:{cities:game.state.cities.length,offers:game.state.offers.filter(o=>o.status==='open').length,contracts:game.state.contracts.filter(c=>c.status==='active').length,seed:game.state.world.seed}});}
      const catalog=url.pathname==='/api/saves',upload=url.pathname==='/api/saves/import';
      if(catalog||upload||url.pathname==='/api/saves/export'||url.pathname==='/api/saves/preview'){
        if(user.role!=='root')return json(403,{error:'需要 root 权限'});
        if(url.pathname==='/api/saves/preview' && req.method==='GET'){
          limiter(`preview:${user.id}`,60);
          return json(200,archives.previewMap(url.searchParams.get('seed')));
        }
        if(catalog && req.method==='GET')return json(200,archives.list());
        if(url.pathname==='/api/saves/export' && req.method==='GET'){
          const file=archives.export(url.searchParams.get('id'));
          res.setHeader('Content-Disposition',`attachment; filename="squarelands-${file.state.world.seed}.json"; filename*=UTF-8''${encodeURIComponent(file.name).replaceAll("'",'%27')}.json`);
          return json(200,file);
        }
        if(req.method!=='POST' || !catalog&&!upload)return json(405,{error:'请求方式无效'});
      }
      if(req.method!=='POST')return json(404,{error:'接口不存在'});
      limiter(`account:${user.id}`,180);
      if(url.pathname==='/api/logout'){db.prepare('DELETE FROM sessions WHERE token=?').run(token);res.setHeader('Set-Cookie','session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return json(200,{ok:true});}
      const requestedEpoch=req.headers['x-squarelands-world']??epoch();
      const p=await body(req,upload?MAX_IMPORT_BYTES:undefined);
      if(requestedEpoch!==epoch())return json(409,{error:'世界已切换，请刷新后重试 / World switched. Refresh and retry.'});
      if(url.pathname==='/api/plan-supply')return json(200,quotePlanSupply(game,user,p));
      if(url.pathname==='/api/founding-supply')return json(200,quoteFoundingSupply(game,user,p));
      if(catalog||upload){
        // Uploads may outlast a concurrent logout or password change.
        const current=sessions.get(token);
        if(!current || current.role!=='root' || current.banned || current.expires<Date.now())return json(401,{error:'请重新登录'});
        const before=game.state;
        db.exec('BEGIN IMMEDIATE');
        try{
          const result=upload?archives.import(p):archives.perform(p);
          if(game.state!==before)save();
          db.exec('COMMIT');
          return json(200,{ok:true,result});
        }catch(error){
          db.exec('ROLLBACK');game.state=before;
          if(error.code==='ERR_SQLITE_ERROR')return json(500,{error:'存档写入失败，已回滚 / Save failed. Changes rolled back.'});
          throw error;
        }
      }
      if(url.pathname==='/api/action'&&['quoteCargo','quoteMarket','priceHistory','militaryPreview','warSupplyQuote','seasonHistory'].includes(p.action))return json(200,{ok:true,result:game.coreAction(user,p.action,p)});
      const snapshot=structuredClone(game.state);
      if(p.action==='message'&&p.toUser){p.recipient=db.prepare('SELECT id,username FROM users WHERE id=? AND banned=0').get(p.toUser);if(!p.recipient)throw new Error('目标玩家不存在');}else delete p.recipient;
      if(['alliancePolicy','allianceInvite'].includes(p.action)&&p.playerId)p.validPlayer=Object.hasOwn(game.state.bots?.factions||{},p.playerId)||!!db.prepare('SELECT id FROM users WHERE id=? AND banned=0').get(p.playerId);
      if(p.action==='policy'&&p.playerId)p.policyPlayer=Object.hasOwn(game.state.bots?.factions||{},p.playerId)||!!db.prepare('SELECT id FROM users WHERE id=? AND banned=0').get(p.playerId);
      if(!['/api/action','/api/admin'].includes(url.pathname))return json(404,{error:'接口不存在'});
      db.exec('BEGIN IMMEDIATE');
      try{let result;if(url.pathname==='/api/action')result=game.action(user,p.action,p);else admin(user,p);
        try{save();db.exec('COMMIT');}catch(error){error.status=500;error.message='保存失败，操作已回滚';throw error;}
        return json(200,{ok:true,result});
      }catch(error){db.exec('ROLLBACK');game.state=snapshot;throw error;}
    }
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);return res.end();}
    const file=url.pathname==='/'?resolve(root,'client/index.html'):resolve(root,`.${decodeURIComponent(url.pathname)}`);
    if(!inside(file,resolve(root,'client'))&&!inside(file,resolve(root,'shared'))){res.writeHead(404);return res.end('Not found');}
    if(!existsSync(file)||!statSync(file).isFile()){res.writeHead(404);return res.end('Not found');}
    const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
    res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'"});res.end(req.method==='HEAD'?undefined:readFileSync(file));
  }catch(error){if(error.retryAfter)res.setHeader('Retry-After',String(error.retryAfter));json(error.status||400,{error:error.message||'请求失败',...(error.supply?{shortage:error.supply}:{})});}
}
const timer=setInterval(()=>{const wallTime=Date.now();if(!clockDue(game,wallTime))return;const snapshot=structuredClone(game.state);try{game.tick(wallTime,false);save();}catch(e){game.state=snapshot;console.error('世界更新失败',e);}},250);
const backupTimer=setInterval(()=>{
  try{archives.automatic();}catch(error){console.error('自动备份失败，保留当前世界和已有备份',error);}
},5000);
const cleanup=setInterval(()=>{db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());for(const [key,value]of attempts)if(value.reset<Date.now())attempts.delete(key);},60000);
let shuttingDown=false;
function shutdown(){if(shuttingDown)return;shuttingDown=true;clearInterval(timer);clearInterval(backupTimer);clearInterval(cleanup);tcp.shutdown();game.tick(Date.now(),false);save();console.log('正在安全关闭世界并保存存档…');server.close(()=>{db.close();process.exit();});server.closeIdleConnections();setTimeout(()=>server.closeAllConnections(),3000).unref();}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,shutdown);
process.on('message',message=>{if(message?.type==='shutdown')shutdown();});
// Stop with the parent process when launched via IPC.
if(process.send)process.on('disconnect',shutdown);

for (const listener of [server, tcp]) listener.on('error', error => {
  console.error('服务端运行失败：', error);
  process.exitCode = 1;
  shutdown();
});
ready = true;
const url = localUrl('http', server.address());
const tcpUrl = localUrl(process.env.TCP_TLS_CERT ? 'tls' : 'tcp', tcp.address());
console.log(`方域服务端已启动 ${url}`);
console.log(`TCP ${tcpUrl}`);
process.send?.({type:'ready',url,tcpUrl,tcpPort:tcp.address().port});
if (options.open) {
  console.log('请保持此窗口开启，按 Ctrl+C 保存并关闭服务。');
  openBrowser(url);
}
