export const allianceOf=(state,userId)=>state.alliances?.find(a=>a.members.includes(userId));
export function treaty(state,a,b,kind){
  return !!(a && b && a.id!==b.id && state.league?.treaties?.some(t=>t.kind===kind && t.status==='active' &&
    ((t.from===a.id&&t.to===b.id)||(t.from===b.id&&t.to===a.id))));
}
export function tradingBlocked(state,from,to){
  if(from===to)return false;
  const a=allianceOf(state,from),b=allianceOf(state,to);
  return !!(a?.external?.[to]?.embargo || b?.external?.[from]?.embargo || treaty(state,a,b,'blockade'));
}
export function playerPolicy(state,city,owner){
 const alliance=allianceOf(state,city.owner),target=allianceOf(state,owner);
 if(treaty(state,alliance,target,'blockade'))return {embargo:true,tariff:0};
 const policy=alliance?.external?.[owner] || city.policy.players?.[owner] ||
   (alliance&&target?.id===alliance.id?{embargo:false,tariff:alliance.internal.tariff}:city.policy);
 return !policy.embargo&&treaty(state,alliance,target,'trade')?{embargo:false,tariff:0}:policy;
}
export function alliancePrice(state,offer,buyerOwner){
 if(offer.owner===buyerOwner)return offer.priceCents;
 const a=allianceOf(state,offer.owner),b=allianceOf(state,buyerOwner);
 const discount=a&&a.id===b?.id?a.internal.discount:treaty(state,a,b,'trade')?5:0;
 return discount?Math.max(1,Math.round(offer.priceCents*(1-discount/100))):offer.priceCents;
}
