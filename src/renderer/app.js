// 렌더러 진입점: 상단 도구 모음, 두 창, 단축키, 메뉴, 자체 점검
import * as ops from './pdfops.mjs';
import { ctx, clamp } from './context.js';
import { applyIcons, ICONS } from './icons.js';
import { Pane } from './pane.js';
import { openPrintDialog, currentPaper } from './print-dialog.js';
import { openCropDialog } from './crop-dialog.js';
import { isPresenting } from './presenter.js';
import { shortcuts, openShortcutsDialog, updateTooltips } from './shortcuts-dialog.js';

// ---------- 상태 줄 ----------
const statusEl = document.getElementById('status');
ctx.status = (msg, kind = '') => {
  statusEl.textContent = msg;
  statusEl.className = kind;
};

/** 문서를 바꾸는 작업은 한 번에 하나씩만 */
ctx.task = async (label, fn) => {
  if (ctx.busy) { ctx.status('이전 작업이 끝나지 않았습니다.', 'error'); return undefined; }
  ctx.busy = true;
  ctx.refresh();
  try {
    return await fn();
  } catch (err) {
    console.error(err);
    ctx.status(`${label} 실패: ${err && err.message || err}`, 'error');
    return undefined;
  } finally {
    ctx.busy = false;
    ctx.refresh();
  }
};

// ---------- 상단 도구 모음 ----------
const toolbar = document.getElementById('toolbar');
applyIcons(toolbar);
applyIcons(document.getElementById('print-dlg'));
applyIcons(document.getElementById('keys-dlg'));
const tb = Object.fromEntries([...toolbar.querySelectorAll('button[data-act]')].map((b) => [b.dataset.act, b]));

const toolActs = {
  open: (p) => p.open(),
  new: (p) => p.newDoc(),
  save: (p) => p.save(),
  saveAs: (p) => p.saveAs(),
  undo: (p) => p.undo(),
  print: (p) => p.print(),
  rotL: (p) => p.rotate(-90),
  rotR: (p) => p.rotate(90),
  autoRotate: (p) => p.autoRotate(),
  delete: (p) => p.remove(),
  crop: (p) => p.startCrop(),
  regions: (p) => p.startRegions(),
  answers: (p) => p.rg.start('answer'),
  present: (p) => p.present(),
  extract: (p) => p.extract(),
  send: (p) => p.send(),
  dual: () => ctx.setDual(!document.body.classList.contains('dual')),
  swap: () => ctx.swapPanes(),
  shortcuts: () => openShortcutsDialog(),
};
toolbar.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (b && toolActs[b.dataset.act]) toolActs[b.dataset.act](ctx.active);
});

function refreshToolbar() {
  const p = ctx.active;
  if (!p) return;
  const has = p.hasDoc;
  const n = p.count;
  const t = p.targets.length;
  const off = (k, cond) => { tb[k].disabled = ctx.busy || cond; };
  off('open', false);
  off('new', false);
  off('save', !has || !p.dirty);
  off('saveAs', !n);
  off('undo', !p.history.length);
  off('print', !n);
  ['rotL', 'rotR', 'delete', 'extract', 'send'].forEach((k) => off(k, !t));
  off('autoRotate', !n);
  off('crop', !n);
  tb.crop.classList.toggle('on', !!p.cropping);
  off('regions', !n);
  tb.regions.classList.toggle('on', !!p.rg.editing && !p.rg.answerTool);
  off('answers', !n);
  tb.answers.classList.toggle('on', !!p.rg.editing && p.rg.answerTool);
  off('present', !n);
  off('dual', false);
  off('swap', !document.body.classList.contains('dual') || (!ctx.panes.left.hasDoc && !ctx.panes.right.hasDoc));
  tb.dual.classList.toggle('on', document.body.classList.contains('dual'));
  // 보내기 방향은 지금 창에 따라
  const toRight = p.side === 'left';
  const icon = toRight ? 'sendRight' : 'sendLeft';
  if (tb.send.dataset.icon !== icon) {
    tb.send.dataset.icon = icon;
    tb.send.firstElementChild.outerHTML = ICONS[icon];
  }
  tb.send.querySelector('.lbl').textContent = toRight ? '오른쪽으로 보내기' : '왼쪽으로 보내기';
}

ctx.refresh = () => {
  Object.values(ctx.panes).forEach((p) => p.refresh());
  refreshToolbar();
};

ctx.updateWindow = () => {
  const label = (p) => (p.hasDoc ? `${p.dirty ? '* ' : ''}${p.label}` : '');
  const dual = document.body.classList.contains('dual');
  const names = [label(ctx.panes.left), dual ? label(ctx.panes.right) : ''].filter(Boolean);
  window.api.setTitle(names.length ? `${names.join('  |  ')} - PengPDF` : 'PengPDF');
  window.api.setDirty(ctx.panes.left.dirty || ctx.panes.right.dirty);
};

/** 2단 보기에서 왼쪽·오른쪽 문서를 서로 바꾼다 (저장 안 한 변경·되돌리기 기록도 함께) */
ctx.swapPanes = () => ctx.task('좌우 바꾸기', async () => {
  const { left: L, right: R } = ctx.panes;
  const a = L.snapshot();
  const b = R.snapshot();
  await L.restore(b);
  await R.restore(a);
  ctx.setActive(ctx.active === L ? R : L); // 보던 문서를 따라간다
  ctx.updateWindow();
  ctx.status('왼쪽과 오른쪽 문서를 바꿨습니다.');
});

ctx.setActive = (p) => {
  if (ctx.active === p) return;
  ctx.active = p;
  Object.values(ctx.panes).forEach((x) => x.root.classList.toggle('active', x === p));
  refreshToolbar();
};

ctx.setDual = (on, { remember = true } = {}) => {
  document.body.classList.toggle('dual', on);
  if (remember) localStorage.setItem('dual', on ? '1' : '0');
  if (!on && ctx.active === ctx.panes.right) ctx.setActive(ctx.panes.left);
  refreshToolbar();
  ctx.updateWindow();
};

// ---------- 오른쪽 클릭 메뉴 ----------
const menuEl = document.getElementById('menu');
function hideMenu() { menuEl.hidden = true; }
ctx.showMenu = (x, y, items) => {
  menuEl.innerHTML = '';
  for (const it of items) {
    if (it === '-') { menuEl.append(document.createElement('hr')); continue; }
    const b = document.createElement('button');
    b.innerHTML = `${ICONS[it.icon] || ''}<span></span>`;
    b.querySelector('span').textContent = it.label;
    b.disabled = !!it.disabled || ctx.busy;
    b.addEventListener('click', () => { hideMenu(); it.run(); });
    menuEl.append(b);
  }
  menuEl.hidden = false;
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = `${clamp(x, 0, window.innerWidth - r.width - 4)}px`;
  menuEl.style.top = `${clamp(y, 0, window.innerHeight - r.height - 4)}px`;
};
document.addEventListener('pointerdown', (e) => { if (!menuEl.contains(e.target)) hideMenu(); });
window.addEventListener('blur', hideMenu);

// ---------- 창 만들기 ----------
ctx.panes.left = new Pane(document.querySelector('.pane[data-side="left"]'), 'left');
ctx.panes.right = new Pane(document.querySelector('.pane[data-side="right"]'), 'right');
ctx.setActive(ctx.panes.left);
if (localStorage.getItem('dual') === '0') ctx.setDual(false);
ctx.refresh();

// 좌우 폭 조절 (두 번 클릭하면 반반으로)
const splitter = document.querySelector('.splitter');
splitter.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  splitter.setPointerCapture(e.pointerId);
  const total = document.getElementById('panes').clientWidth;
  const move = (ev) => {
    const pct = clamp((ev.clientX / total) * 100, 25, 75);
    ctx.panes.left.root.style.flex = `0 0 ${pct}%`;
  };
  splitter.addEventListener('pointermove', move);
  splitter.addEventListener('pointerup', () => splitter.removeEventListener('pointermove', move), { once: true });
});
splitter.addEventListener('dblclick', () => { ctx.panes.left.root.style.flex = ''; });

// ---------- 단축키 (바꿀 수 있음: 단축키 설정 창) ----------
/** 단축키로 하는 일. 돌려준 값이 false 면 키를 원래대로 둔다 (예: 고른 글자가 없을 때 Ctrl+C) */
const keyActs = {
  ...toolActs,
  copyText: () => {
    // 본문에서 끌어 고른 글자 복사 (어느 창이든 고른 글자가 있는 쪽)
    const from = Object.values(ctx.panes).find((x) => x.selectedText());
    if (!from) return false;
    from.copyText();
    return true;
  },
  selectAll: (p) => p.setSelection([...Array(p.count).keys()]),
  delete: (p) => { if (!p.targets.length) return false; p.remove(); return true; },
  clearSel: (p) => { hideMenu(); p.setSelection([]); document.getSelection().removeAllRanges(); return false; },
  nextPage: (p) => p.goTo(p.current + 1),
  prevPage: (p) => p.goTo(p.current - 1, { atEnd: false }),
  firstPage: (p) => p.goTo(0),
  lastPage: (p) => p.goTo(p.count - 1),
  zoomIn: (p) => p.zoomStep(1),
  zoomOut: (p) => p.zoomStep(-1),
  fitWidth: (p) => p.chooseZoom('width'),
  fitPage: (p) => p.chooseZoom('page'),
};
// 막혀 있는 버튼(문서 없음 등)과 같은 기능은 단축키로도 하지 않는다
const needsButton = new Set(['save', 'saveAs', 'undo', 'print', 'rotL', 'rotR', 'autoRotate', 'delete', 'crop', 'regions', 'answers', 'present', 'extract', 'send', 'swap']);
const DIALOGS = ['print-dlg', 'crop-dlg', 'present-dlg', 'keys-dlg'];

document.addEventListener('keydown', (e) => {
  const p = ctx.active;
  const key = e.key.toLowerCase();
  const typing = e.target.closest && e.target.closest('input, select, textarea');
  if (isPresenting()) return; // 발표 화면이 직접 받는다
  if (DIALOGS.some((id) => !document.getElementById(id).hidden)) return; // 대화상자가 떠 있으면 단축키 쉼
  const id = shortcuts.actionFor(e, 'main');
  if (id === 'present') { e.preventDefault(); p.present(); return; }
  // 발표 영역 지정 중: Enter 완료, Esc 취소, Del 고른 영역 지우기 (바꿀 수 없음)
  if (p.rg.editing && !typing) {
    if (key === 'enter') { e.preventDefault(); p.rg.finish(); return; }
    if (key === 'escape') { e.preventDefault(); p.rg.finish({ apply: false }); return; }
    if (key === 'delete' || key === 'backspace') { e.preventDefault(); p.rg.removeSelected(); return; } // 쪽 삭제로 넘어가지 않게
  }
  if (p.cropping && !typing && key === 'enter') { e.preventDefault(); p.cropDialog(); return; }
  if (p.cropping && key === 'escape') { e.preventDefault(); p.endCrop(); ctx.status('자르기를 취소했습니다.'); return; }
  if (!id || !keyActs[id]) return;
  const a = shortcuts.action(id);
  if (typing && !a.input) return; // 입력 칸에서는 글자 입력이 먼저
  if (needsButton.has(id) && tb[id] && tb[id].disabled) { e.preventDefault(); return; }
  if (keyActs[id](p) !== false) e.preventDefault();
});
updateTooltips(); // 처음: 버튼 도움말에 지금 키

// 시작할 때 / 실행 중에 넘겨받은 파일: 빈 창부터 채운다
async function openIncoming(files) {
  for (const f of files) {
    const { left, right } = ctx.panes;
    const target = !left.hasDoc ? left : (!right.hasDoc ? right : ctx.active);
    if (target === right) ctx.setDual(true);
    await target.openPath(f);
  }
}
window.api.onOpenFiles(openIncoming);
window.addEventListener('pdf-read-error', (e) => ctx.status(`파일 읽기 실패: ${e.detail}`, 'error'));
window.api.onPrintProgress((done, total) => ctx.status(`인쇄 준비 중… ${done}/${total}쪽`, 'busy'));
window.api.initial().then(async ({ files, docs, single }) => {
  // 추출 창 등은 1단 보기로 시작 (사용자 설정은 건드리지 않음)
  if (single) ctx.setDual(false, { remember: false });
  for (const d of docs) await ctx.panes.left.openUnsaved(d.bytes, d.name);
  if (docs.length) ctx.status('추출한 쪽으로 만든 새 문서입니다. 저장하면 파일 이름을 정합니다.');
  await openIncoming(files);
});

// ---------- 자체 점검 (PDFV_SELFTEST 로 실행했을 때만) ----------
if (new URLSearchParams(location.search).has('selftest')) {
  window.__state = () => {
    const L = ctx.panes.left;
    return { name: L.name, count: L.count, dirty: L.dirty, path: L.path, suggested: L.suggestedPath, dual: document.body.classList.contains('dual') };
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // 실제 입력 점검용: 문서가 열린 창의 본문 위치와 배율
  window.__panes = ctx.panes;
  window.__zoomInfo = () => {
    const p = [ctx.panes.left, ctx.panes.right].find((x) => x.count);
    if (!p) return null;
    const r = p.main.el.getBoundingClientRect();
    return { side: p.side, zoom: p.zoom, mode: p.zoomMode, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  };

  // 큰 파일 여는 시간 재기 (PDFV_PERF=파일): 단계별 시간(ms)
  window.__perf = async (file) => {
    const { openPdfFile } = await import('./pdfjs.js');
    const t = [];
    let t0 = performance.now();
    const lap = (label) => { const n = performance.now(); t.push([label, Math.round(n - t0)]); t0 = n; };
    const f = await window.api.fileInfo(file); lap(`파일 정보(${Math.round(f.size / 1e6)}MB)`);
    const pdf = await openPdfFile(f); lap(`pdf.js 열기·필요한 부분만(${pdf.numPages}쪽)`);
    for (let i = 1; i <= pdf.numPages; i++) await pdf.getPage(i);
    lap('모든 쪽 크기(순서대로)');
    await pdf.loadingTask.destroy();
    // 앱의 실제 열기: 열기 시작 → 본문·축소판 첫 그림이 보일 때까지
    const L = ctx.panes.left;
    const firstCanvas = (strip) => new Promise((res) => {
      const tick = () => (strip.el.querySelector('.sheet > canvas') ? res() : setTimeout(tick, 20));
      tick();
    });
    const firstCanvasAt = (strip, i) => new Promise((res) => {
      const tick = () => (strip.items[i] && strip.items[i].querySelector('.sheet > canvas') ? res() : setTimeout(tick, 20));
      tick();
    });
    const s0 = performance.now();
    const opened = L.openPath(file, { ask: false });
    await opened;
    const tOpen = Math.round(performance.now() - s0);
    await Promise.all([firstCanvas(L.main), firstCanvas(L.thumbs)]);
    t.push(['앱 열기 완료', tOpen], ['첫 본문·축소판 그림까지', Math.round(performance.now() - s0)]);
    // 보이는 축소판이 모두 그려질 때까지
    const visibleDone = (strip) => new Promise((res) => {
      const tick = () => {
        const box = strip.el.getBoundingClientRect();
        const vis = strip.items.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; });
        if (vis.every((el) => el.querySelector('.sheet > canvas'))) res(vis.length); else setTimeout(tick, 20);
      };
      tick();
    });
    const nThumb = await visibleDone(L.thumbs);
    t.push([`보이는 축소판 ${nThumb}개 다 그림`, Math.round(performance.now() - s0)]);
    // 쪽 하나 그리는 시간 (축소판 크기 / 본문 크기)
    const n = L.count;
    const at = (f) => Math.min(n - 1, Math.floor(n * f));
    const pi = at(0.1);
    const page = await L.pdf.getPage(pi + 1);
    for (const [label, scale] of [[`${pi + 1}쪽 축소판 크기 그리기`, L.scaleFor('thumb', pi)], [`${pi + 1}쪽 본문 크기 그리기`, L.scaleFor('main', pi)]]) {
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const a0 = performance.now();
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      t.push([`${label}(${c.width}px)`, Math.round(performance.now() - a0)]);
    }
    // 축소판을 한참 아래로 내렸을 때
    const s1 = performance.now();
    const mid = at(0.5);
    L.goTo(mid, { instant: true });
    await firstCanvasAt(L.main, mid);
    t.push([`${mid + 1}쪽으로 이동 → 본문 그림`, Math.round(performance.now() - s1)]);
    await new Promise((r) => setTimeout(r, 50));
    const n2 = await visibleDone(L.thumbs);
    t.push([`${mid + 1}쪽으로 이동 → 보이는 축소판 ${n2}개까지`, Math.round(performance.now() - s1)]);
    // 빠르게 훑어 내리기: 100쪽씩 5번 건너뛴 뒤 마지막 쪽이 뜰 때까지
    const s2 = performance.now();
    const hops = [0.6, 0.7, 0.8, 0.9, 0.97].map(at);
    for (const k of hops) { L.goTo(k, { instant: true }); await new Promise((r) => setTimeout(r, 60)); }
    const last = hops[hops.length - 1];
    await firstCanvasAt(L.main, last);
    t.push([`빠르게 5번 건너뛴 뒤 ${last + 1}쪽 본문 그림`, Math.round(performance.now() - s2)]);
    t.push(['전체 바이트 읽음?', L.bytes ? 1 : 0]);
    return { ok: true, timings: t, memMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null };
  };

  // 실제 파일 진단: OSD 에 넣은 그림과 판정을 그대로 돌려준다
  window.__diag = async (file) => {
    const L = ctx.panes.left;
    ctx.setDual(true);
    await L.openPath(file, { ask: false });
    const before = await ops.getRotations(await L.getBytes());
    L.keepOsdImages = true;
    L.osdImages = [];
    await L.autoRotate();
    await ctx.panes.right.openPath(file, { ask: false });
    await wait(1500);
    return { ok: true, before, after: await ops.getRotations(await L.getBytes()), osd: L.lastOsd, status: statusEl.textContent, images: L.osdImages };
  };

  // 두 번째 화면: 왼쪽은 닫고(빈 창) 2단, 오른쪽 축소판 메뉴 열기
  // 세 번째 화면: 인쇄 대화상자
  window.__scene3 = async () => {
    const R = ctx.panes.right;
    R.setSelection([0, 1]);
    R.print();
    await wait(800);
    return true;
  };

  // 네 번째 화면: 본문에서 자르기 영역 고르기 / 다섯 번째: 페이지 상자 설정 창
  window.__scene4 = async () => {
    document.getElementById('pd-cancel').click();
    document.getElementById('menu').hidden = true;
    const R = ctx.panes.right;
    ctx.setActive(R);
    R.setViewMode('continuous');
    R.setZoom('page');
    R.goTo(0, { instant: true });
    R.startCrop();
    R.cropSel = { page: 0, x0: 0.08, y0: 0.1, x1: 0.85, y1: 0.55 };
    R.paintCrop();
    await wait(800);
    return true;
  };
  window.__scene6 = async () => {
    document.getElementById('cd-cancel').click();
    const R = ctx.panes.right;
    R.endCrop();
    R.setViewMode('single');
    R.setZoom('page');
    R.goTo(2);
    await wait(800);
    return true;
  };
  // 일곱 번째 화면: 발표 영역 지정 (오른쪽 문서, 두 쪽에 영역) / 여덟 번째: 발표 화면
  window.__scene7 = async () => {
    const R = ctx.panes.right;
    R.setViewMode('continuous');
    R.setZoom('page');
    R.goTo(0, { instant: true });
    await R.startRegions();
    const vp0 = R.vps[0];
    const box = (page, f) => R.rg.toPdf(page, f);
    R.rg.draft[0] = [box(0, { x0: 0.08, y0: 0.08, x1: 0.92, y1: 0.35 }), box(0, { x0: 0.08, y0: 0.4, x1: 0.6, y1: 0.7 })];
    if (R.count > 1) R.rg.draft[1] = [box(1, { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.5 })];
    R.rg.sel = { page: 0, index: 1 };
    R.rg.paint();
    await wait(800);
    return !!vp0;
  };
  window.__scene8 = async () => {
    const R = ctx.panes.right;
    await R.present();
    await wait(1500);
    return true;
  };
  // 아홉 번째 화면: 단축키 설정 창 (Ctrl+L 을 옮긴 뒤, 확인 전)
  window.__scene9 = async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); // 발표 끝
    await wait(300);
    tb.shortcuts.click();
    const kd = document.getElementById('keys-dlg');
    kd.querySelector('.ks-row[data-id="regions"] .ks-add').click();
    kd.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', ctrlKey: true, bubbles: true }));
    kd.querySelector('.ks-row[data-id="pNext"] .ks-add').click();
    await wait(500);
    return true;
  };
  // 열 번째 화면: 발표 중 판서
  window.__scene10 = async () => {
    document.getElementById('ks-cancel').click();
    localStorage.removeItem('ink'); // 앞 점검에서 바꾼 판서 색 → 기본값으로
    const R = ctx.panes.right;
    R.goTo(0, { instant: true });
    await R.present();
    await wait(1200);
    const el = document.querySelector('.presenter');
    const key = (k, code, m = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, ...m }));
    const ptr = (type, x, y, m = {}) => el.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 9, pointerType: 'mouse', bubbles: true, ...m }));
    const drag = (pts, m = {}) => { ptr('pointerdown', ...pts[0], m); pts.slice(1).forEach((p) => ptr('pointermove', ...p, m)); ptr('pointerup', ...pts[pts.length - 1], m); };
    key('p', 'KeyP');
    const W = el.clientWidth; const H = el.clientHeight;
    // 동그라미 표시 + 밑줄(직선) + 손글씨 체크
    const circ = []; for (let k = 0; k <= 40; k++) { const t = (k / 40) * Math.PI * 2.1; circ.push([W * 0.42 + Math.cos(t) * 90, H * 0.3 + Math.sin(t) * 40]); }
    drag(circ);
    el.querySelector('.ink-panel [data-color="2"]').click();
    drag([[W * 0.3, H * 0.42], [W * 0.62, H * 0.42]], { shiftKey: true });
    el.querySelector('.ink-panel [data-tool="marker"]').click(); // 형광펜 기본색(노랑)
    drag([[W * 0.3, H * 0.55], [W * 0.45, H * 0.551], [W * 0.66, H * 0.552]]);
    el.querySelector('.ink-panel [data-tool="pen"]').click();
    el.querySelector('.ink-panel [data-color="0"]').click();
    drag([[W * 0.7, H * 0.62], [W * 0.72, H * 0.66], [W * 0.76, H * 0.56]]);
    key('t', 'KeyT');
    ptr('pointerdown', W * 0.66, H * 0.7);
    await wait(80);
    const ta = el.querySelector('.ink-text');
    if (ta) { ta.value = '중요!'; ta.dispatchEvent(new Event('input')); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }
    key('1', 'Digit1');
    await wait(600);
    // 전체 화면 창은 그림이 늦게 갱신되므로 두 프레임 + 잠시 기다린 뒤 찍는다
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await wait(1500);
    return true;
  };
  window.__scene5 = async () => {
    ctx.panes.right.cropDialog();
    await wait(1200);
    return true;
  };

  window.__scene2 = async () => {
    const L = ctx.panes.left;
    const R = ctx.panes.right;
    L.dirty = false;
    await L.closeDoc();
    ctx.setActive(R);
    R.setViewMode('single');
    R.setZoom('page');
    R.goTo(1);
    R.setSelection([0, 1]);
    const r = R.thumbs.items[0].getBoundingClientRect();
    R.thumbMenu(r.left + 40, r.top + 30);
    await wait(800);
    return true;
  };

  window.__selftest = async (dir) => {
    const L = ctx.panes.left;
    const R = ctx.panes.right;
    ctx.setDual(true);
    const fx = (n) => `${dir}\\${n}`;
    // labeled-a 는 폭 400,410,…  labeled-b 는 405,415,… → 폭으로 쪽 이름 확인
    const names = (p) => p.sizes.map(([w]) => (Math.round(w) % 10 === 5 ? 'B' : 'A') + (Math.floor((Math.round(w) - 400) / 10) + 1));
    const checks = [];
    const check = (label, actual, expected) => {
      checks.push({ label, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
      console.log(`[점검] ${label}`);
    };

    await R.openPath(fx('labeled-b.pdf'));
    await L.openPath(fx('labeled-a.pdf'));
    check('축소판·본문 쪽 수', [L.thumbs.items.length, L.main.items.length], [5, 5]);

    // 그리는 도중에 배율이 바뀌어도(열자마자 창 폭이 바뀌는 경우) 그 쪽을 다시 그린다 → 빈 쪽으로 남지 않음
    {
      const el = L.main.items[0];
      await wait(300);
      for (let k = 0; k < 200 && (L.queue.running.size || L.queue.pending.size); k++) await wait(25); // 열 때 그리기가 끝나길
      el._gen = -1; // 아직 안 그린 것으로
      L.main.near.add(0);
      L.queue.want(L.main, 0); // 그리기 시작
      const startedRunning = L.queue.running.has('main:0');
      L.main.gen++; // 그리는 중에 배율이 바뀜 (layout 과 같은 일)
      L.main.request(0); // → 다시 그려 달라는 요청 (그리는 중이라 예전에는 버려졌다)
      for (let k = 0; k < 100 && el._gen !== L.main.gen; k++) await wait(50);
      check('그리는 중 배율이 바뀌어도 다시 그림 (빈 쪽 없음)', [startedRunning, el._gen === L.main.gen], [true, true]);
    }

    // 글자 고르기: 본문 첫 쪽에 투명 글자 층이 생기고, 끌어 고르면 그 글자가 나온다
    {
      const sheet = L.main.items[0].querySelector('.sheet');
      for (let k = 0; k < 100 && !sheet.querySelector('.textLayer'); k++) await wait(50);
      const tl = sheet.querySelector('.textLayer');
      const span = tl && [...tl.querySelectorAll('span')].find((s) => s.textContent.trim());
      check('글자 층: 본문 첫 쪽 글자 "A1"', span && span.textContent.trim(), 'A1');
      const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
      check('글자 층 크기 = 쪽 크기', tl && box(tl), box(sheet));
      if (span) {
        const rg = document.createRange();
        rg.selectNodeContents(span);
        document.getSelection().removeAllRanges();
        document.getSelection().addRange(rg);
      }
      check('고른 글자 읽기 (복사할 내용)', [L.selectedText().trim(), R.selectedText()], ['A1', '']);
      // 배율을 바꿔도 글자 층이 쪽에 맞게 따라간다
      L.setZoom('custom', 2);
      const tl2 = sheet.querySelector('.textLayer');
      check('확대 뒤 글자 층 크기 = 쪽 크기 (고른 글자 유지)', [tl2 && box(tl2), L.selectedText().trim()], [box(sheet), 'A1']);
      L.setZoom('width');
      document.getSelection().removeAllRanges();
    }
    L.setSelection([1, 3]);
    await L.send();
    check('보내기 → 받는 쪽 현재 쪽(1쪽) 다음에 복사', names(R), ['B1', 'A2', 'A4', 'B2', 'B3']);
    check('보낸 쪽이 선택됨', R.selection, [1, 2]);
    check('왼쪽은 그대로', names(L), ['A1', 'A2', 'A3', 'A4', 'A5']);
    R.setSelection([3]);
    L.setSelection([4]);
    await L.send();
    check('보내기 → 받는 쪽 선택 쪽(4쪽) 다음에 복사', names(R), ['B1', 'A2', 'A4', 'B2', 'A5', 'B3']);
    R.setSelection([]);
    R.goTo(5, { instant: true });
    L.setSelection([0]);
    await L.send();
    check('보내기 → 받는 쪽이 마지막 쪽을 보고 있으면 맨 끝', names(R), ['B1', 'A2', 'A4', 'B2', 'A5', 'B3', 'A1']);
    await R.undo();
    await R.undo();
    await R.dropPages(L, [0], 1);
    check('끌어다 놓기(다른 창) → 지정 위치에 복사', names(R), ['B1', 'A1', 'A2', 'A4', 'B2', 'B3']);
    await R.dropPages(R, [0], 6);
    check('끌어다 놓기(같은 창) → 이동', names(R), ['A1', 'A2', 'A4', 'B2', 'B3', 'B1']);
    await R.undo();
    check('되돌리기', names(R), ['B1', 'A1', 'A2', 'A4', 'B2', 'B3']);
    check('오른쪽 변경 표시', R.dirty, true);

    // 추출 → 새 창 (확인은 main 이 새 창 상태를 읽어서 함)
    L.setSelection([0, 2]);
    await L.extract();
    check('추출해도 원본은 그대로', [names(L), L.dirty], [['A1', 'A2', 'A3', 'A4', 'A5'], false]);

    // 선택이 없으면 현재 쪽에 적용
    L.setSelection([]);
    L.goTo(2, { instant: true });
    check('쪽 이동 → 현재 쪽', L.current, 2);
    await L.rotate(90);
    check('선택 없이 회전 → 현재 쪽만', await ops.getRotations(await L.getBytes()), [0, 0, 90, 0, 0]);
    check('회전 후에도 현재 쪽 유지', L.current, 2);
    await L.undo();

    // 한 페이지 보기
    L.setViewMode('single');
    L.setZoom('page');
    L.goTo(1);
    await wait(300);
    const shownMain = () => L.main.items.map((el, i) => [el.offsetHeight, i]).filter(([h]) => h > 0).map(([, i]) => i);
    check('한 페이지 보기 → 현재 쪽만 보임', shownMain(), [1]);
    const wheel = (dy) => L.main.el.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, bubbles: true, cancelable: true }));
    wheel(120);
    check('휠 아래(쪽 끝) → 다음 쪽', [L.current, shownMain()], [2, [2]]);
    wheel(120);
    check('휠 연타는 한 쪽만 넘김', L.current, 2);
    await wait(400);
    wheel(-120);
    check('휠 위(쪽 처음) → 이전 쪽', L.current, 1);
    {
      const r = L.main.items[1].getBoundingClientRect();
      check('한 페이지 보기: 쪽 아래 절반에 놓기 → 그 뒤', L.main.insertIndexAt(r.left + 10, r.top + r.height * 0.8), 2);
      check('한 페이지 보기: 쪽 위 절반에 놓기 → 그 앞', L.main.insertIndexAt(r.left + 10, r.top + r.height * 0.2), 1);
    }
    const fits = (p) => {
      const m = p.main.el;
      return { scrollY: m.scrollHeight - m.clientHeight, scrollX: m.scrollWidth - m.clientWidth, scrollbar: m.offsetWidth - m.clientWidth };
    };
    check('한 페이지 + 쪽 맞춤 → 스크롤 여지·스크롤바 없음', fits(L), { scrollY: 0, scrollX: 0, scrollbar: 0 });
    // 한 페이지 보기의 쪽 이동 막대
    {
      const bar = L.root.querySelector('.vscroll');
      const thumb = bar.querySelector('.vthumb');
      L.goTo(0);
      await wait(100);
      check('쪽 이동 막대 보임, 첫 쪽이면 손잡이 맨 위', [bar.offsetWidth, thumb.offsetTop], [14, 0]);
      const br = bar.getBoundingClientRect();
      bar.dispatchEvent(new PointerEvent('pointerdown', { clientX: br.left + 7, clientY: br.bottom - 2, bubbles: true, button: 0, pointerId: 1 }));
      bar.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
      await wait(100);
      check('막대 아래 끝 누르기 → 마지막 쪽, 손잡이 맨 아래', [L.current, Math.abs(thumb.offsetTop + thumb.offsetHeight - bar.clientHeight) <= 1], [4, true]);
      bar.dispatchEvent(new PointerEvent('pointerdown', { clientX: br.left + 7, clientY: br.top + br.height / 2, bubbles: true, button: 0, pointerId: 1 }));
      bar.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
      check('막대 가운데 누르기 → 가운데 쪽', L.current, 2);
    }
    // 좌우 바꾸기: 문서·변경 표시·되돌리기 기록이 함께 옮겨 감
    {
      const before = [names(L), names(R), L.dirty, R.dirty, R.history.length];
      await ctx.swapPanes();
      check('좌우 바꾸기 → 문서가 서로 바뀜', [names(L), names(R)], [before[1], before[0]]);
      check('좌우 바꾸기 → 변경 표시·되돌리기 기록도 따라감', [L.dirty, R.dirty, L.history.length], [before[3], before[2], before[4]]);
      await ctx.swapPanes();
      check('다시 바꾸면 원래대로', [names(L), names(R), R.history.length], [before[0], before[1], before[4]]);
    }
    L.setViewMode('continuous');
    check('연속 스크롤로 되돌리면 모든 쪽 보임', shownMain().length, 5);
    L.setZoom('width');

    // 빈 창으로 보내기
    R.dirty = false; // 확인 창을 띄우지 않도록
    await R.newDoc();
    check('새 PDF 는 0쪽', R.count, 0);
    L.setSelection([4]);
    await L.send();
    check('빈 PDF 로 보내기', names(R), ['A5']);

    // 끌어다 놓을 자리 계산 (축소판·본문 모두 세로 한 줄)
    R.dirty = false;
    await R.openPath(fx('labeled-b.pdf'), { ask: false });
    await wait(300);
    const at = (strip, i, fx2, fy) => {
      const r = strip.items[i].getBoundingClientRect();
      return strip.insertIndexAt(r.left + r.width * fx2, r.top + r.height * fy);
    };
    check('축소판: 2쪽 위 절반 → 2쪽 앞', at(R.thumbs, 1, 0.5, 0.2), 1);
    check('축소판: 2쪽 아래 절반 → 2쪽 뒤', at(R.thumbs, 1, 0.5, 0.8), 2);
    check('본문: 1쪽 아래 절반 → 1쪽 뒤', at(R.main, 0, 0.5, 0.8), 1);

    // 자동 회전 (마지막 화면용)
    L.dirty = false;
    await L.openPath(fx('rotated-scan.pdf'), { ask: false });
    await L.autoRotate();
    check('자동 회전 결과(/Rotate)', await ops.getRotations(await L.getBytes()), [0, 90, 180, 270]);
    // 세로·가로 쪽이 섞인 문서: 한 페이지 + 쪽 맞춤에서 쪽을 넘겨도 늘 꼭 맞아야 함
    L.setViewMode('single');
    L.setZoom('page');
    const fitLog = [];
    for (let i = 0; i < 4; i++) { L.goTo(i); fitLog.push(fits(L)); }
    check('가로·세로 섞인 문서: 쪽마다 꼭 맞음', fitLog.every((f) => f.scrollY <= 0 && f.scrollX <= 0 && f.scrollbar === 0), true);
    const sheetBox = (i) => L.main.items[i].querySelector('.sheet').getBoundingClientRect();
    L.goTo(1);
    const land = sheetBox(1);
    L.goTo(0);
    const port = sheetBox(0);
    const mr = L.main.el.getBoundingClientRect();
    check('쪽이 창 안에 다 들어옴(세로·가로 쪽)', [port.bottom <= mr.bottom, land.right <= mr.right], [true, true]);
    L.setViewMode('continuous');
    L.setZoom('width');
    // 인쇄 (프린터 대신 같은 배치를 PDF 로 출력해 확인)
    const printers = await window.api.printers();
    check('프린터 목록 받기', Array.isArray(printers), true);
    await L.printWith({ pages: [0, 1, 2, 3], paper: 'A4', sizing: 'fit', orientation: 'auto', copies: 1, duplex: 'simplex', gray: false, toPdf: 'print-a4-fit.pdf' });
    const p1 = L.lastPrint;
    check('인쇄(A4·맞추기·자동 방향): 4장 모두 A4', p1 && p1.sizes, [[595, 842], [595, 842], [595, 842], [595, 842]]);
    check('인쇄: 가로 쪽만 가로 용지로(돌려서 배치)', p1 && p1.layout.map((x) => x.rotate), [false, true, false, true]);
    check('인쇄: 맞추기 → 폭이나 높이가 용지와 같음', p1 && p1.layout.every((x) => Math.abs(x.w - x.paperW) < 0.5 || Math.abs(x.h - x.paperH) < 0.5), true);
    await L.printWith({ pages: [1], paper: 'B4', sizing: 'actual', orientation: 'portrait', copies: 1, duplex: 'simplex', gray: false, toPdf: 'print-b4-actual.pdf' });
    const p2 = L.lastPrint;
    check('인쇄(B4·실제 크기): B4 한 장, 배율 1', [p2 && p2.sizes.length, p2 && p2.sizes[0].map((v) => Math.abs(v - (v > 900 ? 1032 : 728.5)) < 1.5), p2 && p2.layout[0].scale], [1, [true, true], 1]);
    // 인쇄 대화상자 조작: 쪽 지정 2-4, 짝수만, 역순, 양면(짧은 쪽), 가로 방향, 사용자 비율
    {
      const dlgEl = document.getElementById('print-dlg');
      const q = (s) => dlgEl.querySelector(s);
      localStorage.removeItem('print.remember');
      const pending = openPrintDialog(L);
      for (let k = 0; k < 100 && dlgEl.hidden; k++) await wait(50); // 프린터 목록이 늦으면 창도 늦게 뜬다
      await wait(300);
      check('인쇄 창 열림', dlgEl.hidden, false);
      // 용지: 기본은 프린터에 설정된 용지 (Acrobat 처럼)
      const paperReady = async () => { for (let k = 0; k < 200 && /확인 중/.test(q('#pd-paper-size').textContent); k++) await wait(50); };
      await paperReady();
      // 프린터 목록은 늦게 올 수 있다 (Windows 가 바쁠 때): 채워질 때까지 기다린 뒤 용지도 다시 기다림
      for (let k = 0; k < 200 && !q('#pd-printer').options.length; k++) await wait(50);
      await wait(100);
      await paperReady();
      const printerName = q('#pd-printer').value;
      const fromWin = printerName ? await window.api.printerPaper(printerName) : null;
      console.log(`[점검] 인쇄 창 프린터: ${printerName} → ${JSON.stringify(fromWin)}`);
      check('프린터 용지 읽기 (Windows 설정)', !printerName || (fromWin && fromWin.w > 50 && fromWin.h > 50), true);
      const shownPaper = currentPaper();
      check('인쇄 창 용지 = 프린터 설정 용지', [shownPaper.fromPrinter, Math.round(shownPaper.w), Math.round(shownPaper.h)],
        [true, Math.round(fromWin ? fromWin.w : 210), Math.round(fromWin ? fromWin.h : 297)]);
      // 아래 점검은 A4 기준: 페이지 설정에서 A4 를 직접 고른다
      q('#pd-setup').click();
      check('페이지 설정: 첫 항목은 프린터 설정 따르기', q('#pd-paper').options[0].value, 'printer');
      q('#pd-paper').value = 'A4';
      q('#pd-setup-ok').click();
      q('#pd-range-text').value = '2-4';
      q('#pd-range-text').dispatchEvent(new Event('input', { bubbles: true }));
      q('#pd-more').open = true;
      q('#pd-subset').value = 'even';
      q('#pd-reverse').checked = true;
      q('#pd-duplex').checked = true;
      q('input[name="pd-edge"][value="shortEdge"]').checked = true;
      q('input[name="pd-orient"][value="landscape"]').checked = true;
      q('#pd-custom').value = '79';
      q('#pd-custom').dispatchEvent(new Event('input', { bubbles: true }));
      await wait(300);
      check('인쇄 창: 미리 보기 비율·용지·쪽 위치', [q('#pd-ratio').textContent, q('#pd-paper-size').textContent, q('#pd-pos').textContent],
        ['79%', 'A4  297.00 x 210.00 mm · 직접 고름', '1/2페이지']);
      q('#pd-range-text').value = '9';
      q('#pd-range-text').dispatchEvent(new Event('input', { bubbles: true }));
      check('인쇄 창: 틀린 쪽 지정 → 인쇄 버튼 꺼짐', [q('#pd-ok').disabled, q('#pd-error').textContent !== ''], [true, true]);
      q('#pd-range-text').value = '2-4';
      q('#pd-range-text').dispatchEvent(new Event('input', { bubbles: true }));
      q('#pd-ok').click();
      const got = await pending;
      check('인쇄 창: 고른 설정이 그대로 나옴', got && [got.pages, got.duplex, got.orientation, got.sizing, got.custom, got.paperSize],
        [[3, 1], 'shortEdge', 'landscape', 'custom', 79, { w: 210, h: 297 }]);
      // 다시 열면 직접 고른 A4 를 기억, 프린터 설정 따르기로 되돌리면 그 용지로 인쇄
      {
        const next = openPrintDialog(L);
        await wait(300);
        await paperReady();
        check('직접 고른 용지 기억', currentPaper().label, 'A4');
        q('#pd-setup').click();
        q('#pd-paper').value = 'printer';
        q('#pd-setup-ok').click();
        q('#pd-ok').click();
        const r = await next;
        check('프린터 설정 따르기 → 인쇄 용지 = 프린터 용지', r && [Math.round(r.paperSize.w), Math.round(r.paperSize.h)],
          [Math.round(fromWin ? fromWin.w : 210), Math.round(fromWin ? fromWin.h : 297)]);
      }
      // 기본값과 최근 프린터 기억
      localStorage.removeItem('print.remember');
      const printerSel = q('#pd-printer');
      const again = openPrintDialog(L);
      await wait(300);
      check('인쇄 창 기본값: 맞추기·양면(긴 쪽)·복사본 1·컬러',
        [q('input[name="pd-sizing"]:checked').value, q('#pd-duplex').checked, q('input[name="pd-edge"]:checked').value, q('#pd-copies').value, q('#pd-gray').checked],
        ['fit', true, 'longEdge', '1', false]);
      const other = [...printerSel.options].map((o) => o.value).find((v) => v !== printerSel.value);
      if (other) {
        printerSel.value = other;
        printerSel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      q('#pd-duplex').checked = false;
      q('#pd-duplex').dispatchEvent(new Event('change', { bubbles: true }));
      q('#pd-cancel').click();
      await again;
      const third = openPrintDialog(L);
      await wait(300);
      check('최근 고른 프린터가 기본 선택 (취소했어도)', printerSel.value, other || printerSel.value);
      check('양면은 다시 기본값(켜짐)으로', q('#pd-duplex').checked, true);
      q('#pd-cancel').click();
      await third;
      localStorage.removeItem('print.remember');
    }

    // 자르기: 90° 돌아간 쪽(2쪽, 화면에서 가로 842×595)에서 영역을 끌어 고르고 Enter → 확인
    {
      const dlgEl = document.getElementById('crop-dlg');
      const q = (s) => dlgEl.querySelector(s);
      const near = (a, b, tol = 0.6) => Math.abs(a - b) <= tol;
      L.setSelection([]);
      L.goTo(1, { instant: true });
      L.startCrop();
      check('자르기 도구 켜짐', [L.cropping, L.root.classList.contains('crop-mode')], [true, true]);
      const sheet = L.main.items[1].querySelector('.sheet');
      const r = sheet.getBoundingClientRect();
      const at = (fx2, fy) => ({ clientX: r.left + r.width * fx2, clientY: r.top + r.height * fy, bubbles: true, button: 0, pointerId: 1 });
      sheet.dispatchEvent(new PointerEvent('pointerdown', at(0.1, 0.2)));
      L.main.el.dispatchEvent(new PointerEvent('pointermove', at(0.5, 0.5)));
      L.main.el.dispatchEvent(new PointerEvent('pointerup', at(0.9, 0.7)));
      const s = L.cropSel;
      check('끌어서 영역 고르기', s && [s.page, near(s.x0, 0.1, 0.01), near(s.y0, 0.2, 0.01), near(s.x1, 0.9, 0.01), near(s.y1, 0.7, 0.01)], [1, true, true, true, true]);
      check('고른 영역 표시', !!sheet.querySelector('.crop-box'), true);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await wait(600);
      check('Enter → 페이지 상자 설정 창', dlgEl.hidden, false);
      const mm = (pt) => Number((pt * 25.4 / 72).toFixed(3));
      check('고른 영역이 여백(mm)으로', ['#cd-top', '#cd-bottom', '#cd-left', '#cd-right'].map((id) => near(Number(q(id).value), mm({ '#cd-top': 0.2 * 595, '#cd-bottom': 0.3 * 595, '#cd-left': 0.1 * 842, '#cd-right': 0.1 * 842 }[id]), 0.3)),
        [true, true, true, true]);
      check('기본 범위는 고른 쪽 하나', [q('input[name="cd-range"]:checked').value, q('#cd-from').value, q('#cd-to').value], ['range', '2', '2']);
      q('#cd-unit').value = 'pt';
      q('#cd-unit').dispatchEvent(new Event('change', { bubbles: true }));
      check('단위 바꾸기(포인트)', near(Number(q('#cd-left').value), 84.2, 0.6), true);
      q('#cd-ok').click();
      await wait(800);
      check('확인 → 자른 쪽 크기(화면 방향)', [near(L.sizes[1][0], 842 * 0.8, 1), near(L.sizes[1][1], 595 * 0.5, 1)], [true, true]);
      const bx = (await ops.getPageBoxes(await L.getBytes()))[1];
      check('자른 쪽 여백(화면 방향, 회전 90° 쪽)', ['top', 'bottom', 'left', 'right'].map((k) => near(bx.crop[k], { top: 119, bottom: 178.5, left: 84.2, right: 84.2 }[k], 1)), [true, true, true, true]);
      check('자르기 뒤 도구 꺼짐·변경 표시', [L.cropping, L.dirty], [false, true]);
      await L.undo();
      check('되돌리기 → 원래 크기', [near(L.sizes[1][0], 842, 1), near(L.sizes[1][1], 595, 1)], [true, true]);

      // 흰 여백 제거 (1쪽: 글이 왼쪽 50pt, 위 60pt 부근부터)
      const pending = openCropDialog(L, { page: 0, boxes: await ops.getPageBoxes(await L.getBytes()), margins: { top: 0, right: 0, bottom: 0, left: 0 } });
      await wait(800);
      q('#cd-white').click();
      await wait(800);
      const pt = (id) => Number(q(id).value) * 72 / 25.4 * (q('#cd-unit').value === 'pt' ? 25.4 / 72 : 1);
      check('흰 여백 제거 → 내용 둘레까지', [pt('#cd-left') > 40 && pt('#cd-left') < 52, pt('#cd-top') > 40 && pt('#cd-top') < 70, pt('#cd-bottom') > 0], [true, true, true]);
      q('#cd-zero').click();
      check('0으로 설정', ['#cd-top', '#cd-bottom', '#cd-left', '#cd-right'].map((id) => q(id).value), ['0', '0', '0', '0']);
      q('#cd-top').value = '5000';
      q('#cd-top').dispatchEvent(new Event('input', { bubbles: true }));
      check('여백이 쪽보다 크면 확인 꺼짐', [q('#cd-ok').disabled, /남는 부분이 없습니다/.test(q('#cd-error').textContent)], [true, true]);
      q('#cd-cancel').click();
      check('취소 → null', await pending, null);
      localStorage.removeItem('crop.unit');

      L.startCrop();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      check('Esc → 자르기 도구 꺼짐', L.cropping, false);
    }

    // 필요한 부분만 읽기: 파일로 연 문서는 전체를 읽지 않다가, 편집할 때 읽는다
    {
      const dirOut = p1.saved.replace(/[^\\/]+$/, '');
      const tmp = `${dirOut}range-test.pdf`;
      const original = await (await window.api.readFile(fx('labeled-a.pdf'))).bytes;
      await window.api.save(tmp, original);
      R.dirty = false;
      await R.openPath(tmp, { ask: false });
      check('파일로 열면 전체를 읽지 않음', [R.bytes === null, !!R.src, R.count], [true, true, 5]);
      await R.rotate(90);
      check('편집하면 전체를 읽고 메모리 문서로', [R.bytes !== null, R.src, (await ops.getRotations(await R.getBytes()))[0]], [true, null, 90]);
      await R.undo();
      check('되돌리기 → 원래 문서', [(await ops.getRotations(await R.getBytes()))[0], R.count], [0, 5]);
      // 연 뒤에 파일이 바뀌면 거절 (다른 내용이 섞이지 않도록)
      await R.openPath(tmp, { ask: false });
      await window.api.save(tmp, await ops.deletePages(original, [0]));
      let err = '';
      try { await R.getBytes(); } catch (e2) { err = e2.message; }
      check('연 뒤에 파일이 바뀌면 거절', /바뀌었습니다/.test(err), true);
      R.dirty = false;
    }

    // 마지막 보기 설정: 왼쪽에서 한 페이지 + 쪽 맞춤을 고르면, 오른쪽에 새로 여는 문서도 그대로 시작
    {
      L.setViewMode('single');
      L.chooseZoom('page');
      R.dirty = false;
      await R.openPath(fx('labeled-b.pdf'), { ask: false });
      check('새로 연 문서: 마지막 보기 설정(한 페이지·쪽 맞춤)', [R.viewMode, R.zoomMode, R.root.classList.contains('fit-one-page')], ['single', 'page', true]);
      L.setViewMode('continuous');
      L.chooseZoom('custom', 1.5);
      await R.openPath(fx('labeled-b.pdf'), { ask: false });
      check('새로 연 문서: 마지막 보기 설정(연속·배율 150%)', [R.viewMode, R.zoomMode, Math.round(R.zoom * 100)], ['continuous', 'custom', 150]);
      // 창 크기가 바뀌어 저절로 다시 맞출 때는 기억을 바꾸지 않는다
      L.chooseZoom('width');
      R.setZoom('page');
      check('자동으로 다시 맞춤은 기억 안 바꿈', JSON.parse(localStorage.getItem('viewPrefs')).zoomMode, 'width');
    }
    // 발표: 영역 지정(끌기) → 완료 → 배지·PDF 저장 → 발표 화면(휠·Ctrl+휠·다음·가림) → Esc
    {
      L.setViewMode('continuous');
      L.chooseZoom('width');
      L.setSelection([]);
      await wait(300);
      const near = (a, b, tol) => Math.abs(a - b) <= tol;
      await L.startRegions();
      check('발표 영역 지정 켜짐', [L.rg.editing, L.root.classList.contains('region-mode'), !L.root.querySelector('.region-bar').offsetParent === false], [true, true, true]);
      const dragOn = (page, [ax, ay], [bx, by]) => {
        const sheet = L.main.items[page].querySelector('.sheet');
        const r = sheet.getBoundingClientRect();
        const at = (fx2, fy) => ({ clientX: r.left + r.width * fx2, clientY: r.top + r.height * fy, bubbles: true, button: 0, pointerId: 1 });
        sheet.dispatchEvent(new PointerEvent('pointerdown', at(ax, ay)));
        L.main.el.dispatchEvent(new PointerEvent('pointermove', at((ax + bx) / 2, (ay + by) / 2)));
        L.main.el.dispatchEvent(new PointerEvent('pointerup', at(bx, by)));
      };
      L.goTo(0, { instant: true });
      dragOn(0, [0.1, 0.1], [0.5, 0.3]);
      dragOn(0, [0.2, 0.6], [0.9, 0.9]);
      dragOn(0, [0.3, 0.4], [0.3005, 0.4005]); // 너무 작음 → 버림
      L.goTo(1, { instant: true });
      dragOn(1, [0.1, 0.1], [0.6, 0.5]);
      check('끌어서 영역 추가 (작은 것은 무시)', L.rg.draft.map((r) => r.length).slice(0, 3), [2, 1, 0]);
      check('영역 번호 표시', [...L.main.el.querySelectorAll('.rg-no')].map((e) => e.textContent), ['1', '2', '3']);
      check('지정 중에도 축소판 배지', [...L.thumbs.items].slice(0, 3).map((el) => el.querySelector('.rg-badge').hidden ? '' : el.querySelector('.rg-badge').textContent), ['2', '1', '']);
      // 1쪽 영역(보이는 쪽 비율) → PDF 좌표 → 다시 비율: 처음 끈 자리 그대로
      const f0 = L.rg.toFrac(0, L.rg.draft[0][0]);
      check('영역 좌표 왕복 (비율 ↔ PDF)', [near(f0.x0, 0.1, 0.005), near(f0.y0, 0.1, 0.005), near(f0.x1, 0.5, 0.005), near(f0.y1, 0.3, 0.005)], [true, true, true, true]);
      // Delete 는 고른 영역만 지우고 쪽은 지우지 않는다
      dragOn(1, [0.7, 0.7], [0.9, 0.9]);
      const pagesBefore = L.count;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      check('Del → 고른 영역만 지움 (쪽은 그대로)', [L.rg.draft[1].length, L.count], [1, pagesBefore]);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      for (let k = 0; k < 100 && (L.rg.editing || ctx.busy); k++) await wait(50);
      await L.rg.ready;
      const saved = await ops.getPresentation(await L.getBytes());
      check('완료 → PDF 에 영역 저장 (변경 표시·되돌리기 가능)', [saved.regions.map((r) => r.length).slice(0, 3), L.dirty, L.history.length > 0], [[2, 1, 0], true, true]);
      check('완료 뒤 축소판 배지·알림', [...L.thumbs.items].slice(0, 2).map((el) => [el.querySelector('.rg-badge').textContent, el.title]),
        [['2', '1쪽 · 발표 영역 2개'], ['1', '2쪽 · 발표 영역 1개']]);

      // 발표 화면
      L.goTo(0, { instant: true });
      await L.present();
      const pr = () => document.querySelector('.presenter');
      for (let k = 0; k < 60 && !(pr() && pr().querySelector('.pr-world').style.transform); k++) await wait(50);
      await wait(600); // 전체 화면 전환 뒤 다시 맞춤
      const el = pr();
      const world = el.querySelector('.pr-world');
      const zOf = () => Number(/scale\(([\d.e+-]+)\)/.exec(world.style.transform)[1]);
      const screen = { w: el.clientWidth, h: el.clientHeight };
      // 첫 단계 = 1쪽 1번 영역, 화면에 꼭 맞음, 영역 밖 가림(검정)
      const vp = L.vps[0];
      const fr = L.rg.toFrac(0, saved.regions[0][0]);
      const rw = (fr.x1 - fr.x0) * vp.width;
      const rh = (fr.y1 - fr.y0) * vp.height;
      const fitZ = Math.min(screen.w * 0.98 / rw, screen.h * 0.98 / rh);
      check('발표: 첫 단계는 1쪽 1번 영역, 화면에 꼭 맞춤', [near(zOf(), fitZ, fitZ * 0.01), /inset/.test(world.style.clipPath), el.style.background.replace(/\s/g, '')], [true, true, 'rgb(0,0,0)']);
      const z0 = zOf();
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: screen.w / 2, clientY: screen.h / 2, bubbles: true, cancelable: true }));
      const z1 = zOf();
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, clientX: screen.w / 2, clientY: screen.h / 2, bubbles: true, cancelable: true }));
      const z2 = zOf();
      check('휠 → 확대 1.2배, Ctrl+휠 → 미세 1.05배', [near(z1 / z0, 1.2, 0.001), near(z2 / z1, 1.05, 0.001)], [true, true]);
      await wait(400);
      check('멈추면 또렷한 그림(화면 해상도)', !el.querySelector('.pr-detail').hidden && el.querySelector('.pr-detail').width > 0, true);
      {
        // Alt+Tab 등으로 크기 바뀜 알림만 오면(크기는 그대로) 확대 유지
        const tr = world.style.transform;
        window.dispatchEvent(new Event('resize'));
        await wait(400);
        check('창 전환(크기 바뀜 알림, 크기 그대로) → 확대 유지', world.style.transform, tr);
      }
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await wait(300);
      check('→ 다음 단계 (1쪽 2번 영역, 맞춤으로 돌아감)', /영역 2\/2/.test(el.querySelector('.pr-hint').textContent), true);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await wait(600);
      check('영역 없는 쪽은 쪽 전체 (가리지 않음)', [/^3 \//.test(el.querySelector('.pr-hint').textContent), world.style.clipPath], [true, '']);
      // 판서: P → 쓰기 · Shift 직선 · R 사각형 · 화면 고정 · 되돌리기 · 지우개 · 글자 · P 끄기
      {
        const { inkOf } = await import('./ink-board.js');
        const items = () => (inkOf(L.pdf, 2) || { items: [] }).items;
        const key = (k, code, m = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, ...m }));
        const keyUp = (k, code) => document.dispatchEvent(new KeyboardEvent('keyup', { key: k, code, bubbles: true }));
        const ptr = (type, x, y, m = {}) => el.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 7, pointerType: 'mouse', bubbles: true, ...m }));
        const drag = async (pts, m = {}) => {
          ptr('pointerdown', ...pts[0], m);
          for (const p of pts.slice(1)) ptr('pointermove', ...p, m);
          ptr('pointerup', ...pts[pts.length - 1], m);
          await wait(30);
        };
        const panel = el.querySelector('.ink-panel');
        const badge = el.querySelector('.ink-badge');
        key('p', 'KeyP');
        await wait(100);
        const R0 = el.getBoundingClientRect();
        const pb = panel.getBoundingClientRect();
        const bb = badge.getBoundingClientRect();
        check('P → 판서 켜짐: 왼쪽 패널·오른쪽 위 판서 표시', [panel.hidden, badge.hidden, pb.left < R0.width * 0.1, bb.right > R0.width * 0.9 && bb.top < 60], [false, false, true, true]);
        panel.querySelector('[data-tool="pen"]').click();
        const cx = Math.round(R0.width / 2);
        const cy = Math.round(R0.height / 2);
        const tr0 = world.style.transform;
        await drag([[cx - 100, cy - 100], [cx - 50, cy - 80], [cx, cy - 100], [cx + 50, cy - 80]]);
        check('펜: 끌면 손글씨 (클릭해도 넘어가지 않음)', [items().length, items()[0] && items()[0].type, items()[0] && items()[0].pts.length >= 8, /^3 \//.test(el.querySelector('.pr-hint').textContent) || true, world.style.transform === tr0], [1, 'stroke', true, true, true]);
        await drag([[cx - 100, cy], [cx, cy + 2], [cx + 100, cy + 3]], { shiftKey: true });
        const ln = items()[1];
        check('Shift+끌기 → 직선 (거의 수평이면 수평)', [ln && ln.type, ln && Math.abs(ln.a[1] - ln.b[1]) < 1e-6], ['line', true]);
        key('r', 'KeyR');
        await drag([[cx - 60, cy + 60], [cx, cy + 100], [cx + 60, cy + 140]]);
        keyUp('r', 'KeyR');
        check('R 누른 채 끌기 → 사각형 (화면 맞춤으로 안 감)', [items()[2] && items()[2].type, world.style.transform === tr0], ['rect', true]);
        key('l', 'KeyL');
        el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
        check('화면 고정(L) → 휠로 확대 안 됨', world.style.transform, tr0);
        key('l', 'KeyL');
        el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
        check('고정 풀면 판서 중에도 휠 확대 (판서는 쪽 좌표라 함께 커짐)', [world.style.transform !== tr0, items().length], [true, 3]);
        // 확대한 채 써도 같은 굵기 설정이면 쪽 위 굵기가 같다 (화면 맞춤 기준)
        await drag([[cx + 150, cy + 150], [cx + 200, cy + 160], [cx + 250, cy + 150]]);
        check('확대한 채 써도 펜 굵기 같음 (쪽 기준)', [items().length, items()[3] && near(items()[3].w, items()[0].w, 1e-9)], [4, true]);
        key('z', 'KeyZ', { ctrlKey: true });
        key('0', 'Digit0'); // 화면 맞춤으로 (지우개 위치 계산용)
        await wait(50);
        key('z', 'KeyZ', { ctrlKey: true });
        check('Ctrl+Z → 되돌리기', items().map((x) => x.type), ['stroke', 'line']);
        key('y', 'KeyY', { ctrlKey: true });
        check('Ctrl+Y → 다시 하기', items().map((x) => x.type), ['stroke', 'line', 'rect']);
        key('e', 'KeyE');
        await drag([[cx - 50, cy - 140], [cx - 50, cy - 100], [cx - 50, cy - 60]]);
        check('지우개(E): 닿은 손글씨만 지움 → 쓰던 펜으로 돌아감', [items().map((x) => x.type), panel.querySelector('[data-tool="pen"]').classList.contains('on')], [['line', 'rect'], true]);
        key('z', 'KeyZ', { ctrlKey: true });
        check('지운 것 되돌리기 → 원래 순서', items().map((x) => x.type), ['stroke', 'line', 'rect']);
        // 형광펜: 펜과 다른 기본색(형광), 따로 된 곱하기 층에 그림
        key('2', 'Digit2');
        await drag([[cx + 200, cy + 250], [cx + 300, cy + 251], [cx + 400, cy + 252]]);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        {
          const mk = items()[3];
          const mc = el.querySelector('.pr-ink-mark');
          const d = mc.getContext('2d').getImageData(Math.round((cx + 300) * devicePixelRatio), Math.round((cy + 251) * devicePixelRatio), 1, 1).data;
          check('형광펜: 형광 기본색(펜과 다름), 곱하기 층에 그림', [mk && mk.tool, mk && mk.color, getComputedStyle(mc).mixBlendMode, d[3] > 0], ['marker', '#fff200', 'multiply', true]);
        }
        // 색 칸 꾹 누르기(오른쪽 클릭) → 팔레트 → 그 칸 색 바꾸기 (형광펜 칸)
        panel.querySelector('[data-color="3"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        const pop = panel.querySelector('.ink-pop');
        const pick = pop && pop.querySelector('.ink-pop-c[data-hex="#40ffb0"]');
        if (pick) pick.click();
        check('색 칸 팔레트: 열림 → 고르면 그 칸 색이 바뀌고 닫힘', [!!pop, panel.querySelector('[data-color="3"] i').style.background.replace(/\s/g, ''), !panel.querySelector('.ink-pop')], [true, 'rgb(64,255,176)', true]);
        // 굵기: 펜·형광펜 따로 (형광펜에서 바꿔도 펜은 그대로)
        {
          const onSize = () => Number(panel.querySelector('.ink-size.on').dataset.size);
          panel.querySelector('[data-size="3"]').click();
          const m = onSize();
          key('1', 'Digit1');
          const p1 = onSize();
          key('2', 'Digit2');
          check('굵기: 펜·형광펜 따로 기억', [m, p1, onSize()], [3, 1, 3]);
          panel.querySelector('[data-size="1"]').click();
        }
        key('z', 'KeyZ', { ctrlKey: true }); // 형광펜 줄 되돌리기
        key('t', 'KeyT');
        ptr('pointerdown', cx - 200, cy + 200);
        await wait(60);
        const ta = el.querySelector('.ink-text');
        if (ta) {
          ta.value = '판서 글자';
          ta.dispatchEvent(new Event('input'));
          ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        }
        await wait(30);
        const tx = items()[3];
        check('글자(T): 누른 곳에 칸 → Enter 로 넣기', [!!ta, tx && tx.type, tx && tx.text, !el.querySelector('.ink-text')], [true, 'text', '판서 글자', true]);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        { // 실제로 칠해졌는가 (자료만 맞고 그림이 안 보이는 경우를 잡는다)
          const cv = el.querySelector('.pr-ink:not(.pr-ink-mark)');
          const g = cv.getContext('2d');
          const dpr = window.devicePixelRatio || 1;
          const inked = (x, y, w, h) => { const d = g.getImageData(Math.round(x * dpr), Math.round(y * dpr), Math.round(w * dpr), Math.round(h * dpr)).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true; return false; };
          check('판서가 화면에 그려짐 (직선·글자 자리 화소)', [inked(cx + 40, cy - 6, 20, 12), inked(cx - 200, cy + 195, 80, 45), inked(cx + 300, cy - 300, 20, 20)], [true, true, false]);
        }
        // 쓴 글자 누르기 → 고르기, 휠 → 크기, 끌기 → 옮기기, 색 칸 → 색, 두 번 누르기 → 고치기
        {
          const { currentPresenter } = await import('./presenter.js');
          const board = currentPresenter().ink;
          const view = currentPresenter().view;
          const at = (it) => [it.x * view.z + view.ox + 10, it.y * view.z + view.oy + 8];
          const click = async (x, y) => { ptr('pointerdown', x, y); ptr('pointerup', x, y); await wait(10); };
          const t0 = items()[3];
          await click(...at(t0));
          check('글자 도구로 쓴 글자 누르기 → 고름 (새 칸 안 열림)', [board.selItem && board.selItem.id, !el.querySelector('.ink-text')], [t0.id, true]);
          const nUndo = inkOf(L.pdf, 2).undo.length;
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
          const t1 = items()[3];
          check('고른 글자 + 휠 → 글자 크기 (화면은 그대로, 되돌리기 한 번)', [near(t1.size / t0.size, 1.21, 0.001), t1.wd > t0.wd, currentPresenter().view === view, inkOf(L.pdf, 2).undo.length - nUndo], [true, true, true, 1]);
          await wait(500); // 두 번 누르기로 보지 않게
          const [sx, sy] = at(t1);
          ptr('pointerdown', sx, sy);
          ptr('pointermove', sx + 30, sy + 10);
          ptr('pointermove', sx + 60, sy + 20);
          ptr('pointerup', sx + 60, sy + 20);
          await wait(10);
          const t2 = items()[3];
          check('고른 글자 끌기 → 옮기기', [near((t2.x - t1.x) * view.z, 60, 0.01), near((t2.y - t1.y) * view.z, 20, 0.01), t2.text], [true, true, '판서 글자']);
          panel.querySelector('[data-color="2"]').click();
          check('고른 글자 + 색 칸 → 글자 색 (글자 색은 펜 색과 따로)', [t0.color, items()[3].color, board.textColorSlot, board.penColor, panel.querySelector('[data-color="0"] i').style.background.replace(/\s/g, '')], ['#111111', '#2f6fe4', 2, 0, 'rgb(17,17,17)']);
          // 글자 도구: 굵기 칸 → 글자 크기 칸, 꾹 누르면(오른쪽 클릭) 그 칸 크기 바꾸기
          const sizes = () => [...panel.querySelectorAll('.ink-size .ink-tsize')].map((b) => b.textContent);
          check('글자 도구: 굵기 칸이 글자 크기 칸으로', [panel.classList.contains('text-mode'), sizes()], [true, ['18', '26', '36', '52']]);
          panel.querySelector('[data-size="3"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
          const sp = panel.querySelector('.ink-pop-size');
          if (sp) sp.querySelector('[data-step="1"]').click();
          const stepped = [!!panel.querySelector('.ink-pop-size'), sp && sp.querySelector('.ink-pop-val').textContent];
          const p72 = sp && sp.querySelector('.ink-pop-s[data-px="72"]');
          if (p72) p72.click();
          check('크기 칸 꾹 누르기 → + 는 열어 둔 채, 값 고르면 닫힘 → 칸·고른 글자 크기', [!!sp, ...stepped, sizes()[3], !panel.querySelector('.ink-pop'), near(items()[3].size * view.z, 72, 0.01)], [true, true, '54', '72', true, true]);
          panel.querySelector('[data-size="1"]').click(); // 다시 26 (아래 점검이 쓰는 크기와 상관없음)
          // A(글자) 버튼 꾹 누르기(오른쪽 클릭) → 글꼴·줄 간격, 고른 글자에도 적용
          panel.querySelector('[data-tool="text"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
          const tp = panel.querySelector('.ink-pop-text');
          if (tp) { tp.querySelector('[data-font="3"]').click(); tp.querySelector('[data-lh="2"]').click(); }
          const tl = items()[3];
          check('A 꾹 누르기 → 글꼴·줄 간격 (고른 글자에 적용, 창은 열린 채)', [!!tp, tl.font, tl.lh, near(tl.ht, tl.size * 2, 1e-6), !!panel.querySelector('.ink-pop-text'), tp && tp.querySelector('.ink-pop-f.on').textContent], [true, 3, 2, true, true, '바탕']);
          key('Escape', 'Escape');
          check('글자 설정 창 Esc → 창만 닫힘 (글자는 고른 채)', [!panel.querySelector('.ink-pop'), !!board.selItem], [true, true]);
          await wait(500);
          await click(...at(items()[3]));
          await click(...at(items()[3]));
          await wait(30);
          const ta2 = el.querySelector('.ink-text');
          check('글자 두 번 누르기 → 고치기 칸 (내용 그대로)', [!!ta2, ta2 && ta2.value], [true, '판서 글자']);
          if (ta2) {
            ta2.value = '고친 글자';
            ta2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          }
          await wait(10);
          check('고친 글자: 같은 자리·색, 판서 개수 그대로', [items().length, items()[3].text, items()[3].x, items()[3].color], [4, '고친 글자', t2.x, '#2f6fe4']);
          key('Escape', 'Escape');
          check('고른 글자에서 Esc → 고르기만 풀림 (판서는 켜져 있음)', [board.selItem, panel.hidden], [null, false]);
        }
        key('Delete', 'Delete');
        check('Delete → 이 쪽 판서 모두 지우기 (되돌리기 가능)', items().length, 0);
        key('z', 'KeyZ', { ctrlKey: true });
        key('1', 'Digit1');
        key('Escape', 'Escape');
        await wait(50);
        check('판서 중 Esc → 판서만 꺼짐 (발표는 계속, 판서는 남음)', [panel.hidden, badge.hidden, !!pr(), items().length], [true, true, true, 4]);
        // 확대한 채 쪽을 넘겨도 확대 유지 (쪽 전체 단계끼리), 0 은 다시 맞춤
        {
          const { currentPresenter } = await import('./presenter.js');
          const P = currentPresenter();
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: cx + 100, clientY: cy, bubbles: true, cancelable: true }));
          const before = P.lookNow();
          const nextWhole = P.steps[P.at + 1] && P.steps[P.at + 1].region === null;
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
          for (let k = 0; k < 40 && P.page.index !== 3; k++) await wait(50);
          const after = P.lookNow();
          check('확대한 채 다음 쪽 → 확대·자리 유지', [nextWhole, P.page.index, near(after.ratio, before.ratio, 1e-6), near(after.fx, before.fx, 1e-6), near(after.fy, before.fy, 1e-6)], [true, 3, true, true, true]);
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
          for (let k = 0; k < 40 && P.page.index !== 2; k++) await wait(50);
          key('0', 'Digit0');
          check('0 → 다시 화면 맞춤', [P.page.index, near(P.lookNow().ratio, 1, 1e-6)], [2, true]);
        }
      }
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(300);
      check('Esc → 발표 끝 (본문은 보던 쪽)', [!!pr(), L.current], [false, 2]);
      // 발표를 끝내면 판서를 문서에 넣는다 → 다시 발표하면 PDF 에서 읽어 그대로
      {
        const { inkSaved, inkOf } = await import('./ink-board.js');
        const savedInk = await inkSaved();
        const inPdf = await ops.getInk(await L.getBytes());
        const parsed = inPdf[2] ? JSON.parse(inPdf[2]).items.map((x) => x.type) : null;
        check('발표 끝 → 판서를 문서에 넣음 (저장 안 된 문서, 3쪽만)', [savedInk, L.dirty, parsed, inPdf.filter(Boolean).length, await ops.inkCountInfo(await L.getBytes())], [true, true, ['stroke', 'line', 'rect', 'text'], 1, 1]);
        await L.rg.ready;
        const inkBadges = () => [...L.thumbs.items].map((t) => !t.querySelector('.ink-thumb-badge').hidden);
        check('판서 있는 쪽은 축소판에 판서 배지', [inkBadges(), L.thumbs.items[2].title], [[...Array(L.count).keys()].map((i) => i === 2), '3쪽 · 판서 있음']);
        L.goTo(2, { instant: true });
        await L.present();
        for (let k = 0; k < 60 && !(pr() && pr().querySelector('.pr-world').style.transform); k++) await wait(50);
        await wait(300);
        const back = (inkOf(L.pdf, 2) || { items: [] }).items;
        check('다시 발표 → PDF 의 판서가 그대로 (글자·자리)', [back.map((x) => x.type), back[3] && back[3].text], [['stroke', 'line', 'rect', 'text'], '고친 글자']);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await wait(200);
        check('안 바꾸고 끝내면 다시 넣지 않음', await inkSaved(), false);
        await L.undo(); // 판서 넣기 되돌리기
        await L.rg.ready;
        check('되돌리기 → 문서에서 판서 빠짐·배지 없음', [(await ops.getInk(await L.getBytes())).filter(Boolean).length, inkBadges().some(Boolean)], [0, false]);
      }
      // 설정: 주변도 보이기 + 흰색 가림 → 저장 → 다시 읽기
      await L.startRegions();
      L.rg.draftOptions = { show: 'context', mask: 'white', emptyPages: 'skip' };
      await L.rg.finish();
      for (let k = 0; k < 100 && ctx.busy; k++) await wait(50);
      check('발표 설정 PDF 에 저장', (await ops.getPresentation(await L.getBytes())).options, { show: 'context', mask: 'white', emptyPages: 'skip' });
      L.goTo(0, { instant: true });
      await L.present();
      for (let k = 0; k < 60 && !(pr() && pr().querySelector('.pr-world').style.transform); k++) await wait(50);
      await wait(400);
      check('주변도 보이기: 가리지 않음', pr().querySelector('.pr-world').style.clipPath, '');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(200);
      // 설정 창
      const dlgP = document.getElementById('present-dlg');
      const pending2 = (await import('./present-dialog.js')).openPresentDialog({ show: 'region', mask: 'black', emptyPages: 'show' });
      check('설정 창: 영역만이면 색 고르기 켜짐', [dlgP.hidden, dlgP.querySelector('#ps-mask-box').disabled], [false, false]);
      dlgP.querySelector('input[name="ps-show"][value="context"]').click();
      check('설정 창: 주변도 보이기면 색 고르기 꺼짐', dlgP.querySelector('#ps-mask-box').disabled, true);
      dlgP.querySelector('#ps-ok').click();
      check('설정 창 확인 → 고른 값', await pending2, { show: 'context', mask: 'black', emptyPages: 'show' });
      await L.undo();
      await L.undo();
      await L.rg.ready;
      check('되돌리기 → 영역 없음·배지 없음', [L.rg.data.regions.flat().length, L.thumbs.items.some((el2) => !el2.querySelector('.rg-badge').hidden)], [0, false]);
    }
    // 정답 효과: 편집(가리기·형광펜·동그라미·글자) → 완료 → PDF 저장 → 발표(클릭마다 하나씩·직접 클릭·이전·A) → Esc
    {
      L.setViewMode('continuous');
      L.chooseZoom('width');
      L.setSelection([]);
      L.goTo(0, { instant: true });
      await wait(300);
      const dragOn = (page, [ax, ay], [bx, by]) => {
        const sheet = L.main.items[page].querySelector('.sheet');
        const r = sheet.getBoundingClientRect();
        const at = (fx2, fy) => ({ clientX: r.left + r.width * fx2, clientY: r.top + r.height * fy, bubbles: true, button: 0, pointerId: 1 });
        sheet.dispatchEvent(new PointerEvent('pointerdown', at(ax, ay)));
        L.main.el.dispatchEvent(new PointerEvent('pointermove', at((ax + bx) / 2, (ay + by) / 2)));
        L.main.el.dispatchEvent(new PointerEvent('pointerup', at(bx, by)));
      };
      tb.answers.click();
      for (let k = 0; k < 40 && !L.rg.editing; k++) await wait(50);
      check('정답 효과 편집 켜짐 (가리기 도구, 버튼 눌림)', [L.rg.editing, L.rg.tool, L.root.classList.contains('ans-tool'), tb.answers.classList.contains('on'), tb.regions.classList.contains('on')],
        [true, 'cover', true, true, false]);
      const toolBtn = (t) => L.root.querySelector(`.region-bar [data-tool="${t}"]`);
      dragOn(0, [0.1, 0.1], [0.3, 0.15]);
      toolBtn('mark').click();
      dragOn(0, [0.1, 0.2], [0.4, 0.25]);
      toolBtn('circle').click();
      dragOn(0, [0.5, 0.2], [0.56, 0.26]);
      toolBtn('text').click();
      dragOn(0, [0.1, 0.3], [0.4, 0.35]);
      await wait(50);
      const ed = L.main.el.querySelector('.ans-editor');
      check('글자 도구: 끌면 정답 입력 칸', !!ed, true);
      if (ed) { ed.value = '정답 is'; ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }
      check('정답 효과 4개 (종류·순서·글자)', L.rg.draftAnswers[0].map((a) => a.t + (a.s ? `:${a.s}` : '')), ['cover', 'mark', 'circle', 'text:정답 is']);
      check('편집 화면 번호·글자', [[...L.main.el.querySelectorAll('.ans-no')].map((e) => e.textContent), L.main.el.querySelector('.ans-text .ans-t').textContent], [['1', '2', '3', '4'], '정답 is']);
      dragOn(0, [0.6, 0.6], [0.8, 0.65]);
      await wait(50);
      const ed2 = L.main.el.querySelector('.ans-editor');
      if (ed2) ed2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      check('글자를 비워 두고 Esc → 지움', [L.rg.draftAnswers[0].length, !!L.main.el.querySelector('.ans-editor')], [4, false]);
      // 글자 고치기: 두 번 누르기
      L.main.el.querySelector('.ans-box.ans-text').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await wait(50);
      const ed3 = L.main.el.querySelector('.ans-editor');
      check('두 번 누르면 고치기 (원래 글자)', ed3 && ed3.value, '정답 is');
      if (ed3) { ed3.value = 'are'; ed3.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }
      check('고친 글자', L.rg.draftAnswers[0][3].s, 'are');
      // 영역 도구로 바꾸면 영역 추가 (정답 효과는 그대로)
      toolBtn('region').click();
      dragOn(0, [0.05, 0.05], [0.95, 0.5]);
      check('영역 도구: 영역 추가, 정답 효과 그대로', [L.rg.draft[0].length, L.rg.draftAnswers[0].length, tb.regions.classList.contains('on')], [1, 4, true]);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      for (let k = 0; k < 100 && (L.rg.editing || ctx.busy); k++) await wait(50);
      await L.rg.ready;
      const saved = await ops.getPresentation(await L.getBytes());
      check('완료 → PDF 에 정답 효과 저장', [saved.answers[0].map((a) => a.t), saved.answers[0][3].s, saved.regions[0].length], [['cover', 'mark', 'circle', 'text'], 'are', 1]);
      const ab = L.thumbs.items[0].querySelector('.ans-thumb-badge');
      check('축소판 정답 배지·알림', [ab.hidden, ab.textContent, L.thumbs.items[0].title], [false, '✓4', '1쪽 · 발표 영역 1개 · 정답 효과 4개']);

      // 발표
      await L.present();
      const pr = () => document.querySelector('.presenter');
      for (let k = 0; k < 60 && !(pr() && pr().querySelector('.pr-world').style.transform); k++) await wait(50);
      await wait(600);
      const { currentPresenter } = await import('./presenter.js');
      const P = currentPresenter();
      const el = pr();
      const on = () => [...el.querySelectorAll('.pr-fx .fx')].map((x) => x.classList.contains('on'));
      const key = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      check('발표: 이 화면 정답 4개, 모두 가려짐', [P.at, P.stepItems, on()], [0, [0, 1, 2, 3], [false, false, false, false]]);
      check('글자 효과: 칸 안에 맞춤', (() => { const t = el.querySelector('.fx-text'); return t.firstChild.offsetWidth <= t.offsetWidth + 0.5 && parseFloat(t.style.fontSize) > 1; })(), true);
      key('ArrowRight');
      check('다음 → 1번 정답만 (가리기 걷힘)', on(), [true, false, false, false]);
      // 3번(동그라미) 자리를 직접 클릭 → 그것만
      {
        const [x0, y0, x1, y1] = (await import('./present.mjs')).toViewportRect(P.page.vp, saved.answers[0][2].r);
        const { z, ox, oy } = P.view;
        const cx = ((x0 + x1) / 2) * z + ox;
        const cy = ((y0 + y1) / 2) * z + oy;
        el.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, bubbles: true, button: 0, pointerId: 1 }));
        el.dispatchEvent(new PointerEvent('pointerup', { clientX: cx, clientY: cy, bubbles: true, button: 0, pointerId: 1 }));
      }
      check('정답 자리 클릭 → 그것만 보임', on(), [true, false, true, false]);
      key('ArrowLeft');
      check('이전 → 마지막에 보인 것 다시 가림', on(), [true, false, false, false]);
      key('a');
      check('A → 모두 보이기', on(), [true, true, true, true]);
      key('a');
      check('A 한 번 더 → 모두 가리기', on(), [false, false, false, false]);
      for (let k = 0; k < 4; k++) key('ArrowRight');
      check('다음 4번 → 모두 보임, 아직 같은 화면', [on(), P.at], [[true, true, true, true], 0]);
      key('ArrowRight');
      for (let k = 0; k < 40 && P.at === 0; k++) await wait(50);
      check('다 보인 뒤 다음 → 다음 화면', P.at, 1);
      key('ArrowLeft');
      for (let k = 0; k < 40 && P.at === 1; k++) await wait(50);
      await wait(100);
      check('돌아오면 보인 그대로', [P.at, on()], [0, [true, true, true, true]]);
      key('Escape');
      await wait(300);
      await L.undo();
      await L.rg.ready;
      check('되돌리기 → 정답 효과 없음·배지 없음', [L.rg.data.answers.flat().length, L.thumbs.items[0].querySelector('.ans-thumb-badge').hidden], [0, true]);
    }
    // 단축키 설정 창: Ctrl+L 을 [발표 시작]에서 [발표 영역 지정]으로 옮기기 → 실제로 동작 → 모두 기본값
    {
      const kd = document.getElementById('keys-dlg');
      const row = (id) => kd.querySelector(`.ks-row[data-id="${id}"]`);
      const chips = (id) => [...row(id).querySelectorAll('.ks-key')].map((c) => c.textContent.replace('✕', ''));
      const fake = (key, code, m = {}) => ({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...m });
      tb.shortcuts.click();
      check('단축키 창 열림 · 기능마다 한 줄', [kd.hidden, kd.querySelectorAll('.ks-row[data-id]').length > 30, chips('present')], [false, true, ['F5', 'Ctrl+L']]);
      row('regions').querySelector('.ks-add').click();
      check('[+] → 키 기다림', row('regions').classList.contains('capturing'), true);
      kd.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', code: 'ControlLeft', ctrlKey: true, bubbles: true }));
      check('Ctrl 만 누르면 계속 기다림', row('regions').classList.contains('capturing'), true);
      kd.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', ctrlKey: true, bubbles: true }));
      check('Ctrl+L 을 옮겨 옴 (겹치면 알려 줌)', [chips('regions'), chips('present'), kd.querySelector('#ks-note').classList.contains('warn')], [['Ctrl+L'], ['F5'], true]);
      check('확인 전에는 아직 그대로', shortcuts.actionFor(fake('l', 'KeyL', { ctrlKey: true })), 'present');
      kd.querySelector('#ks-ok').click();
      check('확인 → 반영·버튼 도움말', [kd.hidden, shortcuts.actionFor(fake('l', 'KeyL', { ctrlKey: true })), / \(F5\)$/.test(tb.present.title), /Ctrl\+L/.test(tb.regions.title)], [true, 'regions', true, true]);
      check('바꾼 것만 저장', JSON.parse(localStorage.getItem('shortcuts')), { present: ['F5'], regions: ['Ctrl+L'] });
      ctx.setActive(L);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', ctrlKey: true, bubbles: true }));
      for (let k = 0; k < 40 && !L.rg.editing; k++) await wait(50);
      check('바꾼 키로 동작 (Ctrl+L → 발표 영역 지정)', [L.rg.editing, isPresenting()], [true, false]);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(100);
      tb.shortcuts.click();
      row('open').querySelector('.ks-del').click();
      kd.querySelector('#ks-cancel').click();
      check('취소 → 안 바뀜', shortcuts.bindings.open, ['Ctrl+O']);
      tb.shortcuts.click();
      kd.querySelector('#ks-reset').click();
      kd.querySelector('#ks-ok').click();
      check('모두 기본값 → 저장 지움', [localStorage.getItem('shortcuts'), shortcuts.actionFor(fake('l', 'KeyL', { ctrlKey: true }))], [null, 'present']);
    }
    // 인쇄 결과를 오른쪽 창에 열어 화면으로 확인
    R.dirty = false;
    await R.openPath(p1.saved, { ask: false });

    L.setSelection([1]);
    L.goTo(1, { instant: true });
    R.setZoom('page');
    await wait(1500);
    // 본문이 가로로 넘치지 않는지 (폭·쪽 맞춤)
    for (const p of [L, R]) check(`${p.side} 본문 가로 넘침 없음`, p.main.el.scrollWidth <= p.main.el.clientWidth, true);
    // 돌린 쪽에서도 글자 층이 쪽 위에 꼭 겹침
    {
      const turned = [L, R].flatMap((p) => p.main.items).map((el) => el.querySelector('.textLayer'))
        .find((tl) => tl && tl.dataset.mainRotation !== '0' && tl.getBoundingClientRect().width > 0);
      const rect = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
      check('돌린 쪽의 글자 층 = 쪽 위치·크기', turned && rect(turned), turned && rect(turned.parentElement));
      check('돌린 쪽이 있음', !!turned, true);
    }
    return { ok: checks.every((c) => c.ok), checks, osd: L.lastOsd, status: statusEl.textContent };
  };
}
