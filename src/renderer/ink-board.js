// 발표 화면의 판서: 왼쪽 펜 패널, 오른쪽 위 판서 표시, 판서 층(canvas 두 장), 글자 입력·선택
//
// 판서는 문서(pdf.js 문서)마다, 쪽마다 기억한다. 발표를 끝내면 바뀐 판서를 문서에 넣는다(되돌리기 가능,
// 저장하면 PDF 에 함께 저장 — pdfops 의 setInk). 다음에 발표를 열면 PDF 에서 다시 읽는다.
// 형광펜은 따로 된 층(곱하기 섞기)에 그려 아래 글씨가 또렷이 비친다.
import {
  PEN_COLORS, MARKER_COLORS, TEXT_COLORS, PEN_PALETTE, MARKER_PALETTE, isColor, PEN_PX, MARKER_PX, ERASER_PX, TEXT_PX, TEXT_SIZES, TEXT_MIN_PX, TEXT_MAX_PX, FONT, FONTS, fontCss, LINE_HEIGHT, LINE_HEIGHTS, LH_MIN, LH_MAX,
  newPageInk, makeItem, commit, undo, redo, toWorld, toScreen, snapLine, hitItem, drawItem, textBox, withText, textAt,
  serializeInk, parseInk,
} from './ink.mjs';
import * as ops from './pdfops.mjs';
import { ctx } from './context.js';
import { shortcuts } from './shortcuts-dialog.js';

const STORE = new WeakMap(); // pdf 문서 → { pages: Map(쪽 번호 → 판서), saved: Map(쪽 번호 → 파일에 있던 글) }
const PREFS = 'ink';
const TOOL_LABEL = { pen: '펜', marker: '형광펜', eraser: '지우개', hand: '손', text: '글자' };
const LONG_PRESS_MS = 450;
const DOUBLE_MS = 450;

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
  let p = {};
  try { p = JSON.parse(localStorage.getItem(PREFS) || '{}') || {}; } catch { /* 틀린 값 */ }
  const slot = (v, d) => (Number.isInteger(v) && v >= 0 && v < 6 ? v : d);
  const sizeOk = (v, d) => (Number.isInteger(v) && v >= 0 && v < 4 ? v : d);
  const pal = (v, d) => (Array.isArray(v) && v.length === 6 && v.every(isColor) ? [...v] : [...d]);
  return {
    tool: ['pen', 'marker', 'hand', 'text'].includes(p.tool) ? p.tool : 'pen', // 지우개는 한 번 쓰고 돌아가는 도구
    penSize: sizeOk(p.penSize ?? p.size, 1), // 펜·글자·지우개 굵기
    markerSize: sizeOk(p.markerSize, 1), // 형광펜 굵기 (따로)
    textSlot: sizeOk(p.textSlot, 1), // 글자 크기 칸 (글자 도구)
    textFont: Number.isInteger(p.textFont) && p.textFont >= 0 && p.textFont < FONTS.length ? p.textFont : 0, // 글꼴
    textLh: typeof p.textLh === 'number' && p.textLh >= LH_MIN && p.textLh <= LH_MAX ? p.textLh : LINE_HEIGHT, // 줄 간격
    textSizes: Array.isArray(p.textSizes) && p.textSizes.length === 4 && p.textSizes.every((v) => Number.isInteger(v) && v >= TEXT_MIN_PX && v <= TEXT_MAX_PX) ? [...p.textSizes] : [...TEXT_PX],
    penColor: slot(p.penColor ?? p.color, 0),
    markerColor: slot(p.markerColor, 0),
    penColors: pal(p.penColors, PEN_COLORS),
    textColorSlot: slot(p.textColorSlot, 0),
    textColors: pal(p.textColors, TEXT_COLORS),
    markerColors: pal(p.markerColors, MARKER_COLORS),
  };
}

function docOf(pdf) {
  if (!STORE.has(pdf)) STORE.set(pdf, { pages: new Map(), saved: new Map() });
  return STORE.get(pdf);
}

const metaMark = async (pdf, key) => {
  const meta = await pdf.getMetadata().catch(() => null);
  const custom = meta && meta.info && meta.info.Custom;
  return custom && (custom instanceof Map ? custom.get(key) : custom[key]);
};

/** 발표를 열 때: 문서에 저장된 판서를 읽어 둔다 (이미 읽었으면 그대로) */
export async function loadInk(pane) {
  const pdf = pane.pdf;
  if (!pdf || STORE.has(pdf)) return;
  const doc = { pages: new Map(), saved: new Map() };
  try {
    if (await metaMark(pdf, ops.INK_COUNT_INFO)) {
      const list = await ops.getInk(await pane.getBytes());
      for (let i = 0; i < list.length; i++) {
        if (!list[i]) continue;
        const vp = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
        const ink = parseInk(list[i], (x, y) => vp.convertToViewportPoint(x, y));
        doc.pages.set(i, ink);
        // 비교용: 읽은 것을 같은 방법으로 다시 적은 글 (안 바꿨으면 저장하지 않게)
        doc.saved.set(i, serializeInk(ink.items, (x, y) => vp.convertToPdfPoint(x, y)));
      }
    }
  } catch (err) {
    console.error(err);
  }
  if (!STORE.has(pdf)) STORE.set(pdf, doc);
}

let saving = Promise.resolve(false);
/** 자체 점검용: 마지막 판서 저장이 끝나기를 기다림 (넣었으면 true) */
export const inkSaved = () => saving;

/** 발표를 끝낼 때: 바뀐 판서를 문서에 넣는다 (되돌리기 가능, 저장하면 PDF 에 들어감) */
export function saveInk(pane, pdf) {
  saving = (async () => {
    const doc = STORE.get(pdf);
    if (!doc || pane.pdf !== pdf) return false;
    const list = [];
    let changed = 0;
    for (let i = 0; i < pane.count; i++) {
      const ink = doc.pages.get(i);
      let str = null;
      if (ink && ink.items.length) {
        const vp = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
        str = serializeInk(ink.items, (x, y) => vp.convertToPdfPoint(x, y));
      }
      const old = doc.saved.has(i) ? doc.saved.get(i) : null;
      if (str !== old) { list[i] = str; changed++; }
    }
    if (!changed || pane.pdf !== pdf) return false;
    const ok = await ctx.task('판서 넣기', async () => {
      await pane.edit(await ops.setInk(await pane.getBytes(), list), { select: pane.selection });
      return true;
    });
    if (ok) ctx.status('판서를 문서에 넣었습니다. 저장하면 PDF 에 함께 저장되고, 다음 발표 때 다시 보입니다. (Ctrl+Z 로 되돌리기)');
    return !!ok;
  })();
  return saving;
}

export class InkBoard {
  constructor(presenter) {
    this.p = presenter;
    this.on = false;
    this.locked = false;
    this.folded = false;
    Object.assign(this, loadPrefs());
    this.prevTool = null; // 지우개를 쓰고 돌아갈 도구
    this.held = new Set(); // 누르고 있는 도형 키 (c, r)
    this.live = null; // 그리는 중인 것
    this.erasing = null; // 지우개로 지우는 중인 것들
    this.cursor = null; // 지우개 동그라미 위치(화면)
    this.sel = null; // 고른 글자 { id, page }
    this.moving = null; // 끌어서 옮기는 중인 글자 { id, dx, dy }
    this.textEdit = null; // 고치는 중인 글자 (새 글자면 null)
    this.lastTap = null; // 두 번 누르기 판정
    this.raf = 0;
    this.pages = docOf(presenter.pdf).pages;
  }

  // ---------- 색 ----------
  /** 색 칸이 펜 것인가 형광펜 것인가 (글자·지우개·손은 펜 색) */
  get colorKind() { return this.tool === 'marker' || this.tool === 'text' ? this.tool : 'pen'; }
  /** 색 칸 종류마다: 색 목록·고른 칸 이름, 처음 색, 꾹 눌렀을 때 팔레트, 이름 */
  kindInfo(kind) {
    return {
      pen: { colors: 'penColors', slot: 'penColor', defaults: PEN_COLORS, palette: PEN_PALETTE, label: '펜' },
      marker: { colors: 'markerColors', slot: 'markerColor', defaults: MARKER_COLORS, palette: MARKER_PALETTE, label: '형광펜' },
      text: { colors: 'textColors', slot: 'textColorSlot', defaults: TEXT_COLORS, palette: PEN_PALETTE, label: '글자' },
    }[kind];
  }
  /** 굵기·글자 크기의 기준 배율: 지금 단계의 화면 맞춤 배율.
   *  휠로 확대·축소한 채 써도 같은 설정이면 쪽 위에서 같은 굵기·크기가 된다 (화면 맞춤일 때 설정한 px 로 보임) */
  get baseZ() { return (this.p.fit && this.p.fit.z) || (this.p.view && this.p.view.z) || 1; }
  get textHex() { return this.textColors[this.textColorSlot]; }
  get penHex() { return this.penColors[this.penColor]; }
  get markerHex() { return this.markerColors[this.markerColor]; }
  /** 지금 도구의 굵기 단계: 형광펜은 따로, 나머지(펜·글자·지우개)는 펜 것 */
  /** 글자 도구면 글자 크기 칸 */
  get size() { return this.tool === 'marker' ? this.markerSize : (this.tool === 'text' ? this.textSlot : this.penSize); }
  set size(v) {
    if (this.tool === 'marker') this.markerSize = v;
    else if (this.tool === 'text') this.textSlot = v;
    else this.penSize = v;
  }

  // ---------- 화면 ----------
  mount(el) {
    this.el = el;
    this.markCanvas = document.createElement('canvas');
    this.markCanvas.className = 'pr-ink pr-ink-mark';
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
          <button data-tool="text" title="글자: 누른 곳에 글자 쓰기, 쓴 글자를 누르면 고르기 · 꾹 누르면 글꼴·줄 간격">${IC.text}</button>
          <hr>
          <button data-act="undo" title="되돌리기">${IC.undo}</button>
          <button data-act="redo" title="다시 하기">${IC.redo}</button>
          <hr>
          <button data-act="lock" title="화면 고정: 판서 중 휠·끌기로 화면이 움직이지 않게">${IC.unlock}</button>
        </div>
        <div class="ink-col">
          ${[0, 1, 2, 3, 4, 5].map((i) => `<button class="ink-color" data-color="${i}"><i></i></button>`).join('')}
          <hr>
          ${[0, 1, 2, 3].map((i) => `<button class="ink-size" data-size="${i}" title="굵기 ${i + 1}"><i style="width:${4 + i * 3}px;height:${4 + i * 3}px"></i><b class="ink-tsize"></b></button>`).join('')}
        </div>
      </div>
      <div class="ink-foot">
        <button data-act="fold" class="ink-fold" title="패널 접기/펴기">${IC.fold}</button>
        <div class="ink-nav"><button data-act="prev" title="이전">${IC.prev}</button><button data-act="next" title="다음">${IC.next}</button></div>
      </div>`;
    el.append(this.markCanvas, this.canvas, this.panel, this.badge);
    this.panel.addEventListener('click', (e) => this.onPanelClick(e));
    // 색 칸을 꾹 누르거나 오른쪽 클릭 → 팔레트
    this.panel.addEventListener('pointerdown', (e) => {
      clearTimeout(this.pressTimer);
      const open = this.longPressTarget(e);
      if (!open || e.button !== 0) return;
      this.pressTimer = setTimeout(() => { this.pressFired = true; open(); }, LONG_PRESS_MS);
    });
    const stopPress = () => clearTimeout(this.pressTimer);
    this.panel.addEventListener('pointerup', stopPress);
    this.panel.addEventListener('pointerleave', stopPress);
    this.panel.addEventListener('pointercancel', stopPress);
    this.panel.addEventListener('contextmenu', (e) => {
      const open = this.longPressTarget(e);
      if (!open) return;
      e.preventDefault();
      open();
    });
    // 팔레트 밖을 누르면 닫는다
    this.onDocDown = (e) => { if (this.pop && !e.target.closest('.ink-pop, .ink-color, .ink-size, [data-tool="text"]')) this.closePalette(); };
    document.addEventListener('pointerdown', this.onDocDown, true);
    this.badge.addEventListener('click', () => this.setOn(false));
    this.paintPanel();
    this.setOn(false);
  }

  paintPanel() {
    this.panel.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === this.tool));
    const kind = this.colorKind;
    const info = this.kindInfo(kind);
    const colors = this[info.colors];
    const slot = this[info.slot];
    this.panel.querySelectorAll('[data-color]').forEach((b) => {
      const i = Number(b.dataset.color);
      b.classList.toggle('on', i === slot);
      b.querySelector('i').style.background = colors[i];
      b.title = `${info.label} 색 ${colors[i]} (꾹 누르면 바꾸기)`;
    });
    const textMode = this.tool === 'text';
    this.panel.classList.toggle('text-mode', textMode);
    this.panel.querySelectorAll('[data-size]').forEach((b) => {
      const i = Number(b.dataset.size);
      b.classList.toggle('on', i === this.size);
      const t = b.querySelector('.ink-tsize');
      t.textContent = this.textSizes[i];
      b.title = textMode ? `글자 크기 ${this.textSizes[i]} (꾹 누르면 바꾸기)` : `굵기 ${i + 1}`;
    });
    const lock = this.panel.querySelector('[data-act="lock"]');
    lock.classList.toggle('on', this.locked);
    lock.innerHTML = this.locked ? IC.lock : IC.unlock;
    const fold = this.panel.querySelector('[data-act="fold"]');
    fold.innerHTML = this.folded ? IC.unfold : IC.fold;
    this.panel.classList.toggle('folded', this.folded);
    if (this.folded) this.closePalette();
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
    const { tool, penSize, markerSize, textSlot, textSizes, textFont, textLh, penColor, markerColor, penColors, markerColors, textColorSlot, textColors } = this;
    localStorage.setItem(PREFS, JSON.stringify({ tool: tool === 'eraser' ? (this.prevTool || 'pen') : tool, penSize, markerSize, textSlot, textSizes, textFont, textLh, penColor, markerColor, penColors, markerColors, textColorSlot, textColors }));
  }

  setOn(on) {
    if (!on) { this.commitText(); this.closePalette(); this.select(null); }
    this.on = !!on;
    this.live = null;
    this.erasing = null;
    this.cursor = null;
    this.moving = null;
    this.held.clear();
    this.panel.hidden = !this.on;
    this.badge.hidden = !this.on;
    this.paintPanel();
    this.render();
  }

  setTool(tool, { hint = true } = {}) {
    if (tool !== 'text') { this.commitText(); this.select(null); }
    if (tool === 'eraser' && this.tool !== 'eraser') this.prevTool = this.tool;
    if (tool !== 'eraser') this.prevTool = null;
    this.tool = tool;
    this.cursor = null;
    this.closePalette();
    this.savePrefs();
    this.paintPanel();
    this.render();
    if (hint) this.p.hint(`판서: ${TOOL_LABEL[tool]}`);
  }

  setColor(i) {
    if (this.tool === 'eraser' || this.tool === 'hand') this.setTool('pen', { hint: false }); // 색을 고르면 쓰려는 것
    this[this.kindInfo(this.colorKind).slot] = i;
    this.applyTextColor();
    this.savePrefs();
    this.paintPanel();
  }

  /** 글자 색이 바뀌면 열린 글자 칸·고른 글자도 그 색으로 */
  applyTextColor() {
    if (this.colorKind !== 'text') return;
    if (this.textEl) { this.textColor = this.textHex; this.styleText(); return; }
    const it = this.selItem;
    if (it && it.color !== this.textHex) this.replaceText(it, { color: this.textHex });
  }

  setSize(i) {
    this.size = Math.max(0, Math.min(3, i));
    if (this.tool === 'text') this.applyTextSize();
    this.savePrefs();
    this.paintPanel();
    this.render();
  }

  onPanelClick(e) {
    const b = e.target.closest('button');
    if (this.pressFired) { this.pressFired = false; return; } // 꾹 눌러 팔레트를 연 누름
    if (!b || b.disabled) return;
    if (b.closest('.ink-pop')) { this.onPaletteClick(b); return; }
    if (b.dataset.tool) this.setTool(b.dataset.tool);
    else if (b.dataset.color) this.setColor(Number(b.dataset.color));
    else if (b.dataset.size) this.setSize(Number(b.dataset.size));
    else this.act(b.dataset.act);
    this.el.focus();
  }

  /** 글자 크기 칸 값을 열린 글자 칸·고른 글자에 */
  applyTextSize() {
    const px = this.textSizes[this.textSlot];
    if (this.textEl) { this.textPx = px * (this.p.view.z / this.baseZ); this.styleText(); }
    else if (this.selItem && this.p.view) this.replaceText(this.selItem, { size: px / this.baseZ });
  }

  /** 꾹 누를 수 있는 칸이면 여는 함수 */
  longPressTarget(e) {
    const c = e.target.closest('.ink-color');
    if (c) return () => this.openPalette(Number(c.dataset.color));
    const z = e.target.closest('.ink-size');
    if (z && this.tool === 'text') return () => this.openSizePop(Number(z.dataset.size));
    if (e.target.closest('[data-tool="text"]')) return () => this.openTextOpts();
    return null;
  }

  // ---------- 글자 설정: 글꼴·줄 간격 (A 버튼을 꾹 누르면) ----------
  /** 지금 보이는 글꼴·줄 간격: 고른 글자가 있으면 그것, 아니면 새 글자 기본값 */
  get textLook() {
    const it = this.selItem;
    if (it && !this.textEl) return { font: it.font || 0, lh: it.lh || LINE_HEIGHT };
    if (this.textEl) return { font: this.textFontCur, lh: this.textLhCur };
    return { font: this.textFont, lh: this.textLh };
  }

  openTextOpts() {
    this.closePalette();
    if (this.tool !== 'text') this.setTool('text', { hint: false });
    const pop = document.createElement('div');
    pop.className = 'ink-pop ink-pop-text';
    pop.dataset.type = 'text';
    pop.innerHTML = `
      <div class="ink-pop-title">글자 설정</div>
      <div class="ink-pop-sub">글꼴</div>
      <div class="ink-pop-fonts">${FONTS.map((f, i) => `<button class="ink-pop-f" data-font="${i}" style="font-family:${f.family.replace(/"/g, "'")}">${f.name}</button>`).join('')}</div>
      <div class="ink-pop-sub">줄 간격</div>
      <div class="ink-pop-step">
        <button data-lhstep="-1" title="좁게">−</button><span class="ink-pop-val"></span><button data-lhstep="1" title="넓게">+</button>
      </div>
      <div class="ink-pop-lhs">${LINE_HEIGHTS.map((v) => `<button class="ink-pop-lh" data-lh="${v}">${v}</button>`).join('')}</div>
      <div class="ink-pop-preview"></div>`;
    this.placePop(pop, this.panel.querySelector('[data-tool="text"]'));
    this.paintTextOpts();
  }

  paintTextOpts() {
    const pop = this.pop;
    if (!pop || pop.dataset.type !== 'text') return;
    const { font, lh } = this.textLook;
    pop.querySelectorAll('.ink-pop-f').forEach((b) => b.classList.toggle('on', Number(b.dataset.font) === font));
    pop.querySelectorAll('.ink-pop-lh').forEach((b) => b.classList.toggle('on', Math.abs(Number(b.dataset.lh) - lh) < 1e-6));
    pop.querySelector('.ink-pop-val').textContent = `${Math.round(lh * 100) / 100}배`;
    const pv = pop.querySelector('.ink-pop-preview');
    pv.style.font = fontCss(font, 18);
    pv.style.lineHeight = String(lh);
    pv.textContent = '가나다 ABC\n라마바 123';
  }

  /** 글꼴·줄 간격 바꾸기: 새 글자 기본값으로 기억하고, 열린 칸·고른 글자에도 */
  setTextLook({ font, lh }) {
    if (font !== undefined) this.textFont = font;
    if (lh !== undefined) this.textLh = Math.round(Math.max(LH_MIN, Math.min(LH_MAX, lh)) * 100) / 100;
    if (this.textEl) {
      this.textFontCur = this.textFont;
      this.textLhCur = this.textLh;
      this.styleText();
    } else if (this.selItem) {
      const it = this.selItem;
      const props = {};
      if (font !== undefined && (it.font || 0) !== this.textFont) props.font = this.textFont;
      if (lh !== undefined && (it.lh || LINE_HEIGHT) !== this.textLh) props.lh = this.textLh;
      if (Object.keys(props).length) this.replaceText(it, props);
    }
    this.savePrefs();
    this.paintTextOpts();
  }

  // ---------- 글자 크기 칸 바꾸기 (글자 도구의 크기 칸을 꾹 누르면) ----------
  openSizePop(slot) {
    this.closePalette();
    const cur = this.textSizes[slot];
    const pop = document.createElement('div');
    pop.className = 'ink-pop ink-pop-size';
    pop.dataset.type = 'size';
    pop.dataset.slot = slot;
    pop.innerHTML = `
      <div class="ink-pop-title">글자 크기 ${slot + 1}번 칸 바꾸기</div>
      <div class="ink-pop-step">
        <button data-step="-1" title="작게">−</button><span class="ink-pop-val">${cur}</span><button data-step="1" title="크게">+</button>
      </div>
      <div class="ink-pop-grid sizes">${TEXT_SIZES.map((v) => `<button class="ink-pop-s${v === cur ? ' on' : ''}" data-px="${v}">${v}</button>`).join('')}</div>
      <div class="ink-pop-foot"><span class="ink-pop-hint">글자 보기: <b class="ink-pop-sample" style="font:${Math.min(cur, 40)}px ${FONT}">가</b></span>
        <button class="ink-pop-reset" data-reset="1" title="이 칸을 처음 크기로">처음 크기</button></div>`;
    this.placePop(pop, this.panel.querySelector(`[data-size="${slot}"]`));
    this.textSlot = slot;
    this.applyTextSize();
    this.savePrefs();
    this.paintPanel();
  }

  /** 크기 칸 값 바꾸기. close: 다 골랐으면 닫기 */
  setSlotSize(slot, px, { close = true } = {}) {
    px = Math.round(Math.max(TEXT_MIN_PX, Math.min(TEXT_MAX_PX, px)));
    this.textSizes[slot] = px;
    this.textSlot = slot;
    this.applyTextSize();
    this.savePrefs();
    this.paintPanel();
    if (close) { this.closePalette(); this.el.focus(); return; }
    // 열어 둔 채: 값·고른 표시·보기 글자만 고친다
    this.pop.querySelector('.ink-pop-val').textContent = px;
    this.pop.querySelectorAll('.ink-pop-s').forEach((b) => b.classList.toggle('on', Number(b.dataset.px) === px));
    this.pop.querySelector('.ink-pop-sample').style.fontSize = `${Math.min(px, 40)}px`;
  }

  /** 팝업을 패널의 그 칸 옆에 */
  placePop(pop, b) {
    this.panel.append(pop);
    const pr = this.panel.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    const top = Math.max(-pr.top + 8, Math.min(br.top - pr.top - 12, window.innerHeight - pr.top - pop.offsetHeight - 8));
    pop.style.top = `${top}px`;
    this.pop = pop;
  }

  // ---------- 팔레트 (색 칸 바꾸기) ----------
  openPalette(slot) {
    this.closePalette();
    if (this.tool === 'eraser' || this.tool === 'hand') this.setTool('pen', { hint: false });
    const kind = this.colorKind;
    const info = this.kindInfo(kind);
    const colors = this[info.colors];
    const list = info.palette;
    const pop = document.createElement('div');
    pop.className = 'ink-pop';
    pop.dataset.kind = kind;
    pop.dataset.slot = slot;
    pop.innerHTML = `
      <div class="ink-pop-title">${info.label} 색 ${slot + 1}번 바꾸기</div>
      <div class="ink-pop-grid">${list.map((c) => `<button class="ink-pop-c${c === colors[slot] ? ' on' : ''}" data-hex="${c}" title="${c}"><i style="background:${c}"></i></button>`).join('')}</div>
      <div class="ink-pop-foot">
        <label class="ink-pop-more" title="다른 색 직접 고르기"><input type="color" value="${colors[slot]}"><span>직접 고르기</span></label>
        <button class="ink-pop-reset" data-reset="1" title="이 칸을 처음 색으로">처음 색</button>
      </div>`;
    this.placePop(pop, this.panel.querySelector(`[data-color="${slot}"]`)); // 누른 색 칸 옆에
    pop.querySelector('input').addEventListener('change', (e) => this.setSlotColor(kind, slot, e.target.value));
    this.setColor(slot);
  }

  closePalette() {
    if (!this.pop) return;
    this.pop.remove();
    this.pop = null;
  }

  onPaletteClick(b) {
    const { kind, slot, type } = this.pop.dataset;
    if (type === 'text') {
      if (b.dataset.font) this.setTextLook({ font: Number(b.dataset.font) });
      else if (b.dataset.lh) this.setTextLook({ lh: Number(b.dataset.lh) });
      else if (b.dataset.lhstep) this.setTextLook({ lh: this.textLook.lh + Number(b.dataset.lhstep) * 0.05 });
      return;
    }
    if (type === 'size') {
      const k = Number(slot);
      if (b.dataset.px) this.setSlotSize(k, Number(b.dataset.px));
      else if (b.dataset.step) this.setSlotSize(k, this.textSizes[k] + Number(b.dataset.step) * 2, { close: false });
      else if (b.dataset.reset) this.setSlotSize(k, TEXT_PX[k]);
      return;
    }
    if (b.dataset.hex) this.setSlotColor(kind, Number(slot), b.dataset.hex);
    else if (b.dataset.reset) this.setSlotColor(kind, Number(slot), this.kindInfo(kind).defaults[slot]);
  }

  setSlotColor(kind, slot, hex) {
    if (!isColor(hex)) return;
    const info = this.kindInfo(kind);
    this[info.colors][slot] = hex.toLowerCase();
    this[info.slot] = slot;
    this.closePalette();
    this.applyTextColor();
    this.savePrefs();
    this.paintPanel();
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
      case 'prev': this.p.prev(); break;
      case 'next': this.p.next(); break;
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

  measure = (font, s) => {
    const g = this.canvas.getContext('2d');
    g.font = font;
    return g.measureText(s).width;
  };

  // ---------- 글자 고르기 ----------
  /** 고른 글자 (지금 쪽에 아직 있을 때만) */
  get selItem() {
    if (!this.sel || !this.p.page || this.sel.page !== this.p.page.index) return null;
    const ink = this.pages.get(this.sel.page);
    return (ink && ink.items.find((it) => it.id === this.sel.id)) || null;
  }

  select(it) {
    const before = this.sel && this.sel.id;
    this.sel = it && this.p.page ? { id: it.id, page: this.p.page.index } : null;
    if (it) {
      // 고른 글자의 색이 글자 색 칸에 있으면 그 칸을 표시
      const k = this.textColors.indexOf(it.color);
      if (k >= 0) this.textColorSlot = k;
      if (before !== it.id) this.p.hint('글자 고름: 끌어서 옮기기 · 휠 크기 · 색 칸 색 바꾸기 · 두 번 눌러 고치기 · Delete 지우기');
    }
    this.paintTextOpts();
    this.paintPanel();
    this.render();
  }

  /** 글자 바꾸기 (되돌리기 한 번) */
  replaceText(old, props) {
    const nu = withText(old, props, this.measure);
    commit(this.pageInk(), { remove: [old], add: [nu] });
    this.changed();
    return nu;
  }

  /** 휠: 고른 글자 크기. 처리했으면 true */
  wheel(e) {
    const it = this.on && this.tool === 'text' && !this.textEl ? this.selItem : null;
    if (!it || !this.p.view) return false;
    const z = this.baseZ; // 글자 크기는 화면 맞춤 기준 px (크기 칸 숫자와 같은 단위)
    const px = Math.max(TEXT_MIN_PX, Math.min(TEXT_MAX_PX, it.size * z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    const nu = withText(it, { size: px / z }, this.measure);
    const ink = this.pageInk();
    const last = ink.undo[ink.undo.length - 1];
    if (this.wheelOp && last === this.wheelOp && performance.now() - this.wheelT < 800) {
      // 이어서 돌린 휠은 되돌리기 한 번으로 묶는다
      ink.items = ink.items.map((x) => (x.id === it.id ? nu : x));
      last.add = [nu];
    } else {
      commit(ink, { remove: [it], add: [nu] });
      this.wheelOp = ink.undo[ink.undo.length - 1];
    }
    this.wheelT = performance.now();
    this.changed();
    this.p.hint(`글자 크기 ${Math.round(px)}`);
    return true;
  }

  // ---------- 그리기 ----------
  render() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }

  draw() {
    const cs = [this.markCanvas, this.canvas];
    if (!this.canvas) return;
    if (!this.p.view || !this.p.page) { cs.forEach((c) => c.getContext('2d').clearRect(0, 0, c.width, c.height)); return; }
    const s = this.p.screen;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(s.w * dpr);
    const H = Math.round(s.h * dpr);
    const gs = cs.map((c) => {
      if (c.width !== W || c.height !== H) {
        c.width = W; c.height = H;
        Object.assign(c.style, { width: `${s.w}px`, height: `${s.h}px` });
      }
      const g = c.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      g.save(); // clip 은 쌓이므로 그릴 때마다 되돌린다
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      return g;
    });
    try { this.drawAll(gs[0], gs[1]); } finally { gs.forEach((g) => g.restore()); }
  }

  drawAll(gm, g) {
    const view = this.p.view;
    // 영역만 보이기면 영역 밖 판서는 가린다
    if (this.p.isRegionOnly) {
      const [x0, y0, x1, y1] = this.p.rect;
      for (const c of [gm, g]) {
        c.beginPath();
        c.rect(x0 * view.z + view.ox, y0 * view.z + view.oy, (x1 - x0) * view.z, (y1 - y0) * view.z);
        c.clip();
      }
    }
    const one = (it) => drawItem(it.tool === 'marker' ? gm : g, it, view);
    const ink = this.pages.get(this.p.page.index);
    const gone = this.erasing ? new Set(this.erasing.map((it) => it.id)) : null;
    const editId = this.textEdit && this.textEdit.id;
    const mv = this.moving;
    const shifted = (it) => (mv && mv.id === it.id ? { ...it, x: it.x + mv.dx, y: it.y + mv.dy } : it);
    if (ink) {
      for (const it of ink.items) {
        if ((gone && gone.has(it.id)) || it.id === editId) continue;
        one(shifted(it));
      }
    }
    if (this.live) one(this.live);
    // 고른 글자: 점선 상자
    const sel = this.on && !this.textEl ? this.selItem : null;
    if (sel) {
      const it = shifted(sel);
      const [sx, sy] = toScreen(view, it.x, it.y);
      const pad = 5;
      const x = sx - pad; const y = sy - pad;
      const w = it.wd * view.z + pad * 2; const h = it.ht * view.z + pad * 2;
      g.save();
      g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.85)'; g.strokeRect(x, y, w, h);
      g.setLineDash([6, 4]); g.lineWidth = 1.5; g.strokeStyle = '#0a84ff'; g.strokeRect(x, y, w, h);
      g.setLineDash([]); g.fillStyle = '#0a84ff';
      for (const [cx, cy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) g.fillRect(cx - 3, cy - 3, 6, 6);
      g.restore();
    }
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
    if (this.sel && (!this.p.page || this.sel.page !== this.p.page.index)) this.sel = null; // 다른 쪽으로 가면 고르기 풀림
    this.paintPanel();
    this.render();
  }

  // ---------- 마우스·펜 ----------
  /** 이 누름을 판서가 받는가 (손 도구·패널·글자 칸은 아님) */
  wants(e) {
    return this.on && this.tool !== 'hand' && !e.target.closest('.ink-panel, .ink-badge, .ink-text');
  }

  /** 누른 채 끌기: move(ev), end(ev) */
  track(e, move, end) {
    const el = this.el;
    try { el.setPointerCapture(e.pointerId); } catch { /* 합성 이벤트 */ }
    const up = (ev) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      end(ev);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  pointerDown(e) {
    if (!this.p.view || !this.p.page) return;
    e.preventDefault();
    this.closePalette();
    const view = this.p.view;
    const pt = (ev) => toWorld(view, ev.clientX, ev.clientY);
    const ink = this.pageInk();
    const a = pt(e);
    if (this.tool === 'text') { this.textDown(e, ink, a); return; }
    if (this.tool === 'eraser') {
      this.erasing = [];
      const r = ERASER_PX[this.size] / view.z;
      const eraseAt = (x, y) => {
        for (const it of ink.items) if (!this.erasing.includes(it) && hitItem(it, x, y, r)) this.erasing.push(it);
      };
      eraseAt(a[0], a[1]);
      let last = a;
      this.track(e, (ev) => {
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
      }, () => {
        const list = this.erasing;
        this.erasing = null;
        if (list.length) commit(ink, { remove: list });
        this.changed();
        // 한 번 지웠으면 쓰던 도구로 돌아간다
        if (list.length && this.prevTool) {
          const back = this.prevTool;
          this.setTool(back, { hint: false });
          this.p.hint(`지웠습니다 → ${TOOL_LABEL[back]}로 돌아감`);
        }
      });
      this.render();
      return;
    }
    // 펜·형광펜: Shift 직선, C 원, R 사각형, 아니면 손글씨
    const tool = this.tool;
    const w = (tool === 'marker' ? MARKER_PX : PEN_PX)[this.size] / this.baseZ; // 확대해도 같은 굵기 (쪽 기준)
    const color = tool === 'marker' ? this.markerHex : this.penHex;
    const shape = e.shiftKey ? 'line' : (this.held.has('c') ? 'ellipse' : (this.held.has('r') ? 'rect' : null));
    this.live = shape
      ? { type: shape, tool, color, w, a, b: a }
      : { type: 'stroke', tool, color, w, pts: [a[0], a[1]] };
    const minStep = 0.75 / view.z;
    this.track(e, (ev) => {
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
    }, () => {
      const live = this.live;
      this.live = null;
      if (!live) return;
      // 도형은 너무 작으면(그냥 클릭) 버린다
      const tiny = live.type !== 'stroke' && Math.hypot(live.b[0] - live.a[0], live.b[1] - live.a[1]) * view.z < 3;
      if (!tiny) commit(ink, { add: [makeItem(live)] });
      this.changed();
    });
    this.render();
  }

  /** 글자 도구로 누름: 쓴 글자면 고르기(끌면 옮기기, 두 번이면 고치기), 빈 곳이면 고르기 풀기 또는 새 글자 */
  textDown(e, ink, a) {
    if (this.textEl) { this.commitText(); return; } // 열려 있던 칸을 닫는 클릭
    const view = this.p.view;
    const hit = textAt(ink.items, a[0], a[1], 5 / view.z);
    const now = performance.now();
    if (!hit) {
      this.lastTap = null;
      if (this.selItem) { this.select(null); return; }
      this.openText(e.clientX, e.clientY);
      return;
    }
    const twice = this.lastTap && this.lastTap.id === hit.id && now - this.lastTap.t < DOUBLE_MS;
    this.lastTap = { id: hit.id, t: now };
    this.select(hit);
    if (twice) { this.lastTap = null; this.editText(hit); return; }
    const start = [e.clientX, e.clientY];
    this.track(e, (ev) => {
      const dx = ev.clientX - start[0];
      const dy = ev.clientY - start[1];
      if (!this.moving && Math.hypot(dx, dy) < 3) return;
      this.moving = { id: hit.id, dx: dx / view.z, dy: dy / view.z };
      this.render();
    }, () => {
      const mv = this.moving;
      this.moving = null;
      if (!mv) return;
      this.lastTap = null; // 옮긴 뒤의 누름은 두 번 누르기가 아님
      const cur = ink.items.find((it) => it.id === hit.id);
      if (cur) this.replaceText(cur, { x: cur.x + mv.dx, y: cur.y + mv.dy });
      else this.render();
    });
  }

  /** 마우스가 움직일 때 (지우개 동그라미, 글자 위 화살표) */
  hover(e) {
    const overText = this.on && this.tool === 'text' && !this.textEl && this.p.view && this.p.page && !e.target.closest('.ink-panel, .ink-badge, .ink-text')
      && !!textAt((this.pages.get(this.p.page.index) || { items: [] }).items, ...toWorld(this.p.view, e.clientX, e.clientY), 5 / this.p.view.z);
    this.el.classList.toggle('ink-over-text', overText);
    if (!this.on || this.tool !== 'eraser') { if (this.cursor) { this.cursor = null; this.render(); } return; }
    this.cursor = e.target.closest('.ink-panel, .ink-badge') ? null : [e.clientX, e.clientY];
    this.render();
  }

  // ---------- 글자 칸 ----------
  styleText() {
    const t = this.textEl;
    if (!t) return;
    Object.assign(t.style, { font: fontCss(this.textFontCur, this.textPx), lineHeight: String(this.textLhCur), color: this.textColor });
    this.fitText();
  }

  fitText() {
    const t = this.textEl;
    t.style.height = 'auto';
    t.style.width = 'auto';
    t.style.height = `${t.scrollHeight}px`;
    t.style.width = `${Math.max(40, t.scrollWidth + 4)}px`;
  }

  /** 글자 칸 열기. item 이 있으면 그 글자를 고친다 */
  openText(x, y, item = null) {
    const t = document.createElement('textarea');
    t.className = 'ink-text';
    t.rows = 1;
    t.spellcheck = false;
    t.style.left = `${x}px`;
    t.style.top = `${y}px`;
    this.textEl = t;
    this.textAt = [x, y];
    this.textEdit = item;
    this.textPx = item ? item.size * this.p.view.z : this.textSizes[this.textSlot] * (this.p.view.z / this.baseZ);
    this.textColor = item ? item.color : this.textHex;
    this.textFontCur = item ? (item.font || 0) : this.textFont;
    this.textLhCur = item ? (item.lh || LINE_HEIGHT) : this.textLh;
    t.value = item ? item.text : '';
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
    setTimeout(() => { t.focus(); if (item) t.select(); }, 0);
    this.render();
  }

  /** 쓴 글자 고치기: 그 자리에 칸을 열고 내용을 넣어 둔다 */
  editText(item) {
    const [sx, sy] = toScreen(this.p.view, item.x, item.y);
    this.openText(sx - 2, sy - 2, item); // 칸 안쪽 여백만큼
  }

  /** 열린 글자 칸을 판서로 넣는다 (cancel 이면 버림, 고치던 글자를 다 지우면 그 글자를 지움) */
  commitText({ cancel = false } = {}) {
    const t = this.textEl;
    if (!t) return;
    const item = this.textEdit;
    this.textEl = null;
    this.textEdit = null;
    const text = t.value.replace(/\s+$/, '');
    t.remove();
    if (cancel || !this.p.view || !this.p.page) { this.render(); return; }
    const ink = this.pageInk();
    const cur = item && ink.items.find((it) => it.id === item.id);
    const size = this.textPx / this.p.view.z;
    if (cur) {
      if (!text) { commit(ink, { remove: [cur] }); this.sel = null; this.changed(); return; }
      const look = { font: this.textFontCur, lh: this.textLhCur };
      if (text !== cur.text || size !== cur.size || this.textColor !== cur.color || look.font !== (cur.font || 0) || look.lh !== (cur.lh || LINE_HEIGHT)) {
        this.replaceText(cur, { text, size, color: this.textColor, ...look });
      } else this.render();
      return;
    }
    if (!text) { this.render(); return; }
    const [x, y] = toWorld(this.p.view, this.textAt[0] + 2, this.textAt[1] + 2); // 칸 안쪽 여백만큼
    const font = this.textFontCur;
    const lh = this.textLhCur;
    commit(ink, { add: [makeItem({ type: 'text', color: this.textColor, size, font, lh, x, y, text, ...textBox(text, size, this.measure, font, lh) })] });
    this.changed();
  }

  get editingText() { return !!this.textEl; }

  // ---------- 키 ----------
  /** 판서 중 키. 처리했으면 true */
  key(e) {
    if (this.pop && e.key === 'Escape') { e.preventDefault(); this.closePalette(); return true; }
    // 고른 글자: Delete 지우기, Enter 고치기, Esc 고르기 풀기
    const sel = !this.textEl && this.tool === 'text' ? this.selItem : null;
    if (sel && !e.ctrlKey && !e.altKey) {
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); commit(this.pageInk(), { remove: [sel] }); this.sel = null; this.changed(); return true; }
      if (e.key === 'Enter') { e.preventDefault(); this.editText(sel); return true; }
      if (e.key === 'Escape') { e.preventDefault(); this.select(null); return true; }
    }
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
    this.closePalette();
    clearTimeout(this.pressTimer);
    document.removeEventListener('pointerdown', this.onDocDown, true);
    cancelAnimationFrame(this.raf);
  }
}

/** 자체 점검용: 그 문서·쪽의 판서 */
export function inkOf(pdf, page) {
  const d = STORE.get(pdf);
  return d && d.pages.get(page);
}
