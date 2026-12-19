import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { tickBots } from '../server/bots.js';
import { quoteMarket, shopCents } from '../server/market.js';
import { payment } from '../shared/money.js';

const root = {id:'root',username:'root',role:'root'};
const player = id => ({id,username:id,role:'player'});
const ana = player('ana'), bob = player('bob'), tom = player('tom');
function world() {
  const g = new Game(createState(42));
  for (const t of g.state.world.tiles) t.terrain = 'plain';
  g.refreshShop();
  g.action(root,'botSettings',{enabled:true,stewardship:true});
  return g;
}
function found(g,user,x) {
  const id = g.action(user,'found',{x,y:9,name:user.username});
  const c = g.city(user,id);
  c.readyAt = null;
  return c;
}
function independent(g) {
  const id = g.action(root,'botAdd',{name:'青禾',difficulty:3,maxCities:1,profile:'commercial',trade:true,expand:false});
  const f = g.state.bots.factions[id];
  const c = found(g,player(id),8);
  c.stock.water = 22; // Just over three cycles of stock. Time to solicit a bid or wait for a contract.
  return {f,c};
}
function authorize(g,c,options={}) {
  g.action(ana,'botSteward',{cityId:c.id,op:'save',care:false,buy:true,sell:false,production:false,
    reserve:200,limit:200,...options});
}
function offer(g,user,c,kind,amount,price) {
  const id = g.action(user,'offer',{cityId:c.id,kind,resource:'water',amount,price,cycles:3});
  return g.state.offers.find(o=>o.id===id);
}

test('timed AI bids reserve exact cents and refund only the unfilled portion across pause and reload',()=>{
  const g = world(), {f,c} = independent(g), vendor = found(g,bob,12);
  const start = g.now(), before = c.stock.money;
  tickBots(g,start+9000);
  const bid = g.state.offers[0];
  assert.equal(bid.kind,'bid');
  assert.equal(bid.owner,f.id);
  assert.ok(bid.expiresAt>start+9000);
  assert.equal(c.stock.money,before-bid.escrow);
  assert.equal(f.plans[c.id].spent,bid.escrow);
  assert.equal(f.history[0].offerId,bid.id);
  g.action(bob,'buyOffer',{cityId:vendor.id,offerId:bid.id,amount:10});
  assert.equal(g.view(root).bots.factions[0].review.escrow,bid.escrow);
  assert.equal(bid.escrow,(bid.originalAmount-10)*bid.priceCents/100);
  const humanBid = offer(g,bob,vendor,'bid',10,1);
  g.action(root,'botPause',{id:f.id,paused:true});
  const restored = new Game(JSON.parse(JSON.stringify(g.state)));
  restored.state.paused = true;
  tickBots(restored,bid.expiresAt);
  assert.equal(restored.state.offers[0].status,'open');
  restored.state.paused = false;
  tickBots(restored,bid.expiresAt);
  tickBots(restored,bid.expiresAt+50000);
  assert.equal(restored.state.offers[0].status,'cancelled');
  assert.equal(restored.state.offers[0].escrow,0);
  assert.equal(restored.state.offers.find(o=>o.id===humanBid.id).status,'open');
  assert.equal(restored.city(f,c.id).stock.money,before-10*bid.priceCents/100);
  assert.equal(restored.state.bots.factions[f.id].history.filter(row=>row.reason==='expiry').length,1);
});

test('steward suppliers dispatch only surplus to bids, charge freight to the authorization and stop on revocation',()=>{
  const g = world(), seller = found(g,ana,8), buyer = found(g,bob,12);
  seller.stock.water = 130;
  seller.buildings.push({id:'works',type:'waterworks',x:9,y:9,level:1});
  const listing = offer(g,ana,seller,'spot',10,2);
  const bid = offer(g,bob,buyer,'bid',40,3.25);
  const spare = Math.floor(seller.stock.water-12*seller.population*g.config.needs.water);
  const [q] = quoteMarket(g,ana,{cityId:seller.id,resource:'water',amount:spare,offerId:bid.id});
  const freight = q.freight+q.tariff;
  assert.ok(freight>0);
  const start = g.now(), before = seller.stock.money;
  authorize(g,seller,{buy:false,sell:true,limit:freight-1});
  tickBots(g,start+9000);
  assert.equal(g.state.shipments.length,0);
  authorize(g,seller,{buy:false,sell:true,limit:freight});
  tickBots(g,start+41000);
  const task = g.state.bots.stewards[seller.id];
  assert.equal(task.spent,freight);
  assert.equal(task.history[0].income,q.goods);
  assert.equal(task.history[0].reason,'supply');
  assert.equal(seller.stock.money,before+q.total);
  assert.equal(seller.stock.water,120-spare);
  assert.equal(bid.amount,40-spare);
  assert.equal(listing.status,'open');
  g.action(ana,'botSteward',{cityId:seller.id,op:'revoke'});
  seller.stock.water = 150;
  tickBots(g,start+81000);
  assert.equal(bid.amount,40-spare);
  assert.equal(g.state.shipments.length,1);
});

test('steward compares live landed cost on the needed quantity and keeps the remainder on the market',()=>{
  const g = world(), c = found(g,ana,8);
  g.config.economy.freightDistance=1.3;
  const far = offer(g,tom,found(g,tom,20),'spot',80,1.20);
  const near = offer(g,bob,found(g,bob,12),'spot',80,1.30);
  c.stock.water = 0;
  const n = Math.ceil(8*c.population*g.config.needs.water);
  const quotes = quoteMarket(g,ana,{cityId:c.id,resource:'water',amount:n});
  assert.equal(quotes[0].offerId,near.id);
  assert.ok(quotes.find(q=>q.offerId===far.id).seconds<g.config.rules.cycleSeconds);
  const before = c.stock.money;
  authorize(g,c);
  tickBots(g,g.now()+9000);
  assert.equal(c.stock.money,before-quotes[0].total);
  assert.equal(far.amount,80);
  assert.equal(near.amount,80-n);
  assert.equal(g.state.shipments[0].offerId,near.id);
  assert.equal(g.state.bots.stewards[c.id].spent,quotes[0].total);
});

test('independent buyers favor reliable suppliers and count prepaid periods in their forecast',()=>{
  const g = world(), {f,c} = independent(g);
  const risky = offer(g,tom,found(g,tom,20),'capacity',6,1);
  const reliable = offer(g,bob,found(g,bob,12),'capacity',6,1.4);
  g.state.tradeCredit = {tom:{full:1,partial:0,defaults:4},bob:{full:8,partial:0,defaults:0}};
  const start = g.now(), money = c.stock.money;
  tickBots(g,start+9000);
  assert.equal(g.state.contracts.length,1);
  assert.equal(risky.status,'open');
  assert.equal(reliable.status,'sold');
  const prepayment = payment(reliable.amount,reliable.priceCents)*reliable.cycles;
  assert.equal(c.stock.money,money-prepayment);
  assert.equal(f.plans[c.id].spent,prepayment);
  assert.equal(f.history[0].reason,'contract');
  f.plans[c.id].buildAt = start+90000;
  tickBots(g,start+41000);
  assert.equal(c.stock.money,money-prepayment);
  assert.equal(g.state.offers.length,2);
  assert.equal(f.history.length,1);
});

test('human procurement never freezes bid or contract funds and respects emergency shop prices and fractional cash reserves',()=>{
  const g = world(), c = found(g,ana,8);
  const future = offer(g,bob,found(g,bob,12),'capacity',6,1);
  g.state.shop.stock.water = 0;
  c.stock.water = 22;
  c.stock.money = 209.99;
  const cents = shopCents(g,'water');
  const qty = Math.floor(900/cents);
  authorize(g,c);
  tickBots(g,g.now()+9000);
  assert.equal(g.state.contracts.length,0);
  assert.equal(g.state.offers.length,1);
  assert.equal(future.status,'open');
  assert.equal(c.stock.water,22+qty);
  assert.equal(c.stock.money,209.99-payment(qty,cents));
  assert.ok(c.stock.money>=200);
  assert.equal(g.state.shop.stock.water,0);
});
