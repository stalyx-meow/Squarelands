import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, createState } from '../server/game.js';
import { controlClock, restartClock } from '../server/clock.js';
import { botMilitarySupply, settleMilitaryCargo } from '../server/military.js';
import { warCityLocked } from '../server/war.js';
import { WAR_REWARD } from '../shared/war.js';

const [root,a,b,c,d]=['服主','青峰','白水','归云','南川'].map((username,id)=>({username,id:String(id),role:id?'player':'root'}));
const step=(g,s)=>g.tick(g.state.lastTick+s*1000);
const reload=g=>new Game(JSON.parse(JSON.stringify(g.state)));
const clock=(game,op,value)=>controlClock(game,root,{op,value},game.state.lastTick);
const rules={preparation:12,window:48,capture:12,cooldown:30};

function setup(enabled=true) {
  const s=createState(42);
  s.lastTick=2_000_000_000_000;
  for (const tile of s.world.tiles) tile.terrain='plain';
  const g=new Game(s);
  g.config.rules.cycleSeconds=4;
  const [A,B,C,D]=[a,b,c,d].map((user,i)=>{
    const city=g.city(user,g.found(user,{name:user.username,x:6+4*i,y:6}));
    Object.assign(city,{readyAt:null,level:2,population:150,autoSupply:false,
      buildings:[{type:'barracks',x:city.x+1,y:city.y,level:1,id:user.id}]});
    Object.assign(city.stock,{food:250,equipment:50,money:6000});
    if (user!==c) {
      g.action(user,'allianceCreate',{name:user.username});
      g.action(user,'leagueDeposit',{cityId:city.id,amount:1000});
    }
    return city;
  });
  const [red,blue]=s.alliances;
  red.members.push(c.id);
  if (enabled) {
    g.action(root,'militaryMode',{enabled:true});
    g.action(root,'warMode',{enabled:true,rules});
  }
  const targetId=s.military.targets[0]?.id;
  const proposal={cityId:A.id,budget:500,autoTruce:0,opponentId:blue.id,targetId};
  const response={cityId:B.id,budget:500,autoTruce:0};
  function sign(options={},reply={}) {
    const {id:warId}=g.action(a,'warPropose',{...proposal,...options});
    g.action(b,'warAccept',{...response,...reply,warId});
    return s.war.matches[0];
  }
  function enlist(user,policy={},count=12,delegate=false) {
    const city=s.cities.find(city=>city.owner===user.id);
    const {id:corpsId}=g.action(user,'militaryRecruit',{cityId:city.id,count,policy});
    const warId=s.war.matches[0].id;
    g.action(user,'warPledge',{warId,corpsId,delegate});
    return {warId,corpsId};
  }
  const deploy=(user,...args)=>g.action(user,'warDeploy',enlist(user,...args));
  return {g,s,A,B,C,D,red,blue,proposal,response,targetId,sign,enlist,deploy};
}

test('peaceful migration, root-only opt-in and immutable deadlines',()=>{
  const {g,s}=setup(false);
  delete s.war;
  const world=reload(g);
  assert.equal(world.view(a).war.enabled,false);
  assert.throws(()=>world.action(root,'warMode',{enabled:true}),/合作/);
  world.action(root,'militaryMode',{enabled:true});
  assert.throws(()=>world.action(a,'warMode',{enabled:true}),/root/);
  assert.throws(()=>world.action(root,'warMode',{enabled:true,rules:{capture:0}}));
  world.action(root,'warMode',{enabled:true,rules});
  assert.throws(()=>world.action(root,'militaryMode',{enabled:false}),/联盟战争/);
  world.action(root,'warMode',{enabled:false});
  world.action(root,'militaryMode',{enabled:false});
});

test('only eligible managers can sign. No city, third-party, novice or occupied camp can be targeted',()=>{
  const {g,s,A,B,C,red,blue,proposal,response,targetId}=setup();
  assert.throws(()=>g.action(c,'warPropose',{...proposal,cityId:C.id}),/manager/);
  for (const p of [{targetId:B.id},{budget:1001},{supplyBudget:600},{autoTruce:501},{roster:[d.id]},{opponentId:red.id}])
    assert.throws(()=>g.action(a,'warPropose',{...proposal,...p}));
  A.level=1;
  assert.throws(()=>g.action(a,'warPropose',proposal),/二级/);
  A.level=2;
  B.level=1;
  assert.throws(()=>g.action(a,'warPropose',proposal),/二级/);
  B.level=2;
  const {id:warId}=g.action(a,'warPropose',proposal);
  assert.equal(red.treasury,500);
  assert.equal(warCityLocked(g,A),true);
  assert.equal(g.view(d).war.matches.length,0);
  assert.throws(()=>g.action(a,'warAccept',{...response,warId}));
  assert.throws(()=>g.action(d,'warAccept',{...response,warId}));
  const {id:corpsId}=g.action(c,'militaryRecruit',{cityId:C.id,count:8});
  g.action(c,'militaryOrder',{corpsId,targetId,kind:'attack'});
  assert.throws(()=>g.action(b,'warAccept',{...response,warId}),/中立/);
  assert.equal(blue.treasury,1000);
  g.action(c,'militaryRecall',{corpsId});
  g.action(root,'warMode',{enabled:true,rules:{window:60}});
  g.action(b,'warAccept',{...response,warId});
  assert.equal(s.war.matches[0].rules.window,48);
  assert.equal(g.view(d).war.matches[0].sides[0].roster,undefined);
  assert.equal(g.view(b).war.matches[0].sides[0].autoTruce,undefined);
  assert.ok(!g.view(c).military.targets.some(t=>t.id===targetId));
  for (const kind of ['war','attack','escort']) assert.throws(()=>g.action(c,'militaryOrder',{corpsId,targetId,kind}));
  assert.throws(()=>g.action(d,'warTruce',{warId,amount:0}));
  assert.throws(()=>g.action(root,'warMode',{enabled:false}));
  s.claims[`${s.war.matches[0].target.x},${s.war.matches[0].target.y}`]=B.id;
  step(g,2);
  assert.equal(s.war.matches[0].result,'moved');
  assert.equal(red.treasury,1000);
  assert.equal(blue.treasury,1000);
});

test('a roster entry never grants command. Revocation also releases idle units and member locks',()=>{
  const {g,s,A,C,sign,enlist}=setup();
  const m=sign();
  const p=enlist(c);
  assert.throws(()=>g.action(a,'warDeploy',p),/command/);
  assert.throws(()=>g.action(b,'warDeploy',p));
  assert.throws(()=>g.action(c,'militaryDisband',p));
  assert.throws(()=>g.action(c,'allianceLeave'));
  assert.throws(()=>g.action(a,'allianceKick',{playerId:c.id}));
  assert.throws(()=>g.action(c,'warTruce',{warId:m.id,amount:0}));
  assert.throws(()=>g.action(c,'warPropose',{cityId:C.id,budget:50}));
  g.action(c,'warRevoke',p);
  assert.throws(()=>g.action(a,'warPledge',{...p,delegate:true}));
  g.action(c,'warPledge',{...p,delegate:true});
  g.action(a,'warDeploy',p);
  assert.equal(s.military.corps[0].status,'march');
  g.action(c,'militaryRecall',p);
  assert.throws(()=>g.action(a,'warDeploy',p));
  assert.equal(m.sides[0].pledges.length,0);
  g.action(c,'allianceLeave');
  assert.throws(()=>g.action(a,'allianceDisband'));
  assert.equal(warCityLocked(g,A),true);
});

test('real preparation and scaled occupation are separate. Capture releases units and income expires exactly once',()=>{
  const {g,s,red,sign,deploy,targetId}=setup();
  const m=sign();deploy(a);
  clock(g,'timeScale',2);
  step(g,11);
  assert.equal(m.status,'preparing');
  assert.equal(m.sides[0].heldMs,0);
  assert.equal(s.military.corps[0].status,'guard');
  step(g,1);
  assert.equal(m.status,'active');
  assert.equal(m.sides[0].heldMs,0);
  step(g,5);
  assert.equal(m.sides[0].heldMs,10000);
  step(g,1);
  assert.equal(m.winner,red.id);
  assert.equal(m.result,'capture');
  assert.equal(s.military.corps[0].status,'return');
  assert.equal(red.treasury,1000-m.sides[0].upkeep);
  assert.ok(!g.view(a).military.targets.some(t=>t.id===targetId));
  const world=reload(g);
  for (let i=0;i<WAR_REWARD.payments;i++) step(world,WAR_REWARD.interval/2);
  const after=reload(world);
  step(after,10);
  const row=after.state.war.matches[0];
  assert.equal(row.payments,0);
  assert.equal(after.state.alliances[0].treasury,red.treasury+300);
  assert.equal(after.state.military.reports[0].reward,0);
  assert.equal(after.state.military.corps[0].status,'idle');
  assert.ok(after.view(a).military.targets.some(t=>t.id===targetId));
});

test('contested control stops, automatic retreats apply offline and both sides fight simultaneously',()=>{
  const {g,s,sign,deploy}=setup();
  const m=sign();deploy(a);deploy(b,{minStrength:95});
  step(g,12);
  assert.deepEqual(m.sides.map(s=>s.losses),[0,0]);
  step(g,4);
  assert.deepEqual(m.sides.map(s=>s.heldMs),[0,0]);
  assert.deepEqual(m.sides.map(s=>s.losses),[2,0]);
  assert.equal(s.military.corps[1].status,'return');
  assert.match(s.military.corps[1].mission.reason[0],/兵力/);
  step(g,4);
  assert.equal(m.sides[0].heldMs,4000);
});

test('pause and offline time never add battles or occupation. Deadline ends in a draw and cooldown survives reload',()=>{
  const {g,s,sign,deploy,proposal}=setup();
  const m=sign();deploy(a);deploy(b);
  step(g,15);
  clock(g,'pause',true);
  const snapshot=structuredClone(s.war);
  step(g,30);
  assert.deepEqual(s.war,snapshot);
  const world=reload(g);
  restartClock(world.state,world.state.lastTick+18000);
  clock(world,'pause',false);
  step(world,2);
  const result=world.state.war.matches[0];
  assert.equal(result.result,'draw');
  assert.deepEqual(result.sides.map(s=>s.losses),[0,0]);
  assert.deepEqual(result.sides.map(s=>s.heldMs),[0,0]);
  assert.equal(result.endedAt,m.endAt);
  assert.throws(()=>world.action(a,'warPropose',proposal),/冷却/);
  step(world,30);
  const {id}=world.action(a,'warPropose',proposal);
  world.action(b,'warCancel',{warId:id});
  assert.equal(world.state.war.matches[0].result,'cancel');
});

test('truce amounts need the other officer unless preapproved. Escrow cannot pay twice or underflow',()=>{
  for (const amount of [100,101]) {
    const {g,s,A,red,blue,sign,deploy}=setup();
    const m=sign({},{autoTruce:100});deploy(b);
    const warId=m.id;
    assert.throws(()=>g.action(a,'warTruce',{warId,amount:501}));
    g.action(a,'warTruce',{warId,amount});
    if (amount===101) {
      assert.equal(m.status,'preparing');
      const offerId=m.offer.id;
      assert.throws(()=>g.action(a,'warTruceAccept',{warId,offerId}));
      assert.throws(()=>g.action(b,'warTruceAccept',{warId,offerId:'invalid'}));
      g.action(b,'warTruceAccept',{warId,offerId});
      assert.throws(()=>g.action(b,'warTruceAccept',{warId,offerId}));
    }
    assert.equal(m.result,'truce');
    assert.equal(warCityLocked(g,A),false);
    assert.equal(s.military.corps[0].status,'idle');
    assert.equal(red.treasury,1000+amount);
    assert.equal(blue.treasury,1000-amount);
    const world=reload(g);
    step(world,60);
    assert.deepEqual(world.state.alliances,s.alliances);
  }
});

test('real war freight charges the declared cap once, survives a truce in transit and conveys no military rights',()=>{
  const {g,s,A,C,sign,red}=setup();
  const m=sign({roster:[a.id]});
  const params={warId:m.id,cityId:C.id};
  const start=C.stock.money;
  const quote=g.action(c,'warSupplyQuote',params);
  assert.throws(()=>g.action(c,'warSupply',{...params,expectedFee:-1}));
  assert.equal(C.stock.money,start);
  const receipt=g.action(c,'warSupply',params);
  assert.equal(C.stock.money,start+100-quote.fee);
  assert.equal(C.stock.food,230);
  assert.equal(m.sides[0].rations,0);
  assert.equal(m.sides[0].balance,400);
  assert.throws(()=>g.action(c,'warSupply',params));
  assert.throws(()=>g.action(c,'warTruce',{...params,amount:0}));
  assert.equal(m.sides[0].pledges.length,0);
  g.action(a,'warTruce',{warId:m.id,amount:0});
  assert.equal(red.treasury,900);
  const trip=s.shipments.find(sh=>sh.id===receipt.shipmentId);
  const food=A.stock.food;
  settleMilitaryCargo(g,trip);settleMilitaryCargo(g,trip);
  assert.equal(C.transportWorkers,0);
  assert.equal(A.stock.food,food+20);
});

test('AI is restricted to profitable transport, cannot declare and cannot dispatch twice',()=>{
  const {g,s,C,sign,proposal}=setup();
  s.bots={enabled:true,stewards:{},factions:{[c.id]:{id:c.id,trade:true,paused:false}}};
  const m=sign({supplyBudget:200});
  assert.throws(()=>g.action(c,'warPropose',proposal));
  assert.equal(botMilitarySupply(g,c,C,g.now(),0),null);
  s.bots.factions[c.id].paused=true;
  assert.equal(botMilitarySupply(g,c,C,g.now(),500),null);
  s.bots.factions[c.id].paused=false;
  assert.ok(botMilitarySupply(g,c,C,g.now(),500)?.shipmentId);
  assert.equal(botMilitarySupply(g,c,C,g.now(),500),null);
  assert.equal(m.sides[0].deliveries.length,1);
  assert.deepEqual(m.sides[0].roster,[a.id]);
});
