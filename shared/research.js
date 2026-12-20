export const ERAS = [
  ['开拓时代', 'Pioneer Age'], ['工业时代', 'Industrial Age'],
  ['电气时代', 'Electric Age'], ['信息时代', 'Information Age']
];

export const BRANCHES = [
  { name:['农业', 'Agriculture'], ids:['irrigation', 'greenhouse', 'agronomy'] },
  { name:['工业', 'Industry'], ids:['smelting', 'mechanics', 'automation'] },
  { name:['能源', 'Energy'], ids:['thermal', 'grid', 'nuclear'] },
  { name:['交通', 'Transport'], ids:['railway', 'aviation', 'highSpeedRail'] },
  { name:['社会', 'Society'], ids:['education', 'medicine', 'governance'] }
];

export const REQUIRED_TECH = { steelworks:'smelting', machineFactory:'mechanics', chipFab:'automation', nuclearPlant:'nuclear' };

const topics = {
  irrigation: [['灌溉', 'Irrigation'], ['农田和养殖场用水 −15%', 'Field and ranch water use −15%']],
  greenhouse: [['温室', 'Greenhouses'], ['蔬菜产量 +15%', 'Vegetables +15%'], { copper:3 }],
  agronomy: [['高效农业', 'Agronomy'], ['农田和养殖场产量 +10%', 'Field and ranch output +10%'], { machinery:2 }],
  smelting: [['冶炼', 'Smelting'], ['解锁炼钢厂，冶炼与精炼产量 +10%', 'Unlock steelworks. Smelting and refining +10%']],
  mechanics: [['机械', 'Mechanics'], ['解锁机械厂，采矿产量 +10%', 'Unlock machinery factories. Mining +10%'], { steel:3 }],
  automation: [['自动化生产', 'Automation'], ['解锁芯片厂，工业产量 +10%', 'Unlock chip fabs. Industrial output +10%'], { machinery:2 }],
  thermal: [['火电', 'Thermal power'], ['火力电厂发电量 +12%', 'Coal power output +12%']],
  grid: [['电网', 'Power grid'], ['建筑用电 −8%', 'Building power demand −8%'], { copper:5 }],
  nuclear: [['核能与储能', 'Nuclear & storage'], ['解锁核电站，风光 +15%，储能速率 +25%', 'Unlock nuclear plants. Wind and solar +15%. Battery rates +25%'], { chips:2 }],
  railway: [['铁路', 'Railways'], ['铁路运费 −15%', 'Rail freight cost −15%']],
  aviation: [['航空', 'Aviation'], ['空运耗时 −15%', 'Air transit time −15%'], { steel:3 }],
  highSpeedRail: [['高速铁路', 'High-speed rail'], ['铁路耗时 −25%', 'Rail transit time −25%'], { machinery:1, chips:1 }],
  education: [['教育', 'Education'], ['学校教育 +20%', 'School education +20%']],
  medicine: [['医疗', 'Medicine'], ['医院每级舒适度 +3', 'Comfort +3 per hospital level'], { goods:8 }],
  governance: [['现代城市治理', 'City governance'], ['居民区住房容量 +15%', 'Residential housing +15%'], { chips:2 }]
};

export const TECHS = Object.fromEntries(BRANCHES.flatMap(({ ids }) => ids.map((id, index) => {
  const [name, effect, materials] = topics[id];
  return [id, {
    name, effect, requires:ids[index-1] || null, era:index+1,
    seconds:[60, 120, 180][index], cost:{ money:[120, 240, 420][index], ...materials }
  }];
})));

export function missingFacilities(city) {
  return ['school','laboratory'].filter(type => !city.buildings.some(b => b.type===type && !b.readyAt));
}

// Licensing never replaces paid work or skips a prerequisite.
export function learningBlock(research, id) {
  if (research.known.includes(id)) return 'known';
  if (research.active?.techId === id || Object.hasOwn(research.held, id)) return 'started';
  const { requires } = TECHS[id];
  if (requires && !research.known.includes(requires)) return 'prerequisite';
  return null;
}
