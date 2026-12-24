// Economic modifiers are shared by the simulation, construction previews and AI.
import { BUILDINGS } from './config.js';

export const TRANSITION = { money: 300, seconds: 90 };
export const SPECIALIZATIONS = {
  agriculture: {
    name: ['农业城市','Agricultural'], icon:'farm',
    gain: ['农田、养殖场、主食和肉制品加工厂产量 +20%', 'Farm, ranch, staple and meat processing output +20%'],
    cost: ['对应设施耗水 +25%', 'These facilities use 25% more water']
  },
  mining: {
    name: ['矿业城市','Mining'], icon:'iron',
    gain: ['矿井和油井产量 +25%', 'Mine and oil well output +25%'],
    cost: ['采矿排放 +50%，影响居民舒适度', 'Extraction emissions +50%, reducing comfort']
  },
  industry: {
    name: ['工业城市','Industrial'], icon:'steelworks',
    gain: ['精炼、加工和制造产量 +25%', 'Refining and manufacturing output +25%'],
    cost: ['工业原料 +10%，用电 +20%', 'Industrial inputs +10%, power use +20%']
  },
  transport: {
    name: ['交通城市','Transport'], icon:'station',
    gain: ['发货运费 −20%，运输时间 −15%，关税不变', 'Outbound freight −20%, time −15%. Tariffs unchanged'],
    cost: ['每周期额外维护费 1，车站和机场每级再加 0.75', 'Extra upkeep of 1 per cycle, plus 0.75 per station or airport level']
  },
  commerce: {
    name: ['商业城市','Commercial'], icon:'mall',
    gain: ['本城可多挂 5 单，外购到货赚取贸易服务收入', '5 extra listings here and service income on imports'],
    cost: ['仅玩家贸易到货计收，按实收比例计入基础运费的 20%', 'Only deliveries from other players earn 20% of base freight, prorated for losses']
  },
  science: {
    name: ['科技城市','Scientific'], icon:'laboratory',
    gain: ['科研速度 +30%，学校教育 +20%', 'Research speed +30%, school education +20%'],
    cost: ['学校运行时每 10 周期预付资金 10、芯片 1，缺料暂停加成', 'Prepay 10 funds and 1 chip per 10 cycles with a working school. No bonus without supplies']
  },
  residential: {
    name: ['宜居城市','Residential'], icon:'housing',
    gain: ['人口增长 +25%，旅游每周期每百人收入 4', 'Population growth +25%, tourism pays 4 per 100 residents per cycle'],
    cost: ['污染扣分翻倍，舒适度达 70 且公园或医院运行才享受收益', 'Double pollution penalty. Benefits require 70 comfort and an operating park or hospital']
  }
};
export const EMISSIONS = {
  thermal:5, generator:3, refinery:4, blastFurnace:4, copperSmelter:3, goldRefinery:3,
  silverRefinery:3, rareRefinery:3, textile:1, stapleMill:.5, meatPlant:.5, foodworks:1, quarry:1, coal:2, iron:1,
  copper:1, gold:1, silver:1, rare:1, oil:2, steelworks:5, machineFactory:2, chipFab:2
};
const refining = ['blastFurnace','copperSmelter','goldRefinery','silverRefinery','rareRefinery','refinery','steelworks'];
const farm = ['farm','vegetableFarm','ranch'];
const foodSuppliers = {stapleMill:['farm'],meatPlant:['ranch'],foodworks:farm};
const industrial = type => BUILDINGS[type]?.category==='工业';
const amenities = {park:3,school:2,hospital:3};
export function siteIndex(city) {
  return new Map(city.buildings.filter(b=>!b.readyAt).map(b=>[`${b.x},${b.y}`,b]));
}
export function adjacentSites(index,{x,y}) {
  return [index.get(`${x-1},${y}`),index.get(`${x+1},${y}`),index.get(`${x},${y-1}`),index.get(`${x},${y+1}`)].filter(Boolean);
}

// A source type counts once. Clusters cap at two neighbours per facility.
export function adjacency(city, building, index=siteIndex(city), operations) {
  const {type}=building, near=adjacentSites(index,building), sources=[];
  let gain=0, comfort=0, pollution=0;
  function bonus(source,amount,extra=0) {
    gain+=amount;
    pollution+=extra;
    sources.push({type:source.type,percent:amount,pollution:extra});
  }
  if(industrial(type)){
    const supplier=near.find(n=>type==='blastFurnace' && n.type==='iron' || foodSuppliers[type]?.includes(n.type));
    if(supplier)bonus(supplier,15);
    const station=near.find(n=>n.type==='station');
    if(station)bonus(station,8);
    for(const other of near.filter(n=>industrial(n.type)).slice(0,2))bonus(other,5,1);
  }
  if(type==='housing') {
    for(const [kind,points] of Object.entries(amenities)){
      const level=Math.max(0,...near.filter(n=>n.type===kind).map(n=>operations ? operations.get(n)||0 : 1));
      if(level>0){comfort+=points*level;sources.push({type:kind,comfort:points*level});}
    }
  }
  return {output:1+gain/100,comfort,pollution,sources};
}

// Apply throughput boosts to output only. Input intensity is a distinct cost.
export function productionProfile(city,b,def,known=[],index=siteIndex(city),science=false){
  const {type}=b, spec=city.specialization, has=id=>known.includes(id);
  const links=adjacency(city,b,index);
  let output=links.output, input=1, water=1, power=1, education=1, housing=1, comfort=0;
  let emission=(EMISSIONS[type]||0)+links.pollution;
  if(spec==='agriculture' && (farm.includes(type)||foodSuppliers[type])) {output*=1.2;water*=1.25;}
  if(spec==='mining' && def.mine) {output*=1.25;emission*=1.5;}
  if(spec==='industry' && industrial(type)) {output*=1.25;input*=1.1;power*=1.2;}
  if(type==='school' && spec==='science' && science)education*=1.2;
  if(farm.includes(type)){
    if(has('irrigation'))water*=.85;
    if(type==='vegetableFarm' && has('greenhouse'))output*=1.15;
    if(has('agronomy'))output*=1.1;
  }
  if(refining.includes(type) && has('smelting'))output*=1.1;
  if(def.mine && has('mechanics'))output*=1.1;
  if(industrial(type) && has('automation'))output*=1.1;
  if(type==='thermal' && has('thermal'))output*=1.12;
  if(has('grid'))power*=.92;
  if((type==='wind'||type==='solar') && has('nuclear'))output*=1.15;
  if(type==='school' && has('education'))education*=1.2;
  if(type==='hospital' && has('medicine'))comfort+=3;
  if(type==='housing' && has('governance'))housing*=1.15;
  const needs={};
  for(const [key,amount] of Object.entries(def.input)) {
    if(key!=='power')needs[key]=amount*input*(key==='water'?water:1);
  }
  const scaled={
    ...def,input:needs,power:((def.power||0)+(def.input.power||0))*power,
    output:Object.fromEntries(Object.entries(def.output).map(([key,amount])=>[key,amount*output])),
    education:(def.education||0)*education,housing:Math.round((def.housing||0)*housing),comfort:(def.comfort||0)+comfort
  };
  return {def:scaled,links,emission};
}

export function routeFactors(city,mode,known) {
  const transport=city.specialization==='transport';
  const fee=(transport ? 0.8 : 1)*(mode==='rail' && known.includes('railway') ? 0.85 : 1);
  const timeFactor=mode==='rail' && known.includes('highSpeedRail') ? 0.75
    : mode==='air' && known.includes('aviation') ? 0.85 : 1;
  const time=(transport ? 0.85 : 1)*timeFactor;
  return {fee,time};
}
