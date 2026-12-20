// Small tile illustrations use the same ink and warm stone as the city ledger.
const ink='#24334a',stone='#b8c2bc',cream='#fff4cc',gold='#ffbe3e',blue='#4c9fbe',red='#d74c38';
const path=(fill,d)=>`<path fill="${fill}" d="${d}"/>`;
const motifs={
  rail:path(ink,'M1 16h4v-5h3V7h8v4h3v5h4v3H1z')+path(stone,'M6 16v-4h3V8h6v4h3v4h-2v-3h-2v-2h-4v2H8v3z')+path(gold,'M3 18h18v2H3z')+path(red,'M9 15h6v3H9z')+path(cream,'M10 13h4v2h-4z'),
  dam:path(blue,'M1 11h22v10H1z')+path(ink,'M3 6h18v3h-1v9H4V9H3z')+path(stone,'M4 7h16v1H4zM5 9h14v8H5z')+path(ink,'M7 10h4v6H7zM13 10h4v6h-4z')+path('#8de9f1','M8 12h2v6H8zM14 12h2v6h-2zM4 19h6v1H4zM15 18h6v1h-6z'),
  port:path(blue,'M1 17h22v4H1z')+path(ink,'M2 7h2V4h14v2h-3v6h-1V6H6v7H2zM7 14h15v3h-2v2H9v-2H7z')+path(gold,'M3 8h2v4H3zM5 5h10v1H5zM10 11h4v3h-4z')+path(red,'M8 15h12v1H8zM15 11h4v3h-4z')+path(cream,'M3 19h5v1H3zM16 19h5v1h-5z'),
  university:path(ink,'M2 9h3V7h4V5h2V2h5v3h-3v2h5v2h4v3h-2v6h2v3H2v-3h2v-6H2z')+path(red,'M12 3h3v1h-3zM4 10h3V8h4V6h2v2h4v2h3v1H4z')+path(cream,'M5 12h2v6H5zM9 12h2v6H9zM13 12h2v6h-2zM17 12h2v6h-2z')+path(gold,'M3 19h18v1H3z'),
  expo:path(ink,'M2 19h2v-6h2V9h2V6h3V3h2v3h3v3h2v4h2v6h2v2H2z')+path(gold,'M7 14v-4h2V7h6v3h2v4z')+path(red,'M11 7h2v4h1v3h-4v-3h1zM5 15h14v2H5z')+path(cream,'M6 17h3v2H6zM15 17h3v2h-3z'),
  space:path(ink,'M6 19v-6h2V8h1V5h2V3h2v2h2v3h1v5h2v6h-3v-2H9v2z')+path(cream,'M9 9h6v7H9z')+path(red,'M10 8V6h1V5h2v1h1v2zM7 14h1v4H7zM16 14h1v4h-1z')+path(blue,'M11 10h2v3h-2z')+path(gold,'M10 17h4v3h-1v2h-2v-2h-1zM3 6h2v2H3zM18 3h2v2h-2z')
};
export function landmark(type){
  return `<svg class="lg-art" viewBox="0 0 24 24" shape-rendering="crispEdges" aria-hidden="true">${path(type==='space'?'#44617c':'#aadce4','M1 1h22v21H1z')}${type==='space'?'':path(cream,'M3 5h3v2H3zM17 4h4v1h-4z')+path('#78a866','M1 16h22v6H1z')}${motifs[type]}${path(ink,'M1 21h22v1H1z')}</svg>`;
}
