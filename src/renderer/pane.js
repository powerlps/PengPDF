// 창 하나: 문서 상태 + 페이지 축소판 + 본문 보기 + 내비게이션 줄
import { openPdf, openPdfFile } from './pdfjs.js';
import * as ops from './pdfops.mjs';
import { ctx, PX_PER_PT, clamp, baseName, rangesLabel } from './context.js';
import { applyIcons } from './icons.js';
import { Strip } from './strip.js';
import { RenderQueue } from './render-queue.js';
import { openPrintDialog, PAPERS } from './print-dialog.js';
import { openCropDialog } from './crop-dialog.js';
import { Regions } from './regions.js';
import { startPresentation, isPresenting } from './presenter.js';
import { PRESENT_DEFAULTS } from './present.mjs';

const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.66, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6];
const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const HISTORY_MAX = 30;
const THUMB_BOX = { w: 118, h: 150 }; // 축소판 한 쪽이 들어가는 상자(px)

// 마지막 보기 설정 (한 페이지/연속, 폭/쪽 맞춤/배율): 새로 여는 문서는 어느 창이든 이대로 시작한다
const VIEW_KEY = 'viewPrefs';
function viewPrefs(side) {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(VIEW_KEY) || 'null'); } catch { v = null; }
  v = v || {};
  // 예전에는 창마다 보기 방식만 따로 기억했다
  const oldView = localStorage.getItem(`view-${side}`);
  return {
    viewMode: v.viewMode === 'single' || v.viewMode === 'continuous' ? v.viewMode : (oldView === 'single' ? 'single' : 'continuous'),
    zoomMode: ['width', 'page', 'custom'].includes(v.zoomMode) ? v.zoomMode : 'width',
    zoom: Number(v.zoom) > 0 ? Number(v.zoom) : 1,
  };
}
function rememberView(p) {
  localStorage.setItem(VIEW_KEY, JSON.stringify({ viewMode: p.viewMode, zoomMode: p.zoomMode, zoom: p.zoom }));
}

const OSD_LONG_SIDE = 2400; // 방향 판별용 그림의 긴 변(px). 1600 이면 한글 시험지 스캔에서 틀림

/** 캔버스를 시계 방향으로 deg(90 단위) 돌린 새 캔버스 */
function rotateCanvas(src, deg) {
  const c = document.createElement('canvas');
  const side = deg % 180 !== 0;
  c.width = side ? src.height : src.width;
  c.height = side ? src.width : src.height;
  const g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2);
  g.rotate((deg * Math.PI) / 180);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

async function canvasPng(canvas) {
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

export class Pane {
  constructor(root, side) {
    this.root = root;
    this.side = side;
    root.append(document.getElementById('pane-template').content.cloneNode(true));
    const sendBtn = root.querySelector('.tp-tools [data-act="send"]');
    sendBtn.dataset.icon = side === 'left' ? 'sendRight' : 'sendLeft';
    sendBtn.title = `선택 쪽을 ${side === 'left' ? '오른쪽' : '왼쪽'} 문서의 선택 쪽(없으면 보고 있는 쪽) 다음에 복사`;
    applyIcons(root);
    const $ = (s) => root.querySelector(s);
    this.nameEl = $('.doc-title .name');
    this.pagenoEl = $('.pageno');
    this.pagecountEl = $('.pagecount');
    this.zoomSel = $('.zoomsel');
    this.thumbPanel = $('.thumbpanel');
    this.buttons = Object.fromEntries([...root.querySelectorAll('button[data-act]')].map((b) => [b.dataset.act, b]));

    this.queue = new RenderQueue(this);
    this.thumbs = new Strip(this, $('.thumbs'), 'thumb');
    this.main = new Strip(this, $('.main'), 'main');
    this.rg = new Regions(this); // 발표 영역

    this.bytes = null; // 문서 전체 바이트 (파일에서 연 문서는 필요할 때까지 읽지 않음)
    this.src = null; // 파일에서 열고 아직 바꾸지 않은 문서: { path, size, stamp } — 필요한 부분만 읽는다
    this.path = null;
    this.name = '';
    this.dirty = false;
    this.pdf = null;
    this.sizes = []; // 쪽마다 [폭, 높이] (pt, 회전 반영)
    this.vps = []; // 쪽마다 pdf.js 배율 1 viewport (보이는 쪽 좌표 ↔ PDF 좌표)
    this.selected = new Set();
    this.anchor = null;
    this.current = 0;
    this.zoomMode = 'width'; // 'width' | 'page' | 'custom'
    this.viewMode = 'continuous'; // 'single' 한 페이지 | 'continuous' 연속 스크롤
    this.zoom = 1;
    this.applyViewPrefs();
    this.history = [];
    this.cropping = false; // 자르기 영역 고르는 중
    this.cropSel = null; // { page, x0, y0, x1, y1 } 보이는 쪽에 대한 0..1 비율

    const thumbW = Number(localStorage.getItem('thumbWidth')) || 0;
    if (thumbW) this.thumbPanel.style.width = `${thumbW}px`;
    if (localStorage.getItem(`thumbs-hidden-${side}`) === '1') root.classList.add('no-thumbs');

    this.bindEvents();
    this.refresh();
  }

  /** 문서가 열려 있음 (빈 0쪽 문서 포함) */
  get hasDoc() { return this.bytes !== null || this.src !== null; }

  /** 문서 전체 바이트: 파일에서 열어 아직 안 읽었으면 지금 읽는다 (편집·저장·인쇄·추출용) */
  async getBytes() {
    if (this.bytes) return this.bytes;
    if (!this.src) return null;
    const src = this.src;
    if (src.size > 50e6) ctx.status(`파일 전체를 읽는 중… (${Math.round(src.size / 1e6)}MB)`, 'busy');
    const f = await window.api.readFile(src.path);
    const info = await window.api.fileInfo(src.path);
    if (info.stamp !== src.stamp) throw new Error('파일이 연 뒤에 바뀌었습니다. 다시 열어 주세요');
    if (this.src === src) this.bytes = f.bytes;
    return f.bytes;
  }

  get other() { return this === ctx.panes.left ? ctx.panes.right : ctx.panes.left; }
  get count() { return this.sizes.length; }
  get selection() { return [...this.selected].sort((a, b) => a - b); }
  get label() { return this.name || '새 PDF'; }
  /** 도구가 적용될 쪽: 축소판에서 고른 쪽, 없으면 지금 보고 있는 쪽 */
  get targets() {
    if (this.selected.size) return this.selection;
    return this.count ? [this.current] : [];
  }

  // ---------- 배율 ----------
  scaleFor(kind, i) {
    const [w, h] = this.sizes[i];
    if (kind === 'thumb') {
      const boxW = Math.min(THUMB_BOX.w, this.thumbs.el.clientWidth - 40 || THUMB_BOX.w);
      return Math.min(boxW / w, THUMB_BOX.h / h);
    }
    return this.zoom * PX_PER_PT;
  }

  /** 마지막 보기 설정으로 (새 문서를 열 때) */
  applyViewPrefs() {
    const v = viewPrefs(this.side);
    this.viewMode = v.viewMode;
    this.zoomMode = v.zoomMode;
    if (v.zoomMode === 'custom') this.zoom = clamp(v.zoom, ZOOM_STEPS[0], ZOOM_STEPS[ZOOM_STEPS.length - 1]);
    this.applyModeClasses();
  }

  /** 보기 방식에 따른 화면 꾸밈: 한 페이지 보기 + 쪽 맞춤이면 스크롤바 없음 */
  applyModeClasses() {
    const single = this.viewMode === 'single';
    this.root.classList.toggle('single-page', single);
    this.root.classList.toggle('fit-one-page', single && this.zoomMode === 'page');
  }

  computeZoom() {
    if (!this.count || this.zoomMode === 'custom') return;
    const el = this.main.el;
    const cs = getComputedStyle(el);
    // 본문의 실제 여백과 쪽 그림자(약 6px)를 빼야 정확히 맞는다
    const SHADOW = 8;
    const availW = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - SHADOW;
    const availH = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - SHADOW;
    const [curW, curH] = this.sizes[this.current] || this.sizes[0];
    // 연속 보기는 가장 넓은 쪽도 넘치지 않게, 한 페이지 보기는 보이는 쪽에만 맞춘다
    const w = this.viewMode === 'single' ? curW : Math.max(...this.sizes.map((s) => s[0]));
    const fitW = availW / (w * PX_PER_PT);
    this.zoom = this.zoomMode === 'width' ? fitW : Math.min(fitW, availH / (curH * PX_PER_PT));
    this.zoom = clamp(this.zoom, ZOOM_STEPS[0], ZOOM_STEPS[ZOOM_STEPS.length - 1]);
  }

  setZoom(mode, value) {
    if (!this.count) return;
    const keep = this.current;
    this.zoomMode = mode;
    if (mode === 'custom') this.zoom = clamp(value, ZOOM_STEPS[0], ZOOM_STEPS[ZOOM_STEPS.length - 1]);
    this.applyModeClasses(); // 스크롤바 유무가 폭을 바꾸므로 계산 전에
    this.computeZoom();
    this.main.layout();
    this.goTo(keep, { instant: true });
    this.refresh();
  }

  /** 사용자가 고른 배율: 적용하고 다음에 여는 문서도 이대로 */
  chooseZoom(mode, value) {
    if (!this.count) return;
    this.setZoom(mode, value);
    rememberView(this);
  }

  zoomStep(dir) {
    const z = this.zoom;
    const next = dir > 0 ? ZOOM_STEPS.find((s) => s > z + 0.001) : [...ZOOM_STEPS].reverse().find((s) => s < z - 0.001);
    if (next) this.chooseZoom('custom', next);
  }

  // ---------- 문서 불러오기 / 표시 ----------
  /** input: 바이트, 또는 { src } (파일에서 필요한 부분만 읽기) */
  async load(input, { path = this.path, name = this.name, dirty = false, keepView = false, select = [], current = this.current } = {}) {
    const src = input instanceof Uint8Array ? null : input.src;
    let bytes = src ? null : input;
    let pdf = null;
    const sizes = [];
    const vps = [];
    try {
      pdf = src ? await openPdfFile(src) : await openPdf(bytes);
      for (let i = 1; i <= pdf.numPages; i++) {
        const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
        sizes.push([vp.width, vp.height]);
        vps.push(vp);
      }
    } catch (err) {
      // 0쪽 문서는 pdf.js 가 열지 못하므로 pdf-lib 로 확인
      if (pdf) pdf.loadingTask.destroy();
      if (src) bytes = (await window.api.readFile(src.path)).bytes;
      if ((await ops.pageCount(bytes).catch(() => -1)) !== 0) throw err;
      pdf = null;
    }
    this.endCrop(); // 문서가 바뀌면 고른 영역이 맞지 않으므로
    this.rg.stop();
    const mainTop = this.main.el.scrollTop;
    const thumbTop = this.thumbs.el.scrollTop;
    const old = this.pdf;
    this.queue.reset();
    Object.assign(this, { bytes, src, path, name, dirty, pdf, sizes, vps });
    this.selected = new Set(select.filter((i) => i < sizes.length));
    this.anchor = select.length ? select[0] : null;
    this.current = keepView ? clamp(current, 0, Math.max(0, sizes.length - 1)) : 0;
    if (!keepView) this.applyViewPrefs();
    this.rebuild();
    if (keepView) {
      this.main.el.scrollTop = mainTop;
      this.thumbs.el.scrollTop = thumbTop;
    } else {
      this.main.el.scrollTop = 0;
      this.thumbs.el.scrollTop = 0;
    }
    if (old) old.loadingTask.destroy();
    this.rg.reload();
    ctx.refresh();
    ctx.updateWindow();
  }

  rebuild() {
    this.root.classList.toggle('has-doc', this.hasDoc);
    this.root.classList.toggle('has-pages', this.count > 0);
    this.computeZoom();
    this.thumbs.build();
    this.main.build();
    this.paintSelection();
    this.paintCurrent();
  }

  async unload() {
    this.endCrop();
    this.rg.stop();
    if (this.pdf) this.pdf.loadingTask.destroy();
    Object.assign(this, { bytes: null, src: null, path: null, name: '', dirty: false, pdf: null, sizes: [], vps: [], current: 0, suggestedPath: null });
    this.selected.clear();
    this.history = [];
    this.rebuild();
    this.rg.reload();
    ctx.refresh();
    ctx.updateWindow();
  }

  // ---------- 현재 쪽 / 이동 ----------
  /** atEnd: 한 페이지 보기에서 앞 쪽으로 넘어갈 때 그 쪽의 아래 끝부터 보이기 */
  goTo(i, { instant = false, atEnd = false } = {}) {
    if (!this.count) return;
    i = clamp(i, 0, this.count - 1);
    if (this.viewMode === 'single') {
      this.setCurrent(i);
      this.main.el.scrollTop = atEnd ? this.main.el.scrollHeight : 0;
      return;
    }
    const el = this.main.items[i];
    this.main.el.scrollTo({ top: el.offsetTop - 10, behavior: instant ? 'instant' : 'auto' });
    this.setCurrent(i);
  }

  setViewMode(mode) {
    if (mode === this.viewMode) return;
    const keep = this.current;
    this.viewMode = mode;
    rememberView(this);
    this.applyModeClasses();
    this.paintCurrent();
    if (this.count && this.zoomMode !== 'custom') this.setZoom(this.zoomMode);
    else this.goTo(keep, { instant: true });
    this.refresh();
  }

  setCurrent(i) {
    if (this.current === i && this.pagenoEl.value === `${i + 1}`) return;
    const prev = this.sizes[this.current];
    const next = this.sizes[i];
    this.current = i;
    // 한 페이지 보기에서 맞춤 배율이면, 크기가 다른 쪽으로 넘어갈 때 다시 맞춘다
    if (this.viewMode === 'single' && this.zoomMode !== 'custom' && prev && next
        && (prev[0] !== next[0] || prev[1] !== next[1])) {
      this.computeZoom();
      this.main.layout();
    }
    this.paintCurrent();
    this.refresh();
  }

  /** 본문 스크롤 위치로 현재 쪽 판단 */
  trackCurrent() {
    const items = this.main.items;
    if (!items.length || this.viewMode === 'single') return;
    const line = this.main.el.scrollTop + this.main.el.clientHeight * 0.35;
    let i = items.findIndex((el) => el.offsetTop + el.offsetHeight > line);
    if (i < 0) i = items.length - 1;
    if (i !== this.current) this.setCurrent(i);
  }

  paintCurrent() {
    this.thumbs.items.forEach((el, i) => el.classList.toggle('current', i === this.current));
    this.main.items.forEach((el, i) => el.classList.toggle('current', i === this.current));
    const el = this.thumbs.items[this.current];
    if (el) {
      const box = this.thumbs.el;
      if (el.offsetTop < box.scrollTop || el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) {
        box.scrollTop = el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2;
      }
    }
  }

  // ---------- 선택 (축소판) ----------
  setSelection(indices, anchor = indices[0] ?? null) {
    this.selected = new Set(indices);
    this.anchor = anchor;
    this.paintSelection();
    ctx.refresh();
  }

  paintSelection() {
    this.thumbs.items.forEach((el, i) => el.classList.toggle('selected', this.selected.has(i)));
  }

  clickThumb(i, e) {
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
    this.goTo(i);
  }

  flash(indices) {
    for (const strip of [this.thumbs, this.main]) {
      indices.forEach((i) => {
        const el = strip.items[i];
        if (!el) return;
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
      });
    }
  }

  // ---------- 상태 표시 ----------
  refresh() {
    const has = this.hasDoc;
    const n = this.count;
    this.nameEl.textContent = has ? this.label : '문서 없음';
    this.nameEl.title = this.path || '';
    this.nameEl.classList.toggle('dirty', this.dirty);
    if (document.activeElement !== this.pagenoEl) this.pagenoEl.value = n ? `${this.current + 1}` : '';
    this.pagecountEl.textContent = `/ ${n}`;
    this.root.querySelector('.tp-count').textContent = n ? `${this.selected.size ? `${this.selected.size}쪽 선택 · ` : ''}${n}쪽` : '';

    // 배율 목록: 맨 위 항목은 현재 배율
    const pct = n ? `${Math.round(this.zoom * 100)}%` : '';
    const opts = [['cur', pct], ['page', '쪽 맞춤'], ['width', '폭 맞춤'], ...ZOOM_PRESETS.map((z) => [String(z), `${Math.round(z * 100)}%`])];
    if (this.zoomSel.dataset.sig !== pct) {
      this.zoomSel.innerHTML = opts.map(([v, t], k) => `<option value="${v}"${k === 0 ? ' hidden' : ''}>${t}</option>`).join('');
      this.zoomSel.dataset.sig = pct;
    }
    this.zoomSel.value = 'cur';

    this.paintVScroll();
    const b = this.buttons;
    const off = (name, cond) => { if (b[name]) b[name].disabled = ctx.busy || cond; };
    const sel = this.targets.length;
    ['prev'].forEach((k) => off(k, !n || this.current <= 0));
    off('next', !n || this.current >= n - 1);
    ['zoomIn', 'zoomOut', 'fitWidth', 'fitPage'].forEach((k) => off(k, !n));
    // (보기 방식 버튼은 아래에서)
    this.zoomSel.disabled = !n;
    this.pagenoEl.disabled = !n;
    off('close', !has);
    ['rotL', 'rotR', 'delete', 'send', 'extract'].forEach((k) => off(k, !sel));
    b.fitWidth.classList.toggle('on', this.zoomMode === 'width');
    b.fitPage.classList.toggle('on', this.zoomMode === 'page');
    off('viewSingle', !n);
    off('viewContinuous', !n);
    b.viewSingle.classList.toggle('on', this.viewMode === 'single');
    b.viewContinuous.classList.toggle('on', this.viewMode === 'continuous');
  }

  // ---------- 한 페이지 보기의 쪽 이동 막대 ----------
  /** 문서 안 위치(0..1): 현재 쪽 + 쪽 안에서 내려간 정도 */
  docPosition() {
    const m = this.main.el;
    const room = m.scrollHeight - m.clientHeight;
    if (!this.count) return 0;
    // 쪽 안에서 스크롤할 여지가 없으면(쪽 맞춤) 쪽 번호만으로: 첫 쪽 = 맨 위, 마지막 쪽 = 맨 아래
    if (room <= 1) return this.count > 1 ? this.current / (this.count - 1) : 0;
    return (this.current + m.scrollTop / room) / this.count;
  }

  paintVScroll() {
    if (this.viewMode !== 'single' || !this.count) return;
    const bar = this.root.querySelector('.vscroll');
    const thumb = bar.firstElementChild;
    const h = bar.clientHeight;
    const th = Math.max(28, h / this.count);
    thumb.style.height = `${th}px`;
    thumb.style.top = `${(h - th) * clamp(this.docPosition(), 0, 1)}px`;
  }

  /** 문서 위치(0..1)로 이동: 쪽을 고르고 그 쪽 안에서도 비율만큼 내려간다 */
  goToPosition(f) {
    f = clamp(f, 0, 1);
    const m = this.main.el;
    if (m.scrollHeight - m.clientHeight <= 1) {
      const i = Math.round(f * (this.count - 1));
      if (i !== this.current) this.goTo(i);
    } else {
      const x = f * this.count;
      const i = clamp(Math.floor(x), 0, this.count - 1);
      if (i !== this.current) this.goTo(i);
      m.scrollTop = (x - i) * (m.scrollHeight - m.clientHeight);
    }
    this.paintVScroll();
  }

  bindVScroll() {
    const bar = this.root.querySelector('.vscroll');
    const thumb = bar.querySelector('.vthumb');
    const tip = bar.querySelector('.vtip');
    bar.addEventListener('pointerdown', (e) => {
      if (!this.count || e.button !== 0) return;
      e.preventDefault();
      try { bar.setPointerCapture(e.pointerId); } catch { /* 합성 이벤트 */ }
      const r = bar.getBoundingClientRect();
      const th = thumb.offsetHeight;
      // 손잡이를 잡으면 잡은 자리 유지, 막대를 누르면 손잡이 가운데를 그곳으로
      const grab = e.target === thumb ? e.clientY - thumb.getBoundingClientRect().top : th / 2;
      const move = (ev) => {
        const f = (ev.clientY - r.top - grab) / Math.max(1, r.height - th);
        this.goToPosition(f);
        tip.hidden = false;
        tip.textContent = `${this.current + 1} / ${this.count}`;
        tip.style.top = `${clamp(ev.clientY - r.top - 10, 0, r.height - 20)}px`;
      };
      const up = () => {
        bar.classList.remove('dragging');
        tip.hidden = true;
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
      };
      bar.classList.add('dragging');
      move(e);
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
    });
    new ResizeObserver(() => this.paintVScroll()).observe(bar);
  }

  // ---------- 좌우 바꾸기 ----------
  /** 문서 상태 통째로 (다른 창으로 옮기기용) */
  snapshot() {
    return {
      has: this.hasDoc, bytes: this.bytes, src: this.src, path: this.path, name: this.name, dirty: this.dirty,
      history: this.history, suggestedPath: this.suggestedPath, current: this.current, select: this.selection,
    };
  }

  async restore(s) {
    this.endCrop();
    if (!s.has) {
      await this.unload();
      return;
    }
    await this.load(s.bytes || { src: s.src }, { path: s.path, name: s.name, dirty: s.dirty, keepView: true, current: s.current, select: s.select });
    this.history = s.history;
    this.suggestedPath = s.suggestedPath;
    this.goTo(s.current, { instant: true });
    ctx.refresh();
  }

  // ---------- 편집 (되돌리기 기록 포함) ----------
  async edit(newBytes, { select = [], current = this.current } = {}) {
    if (newBytes === this.bytes) return;
    this.history.push({ bytes: this.bytes, src: this.src, path: this.path, name: this.name, dirty: this.dirty });
    if (this.history.length > HISTORY_MAX) this.history.shift();
    await this.load(newBytes, { dirty: true, keepView: true, select, current });
  }

  async confirmDiscard() {
    if (!this.dirty) return true;
    const r = await window.api.confirm(`"${this.label}" 의 변경 사항을 저장하지 않았습니다. 버릴까요?`, ['버리기', '취소']);
    return r === 0;
  }

  async setNewDocument(input, meta) {
    this.history = [];
    this.suggestedPath = null;
    await this.load(input, { ...meta, dirty: false, keepView: false });
  }

  /** 파일 열기: 전체를 읽지 않고 필요한 부분만 */
  async openFileInfo(info) {
    await this.setNewDocument({ src: { path: info.path, size: info.size, stamp: info.stamp } }, { path: info.path, name: info.name });
  }

  // ---------- 동작 ----------
  open() {
    return ctx.task('열기', async () => {
      if (!(await this.confirmDiscard())) return;
      const f = await window.api.openDialog();
      if (!f) return;
      await this.openFileInfo(f);
      ctx.status(`열었습니다: ${f.path}`);
    });
  }

  openPath(filePath, { ask = true } = {}) {
    return ctx.task('열기', async () => {
      if (ask && !(await this.confirmDiscard())) return;
      const f = await window.api.fileInfo(filePath);
      await this.openFileInfo(f);
      ctx.status(`열었습니다: ${f.path}`);
    });
  }

  newDoc() {
    return ctx.task('새 PDF', async () => {
      if (!(await this.confirmDiscard())) return;
      await this.setNewDocument(await ops.createEmpty(), { path: null, name: '새 PDF' });
      ctx.status('빈 PDF 를 만들었습니다. 반대쪽 축소판에서 쪽을 끌어오거나 보내세요.');
    });
  }

  closeDoc() {
    return ctx.task('닫기', async () => {
      if (!(await this.confirmDiscard())) return;
      await this.unload();
      ctx.status('문서를 닫았습니다.');
    });
  }

  save() {
    if (!this.path) return this.saveAs();
    return ctx.task('저장', async () => {
      if (!this.count) throw new Error('쪽이 하나도 없는 PDF 는 저장할 수 없습니다');
      await window.api.save(this.path, await this.getBytes());
      this.dirty = false;
      ctx.refresh();
      ctx.updateWindow();
      ctx.status(`저장했습니다: ${this.path}`);
    });
  }

  saveAs() {
    return ctx.task('저장', async () => {
      if (!this.count) throw new Error('쪽이 하나도 없는 PDF 는 저장할 수 없습니다');
      const r = await window.api.saveAs(this.path || this.suggestedPath || `${baseName(this.name)}.pdf`, await this.getBytes());
      if (!r) return;
      Object.assign(this, { path: r.path, name: r.name, dirty: false });
      ctx.refresh();
      ctx.updateWindow();
      ctx.status(`저장했습니다: ${r.path}`);
    });
  }

  rotate(delta) {
    return ctx.task('회전', async () => {
      const t = this.targets;
      if (!t.length) return;
      await this.edit(await ops.rotatePages(await this.getBytes(), Object.fromEntries(t.map((i) => [i, delta]))), { select: this.selection });
      ctx.status(`${rangesLabel(t)}쪽을 ${delta > 0 ? '오른쪽' : '왼쪽'}으로 돌렸습니다.`);
    });
  }

  remove() {
    return ctx.task('삭제', async () => {
      const t = this.targets;
      if (!t.length) return;
      const current = this.current - t.filter((i) => i < this.current).length;
      await this.edit(await ops.deletePages(await this.getBytes(), t), { current });
      ctx.status(`${rangesLabel(t)}쪽을 삭제했습니다. (Ctrl+Z 로 되돌리기)`);
    });
  }

  undo() {
    return ctx.task('되돌리기', async () => {
      const prev = this.history.pop();
      if (!prev) { ctx.status('되돌릴 작업이 없습니다.'); return; }
      if (prev.bytes === null && prev.src === null) {
        const history = this.history;
        await this.unload();
        this.history = history;
      } else {
        // 바이트가 있으면 그것으로 (원래 파일은 그 뒤 저장으로 바뀌었을 수 있다)
        await this.load(prev.bytes || { src: prev.src }, { path: prev.path, name: prev.name, dirty: prev.dirty, keepView: true });
      }
      ctx.status('되돌렸습니다.');
    });
  }

  /** from 창의 indices 쪽을 이 창의 at 위치로: 같은 창이면 이동, 다른 창이면 복사 */
  dropPages(from, indices, at) {
    return ctx.task(from === this ? '쪽 이동' : '쪽 복사', async () => {
      if (from === this) {
        const moved = await ops.movePages(await this.getBytes(), indices, at);
        if (moved === this.bytes) return;
        const newAt = at - indices.filter((i) => i < at).length;
        const select = indices.map((_, k) => newAt + k);
        await this.edit(moved, { select, current: newAt });
        this.flash(select);
        ctx.status(`${indices.length}쪽을 ${newAt + 1}번째 자리로 옮겼습니다.`);
        return;
      }
      if (!this.hasDoc) await this.load(await ops.createEmpty(), { path: null, name: '새 PDF' });
      const insertAt = Math.min(at, this.count);
      const merged = await ops.copyPagesInto(await from.getBytes(), indices, await this.getBytes(), insertAt);
      const select = indices.map((_, k) => insertAt + k);
      await this.edit(merged, { select, current: insertAt });
      this.goTo(insertAt);
      this.flash(select);
      ctx.status(`${from.label} 의 ${rangesLabel(indices)}쪽을 ${this.label} 의 ${insertAt + 1}번째 자리에 넣었습니다.`);
    });
  }

  /** 받는 쪽에서 새 쪽이 들어갈 자리: 선택한 쪽(여럿이면 마지막) 다음, 없으면 보고 있는 쪽 다음 */
  get insertPoint() {
    if (!this.count) return 0;
    if (this.selected.size) return Math.max(...this.selected) + 1;
    return this.current + 1;
  }

  send() {
    const t = this.targets;
    if (!t.length) return undefined;
    ctx.setDual(true);
    return this.other.dropPages(this, t, this.other.insertPoint);
  }

  /** 인쇄: 대화상자에서 고른 대로 프린터로 보낸다 */
  async print() {
    if (!this.count || ctx.busy) return;
    const o = await openPrintDialog(this);
    if (!o) return;
    await this.printWith(o);
  }

  printWith(o) {
    return ctx.task('인쇄', async () => {
      ctx.status(`인쇄 준비 중… (${o.pages.length}쪽)`, 'busy');
      const r = await window.api.print({
        bytes: await this.getBytes(),
        pages: o.pages,
        // 인쇄 창이 정한 용지(프린터 설정 또는 직접 고른 것), 점검에서는 용지 이름으로
        paper: o.paperSize || PAPERS[o.paper] || PAPERS.A4,
        sizing: o.sizing,
        custom: o.custom,
        orientation: o.orientation,
        printer: o.printer,
        copies: o.copies,
        duplex: o.duplex,
        color: !o.gray,
        showDialog: o.showDialog,
        toPdf: o.toPdf,
      });
      this.lastPrint = r;
      if (r.ok) ctx.status(`인쇄를 보냈습니다: ${rangesLabel(o.pages)}쪽${o.copies > 1 ? ` × ${o.copies}부` : ''}${o.printer ? ` → ${o.printer}` : ''}`);
      else if (/cancel/i.test(r.reason || '')) ctx.status('인쇄를 취소했습니다.');
      else throw new Error(r.reason || '프린터로 보내지 못했습니다');
    });
  }

  /** Acrobat 처럼: 고른 쪽만 담은 저장 안 된 새 문서를 새 창에 연다 */
  extract() {
    return ctx.task('추출', async () => {
      const t = this.targets;
      if (!t.length) return;
      const bytes = await ops.extractPages(await this.getBytes(), t);
      const name = `${baseName(this.name)}_p${rangesLabel(t)}.pdf`;
      // 저장할 때 원본과 같은 폴더를 제안하도록 경로째 넘긴다
      const dir = this.path ? this.path.replace(/[^\\/]+$/, '') : '';
      await window.api.openDocWindow(`${dir}${name}`, bytes);
      ctx.status(`${rangesLabel(t)}쪽을 추출해 새 창에 열었습니다. (저장 전)`);
    });
  }

  /** 저장 안 된 새 문서로 열기 (추출 창). suggested: 저장할 때 제안할 경로(폴더 포함 가능) */
  async openUnsaved(bytes, suggested) {
    this.history = [];
    this.suggestedPath = suggested;
    await this.load(bytes, { path: null, name: suggested.replace(/^.*[\\/]/, ''), dirty: true, keepView: false });
  }

  /** 방향 판별용 그림: 현재 보이는 방향 그대로, 긴 변 OSD_LONG_SIDE px */
  async renderForOsd(i) {
    const page = await this.pdf.getPage(i + 1);
    const vp1 = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: OSD_LONG_SIDE / Math.max(vp1.width, vp1.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: g, viewport }).promise;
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
    return ctx.task('자동 회전', async () => {
      const targets = this.selected.size ? this.selection : [...Array(this.count).keys()];
      const deltas = {};
      let unsure = 0;
      this.lastOsd = [];
      for (const [k, i] of targets.entries()) {
        ctx.status(`자동 회전: 방향 판별 중 ${k + 1}/${targets.length}쪽…`, 'busy');
        const r = await this.detectRotation(i);
        this.lastOsd.push({ page: i + 1, ...r });
        if (r.delta === null) unsure++;
        else if (r.delta) deltas[i] = r.delta;
      }
      const fixed = Object.keys(deltas).map(Number);
      if (fixed.length) await this.edit(await ops.rotatePages(await this.getBytes(), deltas), { select: fixed });
      this.flash(fixed);
      ctx.status(`자동 회전: ${targets.length}쪽 중 ${fixed.length}쪽 바로잡음${fixed.length ? ` (${rangesLabel(fixed)}쪽)` : ''}`
        + `${unsure ? ` · 판단 불가 ${unsure}쪽(그대로 둠)` : ''}`);
    });
  }

  // ---------- 자르기 ----------
  /** 자르기 도구 켜기: 본문에서 남길 영역을 끌어서 고른 뒤 Enter */
  startCrop() {
    if (!this.count || ctx.busy) return;
    if (this.rg.editing) { ctx.status('발표 편집을 먼저 끝내 주세요. (완료 Enter · 취소 Esc)', 'error'); return; }
    if (this.cropping) { this.endCrop(); return; }
    Object.values(ctx.panes).forEach((p) => { if (p !== this && p.cropping) p.endCrop(); });
    this.cropping = true;
    this.cropSel = null;
    this.root.classList.add('crop-mode');
    ctx.status('자르기: 남길 영역을 끌어서 고른 뒤 Enter (영역 안 두 번 클릭도 됨) · Esc 취소');
    ctx.refresh();
  }

  endCrop() {
    if (!this.cropping) return;
    this.cropping = false;
    this.cropSel = null;
    this.root.classList.remove('crop-mode');
    this.paintCrop();
    ctx.refresh();
  }

  /** 고른 영역 그리기 (쪽 그림 위에 얹는다) */
  paintCrop() {
    this.root.querySelectorAll('.crop-layer').forEach((el) => el.remove());
    const s = this.cropSel;
    if (!s || !this.main.items[s.page]) return;
    const layer = document.createElement('div');
    layer.className = 'crop-layer';
    const box = document.createElement('div');
    box.className = 'crop-box';
    box.innerHTML = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<i data-h="${h}"></i>`).join('');
    Object.assign(box.style, {
      left: `${s.x0 * 100}%`, top: `${s.y0 * 100}%`, width: `${(s.x1 - s.x0) * 100}%`, height: `${(s.y1 - s.y0) * 100}%`,
    });
    // 고른 영역 밖은 반투명으로 가린다 (위·아래·왼쪽·오른쪽 띠)
    const pct = (v) => `${v * 100}%`;
    for (const [l, t, w, h] of [
      [0, 0, 1, s.y0], [0, s.y1, 1, 1 - s.y1], [0, s.y0, s.x0, s.y1 - s.y0], [s.x1, s.y0, 1 - s.x1, s.y1 - s.y0],
    ]) {
      const shade = document.createElement('div');
      shade.className = 'crop-shade';
      Object.assign(shade.style, { left: pct(l), top: pct(t), width: pct(w), height: pct(h) });
      layer.append(shade);
    }
    layer.append(box);
    this.main.items[s.page].querySelector('.sheet').append(layer);
  }

  /** 페이지 상자 설정 창: 고른 영역(없으면 지금 자르기 상태)으로 시작 */
  async cropDialog({ targets = null } = {}) {
    if (!this.count || ctx.busy || !document.getElementById('crop-dlg').hidden) return;
    const boxes = await ops.getPageBoxes(await this.getBytes());
    const s = this.cropSel;
    const page = s ? s.page : this.current;
    const b = boxes[page];
    let margins = { ...b.crop };
    if (s) {
      // 보이는 쪽(지금 자르기 상자) 안의 비율 → 미디어 상자 기준 여백
      const cw = b.media.w - b.crop.left - b.crop.right;
      const ch = b.media.h - b.crop.top - b.crop.bottom;
      margins = {
        top: b.crop.top + s.y0 * ch,
        bottom: b.crop.bottom + (1 - s.y1) * ch,
        left: b.crop.left + s.x0 * cw,
        right: b.crop.right + (1 - s.x1) * cw,
      };
    }
    const o = await openCropDialog(this, { page, boxes, margins, targets: targets || (this.selected.size > 1 ? this.selection : [page]) });
    if (!o) return; // 취소: 고른 영역은 그대로 두고 다시 고칠 수 있게
    this.endCrop();
    await this.applyCrop(o.pages, o.margins);
  }

  applyCrop(pages, margins) {
    return ctx.task('자르기', async () => {
      await this.edit(await ops.cropPages(await this.getBytes(), pages, margins), { select: this.selection });
      this.flash(pages);
      ctx.status(`${rangesLabel(pages)}쪽을 잘랐습니다. (Ctrl+Z 로 되돌리기)`);
    });
  }

  /** 본문에서 자르기 영역 끌기: 새로 그리기 / 상자 옮기기 / 손잡이로 크기 바꾸기 */
  bindCropEvents() {
    const m = this.main.el;
    m.addEventListener('pointerdown', (e) => {
      if (!this.cropping || e.button !== 0) return;
      const item = e.target.closest('.pg-main');
      if (!item) return;
      const i = Number(item.dataset.index);
      const sheet = item.querySelector('.sheet');
      const r = sheet.getBoundingClientRect();
      const pos = (ev) => [clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)];
      const [px, py] = pos(e);
      const old = this.cropSel && this.cropSel.page === i ? { ...this.cropSel } : null;
      const handle = e.target.dataset && e.target.dataset.h;
      const onBox = !handle && e.target.classList.contains('crop-box');
      if (!old && (handle || onBox)) return;
      e.preventDefault();
      try { m.setPointerCapture(e.pointerId); } catch { /* 합성 이벤트(점검)에는 포인터가 없다 */ }
      let mode = 'new';
      if (handle) mode = 'resize';
      else if (onBox && old) mode = 'move';
      const move = (ev) => {
        const [x, y] = pos(ev);
        let s;
        if (mode === 'new') {
          s = { page: i, x0: Math.min(px, x), y0: Math.min(py, y), x1: Math.max(px, x), y1: Math.max(py, y) };
        } else if (mode === 'move') {
          const w = old.x1 - old.x0;
          const h = old.y1 - old.y0;
          const nx = clamp(old.x0 + x - px, 0, 1 - w);
          const ny = clamp(old.y0 + y - py, 0, 1 - h);
          s = { page: i, x0: nx, y0: ny, x1: nx + w, y1: ny + h };
        } else {
          s = { ...old };
          if (handle.includes('w')) s.x0 = x;
          if (handle.includes('e')) s.x1 = x;
          if (handle.includes('n')) s.y0 = y;
          if (handle.includes('s')) s.y1 = y;
          s = { page: i, x0: Math.min(s.x0, s.x1), y0: Math.min(s.y0, s.y1), x1: Math.max(s.x0, s.x1), y1: Math.max(s.y0, s.y1) };
        }
        this.cropSel = s;
        this.paintCrop();
      };
      const up = (ev) => {
        m.removeEventListener('pointermove', move);
        m.removeEventListener('pointerup', up);
        if (mode === 'new') {
          move(ev);
          const s = this.cropSel;
          // 끌지 않고 클릭만 하면 고른 영역을 지운다
          if (!s || s.x1 - s.x0 < 0.01 || s.y1 - s.y0 < 0.01) { this.cropSel = null; this.paintCrop(); }
        }
      };
      m.addEventListener('pointermove', move);
      m.addEventListener('pointerup', up);
    });
    m.addEventListener('dblclick', (e) => {
      if (this.cropping && e.target.closest('.crop-box')) this.cropDialog();
    });
  }

  // ---------- 글자 고르기 / 복사 ----------
  /** 본문에서 끌어 고른 글자 (없으면 '') */
  selectedText() {
    const s = document.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount || !this.main.el.contains(s.getRangeAt(0).commonAncestorContainer)) return '';
    // 글자 층에 든 빈 문자와 합자(ﬁ 등)를 보통 글자로
    return s.toString().replace(/\0/g, '').replace(/[ﬀ-ﭏ]/g, (c) => c.normalize('NFKC'));
  }

  /** 고른 글자를 클립보드로. 고른 글자가 없으면 false */
  copyText() {
    const text = this.selectedText();
    if (!text) return false;
    navigator.clipboard.writeText(text)
      .then(() => ctx.status(`글자 ${text.length}자를 복사했습니다.`))
      .catch((err) => ctx.status(`복사하지 못했습니다: ${err.message}`, 'error'));
    return true;
  }

  bindTextEvents() {
    const m = this.main.el;
    // 끄는 동안 글자 없는 곳에서도 고른 범위가 튀지 않게 (.endOfContent 가 쪽 전체를 덮음)
    m.addEventListener('pointerdown', (e) => {
      const tl = e.button === 0 && e.target.closest('.textLayer');
      if (tl) tl.classList.add('selecting');
    });
    const done = () => m.querySelectorAll('.textLayer.selecting').forEach((el) => el.classList.remove('selecting'));
    document.addEventListener('pointerup', done);
    window.addEventListener('blur', done);
    m.addEventListener('copy', (e) => {
      const text = this.selectedText();
      if (!text) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', text);
    });
    // 고른 글자를 끌어 옮기지 않는다 (쪽 끌기·파일 놓기와 헷갈림)
    m.addEventListener('dragstart', (e) => { if (!ctx.drag) e.preventDefault(); });
    m.addEventListener('contextmenu', (e) => {
      if (!this.selectedText()) return;
      e.preventDefault();
      ctx.showMenu(e.clientX, e.clientY, [
        { label: '복사 (Ctrl+C)', icon: 'copy', run: () => this.copyText() },
      ]);
    });
  }

  // ---------- 발표 ----------
  /** 발표 영역 지정 켜기/끄기 */
  startRegions() { return this.rg.start(); }

  /** 발표 시작: 지정 중이면 그 영역으로 (저장 전에 미리 보기) */
  async present() {
    if (!this.count || isPresenting()) return;
    await this.rg.ready;
    const data = this.rg.current || { regions: this.sizes.map(() => []), answers: this.sizes.map(() => []), options: { ...PRESENT_DEFAULTS } };
    await startPresentation(this, data);
  }

  toggleThumbs() {
    const hidden = this.root.classList.toggle('no-thumbs');
    localStorage.setItem(`thumbs-hidden-${this.side}`, hidden ? '1' : '0');
    if (this.zoomMode !== 'custom') requestAnimationFrame(() => this.setZoom(this.zoomMode));
  }

  thumbMenu(x, y) {
    const n = this.targets.length;
    ctx.showMenu(x, y, [
      { label: '왼쪽으로 회전', icon: 'rotL', run: () => this.rotate(-90), disabled: !n },
      { label: '오른쪽으로 회전', icon: 'rotR', run: () => this.rotate(90), disabled: !n },
      { label: '자동 회전', icon: 'autoRotate', run: () => this.autoRotate(), disabled: !n },
      '-',
      { label: `${this.side === 'left' ? '오른쪽' : '왼쪽'} 문서로 보내기`, icon: this.side === 'left' ? 'sendRight' : 'sendLeft', run: () => this.send(), disabled: !n },
      { label: '추출 (새 창)', icon: 'extract', run: () => this.extract(), disabled: !n },
      { label: '페이지 자르기…', icon: 'crop', run: () => this.cropDialog({ targets: this.targets }), disabled: !n },
      '-',
      { label: '삭제', icon: 'delete', run: () => this.remove(), disabled: !n },
      { label: '모두 선택', icon: 'selectAll', run: () => this.setSelection([...Array(this.count).keys()]) },
    ]);
  }

  // ---------- 이벤트 ----------
  bindEvents() {
    const acts = {
      toggleThumbs: () => this.toggleThumbs(),
      prev: () => this.goTo(this.current - 1),
      next: () => this.goTo(this.current + 1),
      zoomIn: () => this.zoomStep(1),
      zoomOut: () => this.zoomStep(-1),
      fitWidth: () => this.chooseZoom('width'),
      fitPage: () => this.chooseZoom('page'),
      viewSingle: () => this.setViewMode('single'),
      viewContinuous: () => this.setViewMode('continuous'),
      close: () => this.closeDoc(),
      rotL: () => this.rotate(-90),
      rotR: () => this.rotate(90),
      delete: () => this.remove(),
      send: () => this.send(),
      extract: () => this.extract(),
      rgSettings: () => this.rg.settings(),
      rgClear: () => this.rg.clearAll(),
      rgPresent: () => this.present(),
      rgDone: () => this.rg.finish(),
      rgCancel: () => this.rg.finish({ apply: false }),
    };
    this.bindCropEvents();
    this.bindVScroll();
    this.bindTextEvents();
    this.rg.bind();
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (b && acts[b.dataset.act]) acts[b.dataset.act]();
    });
    this.root.addEventListener('pointerdown', () => ctx.setActive(this), true);

    // 쪽 번호 입력
    this.pagenoEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const n = parseInt(this.pagenoEl.value, 10);
        if (n) this.goTo(n - 1);
        this.pagenoEl.blur();
      } else if (e.key === 'Escape') this.pagenoEl.blur();
    });
    this.pagenoEl.addEventListener('focus', () => this.pagenoEl.select());
    this.pagenoEl.addEventListener('blur', () => this.refresh());

    this.zoomSel.addEventListener('change', () => {
      const v = this.zoomSel.value;
      if (v === 'width' || v === 'page') this.chooseZoom(v);
      else if (v !== 'cur') this.chooseZoom('custom', Number(v));
    });

    // 본문
    let raf = 0;
    this.main.el.addEventListener('scroll', () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; this.trackCurrent(); this.paintVScroll(); });
    });
    let lastFlip = 0;
    this.main.el.addEventListener('wheel', (e) => {
      if (!this.count) return;
      if (e.ctrlKey) {
        e.preventDefault();
        this.zoomStep(e.deltaY < 0 ? 1 : -1);
        return;
      }
      if (this.viewMode !== 'single' || !e.deltaY) return;
      const m = this.main.el;
      const atTop = m.scrollTop <= 0;
      const atBottom = m.scrollTop + m.clientHeight >= m.scrollHeight - 1;
      const down = e.deltaY > 0;
      if ((down && !atBottom) || (!down && !atTop)) return; // 쪽 안에서는 그냥 스크롤
      e.preventDefault();
      // 휠 한 번에 여러 쪽이 넘어가지 않도록
      if (e.timeStamp - lastFlip < 350) return;
      const next = this.current + (down ? 1 : -1);
      if (next < 0 || next >= this.count) return;
      lastFlip = e.timeStamp;
      this.goTo(next, { atEnd: !down });
    }, { passive: false });
    let lastW = 0;
    let lastH = 0;
    new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = this.main.el;
      if (w === lastW && h === lastH) return;
      lastW = w; lastH = h;
      if (this.count && this.zoomMode !== 'custom') requestAnimationFrame(() => this.setZoom(this.zoomMode));
    }).observe(this.main.el);

    // 축소판
    const tEl = this.thumbs.el;
    tEl.addEventListener('click', (e) => {
      const el = e.target.closest('.pg');
      if (el) this.clickThumb(Number(el.dataset.index), e);
      else if (e.target === tEl) this.setSelection([]);
    });
    tEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const el = e.target.closest('.pg');
      if (!el) return;
      const i = Number(el.dataset.index);
      if (!this.selected.has(i)) this.setSelection([i], i);
      this.goTo(i);
      this.thumbMenu(e.clientX, e.clientY);
    });
    let thumbW = 0;
    new ResizeObserver(() => {
      if (tEl.clientWidth === thumbW) return;
      thumbW = tEl.clientWidth;
      if (this.count) requestAnimationFrame(() => this.thumbs.layout());
    }).observe(tEl);

    // 축소판 폭 조절
    const grip = this.root.querySelector('.tp-resize');
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const startW = this.thumbPanel.offsetWidth;
      const move = (ev) => {
        const w = clamp(startW + ev.clientX - startX, 140, 520);
        this.thumbPanel.style.width = `${w}px`;
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        localStorage.setItem('thumbWidth', String(this.thumbPanel.offsetWidth));
        this.other.thumbPanel.style.width = this.thumbPanel.style.width;
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up, { once: true });
    });

    // 쪽 끌기 시작 (축소판에서만)
    tEl.addEventListener('dragstart', (e) => {
      const el = e.target.closest && e.target.closest('.pg');
      if (!el || ctx.busy) { e.preventDefault(); return; }
      const i = Number(el.dataset.index);
      if (!this.selected.has(i)) this.setSelection([i], i);
      ctx.drag = { from: this, indices: this.selection };
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', `${this.side}:${rangesLabel(ctx.drag.indices)}`);
      ctx.drag.indices.forEach((k) => this.thumbs.items[k].classList.add('dragging'));
    });
    tEl.addEventListener('dragend', () => {
      this.thumbs.items.forEach((el) => el.classList.remove('dragging'));
      ctx.drag = null;
      for (const p of Object.values(ctx.panes)) { p.thumbs.clearDrop(); p.main.clearDrop(); }
    });

    // 쪽 받기: 축소판·본문 모두
    for (const strip of [this.thumbs, this.main]) {
      strip.el.addEventListener('dragover', (e) => {
        if (!ctx.drag) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = ctx.drag.from === this ? 'move' : 'copy';
        if (!this.count) { strip.el.classList.add('drop-target'); return; }
        strip.showDropMark(strip.insertIndexAt(e.clientX, e.clientY));
      });
      strip.el.addEventListener('dragleave', (e) => {
        if (!strip.el.contains(e.relatedTarget)) strip.clearDrop();
      });
      strip.el.addEventListener('drop', (e) => {
        if (!ctx.drag) return;
        e.preventDefault();
        e.stopPropagation();
        strip.clearDrop();
        ctx.setActive(this);
        const { from, indices } = ctx.drag;
        this.dropPages(from, indices, strip.insertIndexAt(e.clientX, e.clientY));
      });
    }

    // 탐색기에서 끌어온 PDF 파일 열기: 창 어디든
    this.root.addEventListener('dragover', (e) => {
      if (ctx.drag || !e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      this.root.classList.add('file-over');
    });
    this.root.addEventListener('dragleave', (e) => {
      if (!this.root.contains(e.relatedTarget)) this.root.classList.remove('file-over');
    });
    this.root.addEventListener('drop', (e) => {
      this.root.classList.remove('file-over');
      if (ctx.drag) return;
      e.preventDefault();
      ctx.setActive(this);
      const file = [...e.dataTransfer.files].find((f) => /\.pdf$/i.test(f.name));
      if (!file) { ctx.status('PDF 파일만 열 수 있습니다.', 'error'); return; }
      this.openPath(window.api.pathForFile(file));
    });
  }
}
