import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { economyView } from '../server/economy.js';
import { depletion, summarize } from '../client/economy.js';

const player = { id: 'owner', username: 'Owner', role: 'player' };
const guest = { id: 'guest', username: 'Guest', role: 'player' };
function setup() {
  const game = new Game(createState(25));
  for (const tile of game.state.world.tiles) tile.terrain = 'plain';
  game.tick();
  function city(x, user, sourceCityId) {
    const id = game.found(user, { x, y: 5, sourceCityId, name: `City ${x}` });
    const c = game.city(user,id);
    c.readyAt = null;
    c.autoSupply = false;
    return c;
  }
  const a = city(6,player), b = city(11,player,a.id), foreign = city(16,guest);
  return { game, a, b, foreign };
}

test('depletion estimates use server cycle length, distinguish empty stock from stock that is not shrinking', () => {
  assert.equal(depletion(5,-2,30),75);
  assert.equal(depletion(5,-2,15),38);
  assert.equal(depletion(0,0,30),0);
  assert.equal(depletion(2,0,30),null);
  assert.equal(depletion(3,1,30),null);
  assert.equal(depletion(10,undefined,30),null);
});

test('cash statements reconcile actual stock across transactions, freight, tax, restart and rollback', () => {
  const { game, a, b } = setup();
  const start = a.stock.money;
  const before = structuredClone(game.view(player).economy.books[a.id]);
  game.action(player,'shop',{ cityId:a.id, resource:'wood', amount:2, side:'buy' });
  game.action(player,'shop',{ cityId:a.id, resource:'stone', amount:2, side:'sell' });
  game.action(player,'dispatchCargo',{ cityId:a.id, to:b.id, cargo:{ money:40, wood:3 } });
  game.tick(game.state.lastTick + 3000);
  const totals = game.view(player).economy.books[a.id].total;
  const { rows, net } = summarize([totals]);
  assert.equal(net - summarize([before.total]).net,Math.round((a.stock.money - start) * 100));
  assert.equal(rows.transfer.expense,4000);
  assert.ok(rows.tax.income > 0 && rows.freight.expense > 0);
  assert.ok(rows.shop.income > 0 && rows.shop.expense > 0);
  const snapshot = structuredClone(totals);
  assert.throws(() => game.action(player,'transfer',{ cityId:a.id, to:a.id, resource:'money', amount:10 }));
  assert.deepEqual(game.view(player).economy.books[a.id].total,snapshot);
  const reloaded = new Game(JSON.parse(JSON.stringify(game.state)));
  assert.deepEqual(reloaded.view(player).economy.books[a.id].total,snapshot);
  assert.equal(reloaded.view(guest).economy.books[a.id],undefined);
});

test('books keep bounded cycle history, respect pause and reset when the city changes hands', () => {
  const { game, a, b, foreign } = setup();
  // Supply the new colony before measuring its tax income.
  for(const key of ['water','food','goods','vegetables','clothing','meatProducts']) b.stock[key]=70;
  for (let i=0; i<50; i++) game.tick(game.state.lastTick + 10000);
  const book = game.view(player).economy.books[b.id];
  assert.equal(book.recent.length,12);
  assert.ok(book.total['+tax'] > 0);
  game.state.paused = true;
  const paused = structuredClone(book);
  game.tick(game.state.lastTick + 100000);
  assert.deepEqual(game.view(player).economy.books[b.id],paused);
  game.state.paused = false;
  game.action(player,'sellCity',{cityId:b.id, price:1});
  game.action(guest,'buyCity',{cityId:foreign.id, targetId:b.id, expectedPrice:1});
  assert.deepEqual(game.view(guest).economy.books[b.id].total,{});
  assert.equal(game.view(player).economy.books[b.id],undefined);
  assert.ok(game.view(player).economy.books[a.id]);
});

test('offline reports compare real snapshots across restart and reveal only the owner’s cities', () => {
  const { game, a, b } = setup();
  const now = Date.now();
  assert.equal(economyView(game,player,now).report,undefined);
  assert.equal(economyView(game,player,now+9000).report,undefined);
  const money = a.stock.money;
  const sh = game.action(player,'dispatchCargo',{cityId:a.id,to:b.id,cargo:{wood:2,stone:3}});
  game.tick(sh.arriveAt+1);
  const loaded = new Game(JSON.parse(JSON.stringify(game.state)));
  const report = economyView(loaded,player,now+80000).report;
  assert.equal(report.cities.length,2);
  assert.equal(report.cities[0].stock.money,Number((a.stock.money-money).toFixed(2)));
  assert.equal(report.cities[1].stock.wood,2);
  assert.equal(report.cities[1].stock.stone,3);
  assert.equal(report.cities[1].deliveries,1);
  assert.equal(economyView(loaded,guest,now+80000).report,undefined);
  assert.deepEqual(economyView(loaded,player,now+90000).report,report);
});

test('automation templates are account-private snapshots and keep routes, stock and policies intact', () => {
  const { game, a, b, foreign } = setup();
  a.supplyThresholds.wood = null;
  a.thresholds.wood = 0;
  a.transportReserve = 11;
  a.constructionReserve = 3;
  a.autoSupply = true;
  b.policy.tariff = 11;
  game.action(player,'transferRule',{cityId:b.id,to:a.id,resource:'wood',amount:4});
  const before = structuredClone(b);
  game.action(player,'saveAutomationTemplate',{cityId:a.id,name:'山区'});
  const template = game.view(player).economy.templates[0];
  const templateId = template.id;
  a.thresholds.wood = 111;
  assert.equal(template.rules.thresholds.wood,0);
  assert.deepEqual(game.view(guest).economy.templates,[]);
  assert.throws(() => game.action(guest,'deleteAutomationTemplate',{templateId}));
  assert.throws(() => game.action(guest,'applyAutomationTemplate',{cityId:foreign.id,templateId}));
  assert.throws(() => game.action(player,'applyAutomationTemplate',{cityId:foreign.id,templateId}));
  assert.throws(() => game.action(player,'saveAutomationTemplate',{cityId:a.id,name:'山区'}));
  const loaded = new Game(JSON.parse(JSON.stringify(game.state)));
  loaded.action(player,'applyAutomationTemplate',{cityId:b.id,templateId});
  const target = loaded.city(player,b.id);
  assert.deepEqual(target,{...before,...template.rules});
  target.thresholds.wood = 50;
  assert.equal(loaded.view(player).economy.templates[0].rules.thresholds.wood,0);
  loaded.action(player,'deleteAutomationTemplate',{templateId});
  assert.equal(loaded.view(player).economy.templates.length,0);
});

test('template application rechecks warehouse-dependent thresholds before changing any target setting', () => {
  const { game, a, b } = setup();
  a.buildings.push({id:'warehouse',type:'warehouse',x:5,y:5,level:1});
  a.supplyThresholds.wood = 700;
  game.action(player,'saveAutomationTemplate',{cityId:a.id,name:'大仓库'});
  const templateId = game.view(player).economy.templates[0].id;
  const before = structuredClone(b);
  assert.throws(() => game.action(player,'applyAutomationTemplate',{cityId:b.id,templateId}),/补货/);
  assert.deepEqual(b,before);
});
