// 발표(프레젠테이션) 화면: 전체 화면에 한 단계(영역 또는 쪽 전체)씩.
// 휠 = 확대·축소, Ctrl+휠 = 미세 조절, 끌기 = 이동, 클릭·→·PgDn·Space = 다음, 오른쪽 클릭·←·PgUp = 이전, Esc = 끝.
// 정답 효과: 단계 안에 정답 효과가 있으면 클릭·다음 키마다 하나씩 보이고(다 보이면 다음 단계), 이전 키는 마지막 것을 다시 가린다.
//     정답 자리를 직접 클릭하면 그것만 보인다. A = 이 단계 정답 모두 보이기/가리기.
// P = 판서 (ink-board.js): 판서 중에는 마우스로 쓰고, 넘기기는 키보드·패널의 < > 로.
//     판서는 발표를 끝낼 때 문서에 넣는다 (저장하면 PDF 에 들어가고, 다음 발표 때 다시 보임).
//
// 그리기: 쪽 전체를 한 번 그려 둔 그림(base)을 CSS 변환으로 바로 따라 움직이고, 움직임이 멈추면
// 화면에 보이는 부분만 화면 해상도로 다시 그린 그림(detail)을 얹는다 → 확대해도 또렷하고 반응이 빠르다.
import { buildSteps, startStep, fitView, zoomAt, wheelFactor, normalizeOptions, toViewportRect, stepAnswers } from './present.mjs';
import { shortcuts } from './shortcuts-dialog.js';
import { InkBoard, loadInk, saveInk } from './ink-board.js';

const BASE_MAX_PIXELS = 12e6; // 쪽 전체 그림의 최대 화소 수
const DETAIL_DELAY = 120; // 움직임이 멈추고 이만큼 뒤에 또렷하게 다시 그림(ms)
const CLICK_SLOP = 5; // 이보다 적게 움직이면 클릭(다음 단계)
const HINT_MS = 2200;
const MASK_COLOR = { black: '#000', white: '#fff' };

let current = null; // 열려 있는 발표 (한 번에 하나)

export function isPresenting() { return !!current; }
/** 자체 점검용: 열려 있는 발표 */
export const currentPresenter = () => current;

/** 발표 시작. data: { regions, answers, options } (쪽마다 PDF 좌표 영역·정답 효과) */
export async function startPresentation(pane, data) {
  if (current || !pane.pdf || !pane.count) return null;
  current = new Presenter(pane, data);  await current.open();
  return current;
}

class Presenter {
  constructor(pane, data) {
    this.pane = pane;
    this.pdf = pane.pdf;
    this.regions = data.regions;
    this.answers = data.answers || [];
    this.shown = new Set(); // 보인 정답 효과 'page:index'
    this.revealed = []; // 보인 순서 (이전 키로 하나씩 다시 가리기)
    this.stepItems = []; // 지금 단계의 정답 효과 번호
    this.options = normalizeOptions(data.options);
    this.steps = buildSteps(this.regions, pane.count, this.options);
    this.at = startStep(this.steps, pane.current);
    this.view = null; // { z, ox, oy } 화면 = 쪽 좌표 × z + o
    this.fit = null; // 이 단계에 꼭 맞는 view
    this.page = null; // { page, vp(배율 1), index }
    this.token = 0;
    this.detailTask = null;
    this.detailTimer = 0;
    this.closed = false;
  }

  // ---------- 화면 ----------
  async open() {
    await loadInk(this.pane); // 문서에 저장된 판서
    const el = document.createElement('div');
    el.className = 'presenter';
    el.tabIndex = -1;
    el.innerHTML = `
      <div class="pr-world"><canvas class="pr-base"></canvas></div>
      <canvas class="pr-detail"></canvas>
      <div class="pr-fx"></div>
      <div class="pr-hint"></div>
      <div class="pr-empty" hidden>발표할 쪽이 없습니다 (영역 없는 쪽 건너뛰기). Esc 로 끝내기</div>`;
    document.body.append(el);
    this.el = el;
    this.world = el.querySelector('.pr-world');
    this.base = el.querySelector('.pr-base');
    this.detail = el.querySelector('.pr-detail');
    this.fx = el.querySelector('.pr-fx');
    this.hintEl = el.querySelector('.pr-hint');
    this.ink = new InkBoard(this);
    this.ink.mount(el);
    el.append(this.hintEl); // 안내는 판서 위에
    this.bind();
    el.focus();
    window.api.setFullScreen(true);
    if (!this.steps.length) { el.querySelector('.pr-empty').hidden = false; return; }
    await this.show(this.at);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.token++;
    clearTimeout(this.detailTimer);
    clearTimeout(this.hintTimer);
    clearTimeout(this.cursorTimer);
    clearTimeout(this.resizeTimer);
    if (this.detailTask) this.detailTask.cancel();
    this.ink.destroy();
    this.unbind();
    this.el.remove();
    window.api.setFullScreen(false);
    current = null;
    // 보던 쪽으로 본문을 옮겨 둔다
    if (this.page) this.pane.goTo(this.page.index, { instant: true });
    this.pane.main.el.focus();
    saveInk(this.pane, this.pdf); // 바뀐 판서를 문서에 넣는다
  }

  get screen() { return { w: this.el.clientWidth, h: this.el.clientHeight }; }

  /** 단계 하나 보이기: 영역(또는 쪽 전체)을 화면에 꼭 맞춘다 */
  /** keep: 보던 확대·위치를 이어 가기 (lookNow 의 값). 창 크기가 바뀌거나, 확대한 채 쪽을 넘길 때 */
  async show(at, { keep = null, quiet = false } = {}) {
    const token = ++this.token;
    this.at = at;
    const step = this.steps[at];
    if (!this.page || this.page.index !== step.page) {
      const page = await this.pdf.getPage(step.page + 1);
      if (token !== this.token) return;
      const vp = page.getViewport({ scale: 1 });
      this.page = { index: step.page, obj: page, vp };
      await this.drawBase(token);
      if (token !== this.token) return;
      this.buildFx();
    }
    this.stepItems = stepAnswers(this.answers, this.regions, step);
    const { vp } = this.page;
    // 영역(PDF 좌표) → 보이는 쪽 좌표(pt)
    this.rect = step.region === null ? [0, 0, vp.width, vp.height]
      : toViewportRect(vp, this.regions[step.page][step.region]);
    this.refit(keep);
    if (!quiet) this.hint();
  }

  /** 지금 단계에 꼭 맞게 (처음 / 0·R 키 / 창 크기 바뀜) */
  refit(keep = null) {
    if (!this.rect) return;
    const s = this.screen;
    this.fit = fitView(this.rect, s, this.isRegionOnly ? 0.01 : 0.02);
    this.fitScreen = s;
    if (keep) {
      // 맞춤 대비 확대 비율은 그대로, 화면 가운데에 있던 쪽 자리(쪽 크기 대비)를 새 화면 가운데에
      const { vp } = this.page;
      const z = this.fit.z * keep.ratio;
      const cx = keep.fx * vp.width;
      const cy = keep.fy * vp.height;
      this.setView({ z, ox: s.w / 2 - cx * z, oy: s.h / 2 - cy * z });
      return;
    }
    this.setView(this.fit);
  }

  /** 지금 보던 것: 맞춤 대비 확대 비율, 화면 가운데의 쪽 자리(쪽 크기 대비 0~1) */
  lookNow() {
    if (!this.view || !this.fit || !this.page || !this.fitScreen) return null;
    const { w, h } = this.fitScreen;
    const { z, ox, oy } = this.view;
    const { vp } = this.page;
    return { ratio: z / this.fit.z, fx: (w / 2 - ox) / z / vp.width, fy: (h / 2 - oy) / z / vp.height };
  }

  get isRegionOnly() {
    return this.options.show === 'region' && this.steps[this.at] && this.steps[this.at].region !== null;
  }

  /** 쪽 전체를 화면 크기 정도로 한 번 그려 둔다 (움직이는 동안 보이는 그림) */
  async drawBase(token) {
    const { obj, vp } = this.page;
    const s = this.screen;
    const dpr = window.devicePixelRatio || 1;
    const fitZ = Math.min(s.w / vp.width, s.h / vp.height);
    let scale = fitZ * dpr * 1.5;
    if (vp.width * vp.height * scale * scale > BASE_MAX_PIXELS) scale = Math.sqrt(BASE_MAX_PIXELS / (vp.width * vp.height));
    const viewport = obj.getViewport({ scale });
    const c = document.createElement('canvas');
    c.className = 'pr-base';
    c.width = Math.max(1, Math.round(viewport.width));
    c.height = Math.max(1, Math.round(viewport.height));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    await obj.render({ canvasContext: g, viewport }).promise;
    if (token !== this.token) return;
    Object.assign(c.style, { width: `${vp.width}px`, height: `${vp.height}px` });
    this.base.replaceWith(c);
    this.base = c;
    Object.assign(this.world.style, { width: `${vp.width}px`, height: `${vp.height}px` });
  }

  /** 보기 바꾸기: 그림은 바로 따라가고, 또렷한 그림은 잠시 뒤에 */
  setView(v) {
    this.view = v;
    const { z, ox, oy } = v;
    this.world.style.transform = `translate(${ox}px, ${oy}px) scale(${z})`;
    this.fx.style.transform = this.world.style.transform;
    // 영역만 보이기: 영역 밖은 가린다 (배경색 = 가림 색, 쪽 그림은 영역만 남김)
    const only = this.isRegionOnly;
    this.el.style.background = only ? MASK_COLOR[this.options.mask] : '#000';
    if (only) {
      const { vp } = this.page;
      const [x0, y0, x1, y1] = this.rect;
      this.world.style.clipPath = `inset(${y0}px ${vp.width - x1}px ${vp.height - y1}px ${x0}px)`;
    } else {
      this.world.style.clipPath = '';
    }
    this.fx.style.clipPath = this.world.style.clipPath;
    this.detail.hidden = true;
    if (this.detailTask) { this.detailTask.cancel(); this.detailTask = null; }
    clearTimeout(this.detailTimer);
    this.detailTimer = setTimeout(() => this.drawDetail(), DETAIL_DELAY);
    if (this.ink) this.ink.onView();
  }

  /** 화면에 보이는 부분만 화면 해상도로 */
  async drawDetail() {
    if (this.closed || !this.page) return;
    const token = this.token;
    const { obj } = this.page;
    const { z, ox, oy } = this.view;
    const s = this.screen;
    const dpr = window.devicePixelRatio || 1;
    const c = document.createElement('canvas');
    c.className = 'pr-detail';
    c.width = Math.max(1, Math.round(s.w * dpr));
    c.height = Math.max(1, Math.round(s.h * dpr));
    Object.assign(c.style, { width: `${s.w}px`, height: `${s.h}px` });
    const viewport = obj.getViewport({ scale: z * dpr, offsetX: ox * dpr, offsetY: oy * dpr });
    const task = obj.render({ canvasContext: c.getContext('2d'), viewport });
    this.detailTask = task;
    try {
      await task.promise;
    } catch {
      return; // 다시 움직여서 취소됨
    } finally {
      if (this.detailTask === task) this.detailTask = null;
    }
    if (token !== this.token || this.closed || this.view.z !== z || this.view.ox !== ox || this.view.oy !== oy) return;
    // pdf.js 는 화면 전체를 흰색으로 칠하므로, 쪽(영역만 보이기면 영역) 범위만 남기고 잘라 배경이 보이게 한다
    const [x0, y0, x1, y1] = this.isRegionOnly ? this.rect : [0, 0, this.page.vp.width, this.page.vp.height];
    const L = x0 * z + ox;
    const T = y0 * z + oy;
    c.style.clipPath = `inset(${Math.max(0, T)}px ${Math.max(0, s.w - (x1 * z + ox))}px ${Math.max(0, s.h - (y1 * z + oy))}px ${Math.max(0, L)}px)`;
    this.detail.replaceWith(c);
    this.detail = c;
  }

  // ---------- 정답 효과 ----------
  /** 이 쪽의 정답 효과를 쪽 좌표(pt)로 놓는다 (보인 것은 바로 보인 채로) */
  buildFx() {
    const { vp, index: page } = this.page;
    const fx = this.fx;
    fx.innerHTML = '';
    fx.classList.add('instant');
    Object.assign(fx.style, { width: `${vp.width}px`, height: `${vp.height}px` });
    const list = this.answers[page] || [];
    list.forEach((a, i) => {
      const [x0, y0, x1, y1] = toViewportRect(vp, a.r);
      const w = x1 - x0;
      const h = y1 - y0;
      const el = document.createElement('div');
      el.className = `fx fx-${a.t}`;
      el.dataset.i = i;
      Object.assign(el.style, { left: `${x0}px`, top: `${y0}px`, width: `${w}px`, height: `${h}px` });
      if (a.t === 'cover') {
        el.textContent = '?';
        el.style.fontSize = `${Math.min(h, w) * 0.7}px`;
      } else if (a.t === 'circle') {
        const sw = Math.max(1.2, Math.min(w, h) * 0.07);
        const pad = sw * 0.6;
        el.innerHTML = `<svg viewBox="0 0 ${w} ${h}"><ellipse pathLength="1" cx="${w / 2}" cy="${h / 2}" rx="${Math.max(1, w / 2 + pad)}" ry="${Math.max(1, h / 2 + pad)}" stroke-width="${sw}" transform="rotate(-3 ${w / 2} ${h / 2})"/></svg>`;
      } else if (a.t === 'text') {
        const span = document.createElement('span');
        span.textContent = a.s || '';
        el.append(span);
      }
      if (this.shown.has(`${page}:${i}`)) el.classList.add('on');
      fx.append(el);
      if (a.t === 'text') this.fitText(el, w, h, a.s || '');
    });
    // 보인 것은 바로, 이후 바뀜은 움직임으로
    requestAnimationFrame(() => requestAnimationFrame(() => fx.classList.remove('instant')));
  }

  /** 글자 효과: 칸 높이에 맞춘 뒤, 넘치면 폭에 맞춰 줄인다 */
  fitText(el, w, h, s) {
    const span = el.firstChild;
    const lines = Math.max(1, s.split('\n').length);
    let size = (h * 0.82) / lines / 1.05;
    el.style.fontSize = `${size}px`;
    const tw = span.offsetWidth;
    if (tw > w * 0.98 && tw > 0) size *= (w * 0.98) / tw;
    el.style.fontSize = `${Math.max(1, size)}px`;
  }

  key(i) { return `${this.steps[this.at].page}:${i}`; }

  setShown(i, on) {
    const k = this.key(i);
    if (on === this.shown.has(k)) return;
    if (on) { this.shown.add(k); this.revealed.push(k); }
    else { this.shown.delete(k); this.revealed = this.revealed.filter((x) => x !== k); }
    if (this.page && this.page.index === this.steps[this.at].page) {
      const el = this.fx.querySelector(`.fx[data-i="${i}"]`);
      if (el) el.classList.toggle('on', on);
    }
  }

  /** 지금 단계에서 아직 안 보인 정답 효과 */
  get pending() { return this.stepItems.filter((i) => !this.shown.has(this.key(i))); }

  /** 다음: 안 보인 정답이 있으면 하나 보이기, 없으면 다음 단계 */
  next() {
    const left = this.pending;
    if (left.length) { this.setShown(left[0], true); this.hint(); return; }
    this.go(1);
  }

  /** 이전: 이 단계에서 마지막으로 보인 정답을 다시 가리기, 없으면 이전 단계 */
  prev() {
    const page = this.steps[this.at] && this.steps[this.at].page;
    const mine = new Set(this.stepItems.map((i) => `${page}:${i}`));
    const last = [...this.revealed].reverse().find((k) => mine.has(k));
    if (last) { this.setShown(Number(last.split(':')[1]), false); this.hint(); return; }
    this.go(-1);
  }

  /** A: 이 단계 정답을 모두 보이기 (다 보였으면 모두 가리기) */
  toggleAll() {
    if (!this.stepItems.length) { this.hint('이 화면에는 정답 효과가 없습니다'); return; }
    const show = this.pending.length > 0;
    this.stepItems.forEach((i) => this.setShown(i, show));
    this.hint();
  }

  /** 화면 점(sx, sy)에 있는 안 보인 정답 효과 (이 단계의 것만) */
  answerAt(sx, sy) {
    if (!this.view || !this.page || !this.stepItems.length) return -1;
    const { z, ox, oy } = this.view;
    const x = (sx - ox) / z;
    const y = (sy - oy) / z;
    const list = this.answers[this.page.index] || [];
    const pad = 4 / z; // 작은 것도 누르기 쉽게 (화면 4px)
    for (const i of this.pending) {
      const [x0, y0, x1, y1] = toViewportRect(this.page.vp, list[i].r);
      if (x >= x0 - pad && x <= x1 + pad && y >= y0 - pad && y <= y1 + pad) return i;
    }
    return -1;
  }

  // ---------- 이동 ----------
  go(delta) {
    const next = this.at + delta;
    if (next < 0 || next >= this.steps.length) { this.hint(next < 0 ? '처음입니다' : '마지막입니다'); return; }
    this.show(next, { keep: this.keepFor(next) });
  }

  goTo(at) {
    if (!this.steps.length) return;
    const to = Math.max(0, Math.min(this.steps.length - 1, at));
    this.show(to, { keep: this.keepFor(to) });
  }

  /** 단계를 옮길 때 이어 갈 보기: 쪽 전체 → 쪽 전체이고 확대해 둔 경우만 (영역 단계는 그 영역에 맞춤) */
  keepFor(next) {
    const a = this.steps[this.at];
    const b = this.steps[next];
    const look = this.lookNow();
    if (!look || !a || !b || a.region !== null || b.region !== null || Math.abs(look.ratio - 1) < 0.01) return null;
    return look;
  }

  zoom(factor, sx = this.screen.w / 2, sy = this.screen.h / 2) {
    if (!this.view || factor === 1) return;
    const min = this.fit.z * 0.2;
    const max = Math.max(this.fit.z * 40, 40);
    this.setView(zoomAt(this.view, factor, sx, sy, { min, max }));
  }

  /** 아래 안내: 몇 쪽, 몇 번째 영역 */
  hint(text) {
    const step = this.steps[this.at];
    if (!text && step) {
      const list = this.regions[step.page] || [];
      const n = this.stepItems.length;
      text = `${step.page + 1} / ${this.pane.count}쪽${step.region !== null ? ` · 영역 ${step.region + 1}/${list.length}` : ''}`
        + `${n ? ` · 정답 ${n - this.pending.length}/${n}` : ''}   (${this.at + 1}/${this.steps.length})`;
    }
    this.hintEl.textContent = text || '';
    this.hintEl.classList.add('on');
    clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => this.hintEl.classList.remove('on'), HINT_MS);
  }

  // ---------- 입력 ----------
  bind() {
    const el = this.el;
    this.onKey = (e) => {
      if (e.target.closest && e.target.closest('.ink-text')) return; // 판서 글자 입력 중: 글자 칸이 받는다
      // 발표 중에는 앱의 다른 단축키가 움직이지 않게 모두 여기서 받는다
      e.stopImmediatePropagation();
      if (this.ink.on && this.ink.key(e)) return; // 판서 중이면 판서 키가 먼저
      // 키는 단축키 설정을 따른다
      const act = {
        pInk: () => { this.ink.setOn(!this.ink.on); this.hint(this.ink.on ? '판서 켜짐 — 마우스로 쓰세요' : '판서 끔'); },
        pEnd: () => this.close(),
        pNext: () => this.next(),
        pPrev: () => this.prev(),
        pAnswers: () => this.toggleAll(),
        pFirst: () => this.goTo(0),
        pLast: () => this.goTo(this.steps.length - 1),
        pZoomIn: () => this.zoom(1.2),
        pZoomOut: () => this.zoom(1 / 1.2),
        pFit: () => this.refit(),
      }[shortcuts.actionFor(e, 'present')];
      if (!act) return;
      e.preventDefault();
      act();
    };
    document.addEventListener('keydown', this.onKey, true);
    this.onKeyUp = (e) => this.ink.keyUp(e);
    document.addEventListener('keyup', this.onKeyUp, true);
    this.onBlur = () => this.ink.held.clear();
    window.addEventListener('blur', this.onBlur);

    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.ink.on && this.ink.wheel(e)) return; // 고른 판서 글자 크기
      if (this.ink.on && this.ink.locked) return; // 화면 고정
      this.zoom(wheelFactor(e.deltaY, e.ctrlKey), e.clientX, e.clientY);
    }, { passive: false });

    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.ink-panel, .ink-badge, .ink-text')) return; // 판서 패널·글자 칸
      if (this.ink.wants(e)) { if (e.button === 0) this.ink.pointerDown(e); return; }
      if (e.button !== 0 || !this.view) return;
      const start = { x: e.clientX, y: e.clientY, v: this.view };
      let dragging = false;
      try { el.setPointerCapture(e.pointerId); } catch { /* 합성 이벤트 */ }
      const move = (ev) => {
        const dx = ev.clientX - start.x;
        const dy = ev.clientY - start.y;
        if (!dragging && Math.hypot(dx, dy) < CLICK_SLOP) return;
        dragging = true;
        if (this.ink.on && this.ink.locked) return; // 화면 고정: 끌어도 움직이지 않음
        el.classList.add('panning');
        this.setView({ z: start.v.z, ox: start.v.ox + dx, oy: start.v.oy + dy });
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.classList.remove('panning');
        if (!dragging) { // 끌지 않고 클릭 → 누른 정답(없으면 다음)
          const i = this.answerAt(start.x, start.y);
          if (i >= 0) { this.setShown(i, true); this.hint(); } else this.next();
        }
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.ink.wants(e) || e.target.closest('.ink-panel, .ink-badge, .ink-text')) return; // 판서 중 오른쪽 클릭은 넘기지 않음
      this.prev();
    });

    // 마우스를 가만히 두면 화살표를 숨긴다
    el.addEventListener('pointermove', (e) => {
      el.classList.remove('idle');
      clearTimeout(this.cursorTimer);
      this.cursorTimer = setTimeout(() => { if (!this.ink.on) el.classList.add('idle'); }, 2000);
      this.ink.hover(e);
    });

    // 전체 화면으로 바뀌면 크기가 달라지므로, 크기 바뀜이 멈춘 뒤 지금 단계를 처음부터 다시 그린다
    this.onResize = () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        if (this.closed || !this.steps.length) return;
        // Alt+Tab 등으로 크기 바뀜 알림만 오고 크기는 그대로면(또는 최소화로 0이면) 아무것도 안 한다 → 확대 유지
        const s = this.screen;
        if (!s.w || !s.h) return;
        const old = this.fitScreen;
        if (old && old.w === s.w && old.h === s.h) return;
        // 크기가 정말 바뀌면 쪽 그림을 새 크기로 다시 그리되, 보던 확대·위치는 이어 간다
        const keep = this.page && this.page.index === this.steps[this.at].page ? this.lookNow() : null;
        this.page = null;
        this.show(this.at, { keep, quiet: true });
      }, 150);
    };
    window.addEventListener('resize', this.onResize);
  }

  unbind() {
    document.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('keyup', this.onKeyUp, true);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
  }
}
