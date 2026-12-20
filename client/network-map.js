// Routes are drawn only from the viewer's filtered shipments and mission drafts.
// Public stations describe infrastructure and never imply a particular freight load.
const ink='#17263d', gold='#ffce51', mint='#77f6d8';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const project=({ox,oy,scale})=>p=>[ox+(p.x+.5)*scale,oy+(p.y+.5)*scale];

function route(g,points,project,color,scale,dashed=false) {
  if (!points || points.length<2) return;
  const width=clamp(scale*.09,2,5);
  g.save();
  g.lineJoin='round';
  g.lineCap='round';
  g.beginPath();
  for (const p of points) g.lineTo(...project(p));
  g.lineWidth=width+3;
  g.strokeStyle=ink;
  g.stroke();
  g.lineWidth=width;
  if (dashed) g.setLineDash([7,5]);
  g.strokeStyle=color;
  g.stroke();
  g.setLineDash([]);
  // At low zoom space arrows by screen distance, not by tile count.
  let remaining=0;
  for (let i=1;i<points.length;i++) {
    const [x,y]=project(points[i-1]),[xx,yy]=project(points[i]);
    const length=Math.hypot(xx-x,yy-y);
    remaining-=length;
    if (remaining>0 || !length) continue;
    remaining=54;
    g.save();
    g.translate((xx+x)/2,(yy+y)/2);
    g.rotate(Math.atan2(yy-y,xx-x));
    g.beginPath();g.moveTo(-3,-4);g.lineTo(3,0);g.lineTo(-3,4);
    g.lineWidth=5;g.strokeStyle=ink;g.stroke();
    g.lineWidth=2.5;g.strokeStyle=color;g.stroke();
    g.restore();
  }
  g.restore();
}

export function drawTraffic(g,state,view) {
  const {scale}=view,xy=project(view);
  const hubs=new Map((state.railway?.hubs||[]).map(h=>[h.x+','+h.y,h]));
  for (const job of state.shipments) {
    if (job.status!=='transit') continue;
    for (const hub of job.hubs||[]) hubs.set(hub.x+','+hub.y,hub);
    route(g,job.path,xy,job.military?mint:job.mode==='rail'?gold:'#f9f6ed',scale,job.mode!=='rail');
  }
  for (const hub of hubs.values()) {
    const [x,y]=xy(hub), r=clamp(scale*.34,5,17);
    g.save();g.translate(x,y);g.rotate(Math.PI/4);
    g.fillStyle='#155b57';g.strokeStyle=ink;g.lineWidth=5;
    g.strokeRect(-r,-r,r*2,r*2);g.fillRect(-r,-r,r*2,r*2);
    g.strokeStyle=mint;g.lineWidth=2;g.strokeRect(-r,-r,r*2,r*2);
    g.rotate(-Math.PI/4);
    if(scale>=21){
      g.fillStyle='#f8ffe6';g.font='bold '+Math.floor(r*1.6)+'px system-ui';
      g.textAlign='center';g.textBaseline='middle';g.fillText('⇄',0,0);
    }
    g.restore();
  }
}

export function drawMissions(g,state,view,preview,english) {
  const {scale,width,height}=view,xy=project(view);
  const {corps,targets}=state.military;
  const occupied=[];
  const visible=(x,y)=>x>-40&&x<width+40&&y>-40&&y<height+40;
  function label(x,y,title,color,priority=false) {
    if(scale<15 && !priority) return;
    g.font='bold 12px system-ui';
    const w=Math.min(136,Math.ceil(g.measureText(title).width)+16);
    x=clamp(x,w/2+2,width-w/2-2);
    if (occupied.some(b=>Math.abs(b.x-x)<(w+b.w)/2+3&&Math.abs(b.y-y)<24)) return;
    occupied.push({x,y,w});
    g.fillStyle=ink;g.beginPath();g.roundRect(x-w/2,y-10,w,20,5);g.fill();
    g.fillStyle=color;g.textAlign='center';g.textBaseline='middle';g.fillText(title,x,y,w-12);
  }
  const active = p=>preview?.to?.x===p.x && preview.to.y===p.y;
  function ring(x,y,size) {
    g.strokeStyle=ink;g.lineWidth=5;g.beginPath();g.arc(x,y,size,0,Math.PI*2);g.stroke();
    g.strokeStyle=gold;g.lineWidth=3;g.stroke();
  }
  for (const unit of corps) if(unit.mission) {
    const path=unit.mission.path;
    route(g, unit.status==='return'?[...path].reverse():path,xy,mint,scale,true);
  }
  for (const job of state.shipments) if(job.military && job.status==='transit') route(g,job.path,xy,'#8edfff',scale,true);
  if(preview) route(g,preview.path,xy,gold,scale);
  const r=clamp(scale*.43,7,21);
  for (const city of state.cities) if(city.owner===state.user.id && !city.readyAt) {
    const [x,y]=xy(city);
    if(!visible(x,y))continue;
    if(active(city))ring(x,y,r+5);
    g.strokeStyle=mint;g.lineWidth=2;g.strokeRect(x-r,y-r,r*2,r*2);
  }
  const contested=(state.war?.matches||[]).filter(m=>m.status==='active'||m.status==='preparing'||m.payments);
  for (const camp of [...targets,...contested.map(m=>m.target)]) {
    const [x,y]=xy(camp);
    if(!visible(x,y))continue;
    const match=contested.find(m=>m.target.id===camp.id);
    if(active(camp)||match)ring(x,y,r+5);
    g.save();g.translate(Math.round(x),Math.round(y));g.scale(r/10,r/10);
    // Sandstone watchtower, red banner and dark gate.
    g.fillStyle=ink;g.fillRect(-9,-6,18,15);g.fillRect(-1,-13,2,9);
    g.fillStyle=match?.payments?mint:'#ff784b';g.fillRect(1,-13,8,4);
    if (match&&!match.payments) {g.fillStyle=mint;g.fillRect(-9,-13,8,4);}
    g.fillStyle='#ffca7b';g.fillRect(-7,-2,14,9);
    for (const i of [-7,-1,5])g.fillRect(i,-5,3,4);
    g.fillStyle='#ac5239';g.fillRect(-7,0,14,2);g.fillRect(5,2,2,5);
    g.fillStyle=ink;g.fillRect(-2,3,4,5);g.restore();
    const suffix=match?.payments?match.sides.find(s=>s.allianceId===match.winner)?.name:
      match?(match.status==='active'?(english?'Battle':'争夺中'):(english?'Staging':'集结中')):camp.power;
    label(x,y+r+16,(english?camp.nameEn:camp.name)+' · '+suffix,match?gold:'#ffd49a',active(camp)||!!match);
  }
  const groups=new Map();
  for (const c of corps) {
    const key=c.x+','+c.y;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(c);
  }
  for (const stack of groups.values()) {
    const c=stack.find(u=>u.id===preview?.corpsId)||stack[0];
    const [x,y]=xy(c);
    if(!visible(x,y))continue;
    const fighting=stack.some(u=>u.status==='fight');
    g.save();g.translate(Math.round(x),Math.round(y));g.scale(r/10,r/10);
    g.fillStyle=ink;g.fillRect(-9,-10,18,17);g.fillRect(-6,7,12,2);g.fillRect(-3,9,6,2);
    g.fillStyle=fighting?'#cf5038':'#137163';g.fillRect(-7,-8,14,13);g.fillRect(-4,5,8,2);
    g.fillStyle=fighting?'#ffce51':mint;g.fillRect(-7,-8,14,2);
    g.fillStyle='#fff7d9';
    for(let i=0;i<3;i++){g.fillRect(-5+i*2,-1-i*2,3,3);g.fillRect(2+i*2,-5+i*2,3,3);}
    g.restore();
    const suffix=stack.length>1?' × '+stack.length:' · '+c.count;
    label(x,y-r-16,(fighting?(english?'Battle':'交战'):c.name)+suffix,fighting?gold:mint,!!preview);
  }
}
