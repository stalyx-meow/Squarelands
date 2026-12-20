import { contactsFor } from './relations.js';
import { allianceOf } from '../shared/politics.js';
import { ledger, treasuryAction } from './league-treasury.js';
import { projectsAction, advanceProjects } from './league-projects.js';
import { foreignAction, advanceDiplomacy } from './league-diplomacy.js';
export { leagueFunds } from './league-treasury.js';

export function initLeague(game) {
  game.state.league ??= {projects:[],treaties:[],tenders:[],ledger:{}};
  for (const a of game.state.alliances) a.treasury ??= 0;
}

export function leagueAction(game,user,action,p={}) {
  if (game.state.paused) throw new Error('世界已暂停 / World paused');
  const own=allianceOf(game.state,user.id);
  if (action==='leagueDeposit' || action==='leagueGrant') return treasuryAction(game,user,own,action,p);
  if (['leagueProject','leagueVote','leagueContribute','leagueCancel','leagueLaunch','leagueStudy'].includes(action)) return projectsAction(game,user,own,action,p);
  return foreignAction(game,user,own,action,p);
}

export function leagueCityLocked(game,city) {
  const {projects,tenders}=game.state.league;
  return projects.some(p=>!['complete','canceled'].includes(p.status) && (p.cityId===city.id || p.to===city.id || p.contributors.some(c=>c.cityId===city.id))) ||
    tenders.some(t=>t.status==='open' && t.cityId===city.id);
}

export function leagueEffects(game,city) {
  const result={workers:0,power:0,water:0,science:1,tourism:0};
  const projects=game.state.league?.projects;
  if (!projects?.length) return result;
  const a=allianceOf(game.state,city.owner);
  for (const p of projects) {
    if (p.status==='funding' || p.status==='building') {
      for(const c of p.contributors)if(c.cityId===city.id)result.workers+=c.workers;
      continue;
    }
    if (!a || p.status!=='complete' || p.allianceId!==a.id) continue;
    if (p.type==='dam' && Math.hypot(p.x-city.x,p.y-city.y)<=16) { result.water=18; result.power=12; }
    if (p.type==='university') {
      result.science=1.25;
      result.programs=p.programs;
    }
    if (p.type==='expo') result.tourism=6;
  }
  return result;
}

export function tickLeague(game,now,elapsed) {
  if(game.state.paused)return;
  advanceProjects(game,now,elapsed);
  advanceDiplomacy(game,now);
}

export function leagueView(game,user) {
  const {projects,treaties,tenders}=game.state.league;
  const own=allianceOf(game.state,user.id);
  return {
    contacts:contactsFor(game.state,user.id),
    projects:projects.filter(p=>p.status==='complete'||p.allianceId===own?.id).map(p=>{
      if(p.allianceId===own?.id)return p;
      const {votes,voters,programs,...publicProject}=p;
      return publicProject;
    }),
    ledger:own?ledger(game,own.id):[],
    treaties:treaties.filter(t=>t.status==='active'||t.from===own?.id||t.to===own?.id),
    tenders:tenders.filter(t=>!t.targetId||[t.allianceId,t.targetId].includes(own?.id)||t.bids.some(b=>b.owner===user.id))
      .map(t=>({...t,bids:t.bids.filter(b=>t.allianceId===own?.id||b.owner===user.id)}))
  };
}
export { leagueBondPayment } from './league-projects.js';
