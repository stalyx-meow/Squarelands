import { applyPlan } from './planning.js';
import { previewDispatch, commitDispatch } from './cargo.js';
import { allianceOf } from '../shared/politics.js';
import { validFlag } from '../shared/flags.js';

export function expansionAction(game, user, action, p) {
  if (action === 'plan') return applyPlan(game, user, p);
  if (action === 'dispatchCargo') {
    const from = game.city(user, p.cityId), to = game.city(user, p.to);
    const dispatch = previewDispatch(game, from, to, p.cargo), {quote} = dispatch;
    if ((p.expectedFee !== undefined && p.expectedFee !== quote.fee) ||
        (p.expectedMode !== undefined && p.expectedMode !== quote.mode) ||
        (p.expectedService !== undefined && p.expectedService !== (quote.serviceFee || 0))) {
      throw new Error('运输报价已变化，请重新确认 / Freight quote changed. Review before dispatch.');
    }
    return commitDispatch(game, from, to, p.cargo, game.now(), 'transfer', dispatch);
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
