import { pathToFileURL } from 'node:url';
import { Game, createState } from '../server/game.js';
import { SPECIALIZATIONS } from '../shared/industry.js';

// Compare the same fully supplied layout, with no automated sales or imports.
// Inventory value uses reference prices. It is not income in the city ledger.
export function simulateIndustry(direction, cycles=5) {
  const user={id:'sample',username:'云港'};
  const game=new Game(createState(230));
  for(const tile of game.state.world.tiles)tile.terrain='plain';
  const cityId=game.found(user,{x:8,y:8});
  const city=game.city(user,cityId);
  Object.assign(city,{level:3,population:140,readyAt:null,autoSupply:false});
  game.claim(city);
  game.tile(6,6).deposit='iron';
  city.buildings=[['wind',7,6,2],['farm',9,6],['iron',6,6],['blastFurnace',6,7],['station',7,7],
    ['park',9,8],['housing',9,9],['school',8,9],['laboratory',8,10]].map(([type,x,y,level=1])=>({type,x,y,level,id:type}));
  Object.assign(city.stock,{food:130,ironOre:80,chips:2});
  if(direction)game.action(user,'specialize',{cityId,direction});
  const start={...city.stock};
  for(let i=0;i<cycles;i++)game.tick(game.state.lastTick+game.config.rules.cycleSeconds*1000);
  const delta=k=>+(city.stock[k]-start[k]).toFixed(2);
  const goods=Object.entries(game.config.prices).reduce((sum,[k,price])=>sum+delta(k)*price,0);
  return {direction:SPECIALIZATIONS[direction]?.name[0]||'综合城市',cash:delta('money'),
    netValue:+(delta('money')+goods).toFixed(2),food:delta('food'),water:delta('water'),
    ironOre:delta('ironOre'),iron:delta('iron'),chips:delta('chips'),comfort:city.comfort,emissions:city.environment.pollution};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  console.table([null,...Object.keys(SPECIALIZATIONS)].map(direction=>simulateIndustry(direction)));
}
