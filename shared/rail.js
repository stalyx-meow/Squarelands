// Each rail tile holds one slot per train until delivery. A train is only as
// long as the lowest track grade permits. Speed and savings vary by segment.
export const TRACK = {
  1: { name:['单轨','Single track'], time:1, load:1, fare:1 },
  2: { name:['双轨','Double track'], time:1, load:1.5, fare:1, cost:{money:18,steel:1} },
  3: { name:['电气化','Electrified'], time:.75, load:1.5, fare:.8, cost:{money:25,copper:2,machinery:1}, tech:'railway' },
  4: { name:['高速铁路','High-speed'], time:.45, load:2, fare:.8, cost:{money:45,steel:2,chips:1}, tech:'highSpeedRail' }
};
export const MAX_RAIL_FEE = 50;
export const MAX_RAIL_ITEMS = 8;
export const MIN_INTERVAL = 10;
export const MAX_INTERVAL = 3600;
export const trackCost = (level, count) => Object.fromEntries(
  Object.entries(TRACK[level].cost).map(([k, n]) => [k, n * count])
);
