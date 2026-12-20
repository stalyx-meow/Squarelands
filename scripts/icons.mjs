// Squarelands town crest. Paint on an integer grid so each browser size keeps crisp edges.
import { mkdirSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const palette = {
  '.': '00000000', '#': '19263f', n: '324566', p: '677091', s: '969bb0',
  m: 'cfb998', c: 'f8dfae', w: 'fff5d5', W: 'fffef2',
  F: 'fff6a1', y: 'ffcf46', o: 'ff9328', r: 'ef4c2d', d: 'b63132', b: '712c38',
  t: '174d68', a: '1b8195', i: '36c2c3', l: '8cedce',
  v: '173f79', u: '1260a4', h: '1682c4', k: '24abda', j: '56cde4',
  e: '376383', f: '61a6bb', q: 'b3e8ec',
  G: '163f43', g: '196551', H: '389343', L: '93c835', Y: 'def166',
  B: '603c42', O: 'db8847', C: 'ffc26b'
};
const rgba = Object.fromEntries(Object.entries(palette).map(([key, hex]) => [key, Buffer.from(hex.padEnd(8, 'f'), 'hex')]));
const pixels = Array.from({ length: 64 }, () => Array(64).fill('.'));
function box(x, y, w, h, color) {
  for (let row = y; row < y + h; row++) pixels[row].fill(color, x, x + w);
}
function paint(x, y, rows) {
  for (const [dy, row] of rows.entries()) {
    for (let dx = 0; dx < row.length; dx++) if (row[dx] !== ' ') pixels[y + dy][x + dx] = row[dx];
  }
}

// Blue hour in the valley, with a stepped rim and two distant ridgelines.
for (const [y, color] of [[0,'v'], [6,'u'], [14,'h'], [22,'k'], [29,'j'], [36,'q'], [46,'g'], [52,'H'], [57,'g']]) {
  box(0, y, 64, 64 - y, color);
}
for (const [x, y] of [[12, 12], [53, 20]]) paint(x - 2, y - 3, [
  '  F  ', '  F  ', ' yWy ', 'FWWWF', ' yWy ', '  F  ', '  F  '
]);
for (const [x, y] of [[20, 6], [7, 19], [56, 11], [45, 16]]) box(x,y,2,2,'q');
paint(0, 23, ['     WWWW', '   WWWWWWW', 'WWWWWWWWWWqq', 'WWWWWWWWWWWWqq', 'qqqqqqqqqqqqqqqqq']);
paint(49, 27, ['       WWWW', '     WWWWWWWW', '  WWWWWWWWWWWWW', 'qqqqqqqqqqqqqqq']);
for (let x = 0; x < 64; x++) {
  const slope = Math.floor(Math.abs(x - (x < 32 ? 3 : 58)) / 2);
  box(x, 33 + slope, 1, 16, 'f');
  box(x, 40 + slope, 1, 9, 'e');
}
const sky = pixels.map(row => row.slice());
for (const row of pixels) row.fill('.');

// Pennant, with a folded fly and a gold finial.
paint(29, 3, [
  ' ####',
  '##yy############',
  '#Fyyn#FFFFFFFFyy######',
  ' #o##yyoooooooyyyoorr#',
  ' ##n#orrrrrrrrddrrr##',
  ' ##n#rrrrrrrrrddrr#',
  ' ##n#rrrrrrrddbbdrr##',
  ' ##n#ddddd#####bbddrr#',
  ' ##n######     #######',
  ' ##n#'
]);
// Keep and roof. Light falls from upper left throughout the scene.
box(19, 25, 26, 21, '#');
box(21, 28, 22, 13, 's');
box(21, 30, 17, 10, 'c');
box(21, 30, 9, 10, 'w');
box(21, 28, 22, 2, 'p');
box(21, 28, 17, 2, 'm');
for (const x of [25, 35]) paint(x, 30, [' ## ', '####', '#nn#', '#nn#', '#oy#', '#yy#', '####']);
for (let step = 0; step < 15; step++) {
  const x = 30 - step, y = 12 + step;
  box(x, y, 64 - 2*x, 3, '#');
  if (step < 2) continue;
  box(x + 2, y, 60 - 2*x, 1, 'd');
  box(x + 2, y, step, 1, 'o');
  box(x + 2, y, Math.ceil(step * 0.48), 1, 'y');
  box(x + 2, y, 2, 1, 'F');
  if (step >= 5) box(31, y, Math.floor(step / 2), 1, 'r');
}
for (const [x, y, c] of [[28,19,'y'], [24,23,'F'], [28,25,'r'], [34,22,'o'], [38,25,'r']]) box(x,y,2,1,c);
box(17, 26, 30, 1, 'b');
box(17, 26, 15, 1, 'r');
box(16, 27, 32, 1, '#');

// Curtain wall, parapet and arched gate.
box(17, 38, 30, 18, '#');
box(18, 40, 28, 14, 'm');
box(18, 41, 28, 10, 'c');
for (const x of [21, 29, 37]) {
  box(x - 1, 36, 7, 5, '#');
  box(x, 38, 5, 3, 'w');
  box(x + 4, 38, 1, 3, 'm');
}
box(18, 41, 28, 1, 'w');
box(18, 42, 28, 1, 'p');
box(18, 43, 28, 1, 'm');
for (const [x, y, color] of [[21, 46, 'w'],[40, 45, 'm'],[22, 50, 'm'],[39, 52, 's']]) box(x,y,3,1,color);
paint(23, 40, [
  '      ######',
  '    ##wwwwww##',
  '   #wwwwwwwwcc#',
  '  #www######ccc#',
  ' #ww##nnnnnn##cs#',
  ' #w##nnnnnnnn##s#',
  '#ww#nn######nn#cs#',
  '#wc#n########n#cs#',
  '#wc#n########n#cs#',
  '#wc#n########n#cs#',
  '#cc#n########n#ss#',
  '#wc#n########n#cs#',
  '#wc#n########n#cs#',
  '#mm#n########n#pp#',
  '##################'
]);
// A pair of square towers with crenellations and turquoise banners.
for (const x of [4, 42]) {
  box(x + 2, 35, 14, 21, '#');
  box(x + 4, 38, 10, 16, 's');
  box(x + 4, 38, 7, 16, 'c');
  box(x + 4, 39, 3, 14, 'w');
  box(x + 3, 52, 12, 2, 'p');
  box(x + 3, 52, 8, 2, 'm');
  box(x + 1, 33, 16, 6, '#');
  box(x, 31, 18, 5, '#');
  box(x, 28, 18, 5, '#');
  for (const dx of [1, 7, 13]) {
    box(x + dx, 30, 4, 4, 'w');
    box(x + dx + 3, 31, 1, 3, 'm');
  }
  box(x + 1, 33, 16, 2, 'c');
  box(x + 1, 33, 11, 2, 'w');
  box(x + 2, 35, 14, 1, 'm');
  box(x + 11, 35, 5, 1, 's');
  box(x + 3, 36, 12, 1, 's');
  box(x + 4, 39, 10, 1, 'm');
  box(x + 4, 43, 2, 1, 'm');
  box(x + 11, 46, 3, 1, 'p');
  box(x + 5, 49, 3, 1, 'm');
  paint(x + 5, 37, [
    '########', '#laaaat#', '#iaaaat#', '#iaFFat#', '#iFyyFt#', '#iFyyFt#',
    '#iaFFat#', '#iaaaat#', ' #iaat# ', '  #it#  ', '   ##   '
  ]);
}
const crest = pixels.map(row => row.slice());
for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
  if (pixels[y][x] === '.') pixels[y][x] = sky[y][x];
}
// Hedges, sunlit grass and the path through the arch.
for (let x = 0; x < 64; x++) {
  const height = [13,15,14,11,11,8,9,6,5,7,5,4,3,4,3,4][Math.min(x, 63-x) >> 1];
  const y = 61 - height;
  box(x, y, 1, height+2, 'G');
  box(x, y+2, 1, height, 'H');
  box(x, y+2, 1, 2, 'L');
  if (x % 10 < 4) box(x, y+2, 1, 1, 'Y');
  if (height >= 6 && x % 6 < 4) box(x, y+5, 1, 2, 'g');
}
for (let y = 53; y < 64; y++) {
  const x = 28 - (y-53);
  box(x-2, y, 68-2*x, 1, 'B');
  box(x, y, 64-2*x, 1, y < 55 ? 'O' : 'C');
  if (y >= 56) box(x, y, 3, 1, 'w');
}
box(28,56,5,1,'w'); box(35,58,6,1,'O'); box(26,60,5,1,'O');

// Separate tab sprites keep the highlights and outlines aligned at 1x and 2x.
const small = [
  '.....######################.....',
  '...##vvvvvvvvvvvvvvvvvvvvvv##...',
  '..#vvvvvvvqvvvv#yy####vvvvvvv#..',
  '.#uuuuuuuuuuuuu#Fyyyoo###uuuuu#.',
  '.#uuuFuuuuuuuuu#rrrrdrr#uuuuqu#.',
  '#uuuFWFuuuuuuuu#dd###bdr#uuuuuu#',
  '#uuuuFuuuuuuuu##vvvvv####uuuuuu#',
  '#hhhhhhhhhhhh#Fyr#hhhhhhhhhhhhh#',
  '#hhhhhhhhhhh#Fyord#hhhqhhhFhhhh#',
  '#hhqhhhhhhh#Fyoorrd#hhhhhFWFhhh#',
  '#hhhhhhhhh#Fyyorrddd#hhhhhFhhhh#',
  '#kWWkkkkk#FyFoorrrddd#kkkkkkkkk#',
  '#WWWWqkk#Fyyyorrrrdrdd#kkkkkkkk#',
  '#qqqqqqq################kkkkWWk#',
  '#j#########mmmmmmmmmp#########j#',
  '#jww#ww#ww#w##wcc##cs#ww#ww#wwj#',
  '#fwwwwwwcc#w#ywcc#ycs#wwwwwwccf#',
  '#f#mmmmss##w#ywcc#ycs##mmmmss#f#',
  '#f############################f#',
  '#ff#wiaat#wcc#wwww#ccw#wiaat#ff#',
  '#ee#wiyyt#wwwc####cwww#wiyyt#ee#',
  '#ee#wiaat#mcw#nnnn#wcm#wiaat#ee#',
  '#ee#w#it##cw#nnnnnn#wc#w#it##ee#',
  '#GG#cw##s#mw#n####n#wm#cw##s#GG#',
  '#LL#wcccs#cw#n####n#wc#wcccs#LL#',
  '#gHGGccss#mw#n####n#wm#wccsGGHg#',
  '#HHLLGGpp#mm#OOOOOO#mm#ppGGLLHH#',
  '.#HggYLG####BCCCCCCB####GLYggH#.',
  '.#HHHHgLGLGBwwCCOOCCBGLGLgHHHH#.',
  '..##HHHHLgBwCCCCCCCCCBgLHHHH##..',
  '...####gHBwCCCCCCCCCCCBHg####...',
  '.....######################.....'
].map(row => [...row]);
const tiny = [
  '..uuuuu#####uu..',
  '.uhhuuu#rrrd#hu.',
  'uhhhhhh#rdddhhhu',
  'hhkhhh####hhkhhh',
  'hkhkh#Fyrr#hhhkh',
  'kkkk#Fyorrd#kkkk',
  '#######cc#######',
  '#w#w#wc##cs#w#w#',
  '#wwc#ww##cs#www#',
  '##mc#wwwwww#mc##',
  'j#wicw####cwiw#j',
  'G#wic#nnnn#ciw#G',
  'L#wcc#n##n#ccs#L',
  'HL####n##n####LH',
  '.gLHH#CyyC#HHLg.',
  '..gggCwwyyCggg..'
].map(row => [...row]);

function roundedTile(grid) {
  const inset = [12,9,7,6,5,4,3,2,2,1,1,1];
  return grid.map((row, y) => row.map((color, x) => {
    const u = Math.min(x,63-x), v = Math.min(y,63-y);
    if (u < (inset[v] || 0)) return '.';
    if (v < 2 || u < 2 + (inset[v-2] || 0)) return '#';
    return color;
  }));
}
function chunk(name, data) {
  const type = Buffer.from(name), size = Buffer.alloc(4), crc = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
  return Buffer.concat([size, type, data, crc]);
}
function png(grid, size) {
  if (grid.some(row => row.length !== grid.length)) throw new Error(`Invalid ${grid.length}px artwork`);
  const rows = Buffer.alloc((size * 4 + 1) * size);
  const sample = p => Math.floor((p + 0.5) * grid.length / size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    rows.set(rgba[grid[sample(y)][sample(x)]], y * (size * 4 + 1) + 1 + x * 4);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4);
  header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const tile = roundedTile(pixels);
const large = png(tile, 512);
mkdirSync('build/icons', { recursive: true });
writeFileSync('build/icons/icon.png', large);
writeFileSync('client/icon.png', large);
writeFileSync('client/icon-32.png', png(small, 32));
writeFileSync('client/icon-16.png', png(tiny, 16));
writeFileSync('client/apple-touch-icon.png', png(pixels, 180));
writeFileSync('client/crest.png', png(crest, 64));

// Keep the existing standalone icon exports in sync, outside of the web archive.
const icoImage = png(tile, 256);
const ico = Buffer.alloc(22);
ico.writeUInt16LE(1, 2); // icon
ico.writeUInt16LE(1, 4); // one image, 0 in the size fields means 256px
ico.writeUInt16LE(1, 10);
ico.writeUInt16LE(32, 12);
ico.writeUInt32LE(icoImage.length, 14);
ico.writeUInt32LE(ico.length, 18);
writeFileSync('build/icons/icon.ico', Buffer.concat([ico, icoImage]));
function icns(type, image) {
  const header = Buffer.alloc(8);
  header.write(type);
  header.writeUInt32BE(image.length + header.length, 4);
  return Buffer.concat([header, image]);
}
writeFileSync('build/icons/icon.icns', icns('icns', Buffer.concat([icns('ic09', large), icns('ic10', png(tile, 1024))])));
