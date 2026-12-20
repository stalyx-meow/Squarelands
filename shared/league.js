export const LANDMARKS = {
  rail:{name:['跨大陆铁路','Continental railway'], icon:'rail', seconds:150, workers:8, cost:{money:900,iron:65,stone:120,machinery:6},
    benefit:['接通两城运营中的铺轨车站。隧道直达，河谷里程增加 50%。','Connects staffed, powered stations on track. The valley line is 50% longer than the direct tunnel.']},
  dam:{name:['大型水坝','Regional dam'],icon:'dam',seconds:180,workers:8,cost:{money:1000,stone:160,steel:20},
    benefit:['半径 16 格内的盟城每周期获得 12 电力与 18 水，多座不叠加。','Member cities within 16 tiles receive 12 power and 18 water per cycle. Dams do not stack.']},
  port:{name:['国际贸易港','International port'],icon:'port',seconds:120,workers:6,cost:{money:700,wood:120,steel:16,machinery:4},
    benefit:['港口之间开放 50 单位起的大宗海运，每座港口收取 2 服务费。需有运营工人。','Enables sea freight of 50+ units between staffed port cities. Each port earns a fee of 2.']},
  university:{name:['联合大学','Joint university'],icon:'university',seconds:180,workers:6,cost:{money:1300,wood:90,chips:6},
    benefit:['选址城市需有学校。联盟科研提速 25%，成员可共同研究育种和节能制造。','Requires a school at the host. Research runs 25% faster. Members can research allied projects together.']},
  expo:{name:['世界博览会','World expo'],icon:'expo',seconds:120,workers:6,cost:{money:850,goods:70,clothing:60,meatProducts:30},
    benefit:['每座盟城每周期旅游收入 +6，主食和衣物需求提高 10%。','Each member city earns 6 per cycle. Demand for staples and clothing rises 10%.']},
  space:{name:['航天中心','Space center'],icon:'space',seconds:300,workers:12,cost:{money:2400,steel:42,machinery:16,chips:12,fuel:50},
    benefit:['需掌握自动化生产和航空。完工后成员可发射卫星，每 10 分钟一次，金库收入 1,400。','Host needs Automation and Aviation. Members can launch a satellite every 10 minutes for 1,400 in treasury revenue.']}
};
export const LAUNCH_COST={chips:4,machinery:4,fuel:20};
export const CHOICES={yes:['赞成','Approve'],no:['反对','Reject'],tunnel:['隧道','Tunnel'],valley:['河谷','Valley']};
export const TREATIES={
  trade:{name:['自由贸易区','Free trade area'],effect:['互免过境关税，卖家的现货与新产能订单让利 5%。双方保留禁运权。','Waives transit tariffs. Sellers discount spot and new capacity offers by 5%. Embargo rights stay in effect.']},
  transit:{name:['铁路通行权','Rail access'],effect:['协议双方可使用对方许可制铁路，按当地公示费率计费，私人铁路除外。','Grants access to permit tracks at published rates. Private tracks stay closed.']},
  supply:{name:['资源供应协议','Supply agreement'],effect:['双方可发布仅限对方承接的定向采购与工程标。','Both sides can reserve supply and construction tenders for their partner.']}
};
export function projectTerms(type,route,compact){
  const {cost,seconds,workers}=LANDMARKS[type];
  const multiplier=(compact?.5:1)*(type==='rail'&&route==='tunnel'?1.5:1);
  const scale=n=>Math.ceil(n*multiplier);
  return {cost:Object.fromEntries(Object.entries(cost).map(([k,n])=>[k,scale(n)])),required:scale(seconds),workers:scale(workers)};
}
export const isOpen=p=>p.status==='voting'||p.status==='funding'||p.status==='building';
export const staffing=p=>p.contributors.reduce((sum,c)=>sum+c.workers,0);
export const shortfall=(p,key)=>Math.round((p.cost[key]-(p.paid[key]||0))*100)/100;

export const PROGRAMS={
  agronomy:{name:['作物育种','Crop breeding'],effect:['盟城粮田和菜田增产 10%','Member grain and vegetable farms produce 10% more']},
  efficiency:{name:['节能制造','Efficient manufacturing'],effect:['盟城工业建筑用电降低 10%','Member factories use 10% less power']}
};
export const RESEARCH_GOAL=180;
