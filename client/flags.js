import { validFlag, patterns } from '/shared/flags.js';

const sample = { pattern:'mountain', base:'#186355', accent:'#ffd469' };
export function drawFlag(ctx, flag, x, y, width, height) {
  if (!validFlag(flag)) return;
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.scale(width/24, height/16);
  ctx.fillStyle = flag.base;
  ctx.fillRect(0,0,24,16);
  ctx.fillStyle = flag.accent;
  const polygon = points => {
    ctx.beginPath();
    for (const [x,y] of points) ctx.lineTo(x,y);
    ctx.closePath(); ctx.fill();
  };
  switch (flag.pattern) {
    case 'stripe': ctx.fillRect(0,5,24,6); break;
    case 'sun': ctx.beginPath(); ctx.arc(12,8,5,0,2*Math.PI); ctx.fill(); break;
    case 'cross': ctx.fillRect(6,0,4,16); ctx.fillRect(0,6,24,4); break;
    case 'mountain': polygon([[0,16],[8,4],[13,11],[17,6],[24,16]]); break;
    case 'diamond': polygon([[12,1],[20,8],[12,15],[4,8]]); break;
    case 'chevron': polygon([[0,0],[6,0],[14,8],[6,16],[0,16],[8,8]]); break;
  }
  ctx.restore();
}

export function installFlags(ui, panel, alliance, manager) {
  const {getState, language, openDialog, closeDialog, act} = ui;
  const t = (zh,en) => language() === 'en' ? en : zh;
  const state = getState();
  const labels = [t('横纹','Band'),t('日轮','Sun'),t('十字','Cross'),t('山峰','Peaks'),t('菱形','Diamond'),t('箭头','Chevron')];
  function mount(container, flag, scope, canEdit) {
    if (!container || (!canEdit && !validFlag(flag))) return;
    const element = document.createElement(canEdit ? 'button' : 'span');
    const label = scope === 'player' ? t('个人旗帜','Player flag') : t('联盟旗帜','Alliance flag');
    element.className = canEdit ? 'outline flag-button' : 'flag-icon';
    if (canEdit) { element.type = 'button'; element.dataset.editFlag = scope; }
    const canvas = document.createElement('canvas');
    canvas.width = 72; canvas.height = 48;
    element.append(canvas);
    if (canEdit) element.append(label);
    container.append(element);
    drawFlag(canvas.getContext('2d'), flag || sample, 0,0,72,48);
    if (!validFlag(flag)) canvas.style.opacity = '.55';
    if (!canEdit) return;
    element.onclick = () => {
      openDialog(`<form id="flag-editor" data-no-i18n><h2>${label}</h2>
        <div class="flag-display"><canvas width="288" height="192"></canvas></div>
        <div class="flag-patterns">${patterns.map((key,i) => `<button type="button" class="outline" data-pattern="${key}" title="${labels[i]}" aria-label="${labels[i]}"><canvas width="72" height="48"></canvas></button>`).join('')}</div>
        <div class="flag-fields"><label>${t('底色','Background')}<input type="color" name="base"></label><label>${t('图案颜色','Emblem')}<input type="color" name="accent"></label></div>
        <p class="muted">${t('城市优先展示个人旗帜，未设置时使用联盟旗帜。','Cities use the player flag first, then the alliance flag.')}</p>
        <div class="flag-actions">${flag?`<button class="outline" id="remove-flag" type="button">${t('移除','Remove')}</button>`:''}<button class="primary" type="submit">${t('保存旗帜','Save flag')}</button></div></form>`);
      const form = panel.ownerDocument.getElementById('flag-editor');
      const draft = {...(flag || sample)};
      const buttons = form.querySelectorAll('[data-pattern]');
      function paint(){
        const preview = form.querySelector('.flag-display canvas');
        const valid = validFlag(draft);
        form.querySelector('[type=submit]').disabled = !valid;
        const ctx = preview.getContext('2d');
        ctx.fillStyle = draft.base; ctx.fillRect(0,0,288,192);
        drawFlag(ctx,draft,0,0,288,192);
        for (const b of buttons) {
          b.setAttribute('aria-pressed',String(b.dataset.pattern === draft.pattern));
          drawFlag(b.querySelector('canvas').getContext('2d'),{...draft,pattern:b.dataset.pattern},0,0,72,48);
        }
      }
      for (const b of buttons) b.onclick = () => { draft.pattern = b.dataset.pattern; paint(); };
      for (const k of ['base','accent']) {
        form.elements[k].value = draft[k];
        form.elements[k].oninput = event => { draft[k] = event.target.value; paint(); };
      }
      async function save(value) {
        if (form.inert) return;
        form.inert = true;
        if (await act('flag',{scope, allianceId:alliance?.id, flag:value},t('旗帜已更新','Flag updated'))) closeDialog();
        else form.inert = false;
      }
      form.onsubmit = event => { event.preventDefault(); save(draft); };
      form.querySelector('#remove-flag')?.addEventListener('click',()=>save(null));
      paint();
    };
  }
  mount(panel.querySelector('#color-form'),state.profiles[state.user.id]?.flag,'player',true);
  if (alliance) mount(panel.querySelector('[data-own-alliance]'),alliance.flag,'alliance',manager);
  for (const heading of panel.querySelectorAll('[data-alliance-flag]')) {
    const group = state.alliances.find(a => a.id === heading.dataset.allianceFlag);
    mount(heading,group?.flag,'alliance',false);
  }
  for (const heading of panel.querySelectorAll('[data-member-flag]')) {
    mount(heading,state.profiles[heading.dataset.memberFlag]?.flag,'player',false);
  }
}
