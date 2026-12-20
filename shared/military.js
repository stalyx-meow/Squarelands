// The client can show the same bundle sizes and per-cycle limits as the server.
export const DEFAULT_POLICY = Object.freeze({
  budget: 60, minStrength: 50, minMorale: 30, minSupply: 25,
  autoReinforce: false, autoEquip: true, autoSupply: true
});
export const ESCORT_CARGO = Object.freeze({ goods: 6, food: 10 });
export const foodPerCycle = count => Math.ceil(count / 4);
export const foodCapacity = capacity => 6 * foodPerCycle(capacity);
export const equipmentCapacity = capacity => Math.ceil(capacity / 2);
export const upkeep = count => Math.ceil(count / 2);

export function replenishmentCost(unit) {
  return {
    money: 4 * (unit.capacity - unit.count) + (unit.morale < 100 ? 5 : 0),
    food: foodCapacity(unit.capacity) - unit.food,
    equipment: equipmentCapacity(unit.capacity) - unit.equipment
  };
}
