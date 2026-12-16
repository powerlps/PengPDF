// 발표 화면의 판서: 왼쪽 펜 패널, 오른쪽 위 판서 표시, 판서 층(canvas), 글자 입력
//
// 판서는 문서(pdf.js 문서)마다, 쪽마다 기억한다 → 발표를 끝냈다 다시 들어와도 남아 있고,
// 문서를 고치면(새로 읽으면) 사라진다. PDF 파일에는 넣지 않는다.
import {
  COLORS, COLOR_NAMES, PEN_PX, MARKER_PX, ERASER_PX, TEXT_PX, FONT,
  newPageInk, makeItem, commit, undo, redo, toWorld, snapLine, hitItem, drawItem, textBox,
} from './ink.mjs';
import { shortcuts } from './shortcuts-dialog.js';

const STORE = new WeakMap(); // pdf 문서 → Map(쪽 번호 → 판서)
const PREFS = 'ink';
const TOOL_LABEL = { pen: '펜', marker: '형광펜', eraser: '지우개', hand: '손', text: '글자' };

const svg = (body) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const IC = {
  pen: svg('<path d="M4 20l4-1 11-11-3-3L5 16z" fill="currentColor" stroke="none"/><path d="M14 6l3 3"/>'),
  marker: svg('<path d="M9 14l-3 3v3h3l3-3" /><path d="M9 14l7-9 4 4-9 7z" fill="currentColor"/>'),
  eraser: svg('<path d="M7 20h12"/><path d="M4 15l9-9 6 6-7 7H8z" fill="currentColor" stroke="none"/><path d="M8.5 10.5l6 6" stroke="#1c1c1e"/>'),
  clear: svg('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" fill="none"/><path d="M8 8h8l-1 11H9z" fill="currentColor" stroke="none"/>'),
  hand: svg('<path d="M8 13V5a1.5 1.5 0 0 1 3 0v6m0-1V4a1.5 1.5 0 0 1 3 0v6m0-1V6a1.5 1.5 0 0 1 3 0v8c0 4-2.5 7-6 7-2.5 0-4-1-5.5-3L4 14.5a1.5 1.5 0 0 1 2.5-1.6z" fill="currentColor" stroke="none"/>'),
  text: svg('<path d="M5 19L11 5h2l6 14M8 14h8"/>'),
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  redo: svg('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor" stroke="none"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  unlock: svg('<rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor" stroke="none"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>'),
  fold: svg('<path d="M6 15l6-6 6 6"/>'),
  unfold: svg('<path d="M6 9l6 6 6-6"/>'),
  prev: svg('<path d="M15 5l-7 7 7 7"/>'),
  next: svg('<path d="M9 5l7 7-7 7"/>'),
};

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}');
    return {
      tool: ['pen', 'marker', 'eraser', 'hand', 'text'].includes(p.tool) ? p.tool : 'pen',
      color: Number.isInteger(p.color) && p.color >= 0 && p.color < COLORS.length ? p.color : 0,
      size: Number.isInteger(p.size) && p.size >= 0 && p.size < 4 ? p.size : 1,
    };
  } catch { return { tool: 'pen', color: 0, size: 1 }; }
}

export class InkBoard {
  constructor(presenter) {
    this.p = presenter;
    this.on = false;
    this.locked = false;
    this.folded = false;
    Object.assign(this, loadPrefs());
    this.held = new Set(); // 누르고 있는 도형 키 (c, r)
    this.live = null; // 그리는 중인 것
    this.erasing = null; // 지우개로 지우는 중인 것들
    this.cursor = null; // 지우개 동그라미 위치(화면)
    this.raf = 0;
    if (!STORE.has(presenter.pdf)) STORE.set(presenter.pdf, new Map());
    this.pages = STORE.get(presenter.pdf);
  }

  // ---------- 화면 ----------
  mount(el) {
    this.el = el;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'pr-ink';
    this.badge = document.createElement('button');
    this.badge.className = 'ink-badge';
    this.badge.title = '판서 중 (누르면 판서 끄기)';
    this.badge.innerHTML = `${IC.pen}<span>판서</span>`;
    this.panel = document.createElement('div');
    this.panel.className = 'ink-panel';
    this.panel.innerHTML = `
      <div class="ink-head"><span class="ink-title">${IC.pen}<b>판서</b></span></div>
      <div class="ink-body">
        <div class="ink-col">
          ${['pen', 'marker', 'eraser'].map((t) => `<button data-tool="${t}" title="${TOOL_LABEL[t]}">${IC[t]}</button>`).join('')}
          <button data-act="clear" title="이 쪽 판서 모두 지우기">${IC.clear}</button>
          <button data-tool="hand" title="손: 클릭 다음, 끌어서 이동 (판서는 그대로)">${IC.hand}</button>
          <button data-tool="text" title="글자: 누른 곳에 글자 쓰기">${IC.text}</button>
          <hr>
          <button data-act="undo" title="되돌리기">${IC.undo}</button>
          <button data-act="redo" title="다시 하기">${IC.redo}</button>
          <hr>
          <button data-act="lock" title="화면 고정: 판서 중 휠·끌기로 화면이 움직이지 않게">${IC.unlock}</button>
        </div>
        <div class="ink-col">
          ${COLORS.map((c, i) => `<button class="ink-color" data-color="${i}" title="${COLOR_NAMES[i]}"><i style="background:${c}"></i></button>`).join('')}
          <hr>
          ${[0, 1, 2, 3].map((i) => `<button class="ink-size" data-size="${i}" title="굵기 ${i + 1}"><i style="width:${4 + i * 3}px;height:${4 + i * 3}px"></i></button>`).join('')}
        </div>
      </div>
      <div class="ink-foot">
        <button data-act="fold" class="ink-fold" title="패널 접기/펴기">${IC.fold}</button>
        <div class="ink-nav"><button data-act="prev" title="이전">${IC.prev}</button><button data-act="next" title="다음">${IC.next}</button></div>
      </div>`;
    el.append(this.canvas, this.panel, this.badge);
    this.panel.addEventListener('click', (e) => this.onPanelClick(e));
    this.badge.addEventListener('click', () => this.setOn(false));
    this.paintPanel();
    this.setOn(false);
  }

  paintPanel() {
    this.panel.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === this.tool));
    this.panel.querySelectorAll('[data-color]').forEach((b) => b.classList.toggle('on', Number(b.dataset.color) === this.color));
    this.panel.querySelectorAll('[data-size]').forEach((b) => {
      b.classList.toggle('on', Number(b.dataset.size) === this.size);
      b.querySelector('i').style.background = this.tool === 'marker' || this.tool === 'pen' || this.tool === 'text' ? COLORS[this.color] : '#ddd';
    });
    const lock = this.panel.querySelector('[data-act="lock"]');
    lock.classList.toggle('on', this.locked);
    lock.innerHTML = this.locked ? IC.lock : IC.unlock;
    const fold = this.panel.querySelector('[data-act="fold"]');
    fold.innerHTML = this.folded ? IC.unfold : IC.fold;
    this.panel.classList.toggle('folded', this.folded);
    const ink = this.p.page ? this.pageInk() : null;
    this.panel.querySelector('[data-act="undo"]').disabled = !(ink && ink.undo.length);
    this.panel.querySelector('[data-act="redo"]').disabled = !(ink && ink.redo.length);
    this.panel.querySelector('[data-act="clear"]').disabled = !(ink && ink.items.length);
    // 도움말에 지금 키
    const keyOf = { pen: 'iPen', marker: 'iMarker', eraser: 'iEraser', hand: 'iHand', text: 'iText' };
    this.panel.querySelectorAll('[data-tool]').forEach((b) => {
      const k = shortcuts.label(keyOf[b.dataset.tool]);
      if (b.dataset.tip === undefined) b.dataset.tip = b.title;
      b.title = `${b.dataset.tip}${k ? ` (${k})` : ''}`;
    });
    this.el.classList.toggle('inking', this.on);
    this.el.dataset.inkTool = this.tool;
  }

  savePrefs() {
    localStorage.setItem(PREFS, JSON.stringify({ tool: this.tool, color: this.color, size: this.size }));
  }

  setOn(on) {
    if (!on) this.commitText();
    this.on = !!on;
    this.live = null;
    this.erasing = null;
    this.cursor = null;
    this.held.clear();
    this.panel.hidden = !this.on;
    this.badge.hidden = !this.on;
    this.paintPanel();
    this.render();
  }

  setTool(tool) {
    if (tool !== 'text') this.commitText();
    this.tool = tool;
    this.cursor = null;
    this.savePrefs();
    this.paintPanel();
    this.render();
    this.p.hint(`판서: ${TOOL_LABEL[tool]}`);
  }

  setColor(i) {
    this.color = i;
    if (this.tool === 'eraser' || this.tool === 'hand') this.tool = 'pen'; // 색을 고르면 쓰려는 것
    if (this.textEl) { this.textEl.style.color = COLORS[i]; }
    this.savePrefs();
    this.paintPanel();
  }

  setSize(i) {
    this.size = Math.max(0, Math.min(3, i));
    if (this.textEl) this.styleText();
    this.savePrefs();
    this.paintPanel();
    this.render();
  }

  onPanelClick(e) {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.tool) this.setTool(b.dataset.tool);
    else if (b.dataset.color) this.setColor(Number(b.dataset.color));
    else if (b.dataset.size) this.setSize(Number(b.dataset.size));
    else this.act(b.dataset.act);
    this.el.focus();
  }

  act(name) {
    const ink = this.p.page ? this.pageInk() : null;
    switch (name) {
      case 'undo': this.commitText(); if (ink && undo(ink)) this.changed(); break;
      case 'redo': this.commitText(); if (ink && redo(ink)) this.changed(); break;
      case 'clear':
        this.commitText();
        if (ink && commit(ink, { remove: [...ink.items] })) { this.changed(); this.p.hint('이 쪽 판서를 모두 지웠습니다 (되돌리기 가능)'); }
        break;
      case 'lock': this.locked = !this.locked; this.paintPanel(); this.p.hint(this.locked ? '화면 고정: 휠·끌기로 움직이지 않음' : '화면 고정 풀림'); break;
      case 'fold': this.folded = !this.folded; this.paintPanel(); break;
      case 'prev': this.p.go(-1); break;
      case 'next': this.p.go(1); break;
      default:
    }
  }

  changed() {
    this.paintPanel();
    this.render();
  }

  /** 지금 쪽의 판서 */
  pageInk() {
    const i = this.p.page.index;
    if (!this.pages.has(i)) this.pages.set(i, newPageInk());
    return this.pages.get(i);
  }

  // ---------- 그리기 ----------
  render() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }

  draw() {
    const c = this.canvas;
    if (!c || !this.p.view || !this.p.page) { if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height); return; }
    const s = this.p.screen;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(s.w * dpr);
    const H = Math.round(s.h * dpr);
    if (c.width !== W || c.height !== H) {
      c.width = W; c.height = H;
      Object.assign(c.style, { width: `${s.w}px`, height: `${s.h}px` });
    }
    const g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    g.save(); // clip 은 쌓이므로 그릴 때마다 되돌린다
    try { this.drawAll(g, dpr); } finally { g.restore(); }
  }

  drawAll(g, dpr) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const view = this.p.view;
    // 영역만 보이기면 영역 밖 판서는 가린다
    if (this.p.isRegionOnly) {
      const [x0, y0, x1, y1] = this.p.rect;
      g.beginPath();
      g.rect(x0 * view.z + view.ox, y0 * view.z + view.oy, (x1 - x0) * view.z, (y1 - y0) * view.z);
      g.clip();
    }
    const ink = this.pages.get(this.p.page.index);
    const gone = this.erasing ? new Set(this.erasing.map((it) => it.id)) : null;
    if (ink) for (const it of ink.items) if (!gone || !gone.has(it.id)) drawItem(g, it, view);
    if (this.live) drawItem(g, this.live, view);
    if (this.on && this.cursor && this.tool === 'eraser') {
      g.beginPath();
      g.arc(this.cursor[0], this.cursor[1], ERASER_PX[this.size], 0, Math.PI * 2);
      g.lineWidth = 1.5;
      g.strokeStyle = 'rgba(255,255,255,.9)';
      g.fillStyle = 'rgba(255,255,255,.15)';
      g.fill();
      g.stroke();
      g.strokeStyle = 'rgba(0,0,0,.6)';
      g.lineWidth = 0.75;
      g.stroke();
    }
  }

  /** 화면(확대·이동·쪽)이 바뀜 */
  onView() {
    this.commitText();
    this.paintPanel();
    this.render();
  }

  // ---------- 마우스·펜 ----------
  /** 이 누름을 판서가 받는가 (손 도구·패널·글자 칸은 아님) */
  wants(e) {
    return this.on && this.tool !== 'hand' && !e.target.closest('.ink-panel, .ink-badge, .ink-text');
  }

  pointerDown(e) {
    if (!this.p.view || !this.p.page) return;
    e.preventDefault();
    const el = this.el;
    const view = this.p.view;
    const pt = (ev) => toWorld(view, ev.clientX, ev.clientY);
    if (this.tool === 'text') {
      if (this.textEl) { this.commitText(); return; } // 열려 있던 칸을 닫는 클릭
      this.openText(e.clientX, e.clientY);
      return;
    }
    try { el.setPointerCapture(e.pointerId); } catch { /* 합성 이벤트 */ }
    const ink = this.pageInk();
    const a = pt(e);
    if (this.tool === 'eraser') {
      this.erasing = [];
      const r = ERASER_PX[this.size] / view.z;
      const eraseAt = (x, y) => {
        for (const it of ink.items) if (!this.erasing.includes(it) && hitItem(it, x, y, r)) this.erasing.push(it);
      };
      eraseAt(a[0], a[1]);
      let last = a;
      const move = (ev) => {
        const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
        for (const one of evs.length ? evs : [ev]) {
          const b = pt(one);
          // 빠르게 움직여도 사이를 놓치지 않게 촘촘히
          const n = Math.max(1, Math.ceil(Math.hypot(b[0] - last[0], b[1] - last[1]) / (r / 2)));
          for (let k = 1; k <= n; k++) eraseAt(last[0] + ((b[0] - last[0]) * k) / n, last[1] + ((b[1] - last[1]) * k) / n);
          last = b;
        }
        this.cursor = [ev.clientX, ev.clientY];
        this.render();
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        const list = this.erasing;
        this.erasing = null;
        if (list.length) commit(ink, { remove: list });
        this.changed();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      this.render();
      return;
    }
    // 펜·형광펜: Shift 직선, C 원, R 사각형, 아니면 손글씨
    const tool = this.tool;
    const w = (tool === 'marker' ? MARKER_PX : PEN_PX)[this.size] / view.z;
    const color = COLORS[this.color];
    const shape = e.shiftKey ? 'line' : (this.held.has('c') ? 'ellipse' : (this.held.has('r') ? 'rect' : null));
    this.live = shape
      ? { type: shape, tool, color, w, a, b: a }
      : { type: 'stroke', tool, color, w, pts: [a[0], a[1]] };
    const minStep = 0.75 / view.z;
    const move = (ev) => {
      const live = this.live;
      if (!live) return;
      if (live.type === 'stroke') {
        const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
        for (const one of evs.length ? evs : [ev]) {
          const [x, y] = pt(one);
          const n = live.pts.length;
          if (Math.hypot(x - live.pts[n - 2], y - live.pts[n - 1]) >= minStep) live.pts.push(x, y);
        }
      } else {
        const b = pt(ev);
        live.b = live.type === 'line' ? snapLine(live.a, b) : b;
      }
      this.render();
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      const live = this.live;
      this.live = null;
      if (!live) return;
      // 도형은 너무 작으면(그냥 클릭) 버린다
      const tiny = live.type !== 'stroke' && Math.hypot(live.b[0] - live.a[0], live.b[1] - live.a[1]) * view.z < 3;
      if (!tiny) commit(ink, { add: [makeItem(live)] });
      this.changed();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    this.render();
  }

  /** 마우스가 움직일 때 (지우개 동그라미) */
  hover(e) {
    if (!this.on || this.tool !== 'eraser') { if (this.cursor) { this.cursor = null; this.render(); } return; }
    this.cursor = e.target.closest('.ink-panel, .ink-badge') ? null : [e.clientX, e.clientY];
    this.render();
  }

  // ---------- 글자 ----------
  styleText() {
    const t = this.textEl;
    const px = TEXT_PX[this.size];
    Object.assign(t.style, { font: `${px}px ${FONT}`, lineHeight: '1.25', color: COLORS[this.color] });
    this.fitText();
  }

  fitText() {
    const t = this.textEl;
    t.style.height = 'auto';
    t.style.width = 'auto';
    t.style.height = `${t.scrollHeight}px`;
    t.style.width = `${Math.max(40, t.scrollWidth + 4)}px`;
  }

  openText(x, y) {
    const t = document.createElement('textarea');
    t.className = 'ink-text';
    t.rows = 1;
    t.spellcheck = false;
    t.style.left = `${x}px`;
    t.style.top = `${y}px`;
    this.textEl = t;
    this.textAt = [x, y];
    this.el.append(t);
    this.styleText();
    t.addEventListener('input', () => this.fitText());
    t.addEventListener('keydown', (e) => {
      if (e.isComposing) return; // 한글 조합 중
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.commitText(); this.el.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.commitText({ cancel: true }); this.el.focus(); }
      e.stopPropagation();
    });
    t.addEventListener('pointerdown', (e) => e.stopPropagation());
    t.addEventListener('blur', () => setTimeout(() => this.commitText(), 0));
    setTimeout(() => t.focus(), 0);
  }

  /** 열린 글자 칸을 판서로 넣는다 (내용이 없거나 cancel 이면 버림) */
  commitText({ cancel = false } = {}) {
    const t = this.textEl;
    if (!t) return;
    this.textEl = null;
    const text = t.value.replace(/\s+$/, '');
    t.remove();
    if (cancel || !text || !this.p.view || !this.p.page) return;
    const view = this.p.view;
    const size = TEXT_PX[this.size] / view.z;
    const [x, y] = toWorld(view, this.textAt[0] + 2, this.textAt[1] + 2); // 칸 안쪽 여백만큼
    const g = this.canvas.getContext('2d');
    const measure = (font, s) => { g.font = font; return g.measureText(s).width; };
    commit(this.pageInk(), { add: [makeItem({ type: 'text', color: COLORS[this.color], size, x, y, text, ...textBox(text, size, measure) })] });
    this.changed();
  }

  get editingText() { return !!this.textEl; }

  // ---------- 키 ----------
  /** 판서 중 키. 처리했으면 true */
  key(e) {
    const k = e.key.toLowerCase();
    if (!e.ctrlKey && !e.altKey && (k === 'c' || k === 'r')) { this.held.add(k); return true; } // 누른 채 끌면 도형
    const id = shortcuts.actionFor(e, 'ink');
    const run = {
      iPen: () => this.setTool('pen'),
      iMarker: () => this.setTool('marker'),
      iEraser: () => this.setTool('eraser'),
      iHand: () => this.setTool('hand'),
      iText: () => this.setTool('text'),
      iSmaller: () => this.setSize(this.size - 1),
      iBigger: () => this.setSize(this.size + 1),
      iUndo: () => this.act('undo'),
      iRedo: () => this.act('redo'),
      iClear: () => this.act('clear'),
      iLock: () => this.act('lock'),
      iOff: () => { this.setOn(false); this.p.hint('판서 끔'); },
    }[id];
    if (!run) return false;
    e.preventDefault();
    run();
    return true;
  }

  keyUp(e) {
    this.held.delete(e.key.toLowerCase());
  }

  destroy() {
    this.commitText();
    cancelAnimationFrame(this.raf);
  }
}

/** 자체 점검용: 그 문서·쪽의 판서 */
export function inkOf(pdf, page) {
  const m = STORE.get(pdf);
  return m && m.get(page);
}
