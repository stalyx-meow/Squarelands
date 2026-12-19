import { applyPlan } from './planning.js';
import { dispatchCargo } from './cargo.js';
import { allianceOf } from '../shared/politics.js';
import { validFlag } from '../shared/flags.js';

export function expansionAction(game, user, action, p) {
  if (action === 'plan') return applyPlan(game, user, p);
  if (action === 'dispatchCargo') {
    const from = game.city(user, p.cityId), to = game.city(user, p.to);
    return dispatchCargo(game, from, to, p.cargo);
  }
  if (action !== 'flag' || !['player', 'alliance'].includes(p.scope)) throw new Error('旗帜类型无效');
  const { profiles } = game.state;
  let target;
  if (p.scope === 'alliance') {
    target = allianceOf(game.state, user.id);
    if (!target || target.id !== p.allianceId || ![target.founder, ...target.admins].includes(user.id)) {
      throw new Error('需要联盟创建者或管理员权限');
    }
  } else target = profiles[user.id] ??= {};
  if (p.flag === null) delete target.flag;
  else {
    if (!validFlag(p.flag)) throw new Error('请选择有效的旗帜图案和颜色');
    const { pattern, base, accent } = p.flag;
    target.flag = { pattern, base, accent };
  }
}
