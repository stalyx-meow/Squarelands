import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game,createState } from '../server/game.js';
import { leagueEffects, leagueCityLocked, tickLeague } from '../server/league.js';
import { alliancePrice,playerPolicy } from '../shared/politics.js';
import { railFee } from '../server/rail.js';
const player=id=>({id,username:id,role:'player'});
const alice=player('alice'),bob=player('bob'),dave=player('dave'),eve=player('eve');
function fixture(){
 const game=new Game(createState(81));
 for(const tile of game.state.world.tiles)tile.terrain='plain';
 const act=(user,name,p={})=>game.action(user,name,p);
 const cities=[alice,bob,dave,eve].map((u,i)=>{
   const c=game.city(u,game.found(u,{x:i*8+5,y:7,name:u.id}));
   Object.assign(c,{readyAt:null,population:200,autoSupply:false});
   Object.assign(c.stock,{money:8000,iron:110,steel:50,machinery:20,chips:35,wood:180,stone:180,fuel:110,power:25});
   return c;
 });
 act(alice,'allianceCreate',{name:'Maple'});
 const own=game.state.alliances[0];
 const join=user=>{act(alice,'allianceInvite',{playerId:user.id,validPlayer:true});act(user,'allianceAcceptInvite',{allianceId:own.id});};
 return {game,act,own,join,cities};
}
const reload=g=>new Game(JSON.parse(JSON.stringify(g.state)));
const project=g=>g.state.league.projects[0];
const fastForward=(g,n=3600)=>tickLeague(g,g.now()+n*1000,n);
function complete(g,user,args){
 const {projectId}=g.action(user,'leagueProject',args);
 const p=project(g);
 g.action(user,'leagueContribute',{cityId:args.cityId,projectId,cost:p.cost,workers:p.workers});
 fastForward(g);
 assert.equal(p.status,'complete');
 return p;
}

test('treasury permissions, stale balances, cents, ledger and grants survive role changes and exit',()=>{
 const {act,game,own,join,cities:[a,b]}=fixture();join(bob);
 act(alice,'leagueDeposit',{amount:12.34,cityId:a.id});
 assert.throws(()=>act(alice,'leagueDeposit',{amount:.001,cityId:a.id}));
 assert.throws(()=>act(bob,'leagueGrant',{amount:5,cityId:b.id}));
 act(alice,'allianceAdmin',{playerId:bob.id,value:true});
 assert.throws(()=>act(bob,'leagueGrant',{amount:10,cityId:b.id,expectedBalance:0}));
 act(bob,'leagueGrant',{amount:10,cityId:b.id,expectedBalance:12.34});
 act(alice,'allianceAdmin',{playerId:bob.id,value:false});
 assert.throws(()=>act(bob,'leagueGrant',{amount:1,cityId:b.id}));
 act(bob,'allianceLeave');
 assert.equal(own.treasury,2.34);
 assert.equal(game.view(bob).league.ledger.length,0);
 assert.equal(game.view(bob).alliances[0].treasury,undefined);
 assert.equal(game.view(alice).league.ledger.filter(l=>l.delta).length,2);
 assert.throws(()=>act(alice,'allianceDisband'));
 act(alice,'leagueGrant',{cityId:a.id,amount:2.34});
 assert.equal(a.stock.money+b.stock.money,16000);
 act(alice,'allianceDisband');
});

test('rail referendum, duplicate budget cap, treasury rollback, construction pause, persistence and operational tracks',()=>{
 const {act,game,join,cities:[a,b]}=fixture();join(bob);
 const {projectId}=act(alice,'leagueProject',{type:'rail',route:'tunnel',cityId:a.id,to:b.id});
 assert.equal(project(game).status,'voting');
 act(bob,'leagueVote',{projectId,choice:'valley'});
 assert.equal(project(game).status,'voting');
 act(alice,'leagueVote',{projectId,choice:'valley'});
 const p=project(game);
 assert.equal(p.status,'funding');assert.equal(p.route,'valley');assert.equal(p.cost.money,450);
 assert.throws(()=>act(bob,'allianceLeave'));
 act(alice,'leagueDeposit',{cityId:a.id,amount:550});
 assert.throws(()=>act(alice,'leagueContribute',{projectId,cityId:a.id,cost:{money:1},treasury:450}));
 assert.equal(game.state.alliances[0].treasury,550);
 act(alice,'leagueContribute',{projectId,treasury:450});
 const donation={projectId,cityId:b.id,cost:{iron:p.cost.iron},workers:p.workers};
 const previous=game.workers(b);
 act(bob,'leagueContribute',donation);
 assert.throws(()=>act(bob,'leagueContribute',donation));
 assert.equal(game.workers(b),previous-p.workers);
 assert.equal(p.paid.iron,p.cost.iron);
 act(alice,'leagueContribute',{cityId:a.id,projectId,cost:{stone:p.cost.stone,machinery:p.cost.machinery}});
 assert.equal(p.status,'building');
 fastForward(game,25);const progress=p.progress;game.state.paused=true;fastForward(game,40);
 assert.equal(p.progress,progress);
 const restored=reload(game);restored.state.paused=false;
 assert.equal(project(restored).progress,progress);
 assert.deepEqual(project(restored).votes,p.votes);
 fastForward(restored);const once=restored.state.league.ledger[p.allianceId].length;fastForward(restored);
 assert.equal(restored.state.league.ledger[p.allianceId].length,once);
 const [start,end]=restored.state.cities;
 assert.equal(restored.workers(end),previous);
 assert.equal(restored.transportQuote(start,end,'wood',3).mode,'road');
 for(const c of [start,end]){
   c.buildings.push({id:c.name,type:'station',x:c.x,y:c.y,level:1});restored.state.rails[`${c.x},${c.y}`]={owner:c.owner};
 }
 const q=restored.transportQuote(start,end,'wood',3);
 assert.equal(q.mode,'rail');assert.equal(q.distance,12);
 restored.transport(start,end,'wood',3,start);
 assert.equal(restored.transportQuote(start,end,'wood',3).mode,'road');
 assert.equal(restored.view(eve).league.projects[0].votes,undefined);
 assert.equal(restored.view(eve).league.projects[0].contributors.length,2);
});

test('contributor exit retains the commitment and cancellation restores stock, labor, treasury and city rights exactly once',()=>{
 const {act,game,join,own,cities:[a,b]}=fixture();join(bob);
 const {projectId}=act(alice,'leagueProject',{cityId:a.id,type:'dam'});
 act(bob,'leagueVote',{projectId,choice:'yes'});
 act(alice,'leagueDeposit',{amount:300,cityId:a.id});
 act(alice,'leagueContribute',{projectId,treasury:200});
 const workers=game.workers(b),stone=b.stock.stone;
 act(bob,'leagueContribute',{projectId,cityId:b.id,cost:{stone:80,money:300,steel:10},workers:4});
 assert.equal(project(game).status,'building');
 act(bob,'allianceLeave');
 assert.equal(leagueCityLocked(game,b),true);
 assert.equal(game.workers(b),workers-4);
 act(alice,'leagueCancel',{projectId});
 assert.equal(own.treasury,300);
 assert.equal(b.stock.money,8000);assert.equal(b.stock.stone,stone);assert.equal(game.workers(b),workers);
 assert.equal(leagueCityLocked(game,b),false);
 assert.throws(()=>act(alice,'leagueCancel',{projectId}));
 assert.equal(own.treasury,300);
});

test('dam radius, school and research gates, space launch cooldown, and operating sea ports give actual benefits',()=>{
 const {act,game,join,own,cities:[a,b]}=fixture();
 complete(game,alice,{cityId:a.id,type:'dam'});
 assert.equal(leagueEffects(game,a).power,12);assert.equal(leagueEffects(game,b).power,0);
 assert.throws(()=>act(alice,'leagueProject',{cityId:a.id,x:4,y:7,type:'university'}));
 a.buildings.push({id:'school',type:'school',level:1,x:6,y:6});
 complete(game,alice,{cityId:a.id,x:4,y:7,type:'university'});
 assert.equal(leagueEffects(game,a).science,1.25);
 assert.throws(()=>act(alice,'leagueProject',{cityId:a.id,x:6,y:7,type:'space'}));
 game.state.research??={};game.state.research[alice.id]={known:['automation','aviation']};
 const p=complete(game,alice,{cityId:a.id,x:6,y:7,type:'space'});
 act(alice,'leagueLaunch',{projectId:p.id,cityId:a.id});
 assert.throws(()=>act(alice,'leagueLaunch',{projectId:p.id,cityId:a.id}));
 assert.equal(own.treasury,1400);
 complete(game,alice,{cityId:a.id,x:6,y:8,type:'port'});
 join(bob);
 const {projectId}=act(bob,'leagueProject',{cityId:b.id,type:'port'});
 act(alice,'leagueVote',{projectId,choice:'yes'});
 act(bob,'leagueContribute',{projectId,cityId:b.id,cost:project(game).cost,workers:3});fastForward(game);
 assert.equal(game.transportQuote(a,b,'wood',49).mode,'road');
 const sum=a.stock.money+b.stock.money;
 const sh=game.transport(a,b,'wood',50,a);
 assert.equal(sh.mode,'sea');assert.equal(sh.serviceFee,4);assert.equal(a.stock.money+b.stock.money,sum-sh.freight);
});

test('bilateral free trade, permit tracks, supply award and unilateral blockade affect actual transactions',()=>{
 const {act,game,own,cities:[a,b,d]}=fixture();act(bob,'allianceCreate',{name:'Birch'});
 const target=game.state.alliances[1];
 const agree=kind=>{
   const {treatyId}=act(alice,'leagueTreaty',{kind,targetId:target.id});
   assert.throws(()=>act(alice,'leagueRespond',{treatyId,approve:true}));
   act(bob,'leagueRespond',{treatyId,approve:true});
 };
 a.policy.tariff=15;agree('trade');agree('transit');agree('supply');
 assert.equal(playerPolicy(game.state,a,b.owner).tariff,0);
 assert.equal(alliancePrice(game.state,{owner:b.owner,priceCents:200},a.owner),190);
 act(alice,'railPolicy',{cityId:a.id,fee:4,access:'permit'});
 assert.equal(railFee(game.state,a,[bob.id]),4);
 act(alice,'railPolicy',{cityId:a.id,fee:4,access:'private'});
 assert.equal(railFee(game.state,a,[bob.id]),null);
 act(alice,'leagueDeposit',{amount:200,cityId:a.id});
 const order={cityId:a.id,resource:'wood',amount:10,budget:100,targetId:target.id};
 const {tenderId}=act(alice,'leagueTender',order);
 assert.throws(()=>act(dave,'leagueBid',{tenderId,cityId:d.id,price:50}));
 const {bidId}=act(bob,'leagueBid',{tenderId,cityId:b.id,price:55});
 assert.equal(game.view(dave).league.tenders.length,0);
 act(alice,'leagueAward',{tenderId,bidId});
 assert.equal(own.treasury,145);assert.equal(b.stock.wood,170);assert.equal(game.state.shipments.length,1);
 assert.throws(()=>act(alice,'leagueAward',{tenderId,bidId}));
 act(alice,'leagueTender',order);
 const {treatyId}=act(alice,'leagueTreaty',{kind:'blockade',targetId:target.id});
 assert.equal(own.treasury,145);
 assert.throws(()=>game.transportQuote(a,b,'wood',10),/禁止/);
 assert.throws(()=>act(bob,'leagueRevoke',{treatyId}));
 assert.equal(playerPolicy(game.state,a,b.owner).embargo,true);
 act(alice,'leagueRevoke',{treatyId});
 assert.equal(playerPolicy(game.state,a,b.owner).tariff,15);
});

test('foreign builders can bid, stale bids cannot win and purchased contract materials return to the host',()=>{
 const {game,act,own,cities:[a,b,d]}=fixture();act(alice,'leagueDeposit',{cityId:a.id,amount:400});
 const {projectId}=act(alice,'leagueProject',{cityId:a.id,type:'dam'});
 const {tenderId}=act(alice,'leagueTender',{cityId:a.id,projectId,resource:'steel',amount:10,budget:400});
 const bid={tenderId,cityId:b.id,price:350};
 const first=act(bob,'leagueBid',bid);
 const second=act(bob,'leagueBid',{...bid,price:330});
 act(dave,'leagueBid',{tenderId,cityId:d.id,price:380});
 assert.equal(game.view(bob).league.tenders[0].bids.length,1);
 assert.throws(()=>act(alice,'leagueAward',{tenderId,bidId:first.bidId}));
 act(alice,'leagueAward',{tenderId,bidId:second.bidId});
 assert.equal(project(game).paid.steel,10);assert.equal(b.stock.steel,40);
 assert.equal(own.treasury,70);assert.equal(b.stock.money,8330);
 act(alice,'leagueCancel',{projectId});
 assert.equal(a.stock.steel,60);assert.equal(b.stock.steel,40);
});

test('invited AI observes pause, trade and budget permissions, votes and uses surplus without administration',()=>{
 const {game,act,own,cities:[a,b]}=fixture();
 const plan={reserve:7990,spent:0,limit:900};
 const bot={...bob,plans:{[b.id]:plan},trade:true,paused:true};
 game.state.bots={enabled:true,factions:{[bob.id]:bot},stewards:{}};
 act(alice,'allianceInvite',{playerId:bob.id});
 let n=0;const step=()=>tickLeague(game,game.now()+(++n)*16000,16);
 step();assert.deepEqual(own.members,[alice.id]);
 bot.paused=false;step();assert.deepEqual(own.members,[alice.id,bob.id]);
 assert.throws(()=>act(alice,'allianceAdmin',{playerId:bob.id,value:true}));
 act(alice,'leagueProject',{cityId:a.id,type:'dam'});
 bot.trade=false;step();assert.equal(project(game).status,'voting');
 bot.trade=true;step();assert.equal(project(game).status,'funding');
 step();assert.equal(project(game).contributors[0].owner,bob.id);assert.equal(b.stock.money,8000);
});

test('joint research requires powered laboratories, pools contributions, survives reload and unlocks the next topic',()=>{
 const {act,game,join,cities:[a,b]}=fixture();
 for(const c of [a,b]){
   c.buildings.push({id:c.id+'school',type:'school',level:1,x:c.x-1,y:c.y},{id:c.id+'laboratory',type:'laboratory',level:1,x:c.x+1,y:c.y},
     {id:c.id+'wind',type:'wind',level:3,x:c.x,y:c.y+1});
 }
 const p=complete(game,alice,{cityId:a.id,type:'university'});join(bob);
 const grant=(c,topic='agronomy')=>({cityId:c.id,projectId:p.id,topic});
 act(alice,'leagueStudy',grant(a));act(bob,'leagueStudy',grant(b));
 assert.throws(()=>act(bob,'leagueStudy',grant(b,'efficiency')));
 game.tick(game.state.lastTick+50000);
 assert.ok(p.programs.agronomy.progress>90);
 const g=reload(game);g.tick(g.state.lastTick+50000);
 assert.ok(leagueEffects(g,g.city(alice,a.id)).programs.agronomy.completedAt);
 assert.throws(()=>g.action(alice,'leagueStudy',grant(a)));
 g.action(alice,'leagueStudy',grant(a,'efficiency'));
});
