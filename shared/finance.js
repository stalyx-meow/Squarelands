export const INVESTMENTS={factory:['工业品销售','Factory sales'],rail:['铁路服务','Rail service'],port:['港口服务','Port service']};
export const FINANCE={reserve:50,loanRate:.05,taxShare:.25,loanTerm:3600,bondRate:.08,bondTerm:600,
  interval:60,investmentTerm:1800,share:.2,cap:1.5,minInvestment:10,maxInvestment:5000};
export const funds=n=>Math.round(n*100)/100;
export const financed=(city,id,state)=>city.financedBuildings?.includes(id) ||
  state.finance?.loans.some(l=>l.cityId===city.id&&l.buildingId===id&&l.remaining>0) ||
  state.finance?.investments.some(i=>i.cityId===city.id&&i.buildingId===id&&['open','active'].includes(i.status));
