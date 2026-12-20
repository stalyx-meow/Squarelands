// Preparation, window and cooldown use wall seconds. Capture and income use
// simulation seconds. A match always keeps the rules posted when proposed.
export const WAR_RULES = Object.freeze({ preparation:120, window:600, capture:120, cooldown:900 });
export const WAR_LIMITS = {preparation:[5,86400],window:[20,86400],capture:[5,3600],cooldown:[10,604800]};
export const WAR_RATIONS = Object.freeze({food:20});
export const WAR_PRICE = 100;
export const WAR_REWARD = Object.freeze({payments:6,amount:50,interval:100});
export const warOfficer = (alliance,id) => !!alliance && (alliance.founder===id || alliance.admins.includes(id));
export const warActive = match => match.status==='preparing'||match.status==='active';
export const warTargetBusy = (state,id) => !!state.war?.matches.some(m=>m.target.id===id && (warActive(m)||m.payments));
export const warLease = (state,id) => state.war?.matches.find(m=>warActive(m) &&
  m.sides.some(s=>s.pledges?.some(p=>p.corpsId===id)));
export const unpledge = (match,id) => {
  for (const s of match.sides) s.pledges=s.pledges.filter(p=>p.corpsId!==id);
};
