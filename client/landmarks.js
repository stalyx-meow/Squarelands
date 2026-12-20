// Pixel stencils stay legible on a city center, an empty plot or a station.
const icons={
  rail:['..#####..','.#######.','.##...##.','.##...##.','.#######.','..#...#..','.#######.','.#.....#.','##.....##'],
  dam:['##.....##','##.....##','#########','##.#.#.##','##.#.#.##','##.#.#.##','.........','##.###.##','..#...#..'],
  port:['...###...','...#.#...','...###...','....#....','..#####..','....#....','##..#..##','.#######.','...###...'],
  university:['....#....','..#####..','#########','.........','.#..#..#.','.#..#..#.','.#..#..#.','.........','#########'],
  expo:['....#....','..#####..','.##.#.##.','##..#..##','.##.#.##.','..#####..','...#.#...','..#...#..','.#######.'],
  space:['....#....','...###...','..#####..','..##.##..','..#####..','.#######.','##.###.##','....#....','...#.#...']
};
const colors={grain:'#abe374',industry:'#78d7ff',rail:'#f88e5e',livable:'#53e5bf',commerce:'#ffda64',builder:'#d5aaff'};
export function drawHonor(g,key,x,y){
  g.save();g.translate(Math.round(x),Math.round(y));
  for(const [w,h] of [[8,10],[6,7],[3,4]]){
    g.fillStyle=w===8?'#1e3041':w===6?colors[key]:'#fffade';
    g.beginPath();g.moveTo(0,-h);g.lineTo(w,0);g.lineTo(0,h);g.lineTo(-w,0);g.fill();
  }
  g.restore();
}
export function drawLandmarks(g,state,sx,sy,scale,w,h) {
  if(scale<11)return;
  for(const p of state.league?.projects||[]) {
    if(!['complete','building'].includes(p.status))continue;
    const x=sx(p.x),y=sy(p.y);
    if(x< -scale||y< -scale||x>w+scale||y>h+scale)continue;
    const unit=scale>=54?2:1;
    g.save();g.translate(Math.round(x+.24*scale),Math.round(y-.27*scale));g.scale(unit,unit);
    g.fillStyle='#302c38';g.fillRect(-7,-7,14,14);
    g.fillStyle=p.status==='building'?'#ffaf57':'#ffda76';g.fillRect(-6,-6,12,12);
    g.fillStyle='#30384a';
    icons[p.type].forEach((line,j)=>[...line].forEach((ch,i)=>{if(ch==='#')g.fillRect(i-5,j-5,1,1);}));
    if(p.status==='building'){g.fillRect(-7,6,14,3);g.fillStyle='#a9e169';g.fillRect(-6,7,Math.round(12*p.progress/p.required),1);}
    g.restore();
  }
}
