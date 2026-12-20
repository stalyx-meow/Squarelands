import { drawLandmarks, drawHonor } from './landmarks.js';
import { installMapExtras } from './map-extras.js';
import { drawFlag } from './flags.js';
import { drawTile, drawBuilding } from '/client/atlas.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const edges = [[-1,0,0,0,0,1],[1,0,1,0,1,1],[0,-1,0,0,1,0],[0,1,0,1,1,1]];
const landColors = {
  plain:'#a6d56b', hill:'#c8d060', plateau:'#e8c36d', mountain:'#879f94',
  river:'#49bdd9', lake:'#48bfd5', ocean:'#3295c5'
};

function mayPan() {
  return !document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')
    && !document.querySelector('dialog[open], .popover:not([hidden])');
}

export function installMap({ getState, current, getSelected, onSelect, isActive, now }) {
  const canvas = document.getElementById('map');
  let planningOverlay;
  const extras = installMapExtras({getState,current,isActive,now,centerAt,schedule});
  const coord = document.getElementById('map-coord');
  const inspector = document.getElementById('tile-panel');
  const g = canvas.getContext('2d', {alpha:false});
  const pointers = new Map();
  let width = 0, height = 0, scale = 52, ox = 0, oy = 0;
  let seed, fitted = false, cursor, tap, selectionKey, overviewTiles, overview;
  let frame, animation;
  const toScreenX = x => ox + (x + .5) * scale;
  const toScreenY = y => oy + (y + .5) * scale;
  const toTile = ({x, y}) => ({x:Math.floor((x-ox)/scale), y:Math.floor((y-oy)/scale)});
  const world = () => getState().world;
  function inside(x, y) {
    const w = world();
    return x >= w.minX && y >= w.minY && x < w.minX+w.width && y < w.minY+w.height;
  }

  // Use actual bounds so the selected cell stays out from under the side panel
  // on desktop and the bottom sheet on phones. The camera remains free to pan.
  function safeArea() {
    const rect = canvas.getBoundingClientRect();
    const hud = document.querySelector('.hud').getBoundingClientRect();
    const nav = document.getElementById('nav').getBoundingClientRect();
    const top = Math.max(0, hud.bottom - rect.top) + 10;
    let bottom = nav.height ? nav.top - rect.top - 10 : height - 10;
    let right = width - 12;
    const panel = document.querySelector('#planning-panel:not([hidden]), #military-plan:not([hidden])') || inspector;
    if (!panel.hidden) {
      const sheet = panel.getBoundingClientRect();
      if (sheet.width > width * .65) bottom = Math.min(bottom, sheet.top - rect.top - 10);
      else if (sheet.width) right = sheet.left - rect.left - 12;
    }
    bottom = Math.max(top + 1, bottom);
    return { left:12, right, top, bottom, cx:(12+right)/2, cy:(top+bottom)/2 };
  }

  function measure() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const ratio = window.devicePixelRatio || 1;
    const w = Math.round(r.width * ratio), h = Math.round(r.height * ratio);
    if (width !== r.width || height !== r.height || w !== canvas.width || h !== canvas.height) {
      ox += (r.width - width) / 2;
      oy += (r.height - height) / 2;
      width = r.width;
      height = r.height;
      canvas.width = w;
      canvas.height = h;
      g.setTransform(w/width, 0, 0, h/height, 0, 0);
      g.imageSmoothingEnabled = false;
      selectionKey = null;
    }
    return true;
  }

  function fitScale(area) {
    return Math.min((area.right-area.left)/world().width, (area.bottom-area.top)/world().height);
  }

  function position(x, y, area) {
    ox = area.cx - (x+.5) * scale;
    oy = area.cy - (y+.5) * scale;
  }

  function constrain(area) {
    const w = world();
    const limit = (offset, start, count, lo, hi) => {
      const size = count * scale;
      const origin = size < hi-lo ? (lo+hi-size)/2 : clamp(offset+start*scale, hi-size, lo);
      return origin - start*scale;
    };
    ox = limit(ox, w.minX, w.width, area.left, area.right);
    oy = limit(oy, w.minY, w.height, area.top, area.bottom);
  }

  function setCenter(x, y) {
    const w = world();
    seed = w.seed;
    fitted = false;
    scale = Math.min(108, Math.max(48, Math.min(60, Math.round(width/26)), width/w.width, height/w.height));
    position(x ?? w.minX+(w.width-1)/2, y ?? w.minY+(w.height-1)/2, safeArea());
  }
  function centerAt(x, y) {
    if (!getState() || !measure()) return;
    setCenter(x, y);
    draw();
  }
  function fitRoute(path) {
    if (!path?.length || !getState() || !measure()) return;
    const area = safeArea();
    let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
    for (const {x,y} of path) {
      left=Math.min(left,x); right=Math.max(right,x);
      top=Math.min(top,y); bottom=Math.max(bottom,y);
    }
    seed=world().seed;
    fitted=false;
    scale=Math.max(fitScale(area),Math.min(60,(area.right-area.left)/(right-left+3),(area.bottom-area.top)/(bottom-top+3)));
    position((left+right)/2,(top+bottom)/2,area);
    draw();
  }
  function centerCity() {
    if (!getState()) return;
    const city = current();
    centerAt(city?.x, city?.y);
  }
  function fitMap() {
    if (!getState() || !measure()) return;
    seed = world().seed;
    fitted = true;
    draw();
  }
  function zoom(factor, anchor) {
    const area = safeArea();
    const x = anchor?.x ?? area.cx, y = anchor?.y ?? area.cy;
    const min = fitScale(area);
    const next = clamp(scale * factor, min, Math.max(108, min));
    ox = x - (x-ox) * next/scale;
    oy = y - (y-oy) * next/scale;
    scale = next;
    fitted = scale <= min;
    schedule();
  }

  function selectionVisible(cell, area) {
    const margin = Math.min(scale/2+10, (area.right-area.left)/2, (area.bottom-area.top)/2);
    const x = toScreenX(cell.x), y = toScreenY(cell.y);
    ox += clamp(x, area.left+margin, area.right-margin) - x;
    oy += clamp(y, area.top+margin, area.bottom-margin) - y;
  }

  // Overview of very large expanded worlds uses a cached pixel per tile.
  // At play scale only the visible rectangle is visited, regardless of map size.
  function terrain(w) {
    g.fillStyle = '#295776';
    g.fillRect(0, 0, width, height);
    const x0 = Math.max(w.minX, Math.floor(-ox/scale));
    const y0 = Math.max(w.minY, Math.floor(-oy/scale));
    const x1 = Math.min(w.minX+w.width, Math.ceil((width-ox)/scale));
    const y1 = Math.min(w.minY+w.height, Math.ceil((height-oy)/scale));
    if ((x1-x0)*(y1-y0) > 18000) {
      if (overviewTiles !== w.tiles) {
        overview = document.createElement('canvas');
        overview.width = w.width;
        overview.height = w.height;
        const pixels = overview.getContext('2d');
        for (const tile of w.tiles) {
          pixels.fillStyle = landColors[tile.terrain];
          pixels.fillRect(tile.x-w.minX, tile.y-w.minY, 1, 1);
        }
        overviewTiles = w.tiles;
      }
      g.drawImage(overview, ox+w.minX*scale, oy+w.minY*scale, w.width*scale, w.height*scale);
    } else {
      for (let y=y0; y<y1; y++) for (let x=x0; x<x1; x++) {
        const index = (y-w.minY)*w.width + x-w.minX;
        drawTile(g, w.tiles[index], ox+x*scale, oy+y*scale, scale, scale,
          (dx,dy) => inside(x+dx,y+dy) ? w.tiles[index+dy*w.width+dx].terrain : undefined);
      }
    }
    g.strokeStyle = '#193d55';
    g.lineWidth = 3;
    g.strokeRect(ox+w.minX*scale, oy+w.minY*scale, w.width*scale, w.height*scale);
  }

  function territories(state) {
    const colors = new Map(state.cities.map(city => [city.id, state.profiles[city.owner]?.color ||
      (city.owner === state.user.id ? '#ffca43' : '#bcddfa')]));
    for (const [key, id] of Object.entries(state.claims)) {
      const [x, y] = key.split(',').map(Number);
      const px = ox + x*scale, py = oy + y*scale;
      if (px < -scale || py < -scale || px > width || py > height) continue;
      const color = colors.get(id);
      if (!color) continue;
      g.fillStyle = color+'38';
      g.fillRect(px, py, scale, scale);
      g.beginPath();
      for (const [dx,dy,ax,ay,bx,by] of edges) {
        if (state.claims[`${x+dx},${y+dy}`] === id) continue;
        g.moveTo(px+ax*scale, py+ay*scale);
        g.lineTo(px+bx*scale, py+by*scale);
      }
      g.strokeStyle = '#1f3045cb';
      g.lineWidth = clamp(scale*.11, 1.5, 6);
      g.stroke();
      g.strokeStyle = color;
      g.lineWidth = clamp(scale*.065, 1, 4);
      g.stroke();
    }
  }

  function rails(network) {
    const size = Math.max(2, scale*.18);
    for (const key of Object.keys(network)) {
      const [x,y] = key.split(',').map(Number);
      const cx = toScreenX(x), cy = toScreenY(y);
      if (cx < -scale || cy < -scale || cx > width+scale || cy > height+scale) continue;
      for (const [dx,dy] of [[1,0],[0,1]]) {
        if (!network[`${x+dx},${y+dy}`]) continue;
        g.beginPath();
        g.moveTo(cx, cy);
        g.lineTo(cx+dx*scale, cy+dy*scale);
        g.strokeStyle = '#664331';
        g.lineWidth = size*1.45;
        g.setLineDash([size*.4, size*.45]);
        g.stroke();
        g.setLineDash([]);
        g.strokeStyle = '#364454';
        g.lineWidth = size;
        g.stroke();
        g.strokeStyle = '#e2e6df';
        g.lineWidth = size*.72;
        g.stroke();
        g.strokeStyle = '#364454';
        g.lineWidth = size*.36;
        g.stroke();
      }
      g.fillStyle = '#364454';
      g.fillRect(cx-size/2,cy-size/2,size,size);
      g.fillStyle = '#e2e6df';
      g.fillRect(cx-size/4,cy-size/4,size/2,size/2);
    }
  }

  function towns(state) {
    for (const city of state.cities) {
      const mine = city.owner === state.user.id;
      for (const b of [city, ...city.buildings]) {
        const x = toScreenX(b.x), y = toScreenY(b.y);
        if (x < -scale || x > width+scale || y < -scale || y > height+scale) continue;
        if (b.readyAt) g.globalAlpha = .6;
        drawBuilding(g, b === city ? 'city' : b.type, x, y, scale*(b === city ? 1.1 : .93), b.level, mine);
        if (b.readyAt) {
          g.globalAlpha = 1;
          g.strokeStyle = '#67461a';
          g.lineWidth = 2;
          g.setLineDash([4,3]);
          g.strokeRect(x-scale*.46,y-scale*.46,scale*.92,scale*.92);
          g.setLineDash([]);
        }
      }
      if (scale < 18) continue;
      // Keep the label above the entire 3×3 core, leaving the neighboring
      // plots free for construction, railway and selection markers.
      const x = toScreenX(city.x), y = toScreenY(city.y) - scale*1.5 - 16;
      if (x < -110 || x > width+110 || y < -12 || y > height+12) continue;
      g.textAlign = 'center';
      g.font = `bold ${scale<32 ? 11 : 13}px system-ui, sans-serif`;
      const flag = scale >= 32 && (state.profiles[city.owner]?.flag || state.alliances.find(a=>a.flag && a.members.includes(city.owner))?.flag);
      const flagSpace = flag ? 23 : 0;
      const max = Math.min(scale*3-4, 220)-18-flagSpace;
      const level = scale < 32 ? '' : `  Lv.${city.level}`;
      const letters = Array.from(city.name);
      let title = city.name + level;
      while (letters.length > 1 && g.measureText(title).width > max) {
        letters.pop();
        title = letters.join('') + '…' + level;
      }
      const length = Math.min(max, Math.ceil(g.measureText(title).width))+18+flagSpace;
      g.fillStyle = '#1b3049ef';
      g.beginPath();
      g.roundRect(x-length/2, y-11, length, 22, 5);
      g.fill();
      g.fillStyle = mine ? '#ffe39c' : '#e8f4ff';
      if (flag) drawFlag(g,flag,x-length/2+7,y-6,18,12);
      g.fillText(title, x+flagSpace/2, y+5, length-14-flagSpace);
      if(scale>=32 && state.seasons?.badges[city.owner])drawHonor(g,state.seasons.badges[city.owner],x+length/2,y);
    }
  }

  function shipments(state) {
    const time = now();
    let moving = false;
    for (const job of state.shipments) {
      if (job.status !== 'transit' || !job.path?.length) continue;
      const path = job.path;
      g.strokeStyle = '#ffe792';
      g.lineWidth = 2;
      g.setLineDash([5,4]);
      g.beginPath();
      for (const p of path) g.lineTo(toScreenX(p.x), toScreenY(p.y));
      g.stroke();
      g.setLineDash([]);
      const progress = clamp((time-job.departAt)/Math.max(1, job.arriveAt-job.departAt), 0, 1);
      const index = progress*(path.length-1), a=path[Math.floor(index)], b=path[Math.ceil(index)];
      const fraction = index-Math.floor(index);
      const px = toScreenX(a.x+(b.x-a.x)*fraction), py = toScreenY(a.y+(b.y-a.y)*fraction);
      g.fillStyle = '#21334b';
      g.fillRect(px-5, py-5, 10, 10);
      g.fillStyle = '#ffca43';
      g.fillRect(px-3, py-3, 6, 6);
      moving ||= progress < 1;
    }
    if (moving && !state.paused && isActive() && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      animation = setTimeout(schedule, 80);
    }
  }

  function marker(cell, selected) {
    const x = Math.round(ox + cell.x*scale), y = Math.round(oy + cell.y*scale);
    const size = Math.max(3, Math.round(scale));
    g.fillStyle = selected ? '#fff3a038' : '#ffffff30';
    g.fillRect(x,y,size,size);
    g.strokeStyle = selected ? '#142945' : '#ffffffd9';
    g.lineWidth = selected ? 4 : 2;
    g.strokeRect(x+1,y+1,size-2,size-2);
    if (!selected) return;
    g.strokeStyle = '#ffe265';
    g.lineWidth = 2;
    g.strokeRect(x+1,y+1,size-2,size-2);
    g.fillStyle = '#fff8e1';
    for (const dx of [0, size-3]) for (const dy of [0, size-3]) g.fillRect(x+dx-1, y+dy-1, 5, 5);
  }

  function draw() {
    clearTimeout(animation);
    const state = getState();
    if (!state || !measure()) return;
    const area = safeArea(), w = state.world, selected = getSelected();
    if (seed !== w.seed) setCenter(current()?.x, current()?.y);
    if (fitted) {
      scale = fitScale(area);
      position(w.minX+(w.width-1)/2, w.minY+(w.height-1)/2, area);
    }
    const key = selected && `${selected.x},${selected.y}`;
    if (selected && key !== selectionKey) selectionVisible(selected, area);
    selectionKey = key;
    constrain(area);
    terrain(w);
    territories(state);
    rails(state.rails);
    towns(state);
    shipments(state);
    extras.draw(g,state,{width,height,ox,oy,scale,area});
    drawLandmarks(g,state,toScreenX,toScreenY,scale,width,height);
    planningOverlay?.(g,toScreenX,toScreenY,scale);
    const hover = cursor && !pointers.size && isActive() ? toTile(cursor) : null;
    if (hover && inside(hover.x, hover.y)) marker(hover, false);
    if (selected && inside(selected.x,selected.y)) marker(selected, true);
    const point = hover && inside(hover.x,hover.y) ? hover : toTile({x:area.cx,y:area.cy});
    const label = `${point.x}, ${point.y}`;
    if (coord.textContent !== label) coord.textContent = label;
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = null; draw(); });
  }

  function local(event) {
    const rect = canvas.getBoundingClientRect();
    return {x:event.clientX-rect.left, y:event.clientY-rect.top};
  }
  function pinch() {
    const [a,b] = pointers.values();
    return {x:(a.x+b.x)/2, y:(a.y+b.y)/2, distance:Math.max(1, Math.hypot(a.x-b.x,a.y-b.y))};
  }
  canvas.onpointerdown = e => {
    if (e.button !== 0 || !isActive() || pointers.size >= 2) return;
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.set(e.pointerId,p);
    tap = pointers.size === 1 ? p : null;
    cursor = null;
  };
  canvas.onpointermove = e => {
    if (!isActive()) return;
    const p = local(e), last = pointers.get(e.pointerId);
    if (!last) {
      if (e.pointerType !== 'touch') {
        const previous = cursor && toTile(cursor), next = toTile(p);
        cursor = p;
        if (previous?.x !== next.x || previous?.y !== next.y) schedule();
      }
      return;
    }
    if (pointers.size === 2) {
      const before = pinch();
      pointers.set(e.pointerId,p);
      const after = pinch();
      zoom(after.distance/before.distance,before);
      ox += after.x-before.x;
      oy += after.y-before.y;
    } else {
      if (tap && Math.hypot(p.x-tap.x,p.y-tap.y) < 6) return;
      tap = null;
      canvas.style.cursor = 'grabbing';
      pointers.set(e.pointerId,p);
      ox += p.x-last.x;
      oy += p.y-last.y;
      schedule();
    }
  };
  canvas.onpointerup = e => {
    if (!pointers.delete(e.pointerId)) return;
    const p = local(e);
    const click = tap && Math.hypot(p.x-tap.x,p.y-tap.y)<6;
    tap = null;
    canvas.style.cursor = '';
    if (!click || !isActive()) return;
    const {x,y} = toTile(p);
    if (!inside(x,y)) return;
    selectionKey = null;
    onSelect(x,y);
    schedule();
  };
  canvas.onlostpointercapture = canvas.onpointercancel = e => {
    if (pointers.delete(e.pointerId)) tap = null;
    canvas.style.cursor = '';
  };
  canvas.onpointerleave = () => {
    if (cursor) { cursor = null; schedule(); }
  };
  canvas.addEventListener('wheel', e => {
    if (!isActive()) return;
    e.preventDefault();
    zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -180,180)*.0018), local(e));
  }, {passive:false});
  document.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || !isActive() || !mayPan()) return;
    const key = e.key.toLowerCase();
    if (['+','=','-'].includes(key)) zoom(key === '-' ? .8 : 1.25);
    else if (['w','a','s','d'].includes(key)) {
      const step = Math.max(16, scale*(e.repeat ? .45 : 1));
      ox += key === 'a' ? step : key === 'd' ? -step : 0;
      oy += key === 'w' ? step : key === 's' ? -step : 0;
      schedule();
    } else return;
    e.preventDefault();
  });
  document.getElementById('center-map').onclick = centerCity;
  document.getElementById('fit-map').onclick = fitMap;
  document.getElementById('zoom-in').onclick = () => zoom(1.25);
  document.getElementById('zoom-out').onclick = () => zoom(.8);
  new ResizeObserver(schedule).observe(canvas);
  function reset() {
    extras.reset();
    clearTimeout(animation);
    cancelAnimationFrame(frame);
    frame = seed = cursor = tap = selectionKey = overview = overviewTiles = null;
    pointers.clear();
    canvas.style.cursor = '';
    fitted = false;
  }
  return {draw, centerCity, centerAt, fitMap, fitRoute, reset,
    showMilitary:extras.showMilitary, militaryActive:extras.militaryActive, drawMilitary:extras.drawMilitary, cellAt:event=>toTile(local(event)),
    drawPlanning(fn){ planningOverlay=fn; schedule(); }};
}
