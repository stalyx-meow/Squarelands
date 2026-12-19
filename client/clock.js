// Keep motion and countdowns on the same timeline between state polls.
export function displayedTime(state, receivedAt, wallTime = Date.now()) {
  if (!state) return wallTime;
  return state.serverTime + Math.max(0, wallTime - receivedAt) * (state.paused ? 0 : state.timeScale ?? 1);
}

export function installClock(panel, adminAct, getState, t) {
  const controls = document.createElement('section');
  controls.id = 'clock-controls';
  controls.innerHTML = `<div class="row-between"><strong id="clock-label"></strong>
    <div role="group" aria-labelledby="clock-label" class="clock-options">
      ${[0.5, 1, 2, 4].map(rate => `<button type="button" data-scale="${rate}">${rate}×</button>`).join('')}
    </div><button type="button" class="outline" id="admin-normal-speed" data-scale="1">${t('恢复常速', 'Normal speed')}</button></div>
    <p class="muted" id="clock-note"></p><p class="danger" id="clock-lag" role="status" hidden></p>`;
  panel.querySelector('#admin-pause').parentElement.after(controls);
  panel.querySelector('#admin-pause').onclick = () => adminAct({ op: 'pause', value: !getState().paused });
  controls.onclick = event => {
    const button = event.target.closest('button[data-scale]');
    if (button) adminAct({ op: 'timeScale', value: Number(button.dataset.scale) });
  };
  updateClock(getState(), t);
}

export function updateClock(state, t) {
  const badge = document.querySelector('#clock-rate');
  badge.textContent = state.paused ? 'Ⅱ' : `${state.timeScale ?? 1}×`;
  badge.title = state.paused ? t('世界已暂停', 'World paused') : t(`世界流速 ${badge.textContent}`, `World speed ${badge.textContent}`);
  badge.setAttribute('aria-label', badge.title);
  badge.classList.toggle('paused', state.paused);
  const controls = document.querySelector('#clock-controls');
  if (!controls) return;
  const scale = state.resumeTimeScale ?? 1;
  document.querySelector('#admin-pause').textContent = state.paused ? t('恢复世界', 'Resume world') : t('暂停世界', 'Pause world');
  controls.querySelector('#clock-label').textContent = state.paused ? t('恢复后流速', 'Speed on resume') : t('世界流速', 'World speed');
  controls.querySelector('#clock-note').textContent = state.paused
    ? t(`世界已暂停。恢复后按 ${scale}× 运行，期间仍可聊天。`, `World paused. Resume at ${scale}×. Chat remains available.`)
    : t('所有玩家共用此流速。倒计时显示游戏内剩余时间。', 'Speed applies to all players. Countdowns show remaining game time.');
  controls.querySelectorAll('.clock-options button').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.scale) === scale)));
  controls.querySelector('#admin-normal-speed').disabled = scale === 1;
  const lag = controls.querySelector('#clock-lag');
  lag.hidden = !state.clockLagSeconds;
  if (!lag.hidden) lag.textContent = t(`还有 ${state.clockLagSeconds} 秒游戏进度待结算。`, `Catching up on ${state.clockLagSeconds}s of simulation.`);
}
