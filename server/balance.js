import { touristCity, transportUpkeep } from './industry.js';
import { civicBudget } from './living.js';

// Forecast per cycle, then book only what the treasury actually paid this step.
export function settleBudget(game, city, dt) {
  if (!dt) return;
  const economy = game.config.economy;
  const employed = Math.min(game.operatingWorkers(city), game.operatingDemand(city)) + game.constructionBusy(city) + (city.transportWorkers || 0);
  const employment = Math.min(1, employed / Math.max(1, game.workers(city)));
  const supply = city.basicSupply ?? 1;
  const civic = civicBudget(game,city);
  const tax = city.population * (economy.taxRate + Math.min(city.education, 5) * economy.educationTax)
    * (.35 + .65 * employment) * Math.min(1, city.comfort / 70) * supply * civic.tax;
  const maintenance = city.buildings.filter(b=>game.activeBuilding(b)).reduce((sum,b) => sum + (!b.readyAt || b.upgrading ? b.level : 0), 0) * economy.upkeepPerLevel + transportUpkeep(city);
  const services = city.population * economy.servicesPerResident;
  const tourism=touristCity(city)?city.population*.04:0;
  city.budget = { employment, supply, tax, maintenance, services, tourism };
  if(tourism)game.credit(city,'money',tourism*dt,'tourism');
  if(civic.commerce)game.credit(city,'money',civic.commerce*dt,'commerceTax');
  game.credit(city, 'money', tax * dt, 'tax');
  for (const [reason, cost] of Object.entries({ services, maintenance })) {
    game.pay(city, { money: Math.min(city.stock.money, cost * dt) }, reason);
  }
}
