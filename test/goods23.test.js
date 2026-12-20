import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, createState } from '../server/game.js';
import { tickFeatures } from '../server/features.js';
import { buildingCost } from '../shared/config.js';
import { previewPlan } from '../shared/planning.js';
import { storageBuilding } from '../shared/storage.js';
import { stockWarnings } from '../client/economy.js';
import { warehouseHTML } from '../client/inventory.js';
import { resourceIcon } from '../client/market.js';
import { productionChain } from '../client/production-chain.js';
import '../shared/i18n.js';

const products = ['steel','machinery','chips'];
const factories = ['steelworks','machineFactory','chipFab'];
const player = {id:'foundry',username:'Foundry',role:'player'};
const buyer = {id:'buyer',username:'Buyer',role:'player'};

function found(g, user, x, sourceCityId) {
  const city = g.city(user,g.found(user,{x,y:6,sourceCityId,name:user.username}));
  city.readyAt = null;
  city.autoSupply = false;
  return city;
}

function setup() {
  const state = createState(23);
  state.lastTick = 2_000_000_000_000;
  for (const tile of state.world.tiles) tile.terrain = 'plain';
  const g = new Game(state);
  g.refreshShop();
  const city = found(g,player,6);
  return { g, city };
}

test('2.2 worlds add industrial stock to cities, relocation records and shop without a free restock',()=>{
  const {g,city} = setup();
  const s = g.state;
  delete s.industryVersion;
  s.settings.rules.shopStock = 88;
  s.settings.prices.iron = 19;
  s.shop.stock.iron = 0;
  const deadline = s.shop.refreshAt;
  for (const key of products) {
    for (const map of [s.settings.prices,s.settings.startStock,s.settings.colonyStock,city.stock,s.shop.stock]) delete map[key];
  }
  for (const key of [...factories,'laboratory','nuclearPlant']) delete s.settings.buildings[key];
  s.resettlements = { [buyer.id]:{ slots:1,stock:{...city.stock,money:137} } };
  s.cityManagers = { ['user:'+player.id]:{templates:[],seen:{time:1,cities:[{...city,stock:{...city.stock}}]}} };
  city.buildings = [{type:'blastFurnace',x:5,y:6,level:3},{type:'wind',x:7,y:6,level:2}];
  city.stock.ironOre = 40;
  const next = new Game(JSON.parse(JSON.stringify(s)));
  const original = next.city(player,city.id), relocated = found(next,buyer,12);
  assert.equal(next.config.prices.iron,19);
  assert.equal(next.state.shop.stock.iron,0);
  assert.equal(next.state.shop.refreshAt,deadline);
  assert.equal(relocated.stock.money,137);
  for (const key of products) {
    assert.equal(original.stock[key],0);
    assert.equal(relocated.stock[key],0);
    assert.equal(next.config.colonyStock[key],0);
    assert.equal(next.state.shop.stock[key],key === 'steel' ? 88 : 22);
    assert.equal(storageBuilding(key),'warehouse');
    assert.equal(next.room(original,key),next.config.rules.baseStorage);
  }
  next.simulate(next.now()+30000,30);
  assert.equal(original.stock.iron,city.stock.iron+24);
  next.action(player,'shop',{cityId:original.id,resource:'steel',side:'buy',amount:1});
  assert.equal(next.view(player).economy.report.cities[0].stock.steel,1);
  next.action(buyer,'shop',{cityId:relocated.id,resource:'steel',side:'buy',amount:2});
  const reloaded = new Game(JSON.parse(JSON.stringify(next.state)));
  assert.equal(reloaded.state.shop.stock.steel,85);
  assert.equal(reloaded.city(buyer,relocated.id).stock.steel,2);
});

test('industrial facilities require the corresponding tech and use real inputs, power and staff',()=>{
  const {g,city} = setup();
  const items = factories.map((type,i) => ({kind:'build',type,x:i===1?7:5,y:i===2?7:5}));
  for (const item of items) {
    assert.throws(()=>g.action(player,'build',{cityId:city.id,...item}),/需先掌握/);
    assert.match(previewPlan(g.state,city,[item]).issues[0].error[1],/Requires/);
  }
  g.state.research = { [player.id]:{known:['smelting','mechanics','automation'],licensed:[],held:{},offers:[]} };
  Object.assign(city.stock,{steel:16,machinery:3,rare:2,gold:1});
  city.buildings.push({type:'wind',level:2,x:7,y:7});
  const preview = previewPlan(g.state,city,items);
  assert.deepEqual(preview.issues,[]);
  assert.equal(preview.cost.steel,16);
  assert.equal(preview.cost.machinery,3);
  g.action(player,'plan',{cityId:city.id,items,expectedCost:preview.cost});
  assert.equal(city.stock.machinery,0);
  assert.equal(city.stock.steel,0);
  const opening = {...city.stock};
  g.simulate(g.now()+30000,30);
  assert.equal(city.efficiency,1);
  for (const key of ['iron','copper','coal','rare','gold']) {
    assert.equal(opening[key]-city.stock[key],preview.input[key]);
  }
  for (const key of products) {
    assert.ok(city.stock[key]>0);
    assert.ok(Math.abs(city.stock[key]-(preview.output[key]-(preview.input[key] || 0)))<.01);
  }
  assert.equal(city.powerBalance.shortfall,0);
  const chips = city.stock.chips;
  g.simulate(g.now()+60000,30);
  assert.equal(city.stock.chips,chips);
  city.buildings = city.buildings.filter(b=>b.type!=='wind');
  const stock = {...city.stock};
  g.simulate(g.now()+90000,30);
  for (const key of ['iron','coal','copper',...products]) assert.equal(city.stock[key],stock[key]);
});

test('equipment costs match upgrade previews and cannot be reclaimed as salvage',()=>{
  const {g,city} = setup();
  g.config.economy.buildingCostMultiplier = 1.5;
  const mine = {id:'mine',type:'iron',x:5,y:5,level:2};
  city.buildings.push(mine);
  const item = {...mine,kind:'upgrade',buildingId:mine.id};
  const preview = previewPlan(g.state,city,[item]);
  assert.deepEqual(preview.cost,{money:315,wood:57,stone:45,machinery:2});
  assert.deepEqual(preview.shortfall,{machinery:2});
  const payload = {cityId:city.id,buildingId:mine.id};
  assert.throws(()=>g.action(player,'upgrade',payload),/机械不足/);
  city.stock.machinery=2;
  g.action(player,'plan',{cityId:city.id,items:[item],expectedCost:preview.cost});
  assert.equal(city.stock.machinery,0);
  g.tick(g.state.lastTick+60000);
  assert.equal(mine.level,3);
  const removal = previewPlan(g.state,city,[{...item,kind:'demolish',level:3}]).removal;
  assert.equal(removal.refund.machinery,undefined);
  g.action(player,'demolish',payload);
  assert.equal(city.stock.machinery,0);
  assert.equal(buildingCost('school',4).machinery,undefined);
  assert.equal(buildingCost('blastFurnace',4).machinery,4);
  assert.equal(buildingCost('chipFab',3,g.config).machinery,9);
  assert.equal(buildingCost('chipFab',3,g.config).chips,2);
});

test('warehouse thresholds combine all three products in one trip and keep the reserved space',()=>{
  const {g,city} = setup();
  const second = found(g,player,12,city.id);
  for (const k of Object.keys(second.stock)) second.supplyThresholds[k] = null;
  second.autoSupply=true;
  for (const key of products) {
    city.stock[key]=40;
    g.action(player,'supplyThreshold',{cityId:second.id,resource:key,value:12});
  }
  tickFeatures(g,g.now(),0);
  tickFeatures(g,g.now(),0);
  assert.equal(g.state.shipments.length,1);
  assert.deepEqual(g.state.shipments[0].cargo,{steel:10,machinery:10,chips:10});
  for (const key of products) {
    assert.equal(city.stock[key],30);
    assert.equal(g.room(second,key),g.config.rules.baseStorage-10);
  }
  g.tick(g.state.lastTick+60000);
  for (const key of products) assert.equal(second.stock[key],10);
});

test('industrial goods trade on both markets and feed independent price histories',()=>{
  const {g,city} = setup();
  const other=found(g,buyer,12);
  for (const key of products) {
    const price = g.config.prices[key];
    const shop = g.view(player).shop;
    assert.ok(shop.buyCents[key] > shop.sellCents[key]);
    g.action(player,'shop',{cityId:city.id,resource:key,amount:3,side:'buy'});
    const offerId = g.action(player,'offer',{cityId:city.id,kind:'spot',resource:key,amount:2,price});
    g.action(buyer,'buyOffer',{cityId:other.id,offerId,amount:2});
    const history = g.action(player,'priceHistory',{resource:key,range:'1h'});
    assert.equal(history.player.at(-1).priceCents,price*100);
    assert.equal(history.buy.at(-1).amount,3);
    assert.equal(city.stock[key],1);
  }
  g.tick(g.state.lastTick+60000);
  for (const key of products) assert.equal(other.stock[key],2);
});

test('warehouse warnings, bilingual recipes and resource icons describe actual industrial uses',()=>{
  const {g,city} = setup();
  assert.equal(stockWarnings(city,g.config).has('steel'),false);
  city.buildings.push({type:'machineFactory',x:5,y:6,level:1});
  city.specialization='science';
  city.buildings.push({type:'school',x:7,y:6,level:1});
  city.stock.machinery=3;
  city.rates.machinery=-1;
  const low = stockWarnings(city,g.config);
  const state = g.view(player);
  const inventory = warehouseHTML(state.cities[0]);
  assert.equal(new Set([...products,'meat'].map(resourceIcon)).size,4);
  const chain = (key,en=false) => productionChain(state,city,key,(zh,eng)=>en?eng:zh,String);
  for (const [i,key] of products.entries()) {
    assert.ok(low.has(key));
    assert.ok(inventory.includes(`data-eco-chain="${key}"`));
    assert.ok(chain(key).includes(`data-recipe="${factories[i]}"`));
    assert.doesNotMatch(chain(key,true),/\p{Script=Han}/u);
  }
  assert.match(chain('steel'),/铁锭 .*?× 8/);
  assert.match(chain('steel'),/机械厂 需 8/);
  assert.match(chain('steel'),/需研究 · 冶炼/);
  assert.match(chain('machinery'),/自动化生产 需 2/);
  assert.match(chain('chips'),/核能与储能 需 2/);
  assert.match(chain('chips'),/科技城市/);
  assert.match(chain('chips'),/核电站 需 2/);
  assert.match(chain('power',true),/Nuclear plant/);
  assert.doesNotMatch(chain('power'),/data-chain-link="money"/);
  g.config.buildings.steelworks.input.iron=6;
  const tuned = productionChain(g.view(player),city,'steel',zh=>zh,String);
  assert.match(tuned,/铁锭 .*?× 6/);
});
