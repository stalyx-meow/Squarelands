// lastTick is always a wall-clock sample. offsetMs maps that sample to the
// last settled simulation instant. Persist both, including any unspent steps.
export const TIME_SCALES = [0.5, 1, 2, 4];
const MAX_STEPS = 120;

export function initClock(state) {
  state.lastTick ??= Date.now();
  state.paused ??= false;
  state.clock ??= { scale: 1, offsetMs: 0, pendingMs: 0 };
  const { scale, offsetMs, pendingMs } = state.clock;
  if (!TIME_SCALES.includes(scale) || !Number.isFinite(offsetMs) || !Number.isFinite(state.lastTick) ||
      !Number.isFinite(pendingMs) || pendingMs < 0 || typeof state.paused !== 'boolean') {
    throw new Error('存档损坏：世界时钟无效');
  }
}

export function restartClock(state, wallTime = Date.now()) {
  // A stopped server earns no simulation time, even if the host clock changed.
  state.clock.offsetMs += state.lastTick - wallTime;
  state.lastTick = wallTime;
}

function stepMs(game) {
  const { tickSeconds, cycleSeconds, shopSeconds } = game.config.rules;
  return Math.min(tickSeconds, cycleSeconds, shopSeconds, 10) * 1000;
}

function pending(state, wallTime) {
  return state.clock.pendingMs + Math.max(0, wallTime - state.lastTick) * state.clock.scale;
}

export function clockDue(game, wallTime = Date.now()) {
  return !game.state.paused && pending(game.state, wallTime) >= stepMs(game);
}

export function simulationTime(game, wallTime = Date.now()) {
  const state = game.state;
  const settled = state.lastTick + state.clock.offsetMs;
  if (state.paused || game.stepping) return settled;
  return settled + Math.min(pending(state, wallTime), stepMs(game));
}

export function clockView(game, user, wallTime = Date.now()) {
  const { paused, clock } = game.state;
  return {
    serverTime: simulationTime(game, wallTime), wallTime, paused,
    timeScale: paused ? 0 : clock.scale, resumeTimeScale: clock.scale,
    ...(user.role === 'root' && { clockLagSeconds: clock.pendingMs >= stepMs(game) ? Math.ceil(clock.pendingMs / 1000) : 0 })
  };
}

// Normal polling accumulates the fractional step. A speed change, pause or
// explicit tick settles that fraction at the old rate before switching over.
export function advanceClock(game, wallTime, flush) {
  const state = game.state;
  const sample = Math.max(wallTime, state.lastTick);
  if (!state.paused) state.clock.pendingMs = pending(state, sample);
  restartClock(state, sample);
  if (state.paused) return;
  const step = stepMs(game);
  game.stepping = true;
  try {
    for (let i = 0; i < MAX_STEPS; i++) {
      // A failed queued action can restore the entire state during a step.
      const clock = game.state.clock;
      if (clock.pendingMs < step && (!flush || (i && !clock.pendingMs))) break;
      const elapsed = Math.min(clock.pendingMs, step);
      clock.pendingMs -= elapsed;
      clock.offsetMs += elapsed;
      game.settlementWallTime = sample - clock.pendingMs / clock.scale;
      game.simulate(simulationTime(game), elapsed / 1000);
    }
  } finally {
    delete game.settlementWallTime;
    game.stepping = false;
  }
}

function describe(state) {
  return state.paused ? `暂停（恢复后 ${state.clock.scale}×）` : `${state.clock.scale}×`;
}

export function controlClock(game, user, { op, value }, wallTime = Date.now()) {
  if (user.role !== 'root') throw new Error('需要 root 权限');
  if (op === 'pause') {
    if (typeof value !== 'boolean') throw new Error('暂停状态无效');
    if (game.state.paused === value) return;
  } else if (op === 'timeScale') {
    if (!TIME_SCALES.includes(value)) throw new Error('世界流速仅支持 0.5×、1×、2×、4×');
    if (game.state.clock.scale === value) return;
  } else throw new Error('未知时间操作');
  const before = describe(game.state);
  if (game.state.paused || pending(game.state, wallTime) > 0) game.tick(wallTime);
  if (game.state.clock.pendingMs) throw new Error('世界正在追赶积压进度，请稍后调整流速');
  if (op === 'pause') game.state.paused = value;
  else game.state.clock.scale = value;
  game.log(`${user.username} 调整世界时间：${before} → ${describe(game.state)}`);
}
