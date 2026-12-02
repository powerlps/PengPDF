// 렌더러: 2단 PDF 창, 페이지 표시(pdf.js), 페이지 조작(pdfops), 드래그앤드롭
import * as pdfjs from '../../node_modules/pdfjs-dist/build/pdf.mjs';
import * as ops from './pdfops.mjs';

const lib = (p) => new URL(`../../node_modules/pdfjs-dist/${p}`, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = lib('build/pdf.worker.mjs');
const LOAD_OPTS = {
  cMapUrl: lib('cmaps/'),
  cMapPacked: true,
  standardFontDataUrl: lib('standard_fonts/'),
  wasmUrl: lib('wasm/'),
  iccUrl: lib('iccs/'),
};

const PX_PER_PT = 96 / 72;
const ZOOM_STEP = 1.25;
const ZOOM_MIN = 0.08;
const ZOOM_MAX = 6;
const HISTORY_MAX = 30;
const OSD_LONG_SIDE = 2400; // 방향 판별용 그림의 긴 변(px). 1600 이면 한글 시험지 스캔에서 틀림

/** 캔버스를 시계 방향으로 deg(90 단위) 돌린 새 캔버스 */
function rotateCanvas(src, deg) {
  const c = document.createElement('canvas');
  const side = deg % 180 !== 0;
  c.width = side ? src.height : src.width;
  c.height = side ? src.width : src.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

async function canvasPng(canvas) {
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

// ---------- 공통 ----------
const statusEl = document.getElementById('status');
function status(msg, kind = '') {
  statusEl.textContent = msg;
  statusEl.className = kind;
}

let busy = false;
/** 문서를 바꾸는 작업은 한 번에 하나씩만 */
async function task(label, fn) {
  if (busy) { status('이전 작업이 끝나지 않았습니다.', 'error'); return undefined; }
  busy = true;
  refreshAll();
  try {
    return await fn();
  } catch (err) {
    console.error(err);
    status(`${label} 실패: ${err && err.message || err}`, 'error');
    return undefined;
  } finally {
    busy = false;
    refreshAll();
  }
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const baseName = (name) => (name || '문서').replace(/\.pdf$/i, '');

/** [0,1,2,4] → "1-3,5" */
function rangesLabel(indices) {
  const s = [...indices].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? `${s[i] + 1}` : `${s[i] + 1}-${s[j] + 1}`);
    i = j;
  }
  return out.join(',');
}

let dragState = null; // { from: Pane, indices: number[] }
let activePane = null;

// ---------- 창 하나 ----------
class Pane {
  constructor(root, side) {
    this.root = root;
    this.side = side;
    root.append(document.getElementById('pane-template').content.cloneNode(true));
    this.pagesEl = root.querySelector('.pages');
    this.nameEl = root.querySelector('.info .name');
    this.metaEl = root.querySelector('.info .meta');
    this.dropMark = root.querySelector('.drop-mark');
    this.buttons = Object.fromEntries([...root.querySelectorAll('button[data-act]')].map((b) => [b.dataset.act, b]));
    this.buttons.send.textContent = side === 'left' ? '오른쪽으로 →' : '← 왼쪽으로';
    this.buttons.send.title = side === 'left' ? '선택 쪽을 오른쪽 PDF 끝에 복사' : '선택 쪽을 왼쪽 PDF 끝에 복사';

    this.bytes = null; // null = 문서 없음
    this.path = null;
    this.name = '';
    this.dirty = false;
    this.pdf = null;
    this.sizes = []; // 쪽마다 [폭, 높이] (pt, 회전 반영)
    this.pageEls = [];
    this.selected = new Set();
    this.anchor = null;
    this.fitMode = true;
    this.zoom = 1;
    this.history = [];
    this.gen = 0; // 문서/배율이 바뀔 때마다 증가 → 늦게 끝난 렌더는 버림
    this.visible = new Set();

    this.observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const i = Number(e.target.dataset.index);
        if (e.isIntersecting) { this.visible.add(i); this.renderPage(i); } else this.visible.delete(i);
      }
    }, { root: this.pagesEl, rootMargin: '400px' });
    let lastWidth = 0;
    new ResizeObserver(() => {
      const w = this.pagesEl.clientWidth;
      if (w === lastWidth) return;
      lastWidth = w;
      if (this.fitMode && this.count) requestAnimationFrame(() => this.layout());
    }).observe(this.pagesEl);

    this.bindEvents();
    this.refresh();
  }

  get other() { return this === panes.left ? panes.right : panes.left; }
  get count() { return this.sizes.length; }
  get selection() { return [...this.selected].sort((a, b) => a - b); }

  // ----- 문서 불러오기 / 표시 -----
  async load(bytes, { path = this.path, name = this.name, dirty = false, keepView = false, select = [] } = {}) {
    let pdf = null;
    const sizes = [];
    try {
      pdf = await pdfjs.getDocument({ data: bytes.slice(), ...LOAD_OPTS }).promise;
      for (let i = 1; i <= pdf.numPages; i++) {
        const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
        sizes.push([vp.width, vp.height]);
      }
    } catch (err) {
      // 0쪽 문서는 pdf.js 가 열지 못하므로 pdf-lib 로 확인
      if (pdf) pdf.loadingTask.destroy();
      if ((await ops.pageCount(bytes).catch(() => -1)) !== 0) throw err;
      pdf = null;
    }
    const scrollRatio = keepView && this.pagesEl.scrollHeight ? this.pagesEl.scrollTop / this.pagesEl.scrollHeight : 0;
    const old = this.pdf;
    Object.assign(this, { bytes, path, name, dirty, pdf, sizes });
    this.selected = new Set(select.filter((i) => i < sizes.length));
    this.anchor = select.length ? select[0] : null;
    if (!keepView) this.fitMode = true;
    this.build();
    this.pagesEl.scrollTop = scrollRatio * this.pagesEl.scrollHeight;
    if (old) old.loadingTask.destroy();
    this.refresh();
    updateWindow();
  }

  build() {
    this.gen++;
    this.observer.disconnect();
    this.visible.clear();
    this.pageEls.forEach((el) => el.remove());
    this.pageEls = this.sizes.map((_, i) => {
      const el = document.createElement('div');
      el.className = 'page';
      el.dataset.index = i;
      el.draggable = true;
      el.innerHTML = '<div class="sheet"><canvas></canvas></div><div class="label"></div>';
      el.querySelector('.label').textContent = `${i + 1}`;
      this.pagesEl.append(el);
      return el;
    });
    this.pagesEl.classList.toggle('has-doc', this.bytes !== null);
    this.layout();
    this.pageEls.forEach((el) => this.observer.observe(el));
    this.paintSelection();
  }

  layout() {
    if (this.fitMode && this.count) {
      const avail = this.pagesEl.clientWidth - 40;
      const maxW = Math.max(...this.sizes.map((s) => s[0]));
      this.zoom = clamp(avail / (maxW * PX_PER_PT), ZOOM_MIN, ZOOM_MAX);
    }
    const k = this.zoom * PX_PER_PT;
    this.pageEls.forEach((el, i) => {
      const sheet = el.firstChild;
      sheet.style.width = `${Math.round(this.sizes[i][0] * k)}px`;
      sheet.style.height = `${Math.round(this.sizes[i][1] * k)}px`;
    });
    this.gen++;
    this.visible.forEach((i) => this.renderPage(i));
    this.refresh();
  }

  async renderPage(i) {
    const el = this.pageEls[i];
    if (!el || !this.pdf || el._gen === this.gen) return;
    const gen = this.gen;
    el._gen = gen;
    const page = await this.pdf.getPage(i + 1);
    if (gen !== this.gen) return;
    const dpr = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale: this.zoom * PX_PER_PT * dpr });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    if (el._task) el._task.cancel();
    const t = page.render({ canvasContext: canvas.getContext('2d'), viewport });
    el._task = t;
    try {
      await t.promise;
    } catch (err) {
      if (err && err.name === 'RenderingCancelledException') return;
      throw err;
    } finally {
      if (el._task === t) el._task = null;
    }
    // 새 그림이 다 그려진 뒤에 바꿔 끼운다 → 깜빡임 없음
    if (gen === this.gen) el.firstChild.replaceChildren(canvas);
  }

  setZoom(z) {
    const ratio = this.pagesEl.scrollHeight ? this.pagesEl.scrollTop / this.pagesEl.scrollHeight : 0;
    this.fitMode = false;
    this.zoom = clamp(z, ZOOM_MIN, ZOOM_MAX);
    this.layout();
    this.pagesEl.scrollTop = ratio * this.pagesEl.scrollHeight;
  }

  fit() {
    this.fitMode = true;
    this.layout();
  }

  // ----- 선택 -----
  setSelection(indices, anchor = indices[0] ?? null) {
    this.selected = new Set(indices);
    this.anchor = anchor;
    this.paintSelection();
    this.refresh();
  }

  paintSelection() {
    this.pageEls.forEach((el, i) => el.classList.toggle('selected', this.selected.has(i)));
  }

  clickPage(i, e) {
    if (e.shiftKey && this.anchor !== null) {
      const [a, b] = [Math.min(this.anchor, i), Math.max(this.anchor, i)];
      const range = Array.from({ length: b - a + 1 }, (_, k) => a + k);
      const base = e.ctrlKey ? [...this.selected] : [];
      this.setSelection([...new Set([...base, ...range])], this.anchor);
    } else if (e.ctrlKey) {
      const s = new Set(this.selected);
      if (s.has(i)) s.delete(i); else s.add(i);
      this.setSelection([...s], i);
    } else {
      this.setSelection([i], i);
    }
  }

  scrollToPage(i) {
    const el = this.pageEls[i];
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  flash(indices) {
    indices.forEach((i) => {
      const el = this.pageEls[i];
      if (!el) return;
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    });
  }

  // ----- 상태 표시 -----
  refresh() {
    const has = this.bytes !== null;
    const n = this.count;
    const sel = this.selected.size;
    this.nameEl.textContent = has ? (this.name || '새 PDF') : '비어 있음';
    this.nameEl.title = this.path || '';
    this.nameEl.classList.toggle('dirty', this.dirty);
    this.metaEl.textContent = has ? `${n}쪽${sel ? ` · ${sel}쪽 선택` : ''}` : '';
    const b = this.buttons;
    b.fit.textContent = this.fitMode ? '폭' : `${Math.round(this.zoom * 100)}%`;
    b.fit.title = this.fitMode ? `폭 맞춤 (${Math.round(this.zoom * 100)}%)` : '폭 맞춤으로 되돌리기';
    const off = (name, cond) => { b[name].disabled = busy || cond; };
    off('open', false);
    off('new', false);
    off('save', !has || !this.dirty);
    off('saveAs', !has);
    off('rotL', !sel);
    off('rotR', !sel);
    off('autoRotate', !n);
    off('delete', !sel);
    off('send', !sel);
    off('extract', !sel);
    off('zoomIn', !n);
    off('zoomOut', !n);
    off('fit', !n);
  }

  // ----- 편집 (되돌리기 기록 포함) -----
  async edit(newBytes, { select = [] } = {}) {
    if (newBytes === this.bytes) return;
    this.history.push({ bytes: this.bytes, path: this.path, name: this.name, dirty: this.dirty });
    if (this.history.length > HISTORY_MAX) this.history.shift();
    await this.load(newBytes, { dirty: true, keepView: true, select });
  }

  async confirmDiscard() {
    if (!this.dirty) return true;
    const r = await window.api.confirm(`"${this.name || '새 PDF'}" 의 변경 사항을 저장하지 않았습니다. 버릴까요?`, ['버리기', '취소']);
    return r === 0;
  }

  async setNewDocument(bytes, meta) {
    this.history = [];
    await this.load(bytes, { ...meta, dirty: false, keepView: false });
  }

  // ----- 동작 -----
  open() {
    return task('열기', async () => {
      if (!(await this.confirmDiscard())) return;
      const f = await window.api.openDialog();
      if (!f) return;
      await this.setNewDocument(f.bytes, f);
      status(`열었습니다: ${f.path}`);
    });
  }

  openPath(filePath, { ask = true } = {}) {
    return task('열기', async () => {
      if (ask && !(await this.confirmDiscard())) return;
      const f = await window.api.readFile(filePath);
      await this.setNewDocument(f.bytes, f);
      status(`열었습니다: ${f.path}`);
    });
  }

  newDoc() {
    return task('새 PDF', async () => {
      if (!(await this.confirmDiscard())) return;
      await this.setNewDocument(await ops.createEmpty(), { path: null, name: '새 PDF' });
      status('빈 PDF 를 만들었습니다. 반대쪽에서 쪽을 끌어오거나 보내세요.');
    });
  }

  save() {
    if (!this.path) return this.saveAs();
    return task('저장', async () => {
      if (!this.count) throw new Error('쪽이 하나도 없는 PDF 는 저장할 수 없습니다');
      await window.api.save(this.path, this.bytes);
      this.dirty = false;
      this.refresh();
      updateWindow();
      status(`저장했습니다: ${this.path}`);
    });
  }

  saveAs() {
    return task('저장', async () => {
      if (!this.count) throw new Error('쪽이 하나도 없는 PDF 는 저장할 수 없습니다');
      const r = await window.api.saveAs(this.path || `${baseName(this.name)}.pdf`, this.bytes);
      if (!r) return;
      Object.assign(this, { path: r.path, name: r.name, dirty: false });
      this.refresh();
      updateWindow();
      status(`저장했습니다: ${r.path}`);
    });
  }

  rotate(delta) {
    return task('회전', async () => {
      const sel = this.selection;
      await this.edit(await ops.rotatePages(this.bytes, Object.fromEntries(sel.map((i) => [i, delta]))), { select: sel });
      status(`${sel.length}쪽을 ${delta > 0 ? '오른쪽' : '왼쪽'}으로 돌렸습니다.`);
    });
  }

  remove() {
    return task('삭제', async () => {
      const sel = this.selection;
      if (!sel.length) return;
      await this.edit(await ops.deletePages(this.bytes, sel));
      status(`${sel.length}쪽을 삭제했습니다. (Ctrl+Z 로 되돌리기)`);
    });
  }

  undo() {
    return task('되돌리기', async () => {
      const prev = this.history.pop();
      if (!prev) { status('되돌릴 작업이 없습니다.'); return; }
      if (prev.bytes === null) {
        Object.assign(this, { bytes: null, path: null, name: '', dirty: false, sizes: [] });
        if (this.pdf) { this.pdf.loadingTask.destroy(); this.pdf = null; }
        this.selected.clear();
        this.build();
        this.refresh();
        updateWindow();
      } else {
        await this.load(prev.bytes, { path: prev.path, name: prev.name, dirty: prev.dirty, keepView: true });
      }
      status('되돌렸습니다.');
    });
  }

  /** from 창의 indices 쪽을 이 창의 at 위치로: 같은 창이면 이동, 다른 창이면 복사 */
  dropPages(from, indices, at) {
    return task(from === this ? '쪽 이동' : '쪽 복사', async () => {
      if (from === this) {
        const moved = await ops.movePages(this.bytes, indices, at);
        if (moved === this.bytes) return;
        const newAt = at - indices.filter((i) => i < at).length;
        const select = indices.map((_, k) => newAt + k);
        await this.edit(moved, { select });
        this.flash(select);
        status(`${indices.length}쪽을 ${newAt + 1}번째 자리로 옮겼습니다.`);
        return;
      }
      if (this.bytes === null) await this.load(await ops.createEmpty(), { path: null, name: '새 PDF' });
      const insertAt = Math.min(at, this.count);
      const merged = await ops.copyPagesInto(from.bytes, indices, this.bytes, insertAt);
      const select = indices.map((_, k) => insertAt + k);
      await this.edit(merged, { select });
      this.scrollToPage(select[0]);
      this.flash(select);
      status(`${from.name || '반대쪽'} 의 ${rangesLabel(indices)}쪽을 ${this.name || '새 PDF'} 의 ${insertAt + 1}번째 자리에 넣었습니다.`);
    });
  }

  send() {
    const sel = this.selection;
    if (!sel.length) return undefined;
    return this.other.dropPages(this, sel, this.other.count);
  }

  extract() {
    return task('추출', async () => {
      const sel = this.selection;
      const bytes = await ops.extractPages(this.bytes, sel);
      const r = await window.api.saveAs(`${baseName(this.name)}_p${rangesLabel(sel)}.pdf`, bytes);
      if (r) status(`${sel.length}쪽을 추출해 저장했습니다: ${r.path}`);
    });
  }

  /** 방향 판별용 그림: 현재 보이는 방향 그대로, 긴 변 OSD_LONG_SIDE px */
  async renderForOsd(i) {
    const page = await this.pdf.getPage(i + 1);
    const vp1 = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: OSD_LONG_SIDE / Math.max(vp1.width, vp1.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas;
  }

  /** 쪽 방향 판별. 한 번에 확실하지 않으면 그림을 90/180/270 돌려 다시 보고 투표한다 */
  async detectRotation(i) {
    const base = await this.renderForOsd(i);
    if (this.keepOsdImages) this.osdImages.push(base.toDataURL('image/png'));
    const tries = [];
    for (const turned of [0, 90, 180, 270]) {
      const r = await window.api.detectOrientation(await canvasPng(turned ? rotateCanvas(base, turned) : base));
      tries.push({ turned, ...r });
      const delta = ops.decideRotation(tries);
      if (delta !== null) return { delta, tries };
    }
    return { delta: null, tries };
  }

  autoRotate() {
    return task('자동 회전', async () => {
      const targets = this.selected.size ? this.selection : [...Array(this.count).keys()];
      const deltas = {};
      let unsure = 0;
      this.lastOsd = [];
      for (const [k, i] of targets.entries()) {
        statusEl.className = 'busy';
        statusEl.textContent = `자동 회전: 방향 판별 중 ${k + 1}/${targets.length}쪽…`;
        const r = await this.detectRotation(i);
        this.lastOsd.push({ page: i + 1, ...r });
        if (r.delta === null) unsure++;
        else if (r.delta) deltas[i] = r.delta;
      }
      const fixed = Object.keys(deltas).map(Number);
      if (fixed.length) await this.edit(await ops.rotatePages(this.bytes, deltas), { select: fixed });
      this.flash(fixed);
      status(`자동 회전: ${targets.length}쪽 중 ${fixed.length}쪽 바로잡음${fixed.length ? ` (${rangesLabel(fixed)}쪽)` : ''}`
        + `${unsure ? ` · 판단 불가 ${unsure}쪽(그대로 둠)` : ''}`);
    });
  }

  // ----- 드래그앤드롭 -----
  /** 화면 좌표 → 끼워 넣을 위치(0..count) */
  insertIndexAt(x, y) {
    const rects = this.pageEls.map((el) => el.getBoundingClientRect());
    if (!rects.length) return 0;
    const sameRow = (a, b) => Math.abs(a.top - b.top) < 2;
    const oneColumn = rects.length < 2 || !sameRow(rects[0], rects[1]);
    if (oneColumn) {
      const i = rects.findIndex((r) => y < r.top + r.height / 2);
      return i < 0 ? rects.length : i;
    }
    // 격자: 마우스가 있는 줄을 찾고, 그 줄 안에서 좌우로 판단
    let rowTop = rects[0].top;
    for (const r of rects) if (r.top <= y) rowTop = r.top;
    const row = rects.map((r, i) => [r, i]).filter(([r]) => Math.abs(r.top - rowTop) < 2);
    const hit = row.find(([r]) => x < r.left + r.width / 2);
    return hit ? hit[1] : row[row.length - 1][1] + 1;
  }

  showDropMark(idx) {
    const els = this.pageEls;
    const m = this.dropMark;
    if (!els.length) { m.style.display = 'none'; return; }
    const cr = this.pagesEl.getBoundingClientRect();
    const ox = this.pagesEl.scrollLeft - cr.left;
    const oy = this.pagesEl.scrollTop - cr.top;
    const rects = els.map((el) => el.getBoundingClientRect());
    const oneColumn = rects.length < 2 || Math.abs(rects[0].top - rects[1].top) >= 2;
    const ref = rects[Math.min(idx, rects.length - 1)];
    const after = idx >= rects.length;
    if (oneColumn) {
      Object.assign(m.style, {
        left: `${ref.left + ox}px`, width: `${ref.width}px`, height: '4px',
        top: `${(after ? ref.bottom + 6 : ref.top - 10) + oy}px`,
      });
    } else {
      Object.assign(m.style, {
        top: `${ref.top + oy}px`, height: `${ref.height}px`, width: '4px',
        left: `${(after ? ref.right + 6 : ref.left - 10) + ox}px`,
      });
    }
    m.style.display = 'block';
  }

  clearDropUI() {
    this.dropMark.style.display = 'none';
    this.pagesEl.classList.remove('drop-target');
  }

  bindEvents() {
    const acts = {
      open: () => this.open(),
      new: () => this.newDoc(),
      save: () => this.save(),
      saveAs: () => this.saveAs(),
      rotL: () => this.rotate(-90),
      rotR: () => this.rotate(90),
      autoRotate: () => this.autoRotate(),
      delete: () => this.remove(),
      send: () => this.send(),
      extract: () => this.extract(),
      zoomIn: () => this.setZoom(this.zoom * ZOOM_STEP),
      zoomOut: () => this.setZoom(this.zoom / ZOOM_STEP),
      fit: () => this.fit(),
    };
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (b && acts[b.dataset.act]) acts[b.dataset.act]();
    });

    this.root.addEventListener('pointerdown', () => setActive(this), true);

    this.pagesEl.addEventListener('click', (e) => {
      const el = e.target.closest('.page');
      if (el) this.clickPage(Number(el.dataset.index), e);
      else if (e.target === this.pagesEl) this.setSelection([]);
    });

    this.pagesEl.addEventListener('wheel', (e) => {
      if (!e.ctrlKey || !this.count) return;
      e.preventDefault();
      this.setZoom(this.zoom * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP));
    }, { passive: false });

    // 쪽 끌기 시작
    this.pagesEl.addEventListener('dragstart', (e) => {
      const el = e.target.closest && e.target.closest('.page');
      if (!el || busy) { e.preventDefault(); return; }
      const i = Number(el.dataset.index);
      if (!this.selected.has(i)) this.setSelection([i], i);
      dragState = { from: this, indices: this.selection };
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', `${this.side}:${rangesLabel(dragState.indices)}`);
      dragState.indices.forEach((k) => this.pageEls[k].classList.add('dragging'));
    });
    this.pagesEl.addEventListener('dragend', () => {
      this.pageEls.forEach((el) => el.classList.remove('dragging'));
      dragState = null;
      panes.left.clearDropUI();
      panes.right.clearDropUI();
    });

    // 쪽 / 파일 받기
    this.pagesEl.addEventListener('dragover', (e) => {
      const files = !dragState && e.dataTransfer.types.includes('Files');
      if (!dragState && !files) return;
      e.preventDefault();
      if (files || !this.count) {
        e.dataTransfer.dropEffect = 'copy';
        this.dropMark.style.display = 'none';
        this.pagesEl.classList.add('drop-target');
        return;
      }
      e.dataTransfer.dropEffect = dragState.from === this ? 'move' : 'copy';
      this.showDropMark(this.insertIndexAt(e.clientX, e.clientY));
    });
    this.pagesEl.addEventListener('dragleave', (e) => {
      if (!this.pagesEl.contains(e.relatedTarget)) this.clearDropUI();
    });
    this.pagesEl.addEventListener('drop', (e) => {
      e.preventDefault();
      this.clearDropUI();
      setActive(this);
      if (dragState) {
        const { from, indices } = dragState;
        this.dropPages(from, indices, this.insertIndexAt(e.clientX, e.clientY));
        return;
      }
      const file = [...e.dataTransfer.files].find((f) => /\.pdf$/i.test(f.name));
      if (!file) { status('PDF 파일만 열 수 있습니다.', 'error'); return; }
      this.openPath(window.api.pathForFile(file));
    });
  }
}

// ---------- 창 전체 ----------
const panes = {};
panes.left = new Pane(document.querySelector('.pane[data-side="left"]'), 'left');
panes.right = new Pane(document.querySelector('.pane[data-side="right"]'), 'right');

function setActive(p) {
  if (activePane === p) return;
  activePane = p;
  panes.left.root.classList.toggle('active', p === panes.left);
  panes.right.root.classList.toggle('active', p === panes.right);
}
setActive(panes.left);

function refreshAll() {
  panes.left.refresh();
  panes.right.refresh();
}

function updateWindow() {
  const label = (p) => (p.bytes ? `${p.dirty ? '● ' : ''}${p.name || '새 PDF'}` : '');
  const names = [label(panes.left), label(panes.right)].filter(Boolean);
  window.api.setTitle(names.length ? `${names.join('  |  ')} — PDF 뷰어` : 'PDF 뷰어');
  window.api.setDirty(panes.left.dirty || panes.right.dirty);
}

document.addEventListener('keydown', (e) => {
  const p = activePane;
  const key = e.key.toLowerCase();
  if (e.ctrlKey && key === 'o') { e.preventDefault(); p.open(); }
  else if (e.ctrlKey && key === 's') { e.preventDefault(); if (e.shiftKey) p.saveAs(); else p.save(); }
  else if (e.ctrlKey && key === 'z') { e.preventDefault(); p.undo(); }
  else if (e.ctrlKey && key === 'a') { e.preventDefault(); p.setSelection([...Array(p.count).keys()]); }
  else if (key === 'delete' && p.selected.size) { e.preventDefault(); p.remove(); }
  else if (key === 'escape') p.setSelection([]);
});

// 시작할 때 / 실행 중에 넘겨받은 파일: 빈 창부터 채운다
async function openIncoming(files) {
  for (const f of files) {
    const target = !panes.left.bytes ? panes.left : !panes.right.bytes ? panes.right : activePane;
    await target.openPath(f);
  }
}
window.api.onOpenFiles(openIncoming);
window.api.initialFiles().then(openIncoming);

// ---------- 자체 점검 (PDFV_SELFTEST 로 실행했을 때만) ----------
if (new URLSearchParams(location.search).has('selftest')) {
  // 실제 파일 진단: OSD 에 넣은 그림과 판정을 그대로 돌려준다
  window.__diag = async (file) => {
    const L = panes.left;
    await L.openPath(file, { ask: false });
    const before = await ops.getRotations(L.bytes);
    L.keepOsdImages = true;
    L.osdImages = [];
    await L.autoRotate();
    await panes.right.openPath(file, { ask: false });
    L.setZoom(0.2);
    panes.right.setZoom(0.2);
    await new Promise((r) => setTimeout(r, 1500));
    return { ok: true, before, after: await ops.getRotations(L.bytes), osd: L.lastOsd, status: statusEl.textContent, images: L.osdImages };
  };

  window.__selftest = async (dir) => {
    const L = panes.left;
    const R = panes.right;
    const fx = (n) => `${dir}\\${n}`;
    // labeled-a 는 폭 400,410,…  labeled-b 는 405,415,… → 폭으로 쪽 이름 확인
    const names = (p) => p.sizes.map(([w]) => (Math.round(w) % 10 === 5 ? 'B' : 'A') + (Math.floor((Math.round(w) - 400) / 10) + 1));
    const checks = [];
    const check = (label, actual, expected) => checks.push({ label, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });

    await R.openPath(fx('labeled-b.pdf'));
    await L.openPath(fx('labeled-a.pdf'));
    L.setSelection([1, 3]);
    await L.send();
    check('보내기 → 오른쪽 끝에 복사', names(R), ['B1', 'B2', 'B3', 'A2', 'A4']);
    check('보낸 쪽이 선택됨', R.selection, [3, 4]);
    check('왼쪽은 그대로', names(L), ['A1', 'A2', 'A3', 'A4', 'A5']);
    await R.dropPages(L, [0], 1);
    check('끌어다 놓기(다른 창) → 지정 위치에 복사', names(R), ['B1', 'A1', 'B2', 'B3', 'A2', 'A4']);
    await R.dropPages(R, [0], 6);
    check('끌어다 놓기(같은 창) → 이동', names(R), ['A1', 'B2', 'B3', 'A2', 'A4', 'B1']);
    await R.undo();
    check('되돌리기', names(R), ['B1', 'A1', 'B2', 'B3', 'A2', 'A4']);
    check('오른쪽 변경 표시', R.dirty, true);

    // 빈 창으로 보내기
    R.dirty = false; // 확인 창을 띄우지 않도록
    await R.newDoc();
    check('새 PDF 는 0쪽', R.count, 0);
    L.setSelection([4]);
    await L.send();
    check('빈 PDF 로 보내기', names(R), ['A5']);

    // 자동 회전
    R.dirty = false;
    await L.openPath(fx('rotated-scan.pdf'), { ask: false });
    const t0 = performance.now();
    await L.autoRotate();
    const osdMs = Math.round(performance.now() - t0);
    check('자동 회전 결과(/Rotate)', await ops.getRotations(L.bytes), [0, 90, 180, 270]);

    await R.openPath(fx('rotated-scan.pdf'), { ask: false });
    R.setZoom(0.25);
    L.setZoom(0.3);
    await new Promise((r) => setTimeout(r, 1500));

    // 마우스 위치 → 끼워 넣을 자리 (격자 배치)
    const at = (p, i, fx, fy) => {
      const r = p.pageEls[i].getBoundingClientRect();
      return p.insertIndexAt(r.left + r.width * fx, r.top + r.height * fy);
    };
    check('격자: 2쪽 왼쪽 절반 → 2쪽 앞', at(R, 1, 0.2, 0.5), 1);
    check('격자: 2쪽 오른쪽 절반 → 2쪽 뒤', at(R, 1, 0.8, 0.5), 2);
    check('격자: 마지막 쪽 오른쪽 → 맨 끝', at(R, 3, 0.9, 0.5), 4);
    R.setZoom(1.2); // 한 줄에 한 쪽
    check('세로: 2쪽 위 절반 → 2쪽 앞', at(R, 1, 0.5, 0.2), 1);
    check('세로: 2쪽 아래 절반 → 2쪽 뒤', at(R, 1, 0.5, 0.8), 2);
    R.setZoom(0.25);
    await new Promise((r) => setTimeout(r, 500));
    return { ok: checks.every((c) => c.ok), checks, osd: L.lastOsd, osdMs, status: statusEl.textContent };
  };
}
