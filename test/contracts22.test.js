import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { contractView, settleContracts } from '../server/contracts.js';

const seller = {id:'s', username:'Seller'}, buyer = {id:'b', username:'Buyer'};
const observer = {id:'other', role:'root'};

function setup(terms={}) {
  const state = createState(52);
  state.lastTick = 2_000_000_000_000;
  const g = new Game(state);
  for (const tile of state.world.tiles) tile.terrain = 'plain';
  g.refreshShop();
  for (const [user,x] of [[seller,5],[buyer,10]]) {
    const city = g.city(user,g.found(user,{x, y:5, name:user.username}));
    city.readyAt = null;
    city.autoSupply = false;
  }
  const [a,b] = state.cities;
  g.action(seller,'offer',{cityId:a.id,kind:'capacity',resource:'wood',amount:10,
    price:5,cycles:2,allowPartial:true,...terms});
  g.action(buyer,'buyOffer',{cityId:b.id,offerId:state.offers[0].id});
  return {g,a,b,ct:state.contracts[0]};
}

function renew(g, user, decision, extra={}) {
  const ct = g.state.contracts[0];
  return g.action(user,'renewContract',{decision, contractId:ct.id,
    cityId:user === seller ? ct.seller : ct.buyer, renewalId:ct.renewal?.id, ...extra});
}

test('partial dispatch reconciles goods, freight, escrow, proportional penalty, price history and credit', () => {
  const {g,a,b,ct} = setup();
  a.stock.wood = 4;
  const before = structuredClone(g.state);
  assert.match(contractView(g,seller)[0].warning,/还缺 6/);
  assert.equal(contractView(g,buyer)[0].warning,undefined);
  assert.deepEqual(contractView(g,{id:'other'}),[]);
  assert.deepEqual(g.state,before);
  const first = ct.nextAt;
  settleContracts(g,first);
  settleContracts(g,first);
  const [sh] = g.state.shipments, [h] = ct.history;
  assert.equal(g.state.shipments.length,1);
  assert.equal(sh.amount,4);
  assert.equal(sh.contractId,ct.id);
  assert.equal(a.stock.wood,0);
  assert.equal(a.stock.money,2180+20-sh.fee);
  assert.equal(b.stock.money,2100+30+6);
  assert.deepEqual([ct.escrow,ct.collateral,ct.remaining,ct.partial],[50,14,1,1]);
  assert.deepEqual([h.cycle,h.status,h.amount,h.paid,h.refund,h.penalty,h.freight],[1,'partial',4,20,30,6,sh.fee]);
  assert.match(h.reason,/库存/);
  assert.match(h.reasonEn,/stock/);
  assert.deepEqual(g.state.priceHistory.wood.player['1h'][0],[first,2000,4]);
  assert.deepEqual(g.view(buyer).tradeCredit.s,{full:0,partial:1,defaults:0});
  const restored = new Game(JSON.parse(JSON.stringify(g.state)));
  restored.state.cities[0].stock.wood = 10;
  settleContracts(restored,first);
  assert.equal(restored.state.shipments.length,1);
  settleContracts(restored,ct.nextAt);
  const completed = restored.state.contracts[0];
  assert.equal(completed.status,'completed');
  assert.equal(completed.history[1].released,14);
  assert.equal(completed.history[1].status,'full');
  assert.equal(completed.lastFailure,undefined);
  assert.deepEqual([completed.escrow,completed.collateral],[0,0]);
  assert.deepEqual(restored.state.tradeCredit.s,{full:1,partial:1,defaults:0});
});

test('small fractional orders split a single locked payment and never overdraw collateral', () => {
  const {g,a,b,ct} = setup({amount:3,price:.1,cycles:2});
  a.stock.wood = 1;
  settleContracts(g,ct.nextAt);
  settleContracts(g,ct.nextAt);
  const [first,second] = ct.history;
  assert.deepEqual([first.paid,first.refund,first.penalty],[.33,.67,.67]);
  assert.deepEqual([second.paid,second.refund,second.penalty],[0,1,.33]);
  assert.equal(b.stock.money,2200.67);
  assert.deepEqual([ct.partial,ct.defaults,ct.escrow,ct.collateral],[1,1,0,0]);
  assert.deepEqual(g.state.tradeCredit.s,{full:0,partial:1,defaults:1});
});

test('prorated half cents round once, with the exact remainder returned to the buyer', () => {
  const {g,a,ct} = setup({amount:40,price:.16,cycles:1});
  a.stock.wood = 27;
  settleContracts(g,ct.nextAt);
  const [h] = ct.history;
  assert.deepEqual([h.paid,h.refund,h.penalty],[4.73,2.27,.65]);
});

test('size partial dispatches against transport workers, money and reserved storage without side effects', () => {
  for (const [limit,expected] of [['workers',50],['funds',58],['space',7]]) {
    const {g,a,b,ct} = setup({amount:93,cycles:1});
    a.stock.wood = 100;
    if (limit==='workers') {
      a.transportWorkers = 40;
      assert.equal(g.transportAvailable(a),1);
      assert.match(contractView(g,seller)[0].warning,/还缺 1 名运输工人/);
    }
    if (limit==='funds') a.stock.money = 3;
    if (limit==='space') {
      b.stock.wood = 580;
      g.state.shipments.push({status:'transit',resource:'wood',amount:13,to:b.id});
    }
    const money = a.stock.money, crew = a.transportWorkers || 0;
    settleContracts(g,ct.nextAt);
    const sh = g.state.shipments.at(-1);
    assert.equal(sh.amount,expected,limit);
    assert.equal(a.stock.wood,100-expected);
    assert.equal(a.transportWorkers,crew+sh.workers);
    assert.equal(a.stock.money,money+ct.history[0].paid+ct.history[0].released-sh.fee);
    assert.equal(g.state.shipments.filter(s=>s.contractId===ct.id).length,1);
  }
});

test('a partial air shipment reserves both airport burns before selling the remaining fuel', () => {
  const {g,a,b,ct} = setup({resource:'fuel',cycles:1});
  for (const city of [a,b]) {
    city.buildings = ['airport','fuelTank'].map(type=>({id:type,type,level:1,x:city.x-1,y:5}));
    city.stock.power = city.stock.fuel = 10;
  }
  g.route = () => { throw new Error('closed'); };
  settleContracts(g,ct.nextAt);
  assert.equal(g.state.shipments.length,1);
  assert.deepEqual([g.state.shipments[0].mode,ct.history[0].amount],['air',8]);
  assert.equal(a.stock.fuel,0);
  assert.equal(b.stock.fuel,8);
  assert.equal(ct.history[0].refund,10);
});

test('reuse a city pair route only within a single preview or settlement, never reuse crew or fees', () => {
  const {g,a,b,ct} = setup({cycles:1});
  g.action(seller,'offer',{cityId:a.id,kind:'capacity',resource:'stone',amount:65,price:1,cycles:1,allowPartial:true});
  g.action(buyer,'buyOffer',{cityId:b.id,offerId:g.state.offers.at(-1).id});
  a.transportWorkers = 39;
  const route = g.route.bind(g);
  let searches = 0, blocked = false;
  g.route = (from,to) => {
    searches++;
    if (blocked) throw new Error('closed');
    return route(from,to);
  };
  assert.ok(contractView(g,seller).every(row=>!row.warning));
  assert.equal(searches,1);
  blocked = true;
  assert.ok(contractView(g,seller).every(row=>row.warning.includes('禁运')));
  assert.equal(searches,2);
  blocked = false;
  settleContracts(g,ct.nextAt);
  assert.equal(searches,3);
  assert.deepEqual(g.state.shipments.map(s=>[s.amount,s.fee]),[[10,2],[50,3]]);
  assert.equal(g.transportAvailable(a),0);
});

test('legacy and strict contracts keep all-or-nothing settlement', () => {
  for (const legacy of [false,true]) {
    const {g,a,ct} = setup({allowPartial:false,cycles:1});
    a.stock.wood = 9;
    if (legacy) {
      for (const key of ['history','partial','initialCollateral','allowPartial']) delete ct[key];
      delete g.state.tradeCredit;
    }
    const restored = new Game(JSON.parse(JSON.stringify(g.state)));
    restored.tick(ct.nextAt);
    const result = restored.state.contracts[0];
    assert.equal(restored.state.shipments.length,0);
    assert.equal(restored.state.cities[0].stock.wood,9);
    assert.deepEqual([result.history[0].status,result.history[0].refund,result.history[0].penalty],['default',50,10]);
    assert.deepEqual(restored.state.tradeCredit.s,{full:0,partial:0,defaults:1});
  }
});

test('renewing an active contract needs two signatures, locks both deposits once and follows its last dispatch', () => {
  const {g,a,b,ct} = setup();
  assert.deepEqual(g.view(buyer).contracts[0].renewalTerms,{escrow:100,collateral:20,cycles:2});
  renew(g,seller,'propose');
  assert.deepEqual([a.stock.money,b.stock.money],[2180,2100]);
  assert.throws(()=>renew(g,seller,'accept'),/无权/);
  assert.throws(()=>renew(g,observer,'accept'),/无权|属于你的城市/);
  assert.throws(()=>renew(g,buyer,'accept',{cityId:a.id}),/无权|属于你的城市/);
  assert.throws(()=>renew(g,buyer,'propose'),/已有/);
  assert.deepEqual([a.stock.money,b.stock.money],[2180,2100]);
  const request = ct.renewal.id;
  const restored = new Game(JSON.parse(JSON.stringify(g.state)));
  restored.config.economy.collateralRate = .9;
  renew(restored,buyer,'accept');
  const [old,next] = restored.state.contracts;
  assert.deepEqual(restored.state.cities.map(c=>c.stock.money),[2160,2000]);
  assert.equal(old.renewedId,next.id);
  assert.equal(next.waitingFor,old.id);
  assert.equal(next.allowPartial,true);
  assert.deepEqual([next.escrow,next.collateral,next.price,next.totalCycles],[100,20,5,2]);
  assert.throws(()=>renew(restored,buyer,'accept',{renewalId:request}),/失效/);
  assert.throws(()=>renew(restored,seller,'propose'),/无法续约/);
  assert.equal(restored.state.contracts.length,2);
  assert.equal(contractView(restored,seller)[1].renewalTerms,undefined);
  restored.config.rules.cycleSeconds = 45;
  restored.tick(old.nextAt);
  assert.equal(next.nextAt,old.nextAt+45000);
  restored.tick(old.nextAt);
  assert.equal(old.status,'completed');
  assert.equal(next.waitingFor,undefined);
  assert.equal(next.delivered,0);
  restored.tick(next.nextAt);
  assert.equal(next.delivered,1);
  assert.equal(restored.state.shipments.length,3);
  assert.deepEqual(restored.state.tradeCredit.s,{full:3,partial:0,defaults:0});
});

test('rejection, withdrawal and stale replies do not lock funds or alter the original contract', () => {
  const {g,a,b,ct} = setup({cycles:1});
  g.tick(ct.nextAt);
  const balances = [a.stock.money,b.stock.money], history = structuredClone(ct.history);
  renew(g,buyer,'propose');
  const renewalId = ct.renewal.id;
  assert.throws(()=>renew(g,seller,'withdraw'),/无权/);
  assert.throws(()=>renew(g,buyer,'decline'),/无权/);
  renew(g,seller,'decline');
  renew(g,seller,'propose');
  renew(g,seller,'withdraw');
  renew(g,buyer,'propose');
  assert.throws(()=>renew(g,seller,'accept',{renewalId}),/失效/);
  assert.deepEqual([a.stock.money,b.stock.money],balances);
  assert.deepEqual(ct.history,history);
  renew(g,seller,'accept');
  assert.equal(g.state.contracts[1].nextAt,g.now()+30000);
  assert.equal(g.state.contracts[1].waitingFor,undefined);
});

test('renewal rechecks current ownership, AI participation, embargo, limits and funds before either debit', () => {
  for (const change of ['owner','bot','embargo','limit','seller','buyer','paused']) {
    const {g,a,b,ct} = setup();
    renew(g,buyer,'propose');
    if (change==='owner') b.owner = 'new';
    if (change==='bot') g.state.bots = {factions:{b:{}}};
    if (change==='embargo') g.state.alliances.push({id:'A',members:['s'],external:{b:{embargo:true}}});
    if (change==='limit') g.config.trade.maxContracts = 1;
    if (change==='seller') a.stock.money = 19;
    if (change==='buyer') b.stock.money = 99;
    if (change==='paused') g.state.paused = true;
    const before = structuredClone(g.state);
    assert.throws(()=>renew(g,seller,'accept',{shortageMode:'market'}),/续约|合约|不足|暂停/);
    assert.deepEqual(g.state,before,change);
    assert.ok(ct.renewal);
    if (change==='owner' || change==='bot') {
      assert.equal(contractView(g,seller)[0].renewal,undefined);
      assert.equal(contractView(g,seller)[0].renewalTerms,undefined);
    }
  }
});
