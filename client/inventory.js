import { resourceIcon } from './market.js';
import { BUILDINGS, RESOURCES } from '../shared/config.js';
import { occupied, storageBuilding } from '../shared/storage.js';

const GROUPS=[
  {zh:'民生与能源',en:'Essentials & energy',keys:['food','goods','vegetables','clothing','meatProducts','meat','water','power','fuel']},
  {zh:'精炼与制造',en:'Refined & manufactured',keys:['iron','copper','gold','silver','rare','steel','machinery','chips','equipment']},
  {zh:'建材与原料',en:'Materials & ores',keys:['wood','stone','coal','oil','ironOre','copperOre','goldOre','silverOre','rareOre']}
];
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const formatter=language=>new Intl.NumberFormat(language==='en'?'en':'zh-CN',{maximumFractionDigits:2});
const trend=value=>`${value>=0?'+':''}${value.toFixed(1)}`;

function powerHTML(city,t,fmt){
  const balance=city.powerBalance;
  const details=[['generated','发电','Generated'],['demand','用电需求','Demand'],['supplied','实际供电','Supplied'],
    ['shortfall','缺电','Shortfall'],['curtailed','弃电','Curtailed'],['charged','充入储能','Charged'],
    ['discharged','放电供给','Discharged'],['loss','储能损耗','Storage loss']];
  return `<section class="power-summary" data-no-i18n>
    <div class="row-between"><h3>${t('电力平衡','Power balance')}</h3><small>${t('按当前速率折算每周期','Per cycle at current rates')}</small></div>
    <dl>${details.map(([key,zh,en])=>`<div class="${balance?.[key]&&key==='shortfall'?'storage-warning':''}"><dt>${t(zh,en)}</dt><dd>${balance?fmt(balance[key]??0):'—'}</dd></div>`).join('')}</dl>
    <p>${t('发电优先供当期使用，余电需要储能电站才能保留。','Generation meets current demand first. A battery station stores surplus power.')}</p>
  </section>`;
}

function storageHTML(city,t,fmt){
  const facility=(key,en)=>{
    const building=storageBuilding(key),capacity=city.capacities?.[key]??0;
    const used=occupied(city.stock,key),inbound=occupied(city.inbound||{},key),total=used+inbound;
    const remaining=city.rooms?.[key]??Math.max(0,capacity-total);
    const over=total>capacity+1e-6;
    const state=over?`${t('超容','Over by')} ${fmt(total-capacity)}`:capacity?`${t('可入库','Free')} ${fmt(remaining)}`:t('尚未建造','Unbuilt');
    const label=t(BUILDINGS[building].name,en);
    return `<div class="storage-facility">
      <div class="row-between"><b>${label}</b><button class="outline" data-inventory-build="${building}" aria-label="${t('建造','Build ')}${label}" ${city.readyAt?'disabled':''}>${capacity?t('扩建','Expand'):t('建造','Build')}</button></div>
      <span class="storage-total">${fmt(used)} / ${fmt(capacity)}</span>
      <div class="storage-meter" aria-hidden="true"><i style="width:${capacity?Math.min(100,used/capacity*100):0}%"></i><i style="width:${capacity?Math.min(100,inbound/capacity*100):0}%"></i></div>
      <small class="${over?'storage-warning':''}">${state}${inbound?` · ${t('在途','Inbound')} ${fmt(inbound)}`:''}</small>
    </div>`;
  };
  return `<div class="warehouse-capacity" data-no-i18n>
    <div class="row-between"><span>${t('普通仓库单项上限','Ordinary goods, each')} <b>${fmt(city.capacity)}</b></span><button class="outline" data-inventory-build="warehouse" ${city.readyAt?'disabled':''}>${t('扩建普通仓库','Expand warehouse')}</button></div>
    <div class="storage-types">${facility('power','Battery station')}${facility('oil','Crude oil tank')}${facility('fuel','Fuel tank')}${facility('food','Granary')}${facility('vegetables','Cold storage')}${facility('goods','Food storage')}</div>
    <p>${t('蔬菜、生肉和肉制品共用冷藏容量。在途货物预留空间。超容库存可继续使用，腾出空间后才能补货。','Vegetables, raw meat and meat products share cold storage. Inbound cargo reserves space. Use excess stock before restocking.')}</p>
  </div>`;
}

export function warehouseHTML(city,language='zh-CN'){
  const en=language==='en',t=(zh,eng)=>en?eng:zh,fmt=formatter(language).format;
  if(!city)return `<div class="empty-state">${t('建立城池后，即可在这里查看完整库存。','Found a city to view its inventory.')}<br><button class="outline spaced" data-inventory-world>${t('选择新城位置','Choose a site')} →</button></div>`;
  const row=key=>{
    const [name]=RESOURCES[key],amount=city.stock[key]??0,rate=city.rates[key]??0;
    const inbound=city.inbound?.[key]||0,over=amount+inbound>city.capacities?.[key];
    const note=[inbound?`${t('在途','Inbound')} ${fmt(inbound)}`:'',over?t('超容','Over capacity'):''].filter(Boolean).join(' · ');
    return `<div data-resource="${key}" class="warehouse-row${amount===0?' warehouse-empty':''}" role="row">
      <div role="cell"><button class="warehouse-item" data-eco-chain="${key}" title="${t('查看生产关系图','Show production chain')}">${resourceIcon(key)}<span>${name}</span></button></div>
      <strong class="warehouse-amount" role="cell">${fmt(amount)}${note?`<small class="${over?'storage-warning':''}">${note}</small>`:''}</strong>
      <span class="warehouse-rate ${rate<0?'negative':''}" role="cell">${trend(rate)}</span></div>`;
  };
  const known=new Set(['money',...GROUPS.flatMap(g=>g.keys)]),extra=Object.keys(RESOURCES).filter(k=>!known.has(k));
  const groups=extra.length?[...GROUPS,{zh:'其他物资',en:'Other resources',keys:extra}]:GROUPS;
  return `<div class="warehouse-overview"><div><h2 data-no-i18n>${escape(city.name)}</h2></div><div class="warehouse-wallet"><small>${t('资金','Funds')}</small><b>${fmt(city.stock.money??0)}</b><span class="warehouse-rate ${(city.rates.money??0)<0?'negative':''}">${trend(city.rates.money??0)} / ${t('周期','cycle')}</span></div></div>
    ${powerHTML(city,t,fmt)}${storageHTML(city,t,fmt)}
    <div class="warehouse-groups">${groups.map(group=>`<section class="warehouse-group"><div class="warehouse-group-heading"><h3>${t(group.zh,group.en)}</h3><span>${group.keys.length}</span></div><div role="table" aria-label="${t(group.zh,group.en)}"><div class="warehouse-row warehouse-table-heading" role="row"><span role="columnheader">${t('物资','Resource')}</span><span role="columnheader">${t('库存','In stock')}</span><span role="columnheader">${t('周期净变化','Net / cycle')}</span></div>${group.keys.map(row).join('')}</div></section>`).join('')}</div>
    <div class="warehouse-footer"><p>${t('在自动化中设置补货和出售阈值。点击左上角切换城池。','Set restock and sale thresholds under Automation. Switch cities at the top left.')}</p><button class="outline" data-inventory-manage>${t('管理仓储规则','Manage inventory rules')} →</button></div>`;
}
