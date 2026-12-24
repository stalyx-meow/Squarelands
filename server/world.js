import { randomBytes } from 'node:crypto';
import { RULES } from '../shared/config.js';
import { classicTile } from './world-classic.js';
import { CHUNK_SIZE, generateChunk } from './landscape.js';
export { random } from './world-classic.js';

export const GENERATOR_VERSION=2;
export function generatorOf(world) {
  const version=world.generatorVersion===undefined?1:world.generatorVersion;
  if(version!==1 && version!==GENERATOR_VERSION)throw new Error('地图生成版本不兼容 / Unsupported map generator');
  return version;
}
export function checkSeed(seed){
  if(!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff)throw new Error('地图种子须为 0 至 4294967295 的整数 / Invalid map seed');
  return seed;
}

// Keep the cache bounded and outside the simulation and SQL snapshots. Only
// immutable templates are shared: edits and survey finds belong to one world.
const chunks=new Map(), roots=new Map();
function remember(cache,key,value,limit){
  if(cache.size>=limit)cache.delete(cache.keys().next().value);
  cache.set(key,value);return value;
}
function chunk(seed,left,top,offset){
  const key=`${seed}:${left}:${top}:${offset}`;
  if(chunks.has(key))return chunks.get(key);
  const tiles=generateChunk(seed,left+offset,top);
  if(offset)for(const tile of tiles)tile.x-=offset;
  return remember(chunks,key,tiles,64);
}

// Search within the supplied seed's landscape. Even the smallest 16×16
// opening must support two non-overlapping 3×3 cities. Each needs room for
// a waterworks (beside fresh water, outside the centre) and other industry.
const buildable=t=>['plain','hill','plateau'].includes(t.terrain);
const fresh=t=>t.terrain==='lake'||t.terrain==='river';
function opening(tiles){
  let usable=0,water=0,iron=0,coal=0;
  for(let y=0;y<16;y++)for(let x=0;x<16;x++){
    const t=tiles[y*CHUNK_SIZE+x];
    if(buildable(t))usable++;
    if(fresh(t))water++;
    if(t.deposit==='iron')iron++;
    if(t.deposit==='coal')coal++;
  }
  if(usable<115 || water<4 || !iron || !coal)return false;
  const starts=[];
  for(let y=2;y<14;y++)for(let x=2;x<14;x++){
    if(!buildable(tiles[y*CHUNK_SIZE+x]))continue;
    let plots=0,shore=false;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const i=(y+dy)*CHUNK_SIZE+x+dx;
      if(!(dx||dy)||!buildable(tiles[i]))continue;
      plots++;
      if(fresh(tiles[i-1])||fresh(tiles[i+1])||fresh(tiles[i-CHUNK_SIZE])||fresh(tiles[i+CHUNK_SIZE]))shore=true;
    }
    if(plots<5||!shore)continue;
    if(starts.some(t=>Math.max(Math.abs(t.x-x),Math.abs(t.y-y))>=3))return true;
    starts.push({x,y});
  }
  return false;
}
function origin(seed){
  if(roots.has(seed))return roots.get(seed);
  // Fixed stride and screening criteria are part of generator v2. They are
  // independent of map dimensions, current claims and expansion direction.
  for(let n=0;n<128;n++){
    const offset=n*96;
    if(opening(chunk(seed,0,0,offset)))return remember(roots,seed,offset,256);
  }
  throw new Error('地图缺少合适的开局地点，请更换种子 / Try a different seed');
}
export function makeTile(seed,x,y,generatorVersion=GENERATOR_VERSION){
  if(generatorOf({generatorVersion})===1)return classicTile(seed,x,y);
  const left=Math.floor(x/CHUNK_SIZE)*CHUNK_SIZE,top=Math.floor(y/CHUNK_SIZE)*CHUNK_SIZE;
  return {...chunk(seed,left,top,origin(checkSeed(seed)))[(y-top)*CHUNK_SIZE+x-left]};
}
function fill(seed,version,left,top,width,height,old){
  const tiles=new Array(width*height),offset=version===2?origin(checkSeed(seed)):null;
  const right=left+width,bottom=top+height;
  const oldX=old?.minX??0,oldY=old?.minY??0;
  for(let y=top;y<bottom;y++){
    const row=(y-top)*width,hasOldRow=old && y>=oldY && y<oldY+old.height;
    for(let x=left;x<right;){
      if(hasOldRow && x===oldX){
        const start=(y-oldY)*old.width;
        for(let n=0;n<old.width;n++)tiles[row+x-left+n]=old.tiles[start+n];
        x+=old.width;
      }else if(version===1){
        tiles[row+x-left]=classicTile(seed,x,y);x++;
      }else{
        const cx=Math.floor(x/CHUNK_SIZE)*CHUNK_SIZE,cy=Math.floor(y/CHUNK_SIZE)*CHUNK_SIZE;
        const block=chunk(seed,cx,cy,offset);
        const stop=Math.min(right,cx+CHUNK_SIZE,hasOldRow && x<oldX?oldX:Infinity);
        for(;x<stop;x++)tiles[row+x-left]={...block[(y-cy)*CHUNK_SIZE+x-cx]};
      }
    }
  }
  return tiles;
}
export function makeWorld(seed=randomBytes(4).readUInt32LE(),dimensions=RULES,generatorVersion=GENERATOR_VERSION) {
  const {width,height}=dimensions;
  const tiles=fill(seed,generatorOf({generatorVersion}),0,0,width,height);
  return {seed,generatorVersion,width,height,minX:0,minY:0,revision:1,tiles};
}
export function expandWorld(world,points,settings={margin:4,expansion:16,maxTiles:262144}) {
  let left=world.minX??0,top=world.minY??0,right=left+world.width,bottom=top+world.height;
  for(const {x,y} of points){
    if(x-left<settings.margin)left=Math.min(left,x-settings.expansion);
    if(right-1-x<settings.margin)right=Math.max(right,x+settings.expansion+1);
    if(y-top<settings.margin)top=Math.min(top,y-settings.expansion);
    if(bottom-1-y<settings.margin)bottom=Math.max(bottom,y+settings.expansion+1);
  }
  if(left===(world.minX??0)&&top===(world.minY??0)&&right-left===world.width&&bottom-top===world.height)return false;
  if((right-left)*(bottom-top)>settings.maxTiles)throw new Error('地图已达到管理员设置的面积上限');
  const width=right-left,height=bottom-top;
  const tiles=fill(world.seed,generatorOf(world),left,top,width,height,world);
  Object.assign(world,{minX:left,minY:top,width,height,tiles,revision:(world.revision||1)+1});return true;
}
