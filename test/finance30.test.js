import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Game,createState} from '../server/game.js';
import {tickFinance} from '../server/finance.js';
import {tickLeague} from '../server/league.js';
import {previewPlan} from '../shared/planning.js';
import {editTile} from '../server/admin-tools.js';

const [a,b,d]=['Lin','Bay','Rain'].map(id=>({id,username:id,role:'player'}));
const reload=g=>new Game(JSON.parse(JSON.stringify(g.state)));
function scenario() {
  const g=new Game(createState(100));
  for(const tile of g.state.world.tiles)tile.terrain='plain';
  const [A,B,D]=[a,b,d].map((u,i)=>{
    const c=g.city(u,g.found(u,{x:5+i*7,y:6,name:u.id}));
    Object.assign(c,{population:150,readyAt:null,autoSupply:false});
    Object.assign(c.stock,{money:2000,stone:160,wood:130,iron:60,clothing:20,steel:45});
    return c;
  });
  g.action(a,'allianceCreate',{name:'River'});
  return {g,A,B,D};
}
function project(g,A) {
  const {projectId}=g.action(a,'leagueProject',{type:'dam',cityId:A.id});
  const bondId=g.action(a,'financeIssue',{projectId,amount:100});
  return {projectId,bondId};
}
test('editing tiles preserves the host of a landmark until cancellation',()=>{
  const {g,A,B}=scenario(), x=A.x+1, y=A.y;
  const {projectId}=g.action(a,'leagueProject',{type:'dam',cityId:A.id,x,y});
  assert.throws(()=>editTile(g,{x,y,ownerCityId:B.id}),/联盟工程/);
  assert.throws(()=>editTile(g,{x,y,ownerCityId:null}),/联盟工程/);
  assert.equal(g.state.claims[`${x},${y}`],A.id);
  g.action(a,'leagueCancel',{projectId});
  editTile(g,{x,y,ownerCityId:B.id});
  assert.equal(g.state.claims[`${x},${y}`],B.id);
});
test('loan cash is committed to an upgrade, fails atomically, protects cash reserves and extends without extra interest',()=>{
  const {g,A}=scenario();
  const cityId=A.id,p={cityId,amount:130,level:1,expectedCost:g.cityCost(1).money};
  A.stock.stone=0;
  assert.throws(()=>g.action(a,'financeLoan',p));
  assert.equal(A.stock.money,2000);
  assert.equal(g.state.finance.loans.length,0);
  A.stock.stone=160;
  const loanId=g.action(a,'financeLoan',p);
  assert.ok(A.upgradeAt);
  assert.equal(A.stock.money,2000+130-p.expectedCost);
  assert.throws(()=>g.action(a,'financeLoan',p));
  assert.throws(()=>g.action(a,'abandonCity',{cityId,confirm:A.name}),/贷款/);
  assert.throws(()=>g.action(a,'sellCity',{cityId,price:1}),/金融/);
  assert.deepEqual(g.view(b).finance.loans,[]);
  A.stock.money=10;
  const l=g.state.finance.loans[0];
  g.credit(A,'money',40,'tax');
  tickFinance(g,l.due);
  assert.equal(l.extensions,1);
  assert.equal(l.remaining,136.5);
  assert.equal(A.stock.money,50);
  g.credit(A,'money',100,'tax');tickFinance(g,l.due-1);
  assert.equal(l.remaining,111.5);
  assert.equal(A.stock.money,125);
  const h=reload(g);
  h.action(a,'financeRepay',{cityId,loanId});
  assert.equal(h.city(a,cityId).stock.money,13.5);
  assert.throws(()=>h.action(a,'financeRepay',{cityId,loanId}));
});
test('oversubscribed and canceled bonds cannot create money, leak private trades or redeem twice',()=>{
  const {g,A,B}=scenario();
  const {projectId,bondId}=project(g,A),p={cityId:B.id,bondId,amount:72};
  g.action(b,'financeSubscribe',p);
  assert.equal(g.state.league.projects[0].paid.money,72);
  assert.throws(()=>g.action(b,'financeSubscribe',p));
  assert.equal(B.stock.money,1928);
  assert.equal(g.view(d).finance.bonds[0].notes.length,0);
  assert.throws(()=>g.action(b,'financeClose',{bondId}));
  assert.equal(g.financeLeagueLocked(g.state.alliances[0].id),true);
  g.action(a,'leagueCancel',{projectId});
  assert.equal(g.state.alliances[0].treasury,0);
  assert.equal(B.stock.money,2000);
  const h=reload(g);
  tickFinance(h,h.now()+1000000);
  assert.equal(h.city(b,B.id).stock.money,2000);
  assert.equal(h.financeLeagueLocked(h.state.alliances[0].id),false);
});
test('treasury shortages delay payments through a restart and arrears clear once funds arrive',()=>{
  const {g,A,B}=scenario();
  const {projectId,bondId}=project(g,A);
  g.action(b,'financeSubscribe',{cityId:B.id,bondId,amount:100});
  const p=g.state.league.projects[0];
  g.action(a,'leagueContribute',{cityId:A.id,projectId,cost:{...p.cost,money:p.cost.money-100},workers:p.workers});
  tickLeague(g,g.now()+300000,300);
  assert.equal(p.status,'complete');
  const n=g.state.finance.bonds[0].notes[0];
  tickFinance(g,n.due);
  assert.ok(n.overdue);
  assert.throws(()=>g.action(a,'allianceDisband'),/债券/);
  const h=reload(g);
  h.action(a,'leagueDeposit',{cityId:A.id,amount:108});
  tickFinance(h,n.due+60000);tickFinance(h,n.due+60000);
  assert.equal(h.city(b,B.id).stock.money,2008);
  assert.equal(h.state.alliances[0].treasury,0);
});
test('factory investment uses real sales, respects embargoes and forbids double selling or removing a financed asset',()=>{
  const {g,A,B}=scenario();
  const building={id:'loom',type:'textile',x:A.x+1,y:A.y,level:1};
  A.buildings.push(building);
  const params={cityId:A.id,kind:'factory',buildingId:'loom',amount:10};
  const investmentId=g.action(a,'financeList',params);
  const p={cityId:B.id,investmentId,amount:10};
  assert.throws(()=>g.action(a,'financeInvest',{...p,cityId:A.id}));
  A.policy.embargo=true;
  assert.throws(()=>g.action(b,'financeInvest',p));
  A.policy.embargo=false;
  g.action(b,'financeInvest',p);
  assert.throws(()=>g.action(b,'financeInvest',p));
  assert.throws(()=>g.action(a,'financeList',params));
  assert.throws(()=>g.action(a,'demolish',params),/融资/);
  for(const change of [{buildingType:null},{buildingType:'farm'},{ownerCityId:B.id}]){
    assert.throws(()=>editTile(g,{x:building.x,y:building.y,...change}),/融资/);
  }
  const items=[{kind:'demolish',buildingId:'loom',...building}];
  assert.ok(previewPlan(g.state,A,items).issues.length);
  const view=g.view(a);
  assert.ok(previewPlan(view,view.cities[0],items).issues.length);
  assert.equal(g.view(d).finance.investments.length,0);
  const sale=resource=>{
    const offerId=g.action(a,'offer',{kind:'spot',cityId:A.id,resource,amount:5,price:20});
    g.action(d,'buyOffer',{cityId:g.state.cities[2].id,offerId});
  };
  sale('steel');assert.equal(B.stock.money,1990);
  sale('clothing');assert.equal(B.stock.money,2005);
  sale('clothing');assert.equal(B.stock.money,2005);
  assert.equal(g.state.finance.investments[0].status,'settled');
});
test('rail and port investments only share their own booked fees and expire without guaranteed returns',()=>{
  const {g,A,B,D}=scenario();
  A.buildings.push({id:'station',type:'station',x:A.x+1,y:A.y,level:1});
  g.state.league.projects.push({type:'port',cityId:A.id,allianceId:g.state.alliances[0].id,status:'complete'});
  for(const [kind,u,c] of [['rail',b,B],['port',d,D]]) {
    const investmentId=g.action(a,'financeList',{kind,buildingId:kind==='rail'?'station':undefined,cityId:A.id,amount:100});
    g.action(u,'financeInvest',{investmentId,cityId:c.id,amount:100});
  }
  g.credit(A,'money',1.15,'railService');g.credit(A,'money',2,'portService');
  assert.equal(B.stock.money,1900.23);
  assert.equal(D.stock.money,1900.4);
  tickFinance(g,g.now()+1801000);
  g.credit(A,'money',2,'portService');
  assert.equal(D.stock.money,1900.4);
  assert.equal(g.commitments(A),null);
});
