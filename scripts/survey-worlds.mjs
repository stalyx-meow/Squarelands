#!/usr/bin/env node
// Repeatable generator survey. Run `node scripts/survey-worlds.mjs [seed-count]`.
import { createHash } from 'node:crypto';
import { makeWorld } from '../server/world.js';

const count=process.argv[2]===undefined?500:Number(process.argv[2]);
if(process.argv.length>3 || !Number.isSafeInteger(count) || count<1){
  console.error('Usage: node scripts/survey-worlds.mjs [positive seed-count]');
  process.exit(2);
}

const buildable=new Set(['plain','hill','plateau']);
const fresh=new Set(['river','lake']);
const water=new Set(['ocean','river','lake']);
const directions=[[0,-1],[1,0],[0,1],[-1,0]];
const terrainCounts=new Map(),biomeCounts=new Map(),depositCounts=new Map();
const failures=new Map(),signatures=new Map(),digest=createHash('sha256');
const ratios={land:[],buildable:[]};
let ore=0,oreWithSameNeighbor=0,waterOre=0,interiorRivers=0;

function tally(map,key){map.set(key,(map.get(key)||0)+1);}
function fail(seed,reason,detail=''){
  let record=failures.get(reason);
  if(!record)failures.set(reason,record={count:0,examples:[]});
  record.count++;
  if(record.examples.length<5)record.examples.push(`${seed}${detail?' '+detail:''}`);
}
function digestWorld(world){
  const hash=createHash('sha256');
  hash.update(`${world.width}x${world.height}|`);
  for(const t of world.tiles)hash.update(`${t.terrain}/${t.biome??'-'}/${t.deposit??'-'}/${t.elevation}/${t.temperature}/${t.rainfall}/${t.fertility??'-'};`);
  return hash.digest('hex');
}
function percentile(values,p){
  const sorted=[...values].sort((a,b)=>a-b),at=(sorted.length-1)*p,low=Math.floor(at);
  return sorted[low]+(sorted[Math.ceil(at)]-sorted[low])*(at-low);
}
const formatRatios=values=>[0,.5,1].map(p=>(percentile(values,p)*100).toFixed(1)+'%').join(' / ');
const formatCounts=map=>[...map].sort(([a],[b])=>a.localeCompare(b)).map(([key,n])=>`${key} ${n}`).join(', ');

for(let seed=0;seed<count;seed++){
  let world;
  try{world=makeWorld(seed);}catch(error){fail(seed,'generation exception',error.message);continue;}
  const {width,height,tiles}=world;
  if(width!==40||height!==32){fail(seed,'unexpected dimensions',`${width}x${height}`);continue;}
  const at=(x,y)=>x>=0&&y>=0&&x<width&&y<height?tiles[y*width+x]:undefined;
  let land=0,usable=0,openingUsable=0,openingFresh=0,openingIron=0,openingCoal=0;
  for(const t of tiles){
    tally(terrainCounts,t.terrain);
    if(t.biome)tally(biomeCounts,t.biome);
    if(t.deposit)tally(depositCounts,t.deposit);
    if(!water.has(t.terrain))land++;
    if(buildable.has(t.terrain))usable++;
    if(t.x<16&&t.y<16){
      if(buildable.has(t.terrain))openingUsable++;
      if(fresh.has(t.terrain))openingFresh++;
      if(t.deposit==='iron')openingIron++;
      if(t.deposit==='coal')openingCoal++;
    }
    if(water.has(t.terrain)&&t.deposit){waterOre++;fail(seed,'water ore',`${t.x},${t.y}`);}
    if(t.deposit){
      ore++;
      if(directions.some(([dx,dy])=>at(t.x+dx,t.y+dy)?.deposit===t.deposit))oreWithSameNeighbor++;
    }
    if(t.terrain==='river'&&t.x>0&&t.y>0&&t.x<width-1&&t.y<height-1){
      interiorRivers++;
      if(!directions.some(([dx,dy])=>{
        const next=at(t.x+dx,t.y+dy);
        return next&&water.has(next.terrain)&&next.elevation<=t.elevation;
      }))fail(seed,'river without non-higher water neighbor',`${t.x},${t.y}`);
    }
  }
  ratios.land.push(land/tiles.length);ratios.buildable.push(usable/tiles.length);
  if(openingUsable<115)fail(seed,'opening buildable below 115',String(openingUsable));
  if(openingFresh<4)fail(seed,'opening fresh water below 4',String(openingFresh));
  if(!openingIron)fail(seed,'opening iron missing');
  if(!openingCoal)fail(seed,'opening coal missing');
  // Even on a 16x16 map, two cities must fit with a distinct riverside or
  // lakeside plot in each 3x3 territory. Do not count the occupied center.
  const starts=tiles.filter(({x,y,terrain})=>{
    if(x<1||x>14||y<1||y>14||!buildable.has(terrain))return false;
    let usable=0,hasShore=false;
    for(let j=y-1;j<=y+1;j++)for(let i=x-1;i<=x+1;i++){
      if((i===x&&j===y)||!buildable.has(at(i,j).terrain))continue;
      usable++;
      hasShore ||= directions.some(([dx,dy])=>i+dx<16&&j+dy<16&&fresh.has(at(i+dx,j+dy)?.terrain));
    }
    return usable>=5&&hasShore;
  });
  if(!starts.some(a=>starts.some(b=>Math.abs(a.x-b.x)>2||Math.abs(a.y-b.y)>2)))fail(seed,'no two independent starting sites with fresh water');
  const signature=createHash('sha256').update(tiles.map(t=>`${t.terrain}/${t.biome??'-'}/${t.deposit??'-'}`).join('|')).digest('hex');
  if(signatures.has(signature))fail(seed,'duplicate map signature',`matches ${signatures.get(signature)}`);
  else signatures.set(signature,seed);
  const worldHash=digestWorld(world);
  digest.update(`${seed}:${worldHash}\n`);
  if(seed===0||seed===Math.floor(count/2)||seed===count-1){
    if(digestWorld(makeWorld(seed))!==worldHash)fail(seed,'non-deterministic repeated generation');
  }
}

console.log(`World survey: seeds 0..${count-1}, generated ${ratios.land.length}/${count}`);
if(ratios.land.length){
  console.log(`Land min / median / max: ${formatRatios(ratios.land)}`);
  console.log(`Buildable min / median / max: ${formatRatios(ratios.buildable)}`);
}
console.log(`Terrain counts: ${formatCounts(terrainCounts)}`);
console.log(`Biome counts: ${formatCounts(biomeCounts)}`);
console.log(`Resource counts: ${formatCounts(depositCounts)}`);
console.log(`Ore clustering: ${oreWithSameNeighbor}/${ore} ore tiles have a cardinal same-resource neighbor (${ore?(100*oreWithSameNeighbor/ore).toFixed(1):'0.0'}%)`);
console.log(`Water ore: ${waterOre}; interior rivers checked: ${interiorRivers}`);
console.log(`Distinct 40x32 terrain/biome/resource signatures: ${signatures.size}/${ratios.land.length}`);
console.log(`Deterministic SHA-256 digest (ordered per-seed world hashes): ${digest.digest('hex')}`);
for(const [reason,{count:failed,examples}] of failures)console.error(`FAIL ${reason}: ${failed}; examples: ${examples.join(', ')}`);
console.log(`Result: ${failures.size?'FAIL':'PASS'} (${[...failures.values()].reduce((n,v)=>n+v.count,0)} findings)`);
if(failures.size)process.exitCode=1;
