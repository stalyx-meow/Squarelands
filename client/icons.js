import {drawBuilding} from './atlas.js';

const line = {
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2C6 8 6 16 12 22 18 16 18 8 12 2Z',
  expand: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a6 5 0 0 1 6-5h4a6 5 0 0 1 6 5v2Z',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 5v2',
  eye: 'M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  play: 'M6 4h3v2h3v2h3v2h3v4h-3v2h-3v2H9v2H6z',
  target: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 1v6m0 10v6M1 12h6m10 0h6M11 12h2',
  compass: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M17 7l-3 7-7 3 3-7Z',
  down:'M6 9l6 6 6-6', close:'M6 6l12 12M18 6 6 18', plus:'M4 12h16M12 4v16', minus:'M4 12h16',
  bell:'M12 2v2m-2 17h4M5 11a7 7 0 0 1 14 0v3l2 4H3l2-4Z',
  book:'M2 4q6-1 10 2 4-3 10-2v15q-6-1-10 2-4-3-10-2ZM12 6v15',
  gear:'M10 3h4l1 3 3-1 2 3-1 3 3 1-1 4-3 1v3l-4 1-2-2-3 2-3-2v-3l-4-1v-4l3-1-1-3 4-2 1 1ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  exit:'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5'
};

// Small hand-pixelled navigation sprites, shared by the dock and ledger titles.
const palette = {k:'#292939', d:'#80412e', o:'#c86c36', t:'#e59d4a', y:'#ffca44', w:'#fff2bc', b:'#348aca', c:'#76dcff', v:'#375385', g:'#4e9c4f', l:'#b4db50', r:'#d34639', f:'#ff7855', p:'#a77ac1', s:'#8d9ba3', a:'#dce3d6'};
const sprites = {
  atlas: [
    '     kkkkk     ','   kkccwwckk   ','  kblllgcccbk  ',' kbllggglcccbk ',' kblgggllcbgbk ',
    'kbblglgcccgggbk','kvcbgbbbblgggbk','kvbbccbbllglbbk','kvbcclglbblgbbk','kvbbblllgcbbbvk',
    ' kvbbbglggbbvk ',' kvvvbbggbvvvk ','  kkvvbgbvvkk  ','    kkvvvkk    ','      kkk      '
  ],
  world: [
    '   kk      kk  ','  kwwkk  kkwwk ',' kwwtwwkkwwtwk ',' kglgtwcwwglwk ',' klggtkccwlgwk ',' kwgwtkkctwwtk ',' kwtwtwkctygwk ',' kwcwtwcckwrwk ',' ktcwtccktwrwk ',' ktcckckttrwwk ','kwwwccwtwwwwtk ','kwwkkwwtwwkkwk ',' kk  kkwwk  kk ','       kk      '],
  inventory: [
    '   kkkkkkkk    ','  ktyyyyyyyk   ',' ktowtttttowk  ','ktdddddddddotk ','kyyyyyyyyyyyyk ','kdkkkkkyykkkkk ','ktwttkkyykkttk ','koytokkddkkttk ','ktoytkokkkoytk ','kodtyooytyoyok ','ktodtytyyodytk ','koyyyyyyyyyyok ','kddddddddddddk ',' kkkkkkkkkkkk  '],
  market: [
    '   kkkkkkkk    ','  kffwwffwwk   ','  kfrwwfrwwk   ',' kffwwffwwffk  ',' kfrwwfrwwfrk  ','krrwwrrwwrrwwk ','kdrttdrttdrttk ',' kkdkvsvvkdkk  ','  ktkvlyrkdk   ','  ktkggfrkdk   ',' kyyyyyyyyyyk  ',' kodttototodk  ',' koodootodook  ',' kkkkkkkkkkkk  '],
  logistics: [
    '       a  aa   ','   kkkk akkkkk ','    kk   krrrk ','   ksvk  kcack ','  kkkkkkkkccck ',' ksvvvvsvkkkkk ',' kcyyyysvkvvvk ',' ksywwysvkvvvk ',' ksvyyvsvkvvvk ','krrrrrrrrrrrrrk','kkksskkkkksskk ',' ksvvsksksvvsk ','  kssk   kssk  ','kkkkkkkkkkkkkkk'],
  alliance: [
    '       k       ','     kkykk     ','  kkkyywyytkkk ',' kyytvvcvvyytk ',' kyvvbbbbbvvyk ',' kyvbcbwbbbvyk ',' kykbcwywbbkyk ',' kyvbyyyyybvyk ',' kytbbbybbbtok ','  kyvbbbbbvyk  ','  kotvbbbvtok  ','   kotvvvtok   ','    kootook    ','      kok      ','       k       '],
  messages: [
    '               ','               ',' kkkkkkkkkkkkk ','kwwwwwwwwwwwwtk','ktwwwwwwwwwwttk','kdotwwwwwwttodk','kwoodtwwttdoowk','kwwtoorrroottwk','kwtoddfrfddotwk','ktotwdrdrdwtotk','kttwwwdddwwwttk','ktttttttttttttk',' kkkkkkkkkkkkk ']
};
export function sprite(name) {
  if (name==='military') return '<canvas width="64" height="64" data-art="barracks"></canvas>';
  if (name==='cities') return '<canvas width="64" height="64" data-art="city"></canvas>';
  const paths={};
  sprites[name]?.forEach((row,y)=>[...row].forEach((color,x)=>{
    if (palette[color]) paths[color]=(paths[color]||'')+'M'+x+' '+y+'h1v1h-1z';
  }));
  return '<svg viewBox="0 0 15 15" shape-rendering="crispEdges" aria-hidden="true">'+Object.entries(paths).map(([color,path])=>'<path fill="'+palette[color]+'" d="'+path+'"/>').join('')+'</svg>';
}
export function paintBuildings(root) {
  for (const node of root.querySelectorAll('canvas[data-art]')) {
    drawBuilding(node.getContext('2d'),node.dataset.art,node.width/2,node.height/2,node.width);
  }
}
export function setupIcons(){
  for (const el of document.querySelectorAll('[data-icon]')) {
    el.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.3" fill="'+(el.dataset.icon==='play'?'currentColor':'none')+'"><path d="'+line[el.dataset.icon]+'"/></svg>';
  }
  for (const el of document.querySelectorAll('[data-sprite]')) el.innerHTML=sprite(el.dataset.sprite);
  paintBuildings(document);
}
