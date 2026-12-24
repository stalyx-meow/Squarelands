// All fields sample absolute coordinates. Separate salts keep geology, climate
// and elevation independent of the order in which the map is explored.
export const CHUNK_SIZE=32;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
export function mix(seed,x,y) {
  let n=seed^Math.imul(x,0x9e3779b1)^Math.imul(y,0x85ebca77);
  n=Math.imul(n^(n>>>16),0x7feb352d);
  n=Math.imul(n^(n>>>15),0x846ca68b);
  return (n^(n>>>16))>>>0;
}
const roll=(seed,x,y)=>mix(seed,x,y)/4294967296;

// 2D simplex noise. Translate off lattice vertices, including at world (0,0).
const skew=(Math.sqrt(3)-1)/2, unskew=(3-Math.sqrt(3))/6;
const gx=[1,-1,0,0,.7071,-.7071,.7071,-.7071];
const gy=[0,0,1,-1,.7071,.7071,-.7071,-.7071];
function corner(seed,i,j,x,y){
  const t=.5-x*x-y*y;
  if(t<=0)return 0;
  const g=mix(seed,i,j)&7;
  return t*t*t*t*(gx[g]*x+gy[g]*y);
}
function noise(seed,x,y,scale){
  x=x/scale+7.12;y=y/scale-3.71;
  const s=(x+y)*skew, i=Math.floor(x+s), j=Math.floor(y+s), u=(i+j)*unskew;
  const dx=x-i+u,dy=y-j+u,di=dx>dy?1:0,dj=1-di;
  return 95*(corner(seed,i,j,dx,dy)+corner(seed,i+di,j+dj,dx-di+unskew,dy-dj+unskew)
    +corner(seed,i+1,j+1,dx-1+2*unskew,dy-1+2*unskew));
}
function relief(seed,x,y){
  const a=x+noise(seed^101,x,y,34)*4.2,b=y+noise(seed^102,x,y,33)*4.2;
  const land=noise(seed^103,a,b,51)+.48*noise(seed^104,a,b,23)+.2*noise(seed^105,x,y,10);
  const belt=Math.max(0,noise(seed^106,a,b,40)+.22);
  const ridge=1-Math.min(1,Math.abs(noise(seed^107,a,b,17)));
  // Ranges follow the warped ridgelines. Low basins can fall below sea level.
  return Math.round(490+land*1150+belt*(320+ridge*ridge*1770)+noise(seed^108,x,y,7)*90);
}

// A non-sink discharges into its lowest cardinal neighbour. Counting up to T
// upstream cells only needs a halo of T tiles: if a longer path reaches the
// tile, the path itself already supplies T. Thus adjacent chunks always agree
// on a river, even when they were generated in different sessions.
const FLOW=17, BANK=2, PAD=FLOW+BANK+1, STRIDE=CHUNK_SIZE+2*PAD;
const steps=[-1,1,-STRIDE,STRIDE];
function watershed(seed,left,top){
  const count=STRIDE*STRIDE, heights=new Int16Array(count), out=new Int32Array(count);
  const sources=new Uint8Array(count), flow=new Uint16Array(count),queue=new Int32Array(count);
  out.fill(-1);flow.fill(1);
  for(let i=0;i<count;i++)heights[i]=relief(seed,left+i%STRIDE-PAD,top+Math.floor(i/STRIDE)-PAD);
  for(let y=1;y<STRIDE-1;y++)for(let i=y*STRIDE+1;i<(y+1)*STRIDE-1;i++){
    if(heights[i]<=0)continue;
    let next=i;
    for(const d of steps)if(heights[i+d]<heights[next])next=i+d;
    if(next!==i){out[i]=next;sources[next]++;}
  }
  let end=0;
  for(let i=0;i<count;i++)if(!sources[i])queue[end++]=i;
  for(let j=0;j<end;j++){
    const i=queue[j], next=out[i];
    if(next===-1)continue;
    flow[next]+=flow[i];
    if(--sources[next]===0)queue[end++]=next;
  }
  // Closed basins collect water. Flood only cells that drain into this pit,
  // never over a divide. Tributaries entering a lake meet one flat surface.
  const lakes=new Int16Array(count);
  for(let i=0;i<count;i++){
    if(out[i]!==-1||heights[i]<=0||flow[i]<10)continue;
    let level=heights[i]+95;
    const basin=[i];
    for(const d of steps){
      const n=i+d;
      if(out[n]!==i || heights[n]>level)continue;
      basin.push(n);
      for(const e of steps)if(out[n+e]===n && heights[n+e]<=level)basin.push(n+e);
    }
    // The two-cell flood limit must not leave a low tributary outside a
    // higher lake. Lower the entire surface to its lowest incoming channel.
    for(const cell of basin)for(const d of steps){
      const source=cell+d;
      if(out[source]===cell && !basin.includes(source))level=Math.min(level,heights[source]);
    }
    for(const cell of basin)if(heights[cell]<=level)lakes[cell]=level;
  }
  return {heights,flow,lakes};
}

// Each prospect has a strike, length and a geologically weighted ore. Bounds
// below keep each lens within the 3×3 neighbourhood of prospect cells.
function prospects(seed,left,top){
  const veins=Array.from({length:CHUNK_SIZE**2},()=>null);
  const spacing=6;
  for(let j=Math.floor(top/spacing)-1;j<=Math.floor((top+CHUNK_SIZE-1)/spacing)+1;j++){
    for(let i=Math.floor(left/spacing)-1;i<=Math.floor((left+CHUNK_SIZE-1)/spacing)+1;i++){
      const cx=Math.floor((i+roll(seed^211,i,j))*spacing),cy=Math.floor((j+roll(seed^212,i,j))*spacing);
      const h=relief(seed,cx,cy), dry=noise(seed^312,cx,cy,36)<-.26;
      const richness=h>1500 ? .95 : h>750 ? .78 : .57;
      if(roll(seed^213,i,j)>richness)continue;
      const p=roll(seed^214,i,j);
      const ore=h<780 ? (p<(dry ? .47 : .23)?'oil':p<.55?'coal':p<.81?'iron':p<.95?'copper':'silver')
        : p<.34?'iron':p<.55?'copper':p<.71?'coal':p<.84?'silver':p<.93?'gold':'rare';
      const angle=roll(seed^215,i,j)*Math.PI, a=Math.cos(angle), b=Math.sin(angle);
      const length=2.1+roll(seed^216,i,j)*1.8, thickness=ore==='oil'?1.7:1.05;
      for(let y=Math.max(top,cy-4);y<=Math.min(top+CHUNK_SIZE-1,cy+4);y++){
        for(let x=Math.max(left,cx-4);x<=Math.min(left+CHUNK_SIZE-1,cx+4);x++){
          const u=((x-cx)*a+(y-cy)*b)/length, v=((y-cy)*a-(x-cx)*b)/thickness;
          if(u*u+v*v<.64+.55*roll(seed^217,x,y))veins[(y-top)*CHUNK_SIZE+x-left]=ore;
        }
      }
    }
  }
  return veins;
}

function vegetation(tile,bank){
  const {temperature,elevation,rainfall}=tile;
  tile.biome=temperature<=1?'snow':elevation<770&&bank&&rainfall>=840?'wetland':
    rainfall<430&&temperature>=12?'desert':rainfall>=1120?'forest':'grassland';
  tile.fertility=clamp(Math.round(78-Math.abs(temperature-18)*1.6-Math.abs(rainfall-1150)*.045
    -Math.max(0,elevation-600)*.019+(bank?24:0)),0,100);
}

// A host can change one tile without regenerating the rest of a saved map.
// Keep its local climate and move its elevation into the selected band.
export function changeTerrain(tile,terrain,bank){
  if(tile.terrain===terrain)return;
  tile.terrain=terrain;
  if(tile.elevation==null)return;
  const range={plain:[1,740],hill:[741,1130],plateau:[1131,1580],mountain:[1581,12000]}[terrain];
  if(range){
    tile.elevation=clamp(tile.elevation,...range);
    vegetation(tile,bank);
  }else{
    tile.elevation=terrain==='ocean'?Math.min(0,tile.elevation):Math.max(1,tile.elevation);
    delete tile.biome;delete tile.fertility;
    tile.deposit=null;
  }
}

export function generateChunk(seed,left,top){
  const {heights,flow,lakes}=watershed(seed,left,top), veins=prospects(seed,left,top);
  const tiles=[];
  const fresh=i=>heights[i]>0 && (lakes[i]>0||flow[i]>=FLOW);
  for(let dy=0;dy<CHUNK_SIZE;dy++)for(let dx=0;dx<CHUNK_SIZE;dx++){
    const i=(dy+PAD)*STRIDE+dx+PAD,x=left+dx,y=top+dy;
    const elevation=lakes[i]||heights[i];
    const terrain=elevation<=0?'ocean':lakes[i]?'lake':flow[i]>=FLOW?'river':
      elevation>1580?'mountain':elevation>1130?'plateau':elevation>740?'hill':'plain';
    const land=elevation>0&&!fresh(i), bank=land&&steps.some(d=>fresh(i+d));
    const temperature=Math.round(19+noise(seed^311,x,y,52)*17-Math.max(0,elevation)*.0065);
    const rainfall=Math.max(45,Math.round(950+noise(seed^312,x,y,36)*1120+noise(seed^313,x,y,13)*250+(bank?180:0)));
    const tile={x,y,terrain,deposit:null,elevation,temperature,rainfall};
    if(land){
      vegetation(tile,bank);
      tile.deposit=veins[tiles.length];
    }
    tiles.push(tile);
  }
  return tiles;
}
