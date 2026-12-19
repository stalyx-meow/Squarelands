import { Game, createState } from '../server/game.js';
import { pathToFileURL } from 'node:url';

// This controlled experiment keeps purchases and the value of free inputs out of tax revenue.
export function simulate(scenario) {
  const user = {id:'observer',username:'Observer',role:'player'};
  const game = new Game(createState(23));
  game.tile(6,6).terrain='plain';
  const city = game.city(user,game.found(user,{x:6,y:6}));
  city.readyAt=null;
  const rows=[];
  for(let seconds=0;seconds<=3600;seconds+=2){
    if(seconds%600===0)rows.push({scenario,minutes:seconds/60,population:city.population,comfort:city.comfort,funds:city.stock.money,water:city.stock.water});
    if(seconds===3600)break;
    if(scenario==='stable'||scenario==='restored'&&seconds>=1800){
      if(!city.buildings.length)city.buildings.push({id:'wind',type:'wind',level:1,x:5,y:6});
      for(const key of Object.keys(game.config.needs))if(key!=='power')city.stock[key]=game.config.startStock[key];
    }
    game.tick(game.state.lastTick+2000);
  }
  return rows;
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)console.table(['idle','stable','restored'].flatMap(simulate));
