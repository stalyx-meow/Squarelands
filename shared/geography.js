export const BIOMES=['forest','grassland','desert','snow','wetland'];

const WATER=new Set(['ocean','river','lake']);

export function biomeMultiplier(tile,type){
  if(!tile || WATER.has(tile.terrain))return 1;
  if(tile.biome==='forest' && type==='lumber')return 1.2;
  if(tile.biome==='grassland' && ['farm','vegetableFarm'].includes(type))return 1.1;
  if(tile.biome==='desert' && type==='solar')return 1.2;
  if(tile.biome==='snow' && type==='wind')return 1.15;
  if(tile.biome==='wetland' && ['farm','vegetableFarm'].includes(type))return 1.15;
  return 1;
}

export function tileAt(world,x,y){
  const i=x-(world.minX??0), j=y-(world.minY??0);
  return i>=0 && j>=0 && i<world.width && j<world.height ? world.tiles[j*world.width+i] : null;
}
export function nearWater(world,x,y){
  return [[x+1,y],[x-1,y],[x,y+1],[x,y-1]].some(([i,j])=>['river','lake'].includes(tileAt(world,i,j)?.terrain));
}
export function terrainFactor({world,settings:s},x,y,type,def){
  const tile=tileAt(world,x,y);
  if(!tile)return 1;
  const farm=type==='farm'||type==='vegetableFarm',bonus=s.terrains[tile.terrain].bonus;
  return (bonus[farm?'farm':type] || (def.mine && bonus.mine) || 1)*biomeMultiplier(tile,type)*(farm && nearWater(world,x,y)?1+s.economy.waterFarmBonus:1);
}
