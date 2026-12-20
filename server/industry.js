import { SPECIALIZATIONS, TRANSITION, adjacency, adjacentSites } from '../shared/industry.js';

const round = n => Math.round(n*100)/100;

export function specialize(game,user,{cityId,direction,expectedDirection}) {
  const city=game.city(user,cityId);
  game.ready(city);
  if(city.level<3)throw new Error('城市达到 3 级后可专业化 / Requires city level 3');
  if(typeof direction!=='string'||!Object.hasOwn(SPECIALIZATIONS,direction))throw new Error('未知发展方向 / Invalid specialization');
  if(city.transition)throw new Error('城市正在转型 / Transition already in progress');
  if(expectedDirection!==undefined && expectedDirection!==(city.specialization??null))throw new Error('发展方向已变化，请重新确认 / Review the current specialization');
  if(city.specialization===direction)throw new Error('已选择该方向 / Already selected');
  const name=SPECIALIZATIONS[direction].name[0];
  if(!city.specialization){
    city.specialization=direction;
    game.log(`${city.name} 定位为${name}`,city.owner);
  }else{
    game.pay(city,{money:TRANSITION.money},'specialize');
    city.transition={direction,readyAt:game.now()+TRANSITION.seconds*1000};
    game.log(`${city.name} 开始转型为${name}`,city.owner);
  }
}

export function settleTransition(game,city,now) {
  if(city.transition && city.transition.readyAt<=now){
    city.specialization=city.transition.direction;
    delete city.transition;
    delete city.scienceCycles;
    game.log(`${city.name} 已转型为${SPECIALIZATIONS[city.specialization].name[0]}`,city.owner);
  }
}

// Prepay whole chips rather than rounding a fractional draw on every tick.
export function scienceFunding(game,city,dt,school) {
  if(city.specialization!=='science'||!school||!dt)return false;
  let cycles=city.scienceCycles||0;
  if(cycles<1e-8){
    if(city.stock.money<10||city.stock.chips<1)return false;
    game.pay(city,{money:10,chips:1},'science');
    cycles=10;
  }
  city.scienceCycles=Math.max(0,cycles-dt);
  return true;
}

// Only operating emitters affect residents. Average across housing levels to
// prevent an unlimited comfort bonus from a single park surrounded by homes.
export function livingConditions(city,index,operations) {
  let pollution=0,exposure=0,amenity=0,levels=0,service=false;
  for(const b of index.values()){
    pollution+=b.emission||0;
    if(['park','hospital'].includes(b.type)&&operations.get(b)>0)service=true;
    if(b.type!=='housing')continue;
    levels+=b.level;
    amenity+=adjacency(city,b,index,operations).comfort*b.level;
    for(const n of adjacentSites(index,b))exposure+=(n.emission||0)*b.level;
  }
  const nearby=exposure/Math.max(1,levels);
  const penalty=Math.min(12,pollution*.15+nearby*.5)*(city.specialization==='residential'?2:1);
  city.environment={pollution:round(pollution),penalty:round(penalty),amenity:round(amenity/Math.max(1,levels)),service};
  return city.environment.amenity-city.environment.penalty;
}

export function touristCity(city) {
  return city.specialization==='residential' && city.comfort>=70 && city.environment?.service;
}

export function transportUpkeep(city) {
  if(city.specialization!=='transport')return 0;
  return 1+city.buildings.reduce((sum,b)=>sum+(['airport','station'].includes(b.type)&&(!b.readyAt||b.upgrading)?b.level*.75:0),0);
}
