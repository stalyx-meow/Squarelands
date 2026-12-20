export const fail=message=>{throw new Error(message);};
export const integer=(n,low=1,high=1000000)=>Number.isSafeInteger(n)&&n>=low&&n<=high;
export const official=(a,id)=>a && (a.founder===id || a.admins.includes(id));
export function manager(own,id){if(!official(own,id))fail('仅联盟创建者或管理员可操作 / Alliance manager required');}
export function source(game,user,id) {
  const c=game.city(user,id);
  game.ready(c);
  if(c.salePrice)fail('挂牌城市不可参与 / City listed for sale');
  return c;
}
export const ledger=(game,id)=>game.state.league.ledger[id]||[];
export function entry(game,allianceId,reason,playerId,other={}) {
  const log=game.state.league.ledger[allianceId]??=[];
  log.unshift({at:game.now(),reason,playerId,...other});
}
export function leagueFunds(game,allianceId,delta,reason,playerId) {
  const a=game.state.alliances.find(l=>l.id===allianceId);
  if(!a) fail('联盟不存在 / Alliance unavailable');
  const cents=Math.round(delta*100), balance=Math.round((a.treasury??0)*100)+cents;
  if (!Number.isSafeInteger(cents)||!Number.isSafeInteger(balance)||Math.abs(cents-delta*100)>.00001) fail('金额无效 / Invalid amount');
  if(balance<0)fail('联盟金库余额不足 / Insufficient treasury funds');
  a.treasury=balance/100;
  if(cents)entry(game,allianceId,reason,playerId,{delta:cents/100,balance:a.treasury});
  return a.treasury;
}
export function treasuryAction(game,user,own,action,{cityId,amount,expectedBalance}) {
  if(!own)fail('请先加入联盟 / Join an alliance first');
  if(!Number.isFinite(amount)||amount<.01||amount>1000000||Math.abs(Math.round(amount*100)-amount*100)>.00001)fail('请输入有效金额 / Invalid amount');
  if(expectedBalance!==undefined && expectedBalance!==(own.treasury??0))fail('余额已变化，请刷新 / Balance changed');
  if(action==='leagueDeposit') {
    const c=source(game,user,cityId);
    game.pay(c,{money:amount},'league');
    return leagueFunds(game,own.id,amount,[`${c.name} 入库`,`Deposit from ${c.name}`],user.id);
  }
  manager(own,user.id);
  const c=game.state.cities.find(c=>c.id===cityId);
  if(!c || !own.members.includes(c.owner)||c.readyAt||c.salePrice)fail('请选择已建成的成员城市 / Select a completed member city');
  leagueFunds(game,own.id,-amount,[`补助 ${c.name}`,`Grant to ${c.name}`],user.id);
  game.credit(c,'money',amount,'league');
}
