import {allianceOf, treaty} from '../shared/politics.js';

// Only the two parties keep these figures. Quantities are never published to third parties.
function record(state,owner,other) {
  const book=state.league.relations??={};
  const contacts=book[owner]??={};
  return contacts[other]??={units:0,deliveries:0,completed:0,defaults:0,lastAt:0};
}
export function contact(game,from,to,units=0,status) {
  if(!from||!to||from===to)return;
  for(const [id,other] of [[from,to],[to,from]]) {
    const entry=record(game.state,id,other);
    entry.lastAt=game.now();
    if(units>0){entry.units+=units;entry.deliveries++;}
    if(status&&id===to)entry[status==='full'?'completed':'defaults']++;
  }
}
export function relation(state,owner,other,total) {
  const contacts=state.league.relations?.[owner]||{}, item=contacts[other];
  const a=allianceOf(state,owner),b=allianceOf(state,other);
  const cooperation=a&&a===b?20:treaty(state,a,b,'supply')||treaty(state,a,b,'trade')?10:0;
  const ban=treaty(state,a,b,'blockade')||a?.external[other]?.embargo||b?.external[owner]?.embargo;
  const trust=Math.min(100,Math.max(0,50+cooperation+(item?Math.min(20,item.deliveries*2)+Math.min(20,item.completed*4)-item.defaults*12:0)-(ban?50:0)));
  const volume=total??Object.values(contacts).reduce((n,row)=>n+row.units,0);
  return {trust,dependence:volume&&item?Math.round(100*item.units/volume):0,completed:item?.completed||0,defaults:item?.defaults||0,
    lastAt:item?.lastAt,deliveries:item?.deliveries||0};
}
export function contactsFor(state,owner) {
  const contacts=state.league.relations?.[owner]||{};
  const total=Object.values(contacts).reduce((n,row)=>n+row.units,0);
  return Object.entries(contacts).sort(([,a],[,b])=>b.lastAt-a.lastAt).slice(0,12).map(([other])=>({other,...relation(state,owner,other,total)}));
}
