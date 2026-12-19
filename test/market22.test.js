import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { shopCents, recordPrice } from '../server/shop.js';
import { tickFeatures } from '../server/features.js';
import { blockers } from '../shared/abandon.js';

const users = ['青川','北方','西部','关隘'].map((username,i)=>({id:'trader'+i,username,role:'player'}));
const [buyer,north,west,gate] = users;
function setup() {
  const s = createState(22,{rules:{width:64,height:18}});
  s.lastTick = 2_000_000_000_000;
  const g = new Game(s);
  for (const tile of s.world.tiles) tile.terrain='plain';
  g.refreshShop();
  for (const [i,user] of users.entries()) {
    const city = g.city(user,g.found(user,{x:[6,26,48,38][i],y:8,name:user.username}));
    city.readyAt=null;
    city.autoSupply=false;
    city.stock.iron=200;
  }
  return {g,s,cities:s.cities};
}

test('2.2 landed quotes rank 908 before 965 and 1200 with real routes, tariffs, and exact settlement',()=>{
  const {g,s,cities:[a,b,c,d]}=setup();
  d.policy.tariff=15;
  for (let y=0;y<s.world.height;y++) s.claims['38,'+y]=d.id;
  const list = (owner,city,price) => g.action(owner,'offer',{kind:'spot',cityId:city.id,price,resource:'iron',amount:100});
  const cheap = list(west,c,8), fast = list(north,b,9);
  const query = {cityId:a.id,resource:'iron',amount:100};
  const before = structuredClone(s);
  const result = g.action(buyer,'quoteMarket',query);
  assert.deepEqual(s,before);
  assert.deepEqual(result.map(r=>[r.offerId,r.goods,r.freight,r.tariff,r.total]),[
    [fast,900,8,0,908],[cheap,800,15,150,965],[null,1200,0,0,1200]
  ]);
  assert.equal(result[0].seconds,32);
  const buy = {cityId:a.id,offerId:cheap,expectedTotal:965,expectedRemaining:100,amount:100};
  assert.throws(()=>g.action(buyer,'buyOffer',{...buy,expectedMode:'rail'}),/报价/);
  d.policy.tariff=20;
  assert.throws(()=>g.action(buyer,'buyOffer',buy),/报价/);
  d.policy.tariff=15;
  assert.deepEqual(s,before);
  g.action(buyer,'buyOffer',buy);
  assert.deepEqual([a.stock.money,c.stock.money,d.stock.money],[1235,3000,2350]);
  assert.equal(s.shipments[0].fee,165);
  assert.equal(g.view(buyer).trades[0].tariff,150);
  assert.equal(g.view(north).trades.length,0);
  assert.equal(g.view(gate).trades.length,0);
});

test('a bid escrows exact cents, survives restart, handles multiple suppliers and refunds the remainder once',()=>{
  const {g,s,cities:[a,b,c]}=setup();
  const offerId = g.action(buyer,'offer',{cityId:a.id,resource:'wood',amount:13,price:2.11,kind:'bid'});
  const bid = s.offers[0];
  assert.equal(bid.escrow,27.43);
  assert.equal(a.stock.money,2172.57);
  assert.ok(blockers(s,a).includes('offers'));
  assert.throws(()=>g.action(buyer,'buyOffer',{cityId:a.id,offerId}),/自己/);
  assert.throws(()=>g.action(west,'cancelOffer',{cityId:c.id,offerId}),/撤销/);
  const fill = {cityId:b.id,offerId,amount:3,expectedRemaining:13};
  const [q]=g.action(north,'quoteMarket',{...fill,resource:'wood'});
  assert.equal(q.total,Number((6.33-q.freight-q.tariff).toFixed(2)));
  g.action(north,'buyOffer',{...fill,expectedTotal:q.total});
  assert.equal(bid.escrow,21.1);
  assert.equal(b.stock.wood,217);
  assert.equal(b.stock.money,2200+q.total);
  assert.equal(s.shipments[0].payer,b.id);
  assert.throws(()=>g.action(north,'buyOffer',fill),/余量/);
  const h = new Game(JSON.parse(JSON.stringify(s)));
  h.action(west,'buyOffer',{cityId:c.id,offerId,amount:4});
  assert.equal(h.state.offers[0].escrow,12.66);
  h.action(buyer,'cancelOffer',{cityId:a.id,offerId});
  assert.equal(h.state.offers[0].escrow,0);
  assert.equal(h.city(buyer,a.id).stock.money,2185.23);
  assert.throws(()=>h.action(buyer,'cancelOffer',{cityId:a.id,offerId}),/撤销/);
  assert.equal(h.view(buyer).trades.length,2);
  h.tick(s.lastTick+90000);
  assert.equal(h.city(buyer,a.id).stock.wood,227);
  assert.equal(h.city(north,b.id).transportWorkers,0);
});

test('split spot orders return unfilled stock only and cannot oversell',()=>{
  const {g,s,cities:[a,b]}=setup();
  const order = {cityId:b.id,kind:'spot',resource:'wood',price:1.5,amount:25};
  const offerId = g.action(north,'offer',order);
  g.action(buyer,'buyOffer',{cityId:a.id,offerId,amount:9});
  assert.equal(s.offers[0].amount,16);
  assert.equal(b.stock.money,2214);
  const snapshot=structuredClone(s);
  for (const amount of [17,0,-1,0.5,'1',NaN]) {
    assert.throws(()=>g.action(buyer,'buyOffer',{cityId:a.id,offerId,amount}));
    assert.deepEqual(s,snapshot);
  }
  g.action(north,'cancelOffer',{cityId:b.id,offerId});
  assert.equal(b.stock.wood,211);
  assert.equal(s.shipments[0].amount,9);
});

test('a bid cannot pull funds from another player, overfill shared cold storage, or ship electricity',()=>{
  const {g,s,cities:[a,b]}=setup();
  const order={cityId:a.id,kind:'bid',resource:'vegetables',amount:6,price:10};
  for (const invalid of [{resource:'power'},{resource:'__proto__'},{price:0.101},{price:500},{cityId:b.id}]) {
    assert.throws(()=>g.action(buyer,'offer',{...order,...invalid}));
  }
  assert.equal(a.stock.money,2200);
  const offerId=g.action(buyer,'offer',order);
  a.stock.meat=295;
  a.stock.vegetables=a.stock.meatProducts=0;
  const fill={cityId:b.id,offerId,amount:6};
  const snapshot=structuredClone(s);
  assert.throws(()=>g.action(north,'buyOffer',fill),/仓储/);
  assert.deepEqual(s,snapshot);
  g.action(north,'buyOffer',{...fill,amount:5});
  assert.equal(g.room(a,'meat'),0);
  assert.throws(()=>g.action(north,'buyOffer',{...fill,amount:1}),/仓储/);
  assert.equal(s.offers[0].escrow,10);
  assert.equal(s.shipments.length,1);
});

test('a depleted shop replenishes in steps and keeps water and grain available, with bounded prices',()=>{
  const {g,s,cities:[a]}=setup();
  const buy = (resource,amount,extra={})=>g.action(buyer,'shop',{resource,amount,cityId:a.id,side:'buy',...extra});
  const initial=g.view(buyer).shop;
  assert.equal(initial.target.fuel,175);
  assert.equal(initial.buyCents.fuel,3000);
  buy('wood',100);
  assert.ok(shopCents(g,'wood')>initial.buyCents.wood);
  const before=structuredClone(s);
  assert.throws(()=>buy('wood',3,{expectedCents:initial.buyCents.wood}),/价格/);
  assert.deepEqual(s,before);
  for (const resource of ['water','food','wood']) s.shop.stock[resource]=0;
  assert.throws(()=>buy('wood',1),/库存/);
  for (const resource of ['water','food']) {
    const start = a.stock[resource];
    buy(resource,5);
    assert.equal(a.stock[resource],start+5);
    assert.equal(s.shop.stock[resource],0);
  }
  s.shop.refreshAt=g.now()+2000;
  g.tick(s.lastTick+2000);
  assert.equal(s.shop.stock.wood,140);
  for (const resource of Object.keys(g.config.prices)) {
    s.shop.stock[resource]=100000;
    const lowest=shopCents(g,resource);
    s.shop.stock[resource]=0;
    assert.ok(shopCents(g,resource,'sell')<lowest);
  }
});

test('quick purchases and surplus sales both use current quotes, including rollback on failed construction',()=>{
  const {g,s,cities:[a]}=setup();
  s.shop.stock.wood=100;
  a.stock.wood=0;
  const cost=g.config.buildings.lumber.cost;
  const build={cityId:a.id,type:'lumber',x:a.x-1,y:a.y-1,shortageMode:'market'};
  const expected=Math.ceil(cost.wood*shopCents(g,'wood')/100);
  const balance=a.stock.money;
  a.stock.stone=0;
  s.shop.stock.stone=0;
  const before=structuredClone(s);
  assert.throws(()=>g.action(buyer,'build',build));
  assert.deepEqual(s,before);
  a.stock.stone=100;
  g.action(buyer,'build',build);
  assert.equal(a.stock.money,balance-cost.money-expected);
  a.thresholds.wood=10;
  a.stock.wood=60;
  const income=Math.floor(50*shopCents(g,'wood','sell')/100);
  const money=a.stock.money;
  tickFeatures(g,g.now(),0);
  assert.equal(a.stock.money,money+income);
  assert.equal(a.stock.wood,10);
});

test('price windows use simulation time, bounded volume-weighted history and privacy across saves',()=>{
  const {g,s,cities:[a]}=setup();
  const start=g.now();
  const history=range=>g.action(buyer,'priceHistory',{resource:'iron',range});
  recordPrice(g,'iron',800,1,'player',start);
  recordPrice(g,'iron',1000,3,'player',start);
  assert.deepEqual(history('1h').player,[{at:start,priceCents:950,amount:4}]);
  assert.throws(()=>history('__proto__'),/时间/);
  s.lastTick+=3600001;
  assert.equal(history('1h').player.length,0);
  assert.equal(history('1d').player.length,1);
  s.lastTick+=86400000;
  assert.equal(history('1d').player.length,0);
  assert.equal(history('1w').player.length,1);
  for(let i=0;i<300;i++)recordPrice(g,'iron',500,1,'player',s.lastTick+i*7200000);
  for (const rows of Object.values(s.priceHistory.iron.player)) assert.ok(rows.length<=97);
  s.lastTick+=300*7200000;
  s.paused=true;
  const loaded=new Game(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(loaded.action(buyer,'priceHistory',{resource:'iron',range:'1w'}),history('1w'));
  assert.equal(loaded.view(buyer).priceHistory,undefined);
  assert.ok(loaded.action(buyer,'quoteMarket',{resource:'iron',amount:1,cityId:a.id}).length);
  assert.throws(()=>loaded.action(buyer,'shop',{side:'buy',resource:'wood',cityId:a.id,amount:1}),/暂停/);
});
