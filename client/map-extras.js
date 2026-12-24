import { drawMissions, drawTraffic } from './network-map.js';
import { EMISSIONS, adjacency, siteIndex } from '../shared/industry.js';
import { tileColor } from './atlas.js';
// All coordinates used here are world tiles, including negative expansion bounds.
const legacyTerrain = { plain:'#a1c963', hill:'#d3c964', plateau:'#ebb970', mountain:'#83928c', ocean:'#397cb1', river:'#58d0ea', lake:'#57bbcf' };
const ores = {
  iron:['#a2d5ee','铁','Fe'], coal:['#475262','煤','C'], copper:['#f79852','铜','Cu'], gold:['#ffd445','金','Au'],
  silver:['#f3f9ff','银','Ag'], rare:['#d59afc','稀土','RE'], oil:['#645086','油','Oil']
};
const layers = {
  normal:['原貌','Default'], minerals:['矿藏','Minerals'], territory:['领地','Territory'],
  transport:['交通','Transit'], pollution:['污染','Emissions'], military:['军事','Corps']
};
const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
// Owned cities show the last simulation step. Public views only expose
// facility levels, layout and specialization, never real production.
export function emissionEstimate(city, building, definitions, sites) {
  let weight = EMISSIONS[building.type];
  if (!weight || city.readyAt || building.readyAt || city.efficiency === 0) return 0;
  if (Number.isFinite(building.emission)) return building.emission;
  if (city.buildings) weight += adjacency(city,building,sites).pollution;
  const def = definitions?.[building.type];
  if(city.specialization==='mining' && def?.mine)weight*=1.5;
  if (city.stock && def && !building.poweredAt) {
    if (def.power && !city.stock.power) return 0;
    if (Object.entries(def.input ?? {}).some(([key,count]) => count > 0 && !city.stock[key])) return 0;
  }
  return weight * building.level * (city.efficiency ?? 1);
}

// Polling replaces city snapshots. Reuse the public layout across night frames
// and the emissions layer until the next snapshot arrives.
const publicLayouts = new WeakMap();
function mapEmissions(city,building,definitions) {
  if (!city.stock && !publicLayouts.has(city)) publicLayouts.set(city,siteIndex(city));
  return emissionEstimate(city,building,definitions,publicLayouts.get(city));
}

export function minimapPoint(w, u, v) {
  return {x:w.minX+clamp(Math.floor(u*w.width),0,w.width-1), y:w.minY+clamp(Math.floor(v*w.height),0,w.height-1)};
}

export function trainPosition(job, now) {
  const {path,departAt,arriveAt} = job;
  if (job.mode !== 'rail' || job.status !== 'transit' || !path || path.length < 2) return null;
  const distance = (path.length-1)*clamp((now-departAt)/Math.max(1,arriveAt-departAt),0,1);
  const i = Math.min(path.length-2,Math.floor(distance));
  const a = path[i], b = path[i+1], dx = b.x-a.x, dy = b.y-a.y;
  return {x:a.x+(distance-i)*dx,y:a.y+(distance-i)*dy,angle:Math.atan2(dy,dx)};
}

function drawTrain(g, x, y, angle, size, night) {
  g.save();
  g.translate(x,y);
  g.rotate(angle);
  g.scale(size,size);
  if (night) {
    g.fillStyle = '#ffed985e';
    g.beginPath();g.moveTo(7,0);g.lineTo(18,-4);g.lineTo(18,4);g.fill();
  }
  g.fillStyle='#14253e';g.fillRect(-8,-5,16,10);
  g.fillStyle='#b74835';g.fillRect(-7,-4,11,8);
  g.fillStyle='#ffca52';g.fillRect(-6,-3,5,6);g.fillRect(6,-2,2,4);
  g.fillStyle='#538797';g.fillRect(-5,-2,3,4);
  g.fillStyle='#ffeccf';g.fillRect(2,-3,3,6);
  g.restore();
}

function plotBuildings(g,state,view,night,time) {
  const {scale,ox,oy,width,height}=view;
  if (scale < 6) return false;
  let animate=false;
  for (const city of state.cities) {
    for (const b of [city,...city.buildings]) {
      const x=ox+(b.x+.5)*scale,y=oy+(b.y+.5)*scale;
      if (x < -scale || y < -scale || x > width+scale || y > height+scale || b.readyAt) continue;
      const type=b===city?'city':b.type;
      const level=Math.min(b.level,5);
      if (!night && (level<2 || scale<23)) continue;
      const size=scale*(type==='city'?1.1:.93), pixel=size/32;
      const rect=(i,j,w,h,color)=>{
        g.fillStyle=color;
        g.fillRect(Math.round(x+(i-16)*pixel),Math.round(y+(j-16)*pixel),Math.max(1,Math.round(w*pixel)),Math.max(1,Math.round(h*pixel)));
      };
      const ink='#293348', gold=night?'#ffa54e':'#f8ce5d';
      const foodPlant=type==='stapleMill'||type==='meatPlant';
      const industry=foodPlant||['blastFurnace','copperSmelter','goldRefinery','silverRefinery','rareRefinery','thermal','generator','refinery','foodworks','textile','steelworks','machineFactory','chipFab'].includes(type);
      const rural=['farm','vegetableFarm','lumber','ranch','park'].includes(type);
      const civic=['city','school','hospital','housing','warehouse','mall','station','laboratory','nuclearPlant'].includes(type);
      // Extend the original 32px architecture with additions that match its use.
      if (level>1 && scale>=23) {
        if (industry) {
          // Brick stacks and steel flues above the factory roof.
          for (let i=0; i<level-1; i++) {
            const u=1+i*4, top=9-i*2;
            rect(u,top,4,16-top,ink);rect(u+1,top+1,2,14-top,'#d76442');rect(u+1,top+2,2,1,'#fff1c2');
          }
        } else if (rural) {
          // Extra rows of planted crops.
          for (let i=0;i<level-1;i++) {
            const u=26-i*4;
            rect(u,5,4,5,ink);rect(u+1,6,2,3,type==='vegetableFarm'?'#f88245':'#f5c846');rect(u,4,3,2,'#388454');
          }
        } else if (civic) {
          // Taller corner annexes, dormers and gilded roof caps.
          for (const u of level>=3?[1,24]:[24]) {
            const top=level>=4?3:6;
            rect(u,top+3,7,14-top,ink);rect(u+1,top+4,5,12-top,night?'#877b6d':'#e4c389');
            rect(u+2,top+5,2,3,night?'#ffe380':ink);
            for (let i=0; i<4; i++) rect(u+3-i,top+i,i*2+1,1,i===3?ink:city.owner===state.user.id?'#db5231':'#446783');
            if (level>=5) {rect(u+3,0,1,4,ink);rect(u+2,0,3,2,gold);}
          }
        } else {
          // Signal gantry for mines, utilities, depots and walls.
          const top=13-level*2;
          rect(24,top,6,20-top,ink);rect(25,top+2,4,17-top,'#7596aa');
          for (let i=0;i<level-1;i++) rect(25,top+2+i*3,4,1,gold);
          rect(23,top-1,8,2,ink);rect(24,top-1,6,1,'#eaf6ff');
        }
      }
      if (!night) continue;
      const operating=industry && mapEmissions(city,b,state.settings?.buildings)>0;
      const light=civic || operating || type==='airport';
      if (!light) continue;
      const radius=size*(type==='city' ? 0.73 : 0.5);
      const glow=g.createRadialGradient(x,y+size*.13,0,x,y+size*.13,radius);
      glow.addColorStop(0,operating?'#ff783c60':'#ffd27263');glow.addColorStop(1,'#ffcb5700');
      g.fillStyle=glow;g.fillRect(x-radius,y+size*.13-radius,radius*2,radius*2);
      if (scale<19) {rect(14,15,4,4,'#ffe5a0');continue;}
      const phase=(time/1800+Math.abs(b.x*7+b.y*13)/29)%1;
      if (operating) {
        animate=true;
        const u=['foodworks','textile','refinery','generator','steelworks'].includes(type)?8:24;
        if (foodPlant) rect(6,18,2,3,phase<.5?'#ffbc55':'#ffed8b');
        else rect(11,22,5,3,phase<.5?'#fe9343':'#ffcb55');
        for (let i=0;i<3;i++) {
          const f=(phase+i/3)%1;
          rect(u+Math.round(f*f*5),3-Math.round(f*8),3+Math.floor(f*3),2,`rgba(202,219,234,${.6*(1-f)})`);
        }
      } else if (type==='airport') {
        for(const dx of [5,25]) for(const dy of [6,25]) rect(dx,dy,2,2,'#99efff');
      } else {
        const positions=type==='city'?[[5,20],[25,20],[13,15],[17,15]]:type==='station'?[[6,16],[26,21]]:
          type==='warehouse'?[[9,18],[21,18]]:type==='housing'?[[7,19],[21,19]]:type==='mall'?[[8,19],[21,19]]:[[5,18],[24,18]];
        for(const [u,v] of positions) rect(u,v,2,3,'#ffed8b');
      }
    }
  }
  return animate;
}

const ownerColor=(state,city)=>state.profiles[city.owner]?.color || (city.owner===state.user.id?'#ffca43':'#bcddfa');
function drawLayer(g,state,view,layer,deposits,english) {
  const {scale,ox,oy,width,height}=view;
  const visible=(x,y)=>x>=-scale && x<=width+scale && y>=-scale && y<=height+scale;
  g.fillStyle=layer==='minerals'?'#14243e9e':'#17253f75';
  g.fillRect(0,0,width,height);
  if (layer==='minerals') {
    const radius=clamp(scale*.34,1,17);
    for (const tile of deposits) {
      const x=ox+(tile.x+.5)*scale,y=oy+(tile.y+.5)*scale;
      if (!visible(x,y)) continue;
      const [color,zh,en]=ores[tile.deposit];
      g.fillStyle=color;
      if (scale<12) {g.fillRect(x-radius,y-radius,radius*2,radius*2);continue;}
      g.beginPath();g.arc(x,y,radius,0,Math.PI*2);g.fill();
      g.lineWidth=2;g.strokeStyle='#172940';g.stroke();
      if (scale>=32) {
        g.fillStyle=['coal','oil'].includes(tile.deposit)?'#fff4d5':'#182c44';
        g.textAlign='center';g.textBaseline='middle';g.font=`bold ${Math.min(13,radius*.94)}px system-ui`;
        g.fillText(english?en:zh,x,y+.7,1.65*radius);
      }
    }
  } else if (layer==='territory') {
    const colors=new Map(state.cities.map(c=>[c.id,ownerColor(state,c)]));
    for(const [key,id] of Object.entries(state.claims)) {
      const [i,j]=key.split(',').map(Number),x=ox+i*scale,y=oy+j*scale;
      if (!visible(x,y)||!colors.has(id)) continue;
      g.fillStyle=colors.get(id)+'a0';g.fillRect(x,y,scale,scale);
    }
    for(const c of state.cities) {
      const x=ox+(c.x+.5)*scale,y=oy+(c.y+.5)*scale;
      if (!visible(x,y)) continue;
      const label=c.ownerName||c.name;
      g.font='bold 12px system-ui';g.textAlign='center';g.textBaseline='middle';
      const w=Math.min(g.measureText(label).width+16,scale*3,144);
      g.fillStyle='#17263d';g.fillRect(x-w/2,y-(scale<14?2:10),w,scale<14?4:20);
      g.fillStyle=ownerColor(state,c);g.fillRect(x-w/2,y-(scale<14?2:10),w,3);
      if (scale>=14) {g.fillStyle='#fffad9';g.fillText(label,x,y+2,w-7);}
    }
  } else if (layer==='transport') {
    g.lineWidth=clamp(scale*.11,2,7);g.strokeStyle='#fee392';g.beginPath();
    for (const key of Object.keys(state.rails)) {
      const [i,j]=key.split(',').map(Number),x=ox+(i+.5)*scale,y=oy+(j+.5)*scale;
      if (!visible(x,y)) continue;
      const r=clamp(scale*.07,1,4);
      g.fillStyle='#fee392';g.fillRect(x-r,y-r,2*r,2*r);
      for(const [dx,dy] of [[1,0],[0,1]]) if(state.rails[`${i+dx},${j+dy}`]) {g.moveTo(x,y);g.lineTo(x+dx*scale,y+dy*scale);}
    }
    g.stroke();
    for(const c of state.cities) for(const b of c.buildings) {
      if (b.readyAt || !['airport','station'].includes(b.type)) continue;
      const x=ox+(b.x+.5)*scale,y=oy+(b.y+.5)*scale;
      if (!visible(x,y)) continue;
      const r=clamp(scale*.28,3,14);
      g.fillStyle=b.type==='airport'?'#85eaff':'#fee392';g.strokeStyle='#17263d';g.lineWidth=2;
      g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill();g.stroke();
      if (scale>=28) {
        g.fillStyle='#122741';g.textAlign='center';g.textBaseline='middle';g.font='bold 12px system-ui';
        g.fillText(b.type==='airport'?(english?'A':'航'):(english?'R':'铁'),x,y+1);
      }
    }
    drawTraffic(g,state,view);
  } else if (layer==='pollution') {
    for (const c of state.cities) for (const b of c.buildings) {
      const score=mapEmissions(c,b,state.settings?.buildings);
      if (!score) continue;
      const x=ox+(b.x+.5)*scale,y=oy+(b.y+.5)*scale,r=Math.max(4,scale*(.6+Math.sqrt(score)*.4));
      if(x < -r || y < -r || x>width+r || y>height+r)continue;
      const gradient=g.createRadialGradient(x,y,0,x,y,r);
      gradient.addColorStop(0,score>=6?'#fd4048eb':score>=3?'#ff8835de':'#ffdc67d9');
      gradient.addColorStop(1,'#ffba3d00');
      g.fillStyle=gradient;g.fillRect(x-r,y-r,r*2,r*2);
    }
  }
}

function makeTerrain(w) {
  const cache=document.createElement('canvas');
  cache.width=w.width;cache.height=w.height;
  const ctx=cache.getContext('2d');
  for (const t of w.tiles) {
    ctx.fillStyle=t.biome?tileColor(t):legacyTerrain[t.terrain];
    ctx.fillRect(t.x-w.minX,t.y-w.minY,1,1);
  }
  return cache;
}
function drawMini(canvas,cache,state,view,currentId) {
  const w=state.world;
  const width=canvas.width,height=canvas.height;
  const g=canvas.getContext('2d');
  g.imageSmoothingEnabled=false;
  g.drawImage(cache,0,0,width,height);
  const dx=width/w.width,dy=height/w.height;
  for (const city of state.cities) {
    const x=(city.x+.5-w.minX)*dx,y=(city.y+.5-w.minY)*dy;
    const r=city.id===currentId?9:6;
    g.fillStyle='#172a43';g.fillRect(x-r,y-r,r*2,r*2);
    g.fillStyle=city.owner===state.user.id?'#ffcf52':'#faf8eb';g.fillRect(x-r+2,y-r+2,r*2-4,r*2-4);
    if(city.id===currentId){g.fillStyle='#9c4d29';g.fillRect(x-3,y-3,6,6);}
  }
  const {area,scale,ox,oy}=view;
  const x0=clamp(((area.left-ox)/scale-w.minX)*dx,2,width-2);
  const y0=clamp(((area.top-oy)/scale-w.minY)*dy,2,height-2);
  const x1=clamp(((area.right-ox)/scale-w.minX)*dx,2,width-2);
  const y1=clamp(((area.bottom-oy)/scale-w.minY)*dy,2,height-2);
  g.fillStyle='#121f3e43';g.beginPath();g.rect(0,0,width,height);g.rect(x0,y0,x1-x0,y1-y0);g.fill('evenodd');
  for(const [line,color] of [[6,'#172a43'],[3,'#fff8dc']]) {
    g.strokeStyle=color;g.lineWidth=line;g.strokeRect(x0,y0,x1-x0,y1-y0);
  }
}

export function installMapExtras({getState,current,isActive,now,centerAt,schedule}) {
  const root=document.getElementById('world-panel');
  const tools=document.getElementById('map-tools');
  const trigger=document.createElement('button');
  trigger.id='map-layers';trigger.dataset.noI18n='';trigger.type='button';
  trigger.setAttribute('aria-controls','layer-menu');trigger.setAttribute('aria-expanded','false');
  trigger.innerHTML='<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path fill="#8bc19b" d="m2 8 10-5 10 5-10 5z"/><path d="m2 12 10 5 10-5M2 16l10 5 10-5"/></svg>';
  tools.prepend(trigger);
  const menu=document.createElement('section');
  menu.className='paper';menu.id='layer-menu';menu.hidden=true;menu.dataset.noI18n='';
  const mini=document.createElement('div');
  mini.className='paper';mini.id='minimap';mini.hidden=true;mini.dataset.noI18n='';
  mini.innerHTML='<canvas tabindex="0" width="360" height="260"></canvas><button type="button">×</button>';
  const canvas=mini.querySelector('canvas');
  root.append(mini,menu);
  let layer='normal',night=false,timer,language,miniCache,tiles,deposits,view;
  let frozenTime, preview, coop=false;
  const english=()=>document.documentElement.lang==='en';
  const text=(zh,en)=>english()?en:zh;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function show(open) {
    menu.hidden=!open;
    trigger.setAttribute('aria-expanded',String(open));
    if (open) {
      const offset=trigger.getBoundingClientRect();
      menu.style.left=`${offset.right+10}px`;
      menu.style.bottom=`${Math.max(0,window.innerHeight-tools.getBoundingClientRect().bottom)}px`;
    }
  }
  function labels() {
    language=english();
    const title=text('地图图层','Map layers');
    trigger.title=title+' · '+text(...layers[layer]);trigger.setAttribute('aria-label',trigger.title);
    trigger.classList.toggle('enabled',layer!=='normal'||night||!mini.hidden);
    menu.setAttribute('aria-label',title);
    const legend={
      normal:'',
      minerals:Object.values(ores).map(([color,zh,en])=>`<span><i style="background:${color}"></i>${text(zh,en)}</span>`).join(''),
      territory:text('领地以玩家颜色标记，城心显示领主名。','Player colors show ownership. City centers show owner names.'),
      transport:text('金色铁路 · 蓝色机场 · 绿色菱形换乘枢纽。箭头表示货物流向。','Gold rail, blue airports and green transfer hubs. Arrows show freight flow.'),
      military:text('点击绿色军团或红旗据点下令。金色为预览，青色为在执行的任务，蓝色为补给。','Select a corps or red outpost. Gold previews orders, teal shows missions, blue shows supplies.'),
      pollution:text('黄 → 橙 → 红表示排放增加。自有城市显示最近结算值，其他城市按布局估算。住宅靠近排放源会降低舒适度。','Yellow → orange → red. Measured in your cities, estimated elsewhere. Nearby emissions reduce residential comfort.')
    };
    menu.innerHTML=`<header><strong>${title}</strong><button type="button" data-toggle="close" aria-label="${text('关闭','Close')}">×</button></header>
      ${Object.entries(layers).filter(([key])=>key!=='military'||getState()?.military?.enabled).map(([key,name])=>`<button type="button" data-layer="${key}" aria-pressed="${key===layer}">${text(...name)}</button>`).join('')}
      ${legend[layer]?`<div class="map-key">${legend[layer]}</div>`:''}
      <footer><button type="button" data-toggle="mini" aria-pressed="${!mini.hidden}">${text('小地图','Minimap')}</button><button type="button" data-toggle="night" aria-pressed="${night}">${text('夜景','Night')}</button></footer>`;
    canvas.title=text('点击定位，也可用方向键移动。金色为己方城市，白色为其他城市。','Click to locate or use arrow keys. Gold marks your cities, white marks others.');
    canvas.setAttribute('aria-label',canvas.title);
    mini.querySelector('button').setAttribute('aria-label',text('收起小地图','Close minimap'));
  }
  trigger.onclick=()=>{if(isActive()){labels();show(menu.hidden);}};
  menu.onclick=e=>{
    const button=e.target.closest('button');
    if (!button) return;
    const {toggle,layer:choice}=button.dataset;
    if (toggle==='close') {show(false);trigger.focus();return;}
    if (choice) layer=choice;
    if (toggle==='night') night=!night;
    if (toggle==='mini') {mini.hidden=!mini.hidden;show(false);}
    labels();schedule();
    if (!menu.hidden) menu.querySelector(choice?`[data-layer="${choice}"]`:`[data-toggle="${toggle}"]`).focus({preventScroll:true});
    else if(!mini.hidden) canvas.focus({preventScroll:true});
    else trigger.focus();
  };
  mini.querySelector('button').onclick=()=>{mini.hidden=true;labels();trigger.focus();};
  canvas.onclick=e=>{
    if (!isActive()) return;
    const r=canvas.getBoundingClientRect();
    const {x,y}=minimapPoint(getState().world,(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height);
    centerAt(x,y);
  };
  canvas.onkeydown=e=>{
    if (!view || !isActive()) return;
    const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if (!delta) return;
    e.preventDefault();
    const w=getState().world,{scale,ox,oy,area}=view;
    const x=Math.floor((area.cx-ox)/scale),y=Math.floor((area.cy-oy)/scale);
    centerAt(clamp(x+delta[0]*3,w.minX,w.minX+w.width-1),clamp(y+delta[1]*3,w.minY,w.minY+w.height-1));
  };
  document.addEventListener('pointerdown',e=>{
    if (!menu.hidden && !menu.contains(e.target) && !trigger.contains(e.target)) show(false);
  });
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape'&&!menu.hidden&&isActive()) {
      e.stopPropagation();show(false);trigger.focus();
    }
  },true);
  window.addEventListener('resize',()=>show(false));
  function draw(g,state,camera) {
    clearTimeout(timer);
    view=camera;
    const w=state.world;
    if (tiles!==w.tiles) {tiles=w.tiles;miniCache=deposits=null;}
    if (coop!==state.military.enabled) {
      coop=state.military.enabled;
      if(!coop && layer==='military'){layer='normal';preview=null;}
      labels();
    } else if (language!==english()) labels();
    if (!mini.hidden) {
      if (!miniCache) {
        miniCache=makeTerrain(w);
        const ratio=clamp(w.width/w.height,.75,2.2);
        canvas.height=Math.round(canvas.width/ratio);
      }
      drawMini(canvas,miniCache,state,camera,current()?.id);
    }
    g.save();
    const {scale,ox,oy,width,height}=camera;
    if (night) {g.fillStyle='#0b1d4b91';g.fillRect(0,0,width,height);}
    if (!state.paused) frozenTime=undefined;
    const clock=state.paused ? (frozenTime ??= state.serverTime) : now();
    const time=reduced.matches ? 0 : clock;
    const animate=plotBuildings(g,state,camera,night,time);
    if (layer!=='normal') {
      if (layer==='minerals' && !deposits) deposits=w.tiles.filter(t=>Object.hasOwn(ores,t.deposit));
      drawLayer(g,state,camera,layer,deposits,english());
      if(layer==='military')drawMissions(g,state,camera,preview,english());
    }
    // Draw only player-visible, server-provided freight. The base renderer already
    // drives movement, so industrial activity needs one extra timer at most.
    let train=false;
    for (const job of state.shipments) {
      const p=trainPosition(job,clock);
      if (!p) continue;
      train=true;
      drawTrain(g,ox+(p.x+.5)*scale,oy+(p.y+.5)*scale,p.angle,clamp(scale*.028,.55,2.2),night);
    }
    g.restore();
    if (animate && !train && !state.paused && !reduced.matches && !document.hidden && isActive()) timer=setTimeout(schedule,180);
  }
  function reset() {
    clearTimeout(timer);
    tiles=miniCache=deposits=view=null;
    frozenTime=preview=undefined;
    layer='normal';night=false;mini.hidden=true;show(false);labels();
    canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
  }
  labels();
  return {draw,reset,
    militaryActive:()=>layer==='military',
    showMilitary(){
      if (!getState()?.military?.enabled) return;
      layer='military';show(false);labels();schedule();
    },
    drawMilitary(draft){preview=draft;schedule();}
  };
}
