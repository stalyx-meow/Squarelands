import { randomUUID } from 'node:crypto';
import { TECHS, learningBlock, missingFacilities } from '../shared/research.js';
import { playerPolicy } from '../shared/politics.js';

const fail = message => { throw new Error(message); };
const blank = () => ({ known:[], licensed:[], active:null, held:{}, offers:[] });
const project = (game, owner) => game.state.research?.[owner];
export const techIds = (game, owner) => project(game, owner)?.known || [];

function tech(id) {
  if (typeof id !== 'string' || !Object.hasOwn(TECHS, id)) fail('未知科技 / Unknown technology');
  return TECHS[id];
}

// Count active factions once, regardless of the number of campuses or cities.
function researchCosts(game) {
  const owners = new Set(game.state.cities.filter(c => !c.readyAt).map(c => c.owner));
  const users = new Map();
  for (const owner of owners) {
    for (const id of techIds(game, owner)) users.set(id, (users.get(id) || 0) + 1);
  }
  return Object.fromEntries(Object.entries(TECHS).map(([id, { cost }]) => {
    const share = (users.get(id) || 0) / Math.max(1, owners.size);
    const discount = share >= .75 ? .3 : share >= .5 ? .2 : 0;
    return [id, { ...cost, money:Math.round(cost.money * (1 - discount)) }];
  }));
}

export function researchView(game, user) {
  const { known, licensed, active, held } = project(game, user.id) || blank();
  const offers = Object.values(game.state.research || {}).flatMap(r => r.offers);
  const era = Math.max(0, ...known.map(id => TECHS[id].era));
  return { known, licensed, active, held, offers, era, costs:researchCosts(game) };
}

function pause(r) {
  r.held[r.active.techId] = r.active.progress;
  r.active = null;
}

// Paid progress stays with the player, even when a campus changes hands.
export function releaseResearchCity(game, city) {
  const r = project(game, city.owner);
  if (!r) return;
  if (r.active?.cityId === city.id) pause(r);
  r.offers = r.offers.filter(o => o.cityId !== city.id);
}

function start(game, r, city, { techId, expectedMoney }) {
  const topic = tech(techId);
  if (r.active) fail('请先搁置当前项目 / Put the current project on hold first');
  if (missingFacilities(city).length) fail('本城需要已建成的学校与实验室 / Complete a school and laboratory here');
  if (!Object.hasOwn(r.held, techId)) {
    if (r.known.includes(techId)) fail('已掌握该科技 / Technology already known');
    if (topic.requires && !r.known.includes(topic.requires)) fail('请先取得前置科技 / Prerequisite technology required');
    const cost = researchCosts(game)[techId];
    if (expectedMoney !== undefined && expectedMoney !== cost.money) fail('研究费用已变化，请重新确认 / Research cost changed');
    game.pay(city, cost, 'research');
    r.offers = r.offers.filter(o => o.want !== techId);
  }
  // A click can land between simulation steps. The fraction before that
  // click must not be credited to a newly started or resumed project.
  const settled = game.state.lastTick + game.state.clock.offsetMs;
  const skip = Math.max(0, (game.now() - settled) / 1000);
  r.active = { techId, cityId:city.id, progress:r.held[techId] || 0, rate:null, skip };
  delete r.held[techId];
}

export function tickResearch(game, city, elapsed, school, lab, speed = 1) {
  const r = project(game, city.owner);
  const active = r?.active;
  if (active?.cityId !== city.id || elapsed <= 0) return;
  const topic = TECHS[active.techId];
  active.rate = Math.min(3, school, lab) * speed;
  const skip = Math.min(active.skip || 0, elapsed);
  active.skip = (active.skip || 0) - skip;
  active.progress += (elapsed - skip) * active.rate;
  if (active.progress + 1e-8 < topic.seconds) return;
  r.known.push(active.techId);
  r.active = null;
  game.log(`${city.name} 完成「${topic.name[0]}」研究`, city.owner);
}

function canGrant(r, id) {
  return r.known.includes(id) && !r.licensed.includes(id);
}

function post(game, r, city, { techId, want, price }) {
  tech(techId);
  if (!canGrant(r, techId)) fail('只能授权自研科技 / Only original research can be licensed');
  if (r.offers.some(o => o.techId === techId)) fail('已有该科技的授权报价 / Already listed');
  if (r.offers.length >= game.config.trade.maxOffers) fail('授权报价数量已达上限 / License listing limit reached');
  if (want != null) {
    tech(want);
    if (price != null || learningBlock(r, want)) fail('请选择可研究的交换目标 / Choose an eligible technology to receive');
  } else {
    const { minUnitPrice, maxUnitPrice } = game.config.trade;
    if (!Number.isSafeInteger(price) || price < minUnitPrice || price > maxUnitPrice) fail('授权价格须为服务器范围内的正整数 / Invalid license price');
  }
  r.offers.push({ id:randomUUID(), owner:city.owner, cityId:city.id, techId, want:want ?? null, price:price ?? null });
}

function grant(r, techId) {
  r.known.push(techId);
  r.licensed.push(techId);
  r.offers = r.offers.filter(o => o.want !== techId);
}

function accept(game, r, city, { offerId, sellerId }) {
  const other = project(game, sellerId);
  const offer = other?.offers?.find(o => o.id === offerId);
  if (!offer || offer.owner !== sellerId || !canGrant(other, offer.techId)) fail('授权报价已失效 / License listing expired');
  if (city.owner === sellerId) fail('不能接受自己的报价 / Cannot accept your own listing');
  const seller = game.city({ id:sellerId }, offer.cityId);
  game.ready(seller);
  if (playerPolicy(game.state, city, sellerId).embargo || playerPolicy(game.state, seller, city.owner).embargo)
    fail('禁运政策禁止技术交易 / Technology trade is embargoed');
  const { techId, want, price } = offer;
  if (learningBlock(r, techId)) fail('已获得、已立项或缺少前置科技 / Already known, started or missing prerequisite');
  if (want) {
    if (!canGrant(r, want) || learningBlock(other, want)) fail('不满足互换条件 / Ineligible for this exchange');
    grant(other, want);
  } else {
    game.pay(city, { money:price }, 'license');
    game.credit(seller, 'money', price, 'license');
  }
  grant(r, techId);
  other.offers = other.offers.filter(o => o.id !== offerId);
  const terms = want ? `交换「${TECHS[want].name[0]}」` : `支付 ${price}`;
  const text = `${city.name} 向 ${seller.name} ${terms}，取得「${TECHS[techId].name[0]}」授权`;
  for (const owner of [sellerId, city.owner]) game.log(text, owner);
}

export function researchAction(game, user, action, p) {
  if (!['startResearch','pauseResearch','offerLicense','cancelLicense','acceptLicense'].includes(action)) return false;
  const city = game.city(user, p.cityId);
  game.ready(city);
  const records = game.state.research ??= {};
  const r = records[user.id] ??= blank();
  if (action === 'startResearch') start(game, r, city, p);
  if (action === 'pauseResearch') {
    if (!r.active || r.active.techId !== p.techId || r.active.cityId !== city.id) fail('研究项目已变化 / Project changed');
    pause(r);
  }
  if (action === 'offerLicense') post(game, r, city, p);
  if (action === 'acceptLicense') accept(game, r, city, p);
  if (action === 'cancelLicense') {
    if (!r.offers.some(o => o.id === p.offerId && o.cityId === city.id)) fail('授权报价不可撤回 / Listing unavailable');
    r.offers = r.offers.filter(o => o.id !== p.offerId);
  }
  return true;
}
