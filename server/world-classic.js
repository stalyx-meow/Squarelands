export function random(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export function classicTile(seed,x,y) {
  const rng=random((seed ^ Math.imul(x,73856093) ^ Math.imul(y,19349663))>>>0), phase=(seed%997)/71;
  const wave=Math.sin(x*.24+phase)+Math.cos(y*.32-phase)+Math.sin((x+y)*.17+phase);
  let terrain=wave < -1.8 ? 'ocean' : wave>1.35?'mountain':wave>.7?'hill':wave<-.9?'plateau':'plain';
  if(Math.abs(x-Math.round(18+Math.sin(y*.35+phase)*3+Math.floor(x/40)*40))===0&&terrain!=='ocean')terrain='river';
  if(((x%40+40)%40-9)**2+((y%32+32)%32-23)**2<7)terrain='lake';
  const deposits=['iron','coal','copper','gold','silver','rare','oil'];
  const deposit=!['ocean','river','lake'].includes(terrain)&&rng()<(terrain==='mountain'?.43:.13)?deposits[Math.floor(rng()*deposits.length)]:null;
  return {x,y,terrain,deposit};
}
