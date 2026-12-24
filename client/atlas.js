// All artwork is drawn on a 32-pixel grid once. The cache keys describe the art,
// never the map position, display size or zoom level.
const SIDE = 32;
const sprites = new Map();
const water = new Set(['ocean', 'lake', 'river']);
const minerals = {
  iron: '#8ab4c3', coal: '#454553', copper: '#ed8954', gold: '#ffcf36',
  silver: '#e7f2ff', rare: '#bc8dea', oil: '#44375e'
};
const ink = '#413d46', ivory = '#fff2c8', white = '#fffcdf', wood = '#8b533a';
const redRoof = ['#983e35','#da5034','#f47a41','#ffa952'];
const blueRoof = ['#344965','#40698c','#588fad','#81c7c8'];
const greenRoof = ['#245551','#2e7d6e','#4d9e80','#82c888'];

function sprite(key, draw) {
  let image = sprites.get(key);
  if (!image) {
    image = document.createElement('canvas');
    image.width = image.height = SIDE;
    const g = image.getContext('2d');
    const rect = (x, y, w, h, color) => {
      g.fillStyle = color;
      g.fillRect(x, y, w, h);
    };
    draw(rect);
    sprites.set(key, image);
  }
  return image;
}

function stamp(g, image, x, y, w, h) {
  const smoothing = g.imageSmoothingEnabled;
  const small = w < 24;
  if (small !== smoothing) g.imageSmoothingEnabled = small;
  const left = Math.round(x), top = Math.round(y);
  g.drawImage(image, left, top, Math.round(x + w) - left, Math.round(y + h) - top);
  if (small !== smoothing) g.imageSmoothingEnabled = smoothing;
}

// Stable decoration variants even for negative world coordinates.
function variant(x, y) {
  let n = Math.imul(x, 73856093) ^ Math.imul(y, 19349663);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return (n ^ (n >>> 16)) & 31;
}
function random(seed) {
  let n = (seed + 1) * 678901;
  return max => {
    n ^= n << 13;
    n ^= n >>> 17;
    n ^= n << 5;
    return (n >>> 0) % max;
  };
}

function tree(r, x, y, tall = false, round = false) {
  const dark = '#226346', mid = tall ? '#328255' : '#46984b';
  const light = tall ? '#61af58' : '#79bb4f';
  r(x-3,y-1,9,2,'#38684155');
  r(x-1,y-5,2,5,'#6a4932');
  r(x-1,y-3,1,2,'#c68a45');
  if (round) {
    r(x-4,y-9,9,6,dark);
    r(x-5,y-8,11,4,dark);
    r(x-4,y-9,8,5,mid);
    r(x-5,y-8,4,3,mid);
    r(x-3,y-11,6,5,mid);
    r(x-2,y-12,4,3,light);
    r(x-4,y-10,6,3,light);
    r(x-3,y-11,3,2,'#acd552');
    r(x-3,y-6,2,1,light);
    r(x+2,y-9,1,2,light);
    return;
  }
  for (let tier=0; tier<(tall ? 3 : 2); tier++) {
    const base = y - 3 - tier * 3, width = (tall ? 5 : 4) - tier;
    for (let i=0; i<=width; i++) {
      const span = width-i;
      r(x-span,base-i,span*2+1,1,dark);
      if (i) r(x-span,base-i,span+Math.ceil(span/2)+1,1,mid);
      if (i >= 2 || !span) r(x-span,base-i,Math.max(1,span),1,light);
    }
    r(x-width+1,base,2,1,mid);
  }
}

function grass(r, rand, terrain) {
  const dry = terrain === 'plateau';
  const base = dry ? '#e8c36d' : terrain === 'hill' ? '#b7cb63' : terrain === 'mountain' ? '#93bc6c' : '#a6d56b';
  r(0,0,SIDE,SIDE,base);
  for (let i=0; i<12; i++) {
    const x=rand(34)-2, y=rand(32), w=rand(7)+4;
    const color=i%2 ? '#fff77a23' : '#65904020';
    r(x,y,w,1,color);
    r(x+2,y+1,w-1,rand(2)+1,color);
  }
  for (let i=0; i<13; i++) {
    const x=rand(30), y=rand(30)+1;
    r(x,y,rand(2)+1,1,i%2 ? '#fff69799' : '#609e4199');
    if (i%4===0) {
      r(x,y-1,1,1,'#609e4166');
      r(x+2,y-1,1,1,'#609e4199');
    }
  }
}

function meadow(r, rand, seed) {
  // Clumps leave patches of open grass between the trees and flower beds.
  if (seed%4 !== 0) {
    const x=rand(18)+4, y=rand(18)+5;
    for (let i=0; i<4; i++) {
      const fx=x+rand(9), fy=y+rand(8);
      r(fx,fy,1,2,'#659e3d');
      r(fx,fy-1,1,1,i%2 ? '#fffcec' : '#ffdf4d');
    }
  }
  if (seed%5 < 2) {
    const x=rand(12)+6, y=rand(9)+14;
    tree(r,x,y,true,seed%3===0);
    if (seed%3!==1) tree(r,x+8,y+rand(4)+2,false,seed%4===0);
    if (seed%4===1) tree(r,x+2,y+7,false);
  } else if (seed%5===2) {
    tree(r,rand(20)+6,rand(14)+14,false,true);
  }
}

const biomeColors = {
  forest:'#63985c', grassland:'#a8ce71', desert:'#e3be77', snow:'#dce7dd', wetland:'#72a996'
};

export function tileColor(tile) {
  if(tile.biome && tile.terrain==='mountain')return tile.biome==='snow'?'#b1c4cd':'#758b82';
  return !water.has(tile.terrain) && biomeColors[tile.biome] || {
    plain:'#a6d56b', hill:'#c8d060', plateau:'#e8c36d', mountain:'#879f94',
    river:'#49bdd9', lake:'#48bfd5', ocean:'#3295c5'
  }[tile.terrain] || '#879f94';
}

function biomeGround(r,rand,base,shade,highlight) {
  r(0,0,SIDE,SIDE,base);
  for(let i=0;i<14;i++) {
    const x=rand(30),y=rand(32),length=rand(7)+2;
    r(x,y,length,1,i%3 ? shade : highlight);
    if(i%4===0)r(x+2,y+1,Math.max(1,length-3),1,shade);
  }
}

function biomeArt(r,terrain,biome,seed) {
  const rand=random(seed);
  if (biome==='forest') {
    biomeGround(r,rand,'#63985c','#447c5a','#91b773');
    for (const [x,y] of [[7,14],[20,13],[12,26],[26,27]]) {
      if(rand(6)===0)continue;
      tree(r,x+rand(5)-2,y+rand(5)-2,rand(3)===0,rand(4)===0);
    }
    r(24,21,3,1,'#d2cc88');r(26,20,1,1,'#f3e6a2');
  } else if (biome==='grassland') {
    biomeGround(r,rand,'#a8ce71','#84ae58','#c4db84');
    for(let i=0;i<15;i++) {
      const x=rand(31),y=rand(30);
      r(x,y,2,1,'#739d4f');r(x+1,y-1,1,1,i%4 ? '#e2d87e' : '#fff2b3');
    }
  } else if (biome==='desert') {
    biomeGround(r,rand,'#e3be77','#c49b63','#f2d999');
    for(let i=0;i<3;i++) {
      const x=rand(23)+2,y=rand(19)+9;
      r(x,y,rand(6)+4,1,'#f5dda3');r(x+2,y+1,7,1,'#c79f69');
    }
    const x=rand(17)+8,y=rand(10)+18;
    if(seed%4===0 && terrain!=='mountain'){
      r(x,y-8,2,11,'#477d5b');r(x-1,y-6,4,1,'#6a9b66');
      r(x-4,y-7,2,5,'#477d5b');r(x-3,y-4,3,2,'#477d5b');
      r(x+3,y-5,2,4,'#477d5b');r(x+1,y-3,3,2,'#477d5b');
      r(x-2,y+3,7,1,'#aa8659');
    }else{
      for(let i=0;i<4;i++){
        r(x-2*i,y+i,4+3*i,1,'#f6d590');
        r(x+3+i,y+i,1+i,1,'#c99661');
      }
    }
  } else if (biome==='snow') {
    biomeGround(r,rand,'#dce7dd','#b8d3d7','#fffdf1');
    for(let i=0;i<13;i++) {
      const x=rand(31),y=rand(31);
      r(x,y,rand(4)+2,1,i%2?'#f8fbf4':'#a6c9cf');
    }
    if(terrain==='mountain') {
      peak(r,10,26,15+rand(5),rand);peak(r,23,28,17+rand(5),rand);
    } else {
      for(const [x,y] of [[7+rand(5),17+rand(8)],[21+rand(5),23+rand(7)]]) {
        if(rand(4)===0)continue;
        tree(r,x,y,true);r(x-5,y-12,11,4,'#f7faf1');r(x-3,y-14,7,2,'#fffef4');
      }
    }
  } else if (biome==='wetland') {
    biomeGround(r,rand,'#72a996','#477d82','#a1c4a3');
    for(let i=0;i<4;i++) {
      const x=rand(21)+1,y=rand(25)+2;
      r(x,y,rand(7)+5,2,'#408d9b');r(x+2,y,3,1,'#88c4bd');
    }
    for(let i=0;i<11;i++) {
      const x=rand(31),y=rand(27)+3;
      r(x,y-3,1,5,'#356d57');r(x+1,y-4,1,4,'#79a76b');
      if(i%3===0)r(x,y-5,1,2,'#a97955');
    }
  }
  // Existing elevation forms remain recognizable beneath the new ecology.
  if(biome!=='snow' && terrain==='mountain') {
    if(seed%3)peak(r,seed%2?23:8,21,10+rand(5),rand);
    peak(r,13+rand(8),25+rand(5),15+rand(7),rand);
  }else if(terrain==='hill'){
    const colors=biome==='snow'?['#89acb8','#b4d2d9','#e5f2f3','#fff']:
      biome==='desert'?['#af7648','#d59656','#f4bf72','#ffdf96']:null;
    hill(r,rand(14)+9,21+rand(7),5+rand(3),colors);
  }else if(terrain==='plateau') {
    const x=2+rand(7),y=18+rand(7),w=17+rand(6);
    const [shade,rim,top]=biome==='snow'?['#7394a4','#a9c6cf','#f4ffff']:
      biome==='desert'?['#ac704a','#d79655','#ffe29b']:['#836751','#bb9968','#c9cf82'];
    for(let i=0;i<w;i++){
      const depth=4+rand(3);
      r(x+i,y,1,depth,shade);r(x+i,y,1,depth-1,i%4?rim:shade);
    }
    r(x+1,y-3,w-2,4,top);r(x+4,y-5,w-8,3,top);
    r(x+3,y-1,w-7,1,'#fff4b4');
  }
}

function hill(r, x, y, size, colors) {
  for (let i=0; i<size; i++) {
    const span = Math.floor(Math.sqrt(size*size-i*i)*1.2);
    r(x-span,y-i,span*2+1,1,colors?.[0]||(i<2 ? '#749743' : '#91ab45'));
    if (i>0) r(x-span,y-i,Math.floor(span*1.45)+1,1,colors?.[1]||'#bad052');
    if (i>1) r(x-span,y-i,span,1,colors?.[2]||'#dada53');
    if (i>=size-3) r(x-span,y-i,span+1,1,colors?.[3]||'#f4e57c');
  }
  if(colors)return;
  r(x-size+2,y-3,3,1,'#efdf70');
  r(x+3,y-2,2,1,'#93b440');
}

function peak(r, x, y, height, rand) {
  const left = 0.58 + rand(20)/100, right = 0.57 + rand(22)/100;
  r(x-Math.floor(height*left),y,Math.floor(height*(left+right))+2,2,'#51786377');
  for (let i=0; i<height; i++) {
    const a=Math.floor(i*left), b=Math.floor(i*right);
    const row=y-height+i+1, split=x-Math.floor(i*.15);
    const snowy=i < height*.34;
    r(x-a,row,a+b+1,1,snowy ? '#c0dfeb' : '#647786');
    r(x-a,row,split-x+a+1,1,snowy ? '#fffef1' : '#aeb5ad');
    if (i > 1) {
      r(x-a,row,Math.floor(a*.35)+1,1,snowy ? '#fffef1' : '#c8cbbc');
      r(x+b-Math.floor(b*.25),row,Math.floor(b*.25)+1,1,snowy ? '#9ec4d8' : '#50657a');
    }
    if (i > height*.32 && i < height*.55) {
      const w=Math.ceil((height*.55-i)*.55);
      r(x-a+1,row,w,1,'#fcfbea');
      r(split,row,w,1,'#bddde8');
    }
    if (i>height*.58 && i<height*.91) {
      r(split-2,row,2,1,'#87959a');
      if (i%3!==0) r(split+Math.floor(b*.44),row,2,1,'#8194a0');
    }
    if (i > height*.8) r(x-a,row,a+b+1,1,'#3459622b');
  }
}

function highland(r, rand) {
  const x=3+rand(5), y=9+rand(7);
  for (let i=0; i<9; i++) {
    const h=rand(3)+6;
    r(x+i*2,y,2,h,'#b97542');
    r(x+i*2,y,1,h-2,i%2 ? '#d89951' : '#e5ab57');
    r(x+i*2,y+h-1,2,1,'#995f3d');
  }
  r(x-2,y-3,22,5,'#d79446');
  r(x-1,y-4,20,6,'#f5ce67');
  r(x+2,y-6,14,5,'#f5ce67');
  r(x,y,17,2,'#ffe488');
  r(x+1,y-3,4,1,'#ffe488');
  r(x+4,y-5,3,1,'#ffe488');
  r(x+9,y-2,2,1,'#e7b155');
  r(x+12,y+4,5,1,'#b97542');
  r(x+2,y+4,4,1,'#eeb469');
}

function sea(r, terrain, rand) {
  const base = terrain==='ocean' ? '#358dd2' : terrain==='river' ? '#45bad7' : '#39a9d4';
  r(0,0,SIDE,SIDE,base);
  for (let i=0; i<14; i++) {
    const x=rand(30), y=rand(30), length=rand(5)+2;
    r(x,y,length,1,i%2 ? '#135f9c29' : '#8decf64d');
    if (i%3===0) {
      r(x+2,y+1,length-1,1,'#d9fffca8');
      r(x+length+2,y,1,1,'#d9fffcb0');
    }
  }
}

function terrainArt(r, terrain, seed) {
  const rand = random(seed);
  if (water.has(terrain)) {
    sea(r, terrain, rand);
    return;
  }
  grass(r, rand, terrain);
  if (terrain==='mountain') {
    const left = rand(2);
    peak(r,left ? 23 : 8,21,10+rand(8),rand);
    peak(r,left ? 13 : 19,26,17+rand(7),rand);
    if (seed%2) peak(r,left ? 23 : 8,28,10+rand(3),rand);
    if (seed%3) tree(r,left ? 5 : 26,30,false);
  } else if (terrain==='hill') {
    const x=rand(9)+8;
    hill(r,x,17,rand(3)+7);
    hill(r,x+7,23,rand(2)+6);
    if (seed%3===0) tree(r,x-3,26);
  } else if (terrain==='plateau') {
    highland(r, rand);
    if (seed%4===0) tree(r,5,28,false,true);
  } else meadow(r,rand,seed);
}

// The shore is a separate transparent stamp. Cardinal and diagonal neighbors
// both contribute to the distance bands, so water curves around headlands.
const directions = [[0,-1],[1,0],[0,1],[-1,0],[-1,-1],[1,-1],[1,1],[-1,1]];
function coastMask(neighbors) {
  let mask=0;
  for (let i=0; i<directions.length; i++) {
    const [dx,dy] = directions[i];
    const neighbor = neighbors(dx,dy), terrain=typeof neighbor==='string'?neighbor:neighbor?.terrain;
    if (terrain && !water.has(terrain)) mask |= 1<<i;
  }
  return mask;
}
function shore(r, mask, biome) {
  const wave = [0,0,0,1,1,1,0,0,0,0,-1,-1,0,0,0,0];
  const bands = biome==='snow' ? ['#9bbec7','#d4e6df','#fffdf2','#effaf3','#b7e6e4','#76d6dc','#68daccaa','#69d9c977'] :
    biome==='wetland' ? ['#426f68','#6d9d83','#94b99a','#9ed0ae','#77c4b6','#6cdace','#68daccaa','#69d9c977'] :
    ['#b38c4f','#f8d881','#f9e99c','#dbfff0','#85e4d6','#6cdace','#68daccaa','#69d9c977'];
  for (let y=0; y<SIDE; y++) {
    for (let x=0; x<SIDE; x++) {
      const right=SIDE-1-x, bottom=SIDE-1-y;
      const edge = Math.min(mask&1 ? y+wave[x%16] : SIDE, mask&2 ? right+wave[y%16] : SIDE,
        mask&4 ? bottom+wave[x%16] : SIDE, mask&8 ? x+wave[y%16] : SIDE);
      const corner = Math.min(mask&16 ? x*x+y*y : Infinity, mask&32 ? right*right+y*y : Infinity,
        mask&64 ? right*right+bottom*bottom : Infinity, mask&128 ? x*x+bottom*bottom : Infinity);
      const distance = Math.min(Math.max(0,edge),Math.ceil(Math.sqrt(corner)));
      if (distance<bands.length) r(x,y,1,1,bands[distance]);
    }
  }
}

function riverFlow(r,mask) {
  const dark='#2585af65',lit='#a7eaf09c';
  r(13,13,6,6,dark);r(15,14,3,2,lit);
  if(mask&1){r(13,0,6,16,dark);r(16,0,2,15,lit);}
  if(mask&2){r(16,13,16,6,dark);r(17,15,15,2,lit);}
  if(mask&4){r(13,16,6,16,dark);r(15,17,2,15,lit);}
  if(mask&8){r(0,13,16,6,dark);r(0,16,15,2,lit);}
}

function ore(r, color) {
  r(4,10,24,14,ink);
  r(8,6,16,22,ink);
  r(8,13,16,8,color);
  r(12,10,9,14,color);
  r(11,11,7,4,'#ffffffc9');
  r(17,18,7,3,'#22243966');
}

export function drawTile(g, t, x, y, w, h=w, neighbors=null, modern=t.elevation!=null) {
  const {terrain, deposit, biome} = t;
  const seed=variant(t.x,t.y);
  const art=(r,v)=>biome && !water.has(terrain)?biomeArt(r,terrain,biome,v):terrainArt(r,terrain,v);
  const image = sprite(terrain+(biome||'')+seed,r=>art(r,seed));
  if (w>h*1.25) {
    // Wide inspector thumbnails extend the landscape instead of stretching it.
    const center=x+(w-h)/2;
    g.save();
    g.beginPath();
    g.rect(x,y,w,h);
    g.clip();
    for (let i=-Math.ceil(w/h/2); i<=Math.ceil(w/h/2); i++) {
      const v = variant(t.x+i,t.y);
      stamp(g,sprite(terrain+(biome||'')+v,r=>art(r,v)),center+h*i,y,h,h);
    }
    g.restore();
  } else {
    stamp(g,image,x,y,w,h);
    if (modern && neighbors && terrain==='river' && w>=12) {
      let mask=0;
      for (let i=0;i<4;i++) {
        const [dx,dy]=directions[i],neighbor=neighbors(dx,dy);
        const neighborTerrain=typeof neighbor==='string'?neighbor:neighbor?.terrain;
        if(neighborTerrain && water.has(neighborTerrain))mask|=1<<i;
      }
      if(mask)stamp(g,sprite('river-flow'+mask,r=>riverFlow(r,mask)),x,y,w,h);
    }
    if (neighbors && water.has(terrain)) {
      const mask=coastMask(neighbors);
      if (mask) {
        const adjacent=neighbors(0,-1)?.biome || neighbors(1,0)?.biome || neighbors(0,1)?.biome || neighbors(-1,0)?.biome;
        const shoreBiome=adjacent==='snow'||adjacent==='wetland'?adjacent:'';
        stamp(g,sprite('shore'+mask+shoreBiome,r=>shore(r,mask,shoreBiome)),x,y,w,h);
      }
    }
    if (w>=20) {
      g.fillStyle='#193a3622';
      g.fillRect(Math.round(x),Math.round(y),Math.round(x+w)-Math.round(x),1);
      g.fillRect(Math.round(x),Math.round(y),1,Math.round(y+h)-Math.round(y));
    }
  }
  if (minerals[deposit] && w>17) {
    const size=Math.min(26,Math.max(10,h*.34));
    stamp(g,sprite('ore'+deposit,r=>ore(r,minerals[deposit])),x+w-size,y+h-size,size,size);
  }
}

function box(r, x, y, width, height, fill, shadow) {
  r(x,y,width,height,ink);
  r(x+1,y+1,width-2,height-2,fill);
  if (shadow) {
    r(x+width-3,y+1,2,height-2,shadow);
    r(x+1,y+height-2,width-2,1,shadow);
  }
}

function roof(r, x, y, width, height, colors) {
  const [dark, tiles, lit, edge] = colors;
  for (let i=0; i<height; i++) {
    const inset=height-i-1;
    const w=width-2*inset;
    r(x+inset,y+i,w,1,ink);
    if (!i || i===height-1) continue;
    r(x+inset+1,y+i,w-2,1,dark);
    r(x+inset+1,y+i,Math.ceil((w-2)*.68),1,i%3 ? tiles : lit);
    r(x+inset+1,y+i,Math.ceil((w-2)*.32),1,lit);
    r(x+inset+1,y+i,1,1,edge);
  }
}

function flag(r, x, top, colors) {
  r(x,top,1,7,ink);
  r(x+1,top+1,7,3,colors[0]);
  r(x+1,top,6,3,colors[2]);
  r(x+1,top,3,1,'#ffe773');
  r(x+4,top+1,4,2,colors[1]);
  r(x+6,top+2,3,1,colors[1]);
}

function castle(r, colors) {
  flag(r,15,0,colors);
  box(r,10,12,12,11,'#fff7d8','#99a4a2');
  roof(r,8,5,16,9,colors);
  for (const x of [13,17]) r(x,15,2,3,'#49576b');
  // Central curtain wall and arched bridge gate.
  box(r,4,19,24,10,'#d9dcca','#8896a6');
  for (let x=5; x<27; x+=4) {
    r(x,18,3,2,ink);
    r(x+1,19,2,2,white);
  }
  r(11,24,10,5,ink);
  r(12,22,8,6,ink);
  r(13,21,6,7,ink);
  r(13,24,6,4,'#744137');
  r(14,23,4,5,'#874933');
  r(14,23,1,5,'#b86b3c');
  r(17,23,1,5,'#b86b3c');
  r(14,25,4,1,'#e6a73c');
  r(12,29,8,1,'#decfb6');
  for (const x of [2,22]) {
    box(r,x,16,8,13,'#fff6d1','#97a6af');
    r(x+1,17,6,2,'#c6bca2');
    r(x+3,20,2,4,'#344054');
    r(x+1,24,2,1,'#d8c8a6');
    r(x+4,25,2,1,'#c4b997');
    r(x,27,8,1,'#78899a');
    r(x+1,27,4,1,'#c5baa6');
    roof(r,x-2,10,12,8,colors);
    r(x+3,9,2,2,'#ffe865');
  }
}

function windows(r, x, y, count) {
  for (let i=0; i<count; i++) {
    const xx=x+i*5;
    r(xx,y,3,4,'#584849');
    r(xx,y,2,3,'#528995');
    r(xx,y,2,1,'#c5eff2');
    r(xx,y+4,3,1,white);
  }
}

function house(r, type, colors) {
  const warehouse=type==='warehouse';
  if (warehouse) colors=greenRoof;
  box(r,4,13,24,15,ivory,'#c69360');
  r(5,16,22,2,'#deac70');
  r(22,6,4,6,ink);
  r(23,7,2,5,wood);
  roof(r,2,7,28,10,colors);
  if (warehouse) {
    box(r,8,18,16,10,wood,'#603f32');
    for(let x=10; x<23; x+=3) r(x,19,1,8,'#c58a47');
    r(9,21,14,1,ink);
    box(r,21,23,8,6,'#e4a44e',wood);
    r(24,24,1,4,wood);
  } else {
    for (const x of [5,11,19,25]) r(x,17,1,10,wood);
    windows(r,7,19,1);
    windows(r,21,19,1);
    box(r,13,19,6,9,wood,'#653e36');
    r(17,23,1,1,'#f9d25b');
  }
}

const steel='#7591a5', shine='#c5e5e3', slate='#405877', brass='#f7ad39';

// Small motifs share an outline palette so they stay legible at map scale.
const pigments = {
  '#':ink, w:white, i:ivory, m:steel, d:slate, l:shine, t:wood,
  g:brass, y:'#ffeb74', r:'#ce4835', o:'#ff7e41', b:'#47ade2'
};
function motif(r,x,y,rows) {
  rows.forEach((row,j)=>{
    for (let i=0; i<row.length; i++) {
      if (row[i]!=='.') r(x+i,y+j,1,1,pigments[row[i]]);
    }
  });
}

function field(r,vegetables) {
  box(r,2,10,28,18,wood,'#5f4237');
  // Parallel furrows with a small stagger in the grain heads.
  for (let x=4; x<=24; x+=5) {
    r(x,11,4,15,'#bb783d');
    if (vegetables) {
      for (let y=9;y<26;y+=6) {
        r(x,y,4,4,'#305841');
        r(x-1,y+1,5,2,'#4f973c');
        r(x,y-1,3,3,'#a1d83e');
        r(x,y,2,1,'#e1ef62');
        r(x+2,y+2,2,2,'#ef7936');
      }
    } else {
      r(x,9,4,16,'#e8a72a');
      for (let y=8;y<25;y+=4) {
        r(x,y,1,4,'#fff088');
        r(x+1,y+1,2,3,'#ffd33b');
        r(x+2,y,2,1,'#ffe46c');
        r(x+3,y+2,1,2,'#c98329');
      }
    }
  }
  r(3,25,26,1,ink);
  r(3,24,26,1,'#ffd591');
  for (const x of [3,15,27]) {
    r(x-1,22,3,6,wood);
    r(x,22,1,5,'#fdd184');
  }
  // The scarecrow overlooks the back row.
  motif(r,3,2,[
    '....####....','...#gggg#...','...#yyyy#...','.##########.',
    '...#i##i#...','...#iiii#...','..########..','##rorrrror##',
    '..###rr##...','....#oo#....','....####....','.....tt.....','.....tt.....'
  ]);
}

function pasture(r,colors) {
  box(r,2,12,28,16,'#9fc64d','#60993b');
  box(r,4,9,15,11,'#d3613a','#983e35');
  roof(r,2,4,19,8,colors);
  box(r,8,12,7,8,white,ivory);
  r(10,13,3,6,wood);
  r(9,14,5,1,ivory);
  for (const x of [4,10,16,22,28]) r(x,22,2,6,wood);
  r(3,24,26,1,ivory);
  r(3,25,26,1,wood);
  motif(r,14,13,[
    '........#...#..','..######tw#wt#.','.#wwww###www#..','#www##www#w###.',
    '#iww##www#www#.','#iiwwwww#roog#.', '.#m####m#.###..','.#w#..#w#......',
    '.###..###......'
  ]);
}

function grove(r,park) {
  for (const [x,y] of [[15,16],[22,19],[8,21],[14,23]]) tree(r,x,y,!park,park);
  if (park) {
    // Two-tier fountain with a pair of flower beds.
    box(r,8,22,16,6,shine,steel);
    r(9,23,14,2,'#349aca');
    r(14,17,4,7,ink);
    r(15,17,2,7,ivory);
    box(r,11,15,10,5,'#7ee0fa',steel);
    r(15,11,2,5,'#6ee2f7');
    r(14,12,4,1,white);
    for(const x of [4,25]) {
      r(x-1,24,5,3,'#307745');
      r(x-1,23,2,2,'#f34949');
      r(x+2,24,2,2,'#ffde39');
    }
  } else {
    for (const [x,y] of [[9,19],[4,23],[13,23]]) {
      box(r,x,y,14,6,wood,'#654131');
      r(x+1,y+1,10,1,'#dc9256');
      r(x+1,y+1,4,4,'#f5c77b');
      r(x+2,y+2,2,2,'#a46537');
    }
    motif(r,22,10,['...##..','..#w###','.#wwll#','#t#llm#','#t##mm#','#t#.##.','#t#....','#t#....','#t#....','#t#....']);
  }
}

function excavation(r,type) {
  const color=minerals[type];
  // Angular outcrop cut into three benches.
  for (const [x,y,w] of [[10,4,12],[5,9,22],[2,15,28]]) {
    box(r,x,y,w,12,'#8e9496','#686f80');
    r(x+1,y+1,w-4,2,'#d2d0b9');
    r(x+1,y+3,3,4,'#b7b8ae');
    r(x+w-6,y+4,3,2,'#777783');
  }
  if (type==='quarry') {
    for(const [x,y] of [[11,13],[6,20],[16,20]]) {
      box(r,x,y,10,8,'#b1b7b6',steel);
      r(x+1,y+1,6,2,white);
    }
    motif(r,19,2,[
      '.######.','#wwwwll#','#lllmmm#','#mmmmmd#','.######.',
      '...#t#..','...#t#..','...#t#..','...#t#..','...#t#..','...###..'
    ]);
    return;
  }
  for (const [x,y] of [[13,6],[18,8],[6,12],[22,12]]) {
    r(x,y,4,4,ink);
    r(x,y,3,3,color);
    r(x,y,2,1,white);
  }
  r(7,15,14,12,'#282330');
  for (const x of [5,19]) box(r,x,14,4,14,'#bf7d43',wood);
  box(r,4,13,20,4,'#ecac54',wood);
  r(12,16,3,3,'#ffe160');
  for (let i=0;i<5;i++) {
    r(10-i,25+i,2,1,ink);
    r(16-i,25+i,2,1,ink);
  }
  // Loaded minecart repeats the mineral color of the seam.
  for (const x of [19,26]) r(x,26,3,3,ink);
  box(r,17,21,13,6,steel,slate);
  r(18,20,11,3,ink);
  r(20,18,7,4,ink);
  r(19,21,9,1,color);
  r(21,19,5,3,color);
  r(21,19,2,1,white);
}

function pumpjack(r) {
  box(r,2,24,28,5,steel,slate);
  for (let y=0;y<15;y++) {
    const offset=Math.floor(y/3);
    for (const x of [14-offset,16+offset]) {
      r(x-1,y+10,4,1,ink);
      r(x,y+10,1,1,brass);
    }
  }
  box(r,5,17,7,8,slate,ink);
  r(7,11,2,10,ink);
  for (let i=0;i<20;i++) {
    const y=12-Math.floor(i/3);
    r(4+i,y,1,5,ink);
    r(4+i,y+1,1,2,'#e55f2e');
  }
  r(25,10,1,15,ink);
  box(r,21,4,7,9,'#ef702e','#983e35');
  r(24,13,3,2,ink);
  box(r,14,9,5,5,ivory,steel);
  box(r,22,21,7,5,slate,ink);
}

function clock(r,x,y) {
  motif(r,x,y,['..####..','.#wwww#.','#ww#www#','#ww#www#','#ww###w#','#wwwwww#','.#iiii#.','..####..']);
}

function civic(r,type,colors) {
  if (type==='wall') {
    box(r,2,12,28,15,'#a5b4be',slate);
    for (let y=14;y<26;y+=4) {
      for(let x=3+(y%8===2 ? 3 : 0);x<26;x+=7) {
        r(x,y,6,3,'#828c9c');
        r(x,y,5,2,'#bec9c7');
      }
    }
    for(const x of [2,9,16,23]) box(r,x,8,6,6,'#d6d9ce',steel);
    r(2,14,28,1,slate);
    r(3,14,24,1,white);
    return;
  }
  box(r,3,13,26,15,ivory,'#bf936f');
  roof(r,1,8,30,8,type==='hospital' ? greenRoof : colors);
  windows(r,5,18,1);
  windows(r,24,18,1);
  box(r,10,11,12,17,white,'#d7bc94');
  box(r,13,21,6,7,wood,ink);
  if (type==='hospital') {
    r(9,8,14,4,ink);
    r(10,9,12,2,greenRoof[2]);
    r(14,12,4,8,'#df4134');
    r(12,14,8,4,'#df4134');
  } else {
    roof(r,8,3,16,9,colors);
    clock(r,12,12);
  }
}

function storefront(r,colors) {
  box(r,4,8,24,20,'#f3be76',wood);
  box(r,3,6,26,5,brass,'#be653c');
  for(const x of [6,20]) {
    box(r,x,18,6,7,'#56b9c9',slate);
    r(x+1,19,4,1,white);
    r(x+1,21,1,2,shine);
  }
  box(r,13,18,6,10,wood,ink);
  r(14,19,4,5,shine);
  r(2,13,28,4,ink);
  for(let i=0; i<7; i++) {
    const x=2+4*i;
    r(x,11,4,5,i%2 ? white : colors[2]);
    r(x,15,4,2,i%2 ? ivory : colors[1]);
    r(x+1,17,2,1,i%2 ? '#ce996f' : colors[0]);
  }
  for(const x of [3,22]) {
    box(r,x,24,7,5,'#d8914b',wood);
    r(x+1,23,2,2,'#ed5b31');
    r(x+3,22,2,3,'#639444');
  }
}

function station(r,colors) {
  box(r,5,11,22,12,ivory,wood);
  windows(r,7,16,4);
  roof(r,1,8,30,8,colors);
  clock(r,12,5);
  for(let x=2;x<30;x+=4) r(x,24,2,6,wood);
  for(const y of [25,28]) r(1,y,30,1,ink);
  // Side-on engine with a brass boiler band.
  box(r,4,18,23,9,'#35556c',ink);
  box(r,4,14,10,10,colors[1],colors[0]);
  r(6,16,5,4,shine);
  r(18,19,2,5,brass);
  r(22,15,3,4,ink);
  r(21,14,5,2,ink);
  r(26,21,2,3,'#ffeb74');
  for (const x of [6,13,21]) {
    r(x,24,5,4,ink);
    r(x+1,25,3,2,steel);
  }
}

function airport(r) {
  box(r,3,4,26,25,'#7e9498',slate);
  r(10,5,12,23,'#4b576a');
  for (const x of [9,22]) for (let y=5;y<28;y+=5) r(x,y,1,3,ivory);
  // Top-down aircraft, with a red tail stripe and wing tips.
  motif(r,5,5,[
    '.........####.........','........#wwiw#........','........#wwii#........',
    '........#dddd#........','........#wwim#........','.......##wwim##.......',
    '.....##wwwiiimm##.....','...##wwwiiiiiiimm##...','.##wwwiiiwiiimmimmm##.',
    '#rrwiillwwiimllllimrr#','#rrllm###wiim###mmlrr#','######..#wiim#..######',
    '........#wiim#........','........#wiim#........','........#wiim#........',
    '.......##wiim##.......','......#wwrrooll#......','.....#wllrroollm#.....',
    '.....####woom####.....','.........###..........'
  ]);
  for(const x of [5,25]) for(const y of [6,25]) r(x,y,2,2,'#ffcb37');
}

function turbine(r) {
  box(r,12,25,9,4,shine,steel);
  box(r,14,12,5,14,white,steel);
  // Three tapered turbine blades. A dark underlay keeps the edges
  // visible on pale terrain as well as in the construction menu.
  for (const outline of [true,false]) {
    const pad=outline ? 1 : 0;
    const blade=(x,y,w,h,c)=>r(x-pad,y-pad,w+2*pad,h+2*pad,outline ? ink : c);
    for(let i=0;i<12;i++) {
      const w=i<8 ? 3 : 2, tip=i>9 ? '#e95239' : white;
      blade(15-Math.floor(i/5),13-i,w,1,tip);
      blade(17+i,13+Math.floor(i/3),1,w,tip);
      blade(15-i,13+Math.floor(i*.72),1,w,tip);
    }
  }
  box(r,13,11,7,6,shine,steel);
  r(15,12,3,3,'#f16a3a');
}

function solar(r) {
  motif(r,2,1,['....g....','.g..g..g.','..yyyyy..','..ywwyg..','ggywygggg','..yyygg..','..ygggg..','.g..g..g.','....g....']);
  for(const x of [8,22]) box(r,x,22,4,7,shine,slate);
  for(let y=0;y<16;y++) {
    const x=5-Math.floor(y/4);
    r(x,y+9,25,1,ink);
    if(!y||y===15) continue;
    r(x+1,y+9,23,1,shine);
    if (y%5!==0) {
      for (let i=0;i<4;i++) {
        r(x+2+i*5,y+9,4,1,'#3653a3');
        if (y%5===1||i===1) r(x+2+i*5,y+9,4,1,'#578de2');
      }
    }
  }
}

function waterworks(r) {
  for (const x of [7,16]) box(r,x,13,4,15,shine,slate);
  r(10,21,6,2,slate);
  box(r,4,7,19,11,'#53bee1','#29759b');
  roof(r,3,3,21,6,blueRoof);
  r(6,10,2,6,'#a9eff1');
  motif(r,10,9,['...w...','..www..','..www..','.wwwww.','.wwwwl.','.lwwll.','..lll..']);
  box(r,13,21,17,7,steel,slate);
  box(r,12,19,19,6,'#35afd5','#1592bd');
  r(14,20,9,1,shine);
  r(22,22,6,1,white);
}

function chimney(r,x,y) {
  r(x+3,y-2,4,3,'#ddede5');
  r(x+5,y-3,4,2,white);
  box(r,x,y,6,17,'#c1553b','#903830');
  for (const dy of [3,9]) {
    r(x+1,y+dy,4,3,ivory);
    r(x+4,y+dy,1,3,steel);
  }
  r(x-1,y,8,2,ink);
  r(x,y,6,1,steel);
}

const metals={
  blastFurnace:minerals.iron, copperSmelter:minerals.copper, goldRefinery:minerals.gold,
  silverRefinery:minerals.silver, rareRefinery:minerals.rare
};
function smelter(r,type) {
  const metal=metals[type];
  chimney(r,21,5);
  box(r,3,13,26,15,'#ad5840','#703e38');
  box(r,2,12,28,4,metal,slate);
  // Brick furnace, open firebox and newly cast ingots.
  box(r,7,5,10,10,'#bb643e','#883b31');
  box(r,5,5,14,5,metal,slate);
  box(r,4,13,16,15,'#ed9553','#91392d');
  r(5,14,14,2,'#c75931');
  motif(r,6,16,[
    '...######...','..########..','.##########.','####o#######',
    '###roo###r##','###roo##ro##','##royor#ro##','##royyrooor#',
    '##oyyyyyyo##','##yywywyyo##','############'
  ]);
  for(const [x,y] of [[21,18],[19,23],[24,24]]) {
    r(x,y+1,7,4,ink);
    r(x+1,y,5,3,ink);
    r(x+1,y+2,5,2,metal);
    r(x+2,y+1,3,1,white);
  }
}

function tank(r,x,y,color) {
  box(r,x,y,11,28-y,color,steel);
  r(x+1,y-1,9,2,ink);
  r(x+2,y,7,2,shine);
  r(x+2,y+1,2,25-y,white);
  for (const dy of [3,9]) r(x+1,y+dy,9,1,slate);
}
function refinery(r) {
  chimney(r,5,6);
  box(r,15,5,8,21,steel,slate);
  for(let y=4;y<=16;y+=5) {
    box(r,13,y,12,4,brass,wood);
  }
  tank(r,2,15,ivory);
  tank(r,19,13,'#ee8d32');
  box(r,9,20,14,5,brass,wood);
  r(15,20,2,5,ink);
}

function steelworks(r) {
  chimney(r,4,4);
  chimney(r,13,6);
  box(r,2,14,28,14,'#a44f3e',wood);
  box(r,1,12,30,5,steel,slate);
  // Rolling mill with a hot billet coming out of the furnace.
  box(r,4,17,12,11,'#ef7834','#932d32');
  r(6,19,7,8,'#732e38');
  r(7,21,20,5,ink);
  r(8,22,18,3,'#ee5731');
  r(8,22,12,2,'#ffac26');
  r(8,22,6,1,'#fff296');
  for(const x of [15,20,25]) box(r,x,24,5,5,shine,steel);
  motif(r,19,8,['###########','#wwwwwwllm#','####llmm###','...#llmm#..','...#llmm#..',
    '...#llmm#..','####llmm###','#wwwwwwllm#','###########']);
}

function machineFactory(r) {
  // Sawtooth roof, high windows and a brass gear.
  box(r,3,13,26,15,steel,slate);
  for(const x of [3,12,21]){
    for(let y=0;y<9;y++){
      r(x+8-y,5+y,y+1,1,ink);
      if(y>=2)r(x+9-y,5+y,y-1,1,'#d57835');
    }
    box(r,x,13,9,6,shine,steel);
    r(x+2,14,3,2,white);
  }
  r(5,20,21,5,ink);
  for(const x of [6,10,19,23])r(x,21,3,3,brass);
  motif(r,9,12,['.....####.....','..##.#yy#.##..','.#yy##yy##yg#.','.#yygyyyyyyg#.',
    '..#gyywwyyg#..','###yyw##wyg###','#yywy#dd#yygg#','#ygyy#dd#yygg#',
    '###gyw##yyg###','..#gyyyyygg#..','.#ygyyyggggg#.','.#yg##gg##gg#.',
    '..##.#gg#.##..','.....####.....']);
}

function chipFab(r) {
  for(const x of [5,17]){
    box(r,x,5,10,9,shine,steel);
    for(const y of [7,9])r(x+2,y,5,1,slate);
  }
  box(r,2,11,28,17,white,steel);
  r(3,12,26,4,'#278b84');
  for(const x of [4,24])box(r,x,18,4,7,'#63cfe4',slate);
  for(const p of [12,15,18]){
    r(p,9,2,18,brass);
    r(7,p+2,18,2,brass);
  }
  box(r,9,11,14,14,'#47bc95','#206957');
  box(r,12,14,8,8,steel,slate);
  r(13,15,4,1,shine);
  r(13,15,1,3,white);
  r(19,21,2,2,ivory);
}

function laboratory(r) {
  box(r,4,14,24,14,white,steel);
  roof(r,1,7,30,11,greenRoof);
  for(const x of [6,23])box(r,x,19,4,6,'#62cce9',slate);
  box(r,12,20,8,8,'#278b84',slate);
  r(15,21,1,6,ink);
  r(16,24,1,1,brass);
  // Flask with a narrow neck and a foaming blue reagent.
  motif(r,9,4,['.....b..l.....','...l...b......','....######....','....#wwll#....',
    '....#wllm#....','....#wllm#....','....#wllm#....','...#wwlllm#...','..#wwlllllm#..',
    '..#wlbbllbm#..','.#wlbbbbbbbm#.','.#wbbbwbbbbm#.','#wlbbbbbbdbbm#',
    '#wbbwbbbbddbm#','#wbbbbbbbdddm#','#llbbbbbddddm#','.#lllllllllm#.','.############.']);
}

function nuclearPlant(r) {
  // A turquoise cooling tower behind a domed containment building.
  for (const [x,y] of [[17,3],[20,2],[24,1]]) r(x,y,6,3,white);
  for(let y=0;y<22;y++){
    const inset=Math.floor(Math.sin(y*Math.PI/21)*3);
    r(14+inset,y+6,16-2*inset,1,ink);
    r(15+inset,y+6,14-2*inset,1,steel);
    r(15+inset,y+6,9-inset,1,shine);
    r(16+inset,y+6,2,1,white);
  }
  box(r,13,4,18,5,'#44c8b1','#158579');
  r(15,5,10,1,shine);
  box(r,2,14,17,14,shine,steel);
  motif(r,2,7,['......#####......','....##wlllm##....','..##wwlllllmm##..',
    '.#wwwwllllllmmm#.','.#wwllllllllmmm#.','#wwllllllllllmmm#',
    '#wwllllllllllmmm#','#llmmmmmmmmmmmmm#']);
  box(r,1,15,20,4,'#42ac94','#23756b');
  box(r,16,20,15,8,steel,slate);
  for (const x of [18,22,26]) r(x,22,3,2,white);
  motif(r,4,14,['...#######...','..#yyyyyyg#..','.#yy#yyy#yg#.','#yy###y###yg#',
    '#y####y####g#','#yyyyy#yyyyg#','#yyyy###yyyg#','#yyyyy#yyyyg#',
    '.#yyy###yyg#.','.#yy#####gg#.','..#ggggggg#..','...#######...']);
}

function storageFacility(r,type) {
  if (type==='oilTank'||type==='fuelTank'||type==='granary') {
    const grain=type==='granary', stripe=grain?brass:type==='oilTank'?slate:'#cf5537';
    for (const [x,y] of [[3,7],[16,11]]) {
      box(r,x,y,13,28-y,grain?'#dfb465':shine,steel);
      r(x+2,y+1,2,25-y,white);
      r(x+1,y+6,11,3,stripe);
      r(x+1,25,11,2,slate);
      for(let i=0;i<4;i++)r(x+2+i,y-1-i,9-2*i,1,grain?wood:slate);
      r(x+5,y-5,3,2,ink);
    }
    return;
  }
  house(r,'warehouse',greenRoof);
  box(r,10,9,12,12,type==='battery'?slate:type==='coldStorage'?'#409cc1':'#dc9248',ink);
  const symbol=type==='battery'?['....yy.','...yy..','..yy...','.yyyyy.','...yy..','..yy...','.y.....']:
    type==='coldStorage'?['...w...','.w.w.w.','..www..','wwwwwww','..www..','.w.w.w.','...w...']:
      ['.......','.i.i.i.','iiiiiii','yyyyyyy','ggggggg','.ttttt.','.......'];
  motif(r,12,11,symbol);
}

function powerPlant(r,coal) {
  if (coal) {
    chimney(r,21,5);
    // Cooling tower curves inward around the middle.
    for(let y=0;y<22;y++) {
      const inset=Math.floor(Math.sin(y*Math.PI/21)*3);
      r(3+inset,y+6,16-2*inset,1,ink);
      r(4+inset,y+6,14-2*inset,1,steel);
      r(4+inset,y+6,8-inset,1,shine);
      r(5+inset,y+6,2,1,white);
    }
    box(r,2,5,18,4,steel,slate);
    box(r,2,25,18,4,steel,slate);
  } else {
    tank(r,3,10,brass);
    box(r,6,5,5,6,steel,slate);
    box(r,15,8,7,13,steel,slate);
    box(r,12,5,13,5,brass,wood);
    r(6,16,5,7,'#ab4c31');
  }
  box(r,12,13,18,15,steel,slate);
  r(14,15,14,11,ink);
  motif(r,17,15,['...#yyyy.','...yyyg..','..yyyg...','.yyyg....','.yyyyyyy.',
    '...gyyy..','...yyy...','..yyg....','..yg.....','.yg......','.g.......']);
}

function loaf(r,x,y) {
  motif(r,x,y,[
    '...############...', '..#oywwyyywwyyo#..', '.#oyywwyyywwyyyo#.',
    '#oyyyywwyyywwyyyo#','#gygggggggggggggg#','#gggggggggggggggg#',
    '#oggggggggggggggo#','.toooooooooooooot.','..##############..'
  ]);
}

function stapleMill(r) {
  chimney(r,21,5);
  // The mill's grain silo rises above the bakery.
  box(r,3,7,11,21,'#e9bd70',wood);
  roof(r,2,3,13,6,greenRoof);
  r(5,9,2,16,ivory);
  for (const y of [11,24]) r(4,y,9,2,wood);
  box(r,10,16,19,12,ivory,wood);
  roof(r,8,10,23,8,greenRoof);
  windows(r,6,18,1);
  loaf(r,11,16);
}

function meatPlant(r) {
  chimney(r,21,5);
  box(r,3,13,26,15,shine,steel);
  roof(r,1,7,30,10,redRoof);
  for(let x=4;x<26;x+=6) r(x,14,3,2,white);
  windows(r,6,18,1);
  // A smoked ham with a pale bone, like the processed meat trade icon.
  motif(r,10,13,[
    '.....######.......','...##ooooor##.....','..#ooiiiooorr#....',
    '.#ooiiooooorr#....','#ooiioooorrrrt#...','#ooooooorrrrt#....',
    '#ooiioorrrrt#.....','#ooooorrrrt#w##...','#rooorrrtt#iwww##.',
    '.#rrrrtt##.#iiww#.', '..######....#iwwi#','.............####.'
  ]);
}

function workshop(r,food) {
  chimney(r,6,4);
  box(r,4,16,24,12,ivory,wood);
  roof(r,2,10,28,8,food ? redRoof : blueRoof);
  if (food) {
    // Baker's loaf under a warm striped canopy.
    for(let x=4;x<26;x+=6) r(x,15,3,2,ivory);
    loaf(r,7,17);
  } else {
    for(const [x,y,color] of [[7,18,'#bd6ad8'],[13,15,'#43b79b'],[19,17,'#ef5451']]) {
      box(r,x,y,6,10,color,wood);
      r(x+1,y+1,4,1,white);
      r(x+1,y+2,1,6,'#ffffff99');
      r(x+1,y+8,4,1,brass);
    }
  }
}

function architecture(r, type, colors, level) {
  r(3,26,27,3,'#30353966');
  r(6,29,21,1,'#30353944');
  if (type==='city') castle(r,colors);
  else if (type==='farm'||type==='vegetableFarm') field(r,type==='vegetableFarm');
  else if (type==='ranch') pasture(r,colors);
  else if (type==='lumber'||type==='park') grove(r,type==='park');
  else if (type==='oil') pumpjack(r);
  else if (Object.hasOwn(minerals,type)||type==='quarry') excavation(r,type);
  else if (type==='school'||type==='hospital'||type==='wall') civic(r,type,colors);
  else if (type==='mall') storefront(r,colors);
  else if (type==='barracks') {
    flag(r,13,1,redRoof);
    box(r,3,13,26,15,ivory,'#af8d71');
    roof(r,1,7,30,10,greenRoof);
    windows(r,5,19,5);
    box(r,11,14,10,14,'#dfa056','#ad6443');
    roof(r,8,9,16,8,greenRoof);
    r(13,22,6,6,ink); r(14,23,4,4,wood);
    r(13,17,6,4,ink); r(14,17,4,4,'#b03033');
    r(15,18,2,2,'#ffdc65');
    for (const x of [2,26]) box(r,x,22,4,6,'#fbd38e',wood);
  }
  else if (type==='armory') {
    box(r,21,2,6,18,'#ac7866','#78433a');
    for (const y of [4,8]) r(22,y,4,2,'#ffd79c');
    box(r,3,13,26,15,'#b6c6ce','#647491');
    roof(r,1,7,30,10,blueRoof);
    windows(r,6,19,4);
    box(r,11,17,10,11,'#ffac52','#c35532');
    r(13,20,6,8,ink); r(14,23,4,4,'#ff6942'); r(15,24,2,3,'#ffdd66');
    r(2,21,8,7,ink); r(3,22,6,4,'#7089a8'); r(3,22,6,1,white);
    r(20,21,10,3,ink); r(23,24,4,3,ink);r(21,27,8,1,ink);r(21,21,8,1,'#8594a4');
  }
  else if (type==='station') station(r,colors);
  else if (type==='airport') airport(r);
  else if (type==='wind') turbine(r);
  else if (type==='solar') solar(r);
  else if (type==='waterworks') waterworks(r);
  else if (['battery','oilTank','fuelTank','granary','coldStorage','foodStorage'].includes(type)) storageFacility(r,type);
  else if (type==='refinery') refinery(r);
  else if (type==='steelworks') steelworks(r);
  else if (type==='machineFactory') machineFactory(r);
  else if (type==='chipFab') chipFab(r);
  else if (type==='laboratory') laboratory(r);
  else if (type==='nuclearPlant') nuclearPlant(r);
  else if (type==='thermal'||type==='generator') powerPlant(r,type==='thermal');
  else if (type==='stapleMill') stapleMill(r);
  else if (type==='meatPlant') meatPlant(r);
  else if (type==='foodworks'||type==='textile') workshop(r,type==='foodworks');
  else if (Object.hasOwn(metals,type)) smelter(r,type);
  else house(r,type,colors);
  if (level>1) {
    const n=Math.min(level,5);
    r(15-n,27,2*n+1,3,ink);
    for (let i=0; i<n; i++) r(16-n+2*i,28,1,1,'#ffcf33');
  }
}

export function drawBuilding(g, type, cx, cy, size, level=1, mine=true) {
  const rank = Math.min(5,level);
  const image = sprite('building-'+type+'-'+rank+'-'+mine, r=>architecture(r,type,mine ? redRoof : blueRoof,rank));
  stamp(g,image,cx-size/2,cy-size/2,size,size);
}
