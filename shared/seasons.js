export const SEASON_MS = 30 * 24 * 3600 * 1000;
export const HONORS = {
  grain: ['世界粮仓','World granary','对外交付粮食、蔬菜与生肉','Delivered grain, vegetables and meat'],
  industry: ['工业强国','Industrial power','实际入库的钢材、机械与芯片','Steel, machinery and chips stored'],
  rail: ['铁路大亨','Rail tycoon','第三方承运的有效货量','Third-party rail cargo delivered'],
  livable: ['宜居之都','Most livable','按人口和居住时间加权的舒适度','Population and time-weighted comfort'],
  commerce: ['商业帝国','Trading empire','伙伴数、跨品类合作与合约履约率','Partners, diverse trade and contract reliability'],
  builder: ['伟大建设者','Master builder','完工工程中的资金、物资与人力贡献','Funds, materials and labor on completed works']
};
export const GOALS = {
  industry: {name:['高效生产','Efficient production'],steps:[10,50,200],unit:['有效工业产量','efficient industrial units']},
  livable: {name:['安居乐业','Quality of life'],steps:[2,10,30],unit:['舒适度 ≥ 70 的分钟数','minutes with comfort ≥ 70']},
  commerce: {name:['商路开拓','Trading network'],steps:[1,3,6],unit:['有效商路','distinct trade links']}
};
export const CHRONICLES = {
  city:['建城','Settlement'],alliance:['联盟成立','Alliance'],project:['工程竣工','Landmark'],war:['战事','Conflict'],
  event:['世界事件','World event'],hub:['贸易中心','Trade hub'],milestone:['发展里程碑','Milestone'],
  ai:['人机势力','AI faction'],season:['赛季结算','Season results']
};
