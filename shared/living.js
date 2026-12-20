// Economic seasons follow the simulation clock. Awards use a separate calendar.
export const QUARTER_SECONDS = 1200;
export const EVENT_SECONDS = 300;
export const CENSUS_SECONDS = 180;
export const SEASONS = [['春','Spring'],['夏','Summer'],['秋','Fall'],['冬','Winter']];
export const CALENDAR = ['expo','explore','harvest','winter','rail','drought','harvest','winter'];
export const EVENTS = {
  expo:{name:['国际博览会','International expo'],
    summary:['居民主食需求 +50%，衣物需求 +35%。','Residents need 50% more staples and 35% more clothing.'],
    tip:['先补足主食和衣物，再向展会出售余货。','Restock staples and clothing before selling your surplus.'],
    needs:{goods:1.5,clothing:1.35},orders:{goods:360,clothing:240}},
  explore:{name:['新大陆勘探','Frontier survey'],
    summary:['勘探队公布矿藏位置，征集开拓物资。','Surveyors reveal a mineral site and buy building materials.'],
    tip:['定位矿区，查看周边可建城的地块。','Locate the minerals and check nearby settlement sites.'],
    orders:{wood:400,stone:400}},
  harvest:{name:['丰收季','Bumper harvest'],
    summary:['粮田和蔬菜田产量 +25%。','Grain and vegetable fields produce 25% more.'],
    tip:['预留粮仓和冷藏空间，及时加工或出售。','Clear granary and cold storage space. Process or sell the surplus.'],
    output:{farm:1.25,vegetableFarm:1.25},orders:{food:600,vegetables:420}},
  winter:{name:['寒冬','Cold snap'],
    summary:['居民用电 +25%，衣物需求 +30%。','Residential power use rises 25% and clothing demand rises 30%.'],
    tip:['补充衣物，检查发电和储能余量。','Restock clothing and check power generation and battery reserves.'],
    needs:{power:1.25,clothing:1.3},orders:{coal:350,clothing:240}},
  rail:{name:['铁路建设热潮','Rail construction boom'],
    summary:['铁路工地限时收购钢材与机械。','Rail projects are buying steel and machinery for a limited time.'],
    tip:['为钢厂补足铁锭和煤，保留本城建设用料。','Supply steelworks with iron and coal. Reserve materials for your own projects.'],
    orders:{steel:120,machinery:60}},
  drought:{name:['干旱','Drought'],
    summary:['水厂产量 −20%，农田和养殖场用水 +20%。','Waterworks produce 20% less. Fields and ranches use 20% more water.'],
    tip:['提前储水，必要时进口粮食或从其他城市调水。','Store water early and import grain or water if needed.'],
    output:{waterworks:.8},water:1.2,orders:{water:600,food:360}}
};
export const DEFAULT_CIVIC = Object.freeze({tax:'normal',education:'normal',green:'normal',migration:'local'});
export const CIVIC_CHOICES = {
  tax:{name:['居民税率','Resident taxes'], options:{
    low:['减税','Lower','税收 −15% · 舒适度 +5','Tax −15% · Comfort +5'],
    normal:['标准','Standard','沿用世界税率','World tax rate'],
    high:['增税','Higher','税收 +15% · 舒适度 −7','Tax +15% · Comfort −7']}},
  education:{name:['教育预算','Education budget'],options:{
    normal:['常规','Standard','学校正常办学','Normal schooling'],
    funded:['增拨','Invest','每周期 4 资金 · 教育 +50%，加快人才培养','4 funds per cycle · +50% education and faster training']}},
  green:{name:['环保政策','Environmental policy'],options:{
    relaxed:['宽松','Relaxed','高级工业产量 +10% · 排放 +50% · 舒适度 −4','Advanced industry +10% · Emissions +50% · Comfort −4'],
    normal:['常规','Standard','沿用当前排放','Normal emissions'],
    funded:['治理','Clean air','每周期 4 资金 · 排放 −50% · 舒适度 +3','4 funds per cycle · Emissions −50% · Comfort +3']}},
  migration:{name:['人口流动','Migration'],options:{
    closed:['暂缓','Closed','暂停城市间迁移','No migration between cities'],
    local:['自有城市','Domestic','只与自有城市互通','Only between your cities'],
    open:['开放','Open','可与同样开放的其他玩家城市互通','Also allow moves between players who opt in']}}
};
export const POLICY_FEE = 4;
export const TAX = {low:.85,normal:1,high:1.15};
export const CLASSES = {
  general:['普通居民','Residents','食物、水、衣物与住房提供基础劳动力。','Food, water, clothing and housing support the workforce.'],
  skilled:['技术工人','Technicians','学校、医院和稳定供电提高钢材、机械和芯片产量。','Schools, hospitals and reliable power boost steel, machinery and chip output.'],
  commercial:['商业人员','Merchants','商场、交通和消费品供应增加商业收入。','Malls, transport and consumer goods generate commercial income.'],
  academic:['科研人员','Researchers','学校、实验室、联合大学、医疗和清洁环境提高科研速度。','Schools, labs, joint universities, health care and clean air accelerate research.']
};
