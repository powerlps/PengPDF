// 발표 영역: PDF 에서 읽기, 축소판 배지(영역 개수·판서 있는 쪽), 본문에서 영역 지정(끌어서 추가·고르기·옮기기·크기·지우기)
// 영역은 PDF 기본 좌표 [x0, y0, x1, y1] 로 다룬다 (쪽 회전·자르기와 상관없이 그 자리). 화면에는 보이는 쪽 비율로 바꿔 그린다.
import * as ops from './pdfops.mjs';
import { PRESENT_DEFAULTS, normRect, toViewportRect } from './present.mjs';
import { ctx, clamp } from './context.js';
import { openPresentDialog } from './present-dialog.js';

const MIN_FRAC = 0.01; // 이보다 작게 끌면 영역으로 보지 않음 (클릭)
const clone = (regions) => regions.map((list) => list.map((r) => [...r]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class Regions {
  constructor(pane) {
    this.pane = pane;
    this.data = null; // 문서의 영역·설정 { regions, options } (읽기 전 null)
    this.inkPages = []; // 쪽마다 PDF 에 저장된 판서가 있는가 (축소판 배지)
    this.ready = Promise.resolve();
    this.token = 0;
    this.editing = false;
    this.draft = null; // 지정 중인 영역 (쪽마다 목록)
    this.draftOptions = null;
    this.sel = null; // { page, index } 고른 영역
    this.bar = pane.root.querySelector('.region-bar');
  }

  // ---------- 읽기 / 배지 ----------
  /** 문서가 바뀌면 다시 읽는다. 파일 전체를 읽는 건 영역이 있다고 표시된 문서뿐 */
  reload() {
    const p = this.pane;
    const token = ++this.token;
    this.data = null;
    this.inkPages = [];
    this.paintBadges();
    this.ready = (async () => {
      const empty = { regions: p.sizes.map(() => []), options: { ...PRESENT_DEFAULTS } };
      let data = empty;
      let inkPages = [];
      try {
        const pdf = p.pdf;
        if (pdf) {
          const meta = await pdf.getMetadata().catch(() => null);
          const custom = meta && meta.info && meta.info.Custom;
          const has = (key) => custom && (custom instanceof Map ? custom.get(key) : custom[key]);
          const marked = has(ops.REGION_COUNT_INFO);
          const inked = has(ops.INK_COUNT_INFO);
          const bytes = marked || inked ? await p.getBytes() : null;
          if (marked) data = await ops.getPresentation(bytes);
          if (inked) inkPages = (await ops.getInk(bytes)).map(Boolean);
        }
      } catch (err) {
        console.error(err);
      }
      if (token !== this.token) return;
      if (data.regions.length !== p.count) data = empty;
      this.data = data;
      this.inkPages = inkPages.length === p.count ? inkPages : [];
      this.paintBadges();
    })();
    return this.ready;
  }

  /** 지금 보여 줄 영역: 지정 중이면 그것, 아니면 문서의 것 */
  get current() {
    if (this.editing) return { regions: this.draft, options: this.draftOptions };
    return this.data;
  }

  /** 축소판: 영역이 있는 쪽에 개수 배지 */
  paintBadges() {
    const cur = this.current;
    this.pane.thumbs.items.forEach((el, i) => {
      const badge = el.querySelector('.rg-badge');
      if (!badge) return;
      const n = cur && cur.regions[i] ? cur.regions[i].length : 0;
      badge.hidden = !n;
      badge.textContent = n ? String(n) : '';
      const inked = !!this.inkPages[i];
      const ib = el.querySelector('.ink-thumb-badge');
      if (ib) ib.hidden = !inked;
      const parts = [n ? `발표 영역 ${n}개` : '', inked ? '판서 있음' : ''].filter(Boolean);
      el.title = parts.length ? `${i + 1}쪽 · ${parts.join(' · ')}` : '';
    });
  }

  // ---------- 지정 모드 ----------
  async start() {
    const p = this.pane;
    if (!p.count || ctx.busy) return;
    if (this.editing) { this.finish(); return; }
    p.endCrop();
    ctx.status('발표 영역을 읽는 중…', 'busy');
    await this.ready;
    if (!this.data) await this.reload();
    this.draft = clone(this.data.regions);
    this.draftOptions = { ...this.data.options };
    this.sel = null;
    this.editing = true;
    p.root.classList.add('region-mode');
    this.paint();
    ctx.status('발표 영역: 쪽 위를 끌어서 영역을 추가하세요. 번호 순서대로 발표합니다. 완료는 Enter, 취소는 Esc');
    ctx.refresh();
  }

  /** 끝내기. apply: 바뀐 영역을 문서에 넣는다 (되돌리기 가능, 저장하면 PDF 에 들어감) */
  async finish({ apply = true } = {}) {
    if (!this.editing) return;
    const p = this.pane;
    const draft = { regions: this.draft, options: this.draftOptions };
    const changed = !same(draft.regions, this.data.regions) || !same(draft.options, this.data.options);
    this.stop();
    if (!apply) { ctx.status('발표 영역 지정을 취소했습니다.'); return; }
    if (!changed) { ctx.status('발표 영역: 바뀐 것이 없습니다.'); return; }
    await ctx.task('발표 영역', async () => {
      await p.edit(await ops.setPresentation(await p.getBytes(), draft), { select: p.selection });
      const n = draft.regions.reduce((k, r) => k + r.length, 0);
      ctx.status(`발표 영역 ${n}개를 넣었습니다. 저장하면 PDF 에 함께 저장됩니다. (Ctrl+Z 로 되돌리기)`);
    });
  }

  /** 화면에서 지정 모드만 끈다 (문서가 바뀔 때 등) */
  stop() {
    if (!this.editing) return;
    this.editing = false;
    this.draft = null;
    this.draftOptions = null;
    this.sel = null;
    this.pane.root.classList.remove('region-mode');
    this.paint();
    this.paintBadges();
    ctx.refresh();
  }

  async settings() {
    if (!this.editing) return;
    const o = await openPresentDialog(this.draftOptions);
    if (o) { this.draftOptions = o; ctx.status('발표 설정을 바꿨습니다. 완료하면 문서에 들어갑니다.'); }
  }

  clearAll() {
    if (!this.editing) return;
    this.draft = this.draft.map(() => []);
    this.sel = null;
    this.paint();
  }

  removeSelected() {
    if (!this.editing || !this.sel) return false;
    this.draft[this.sel.page].splice(this.sel.index, 1);
    this.sel = null;
    this.paint();
    return true;
  }

  // ---------- 좌표: 보이는 쪽 비율 ↔ PDF 좌표 ----------
  toFrac(page, rect) {
    const vp = this.pane.vps[page];
    const [x0, y0, x1, y1] = toViewportRect(vp, rect);
    return { x0: x0 / vp.width, y0: y0 / vp.height, x1: x1 / vp.width, y1: y1 / vp.height };
  }

  toPdf(page, f) {
    const vp = this.pane.vps[page];
    const [ax, ay] = vp.convertToPdfPoint(f.x0 * vp.width, f.y0 * vp.height);
    const [bx, by] = vp.convertToPdfPoint(f.x1 * vp.width, f.y1 * vp.height);
    return normRect([ax, ay, bx, by]);
  }

  // ---------- 그리기 ----------
  paint() {
    const p = this.pane;
    p.root.querySelectorAll('.rg-layer').forEach((el) => el.remove());
    this.paintBadges();
    const count = this.bar.querySelector('.rg-count');
    if (!this.editing) { count.textContent = ''; return; }
    let no = 0;
    const total = this.draft.reduce((k, r) => k + r.length, 0);
    count.textContent = total ? `${total}개` : '영역 없음 (쪽 전체로 발표)';
    this.draft.forEach((list, page) => {
      const item = p.main.items[page];
      if (!item || !list.length || !p.vps[page]) { no += list.length; return; }
      const layer = document.createElement('div');
      layer.className = 'rg-layer';
      list.forEach((rect, index) => {
        no++;
        const f = this.toFrac(page, rect);
        const box = document.createElement('div');
        const selected = this.sel && this.sel.page === page && this.sel.index === index;
        box.className = `rg-box${selected ? ' selected' : ''}`;
        box.dataset.page = page;
        box.dataset.index = index;
        Object.assign(box.style, {
          left: `${f.x0 * 100}%`, top: `${f.y0 * 100}%`, width: `${(f.x1 - f.x0) * 100}%`, height: `${(f.y1 - f.y0) * 100}%`,
        });
        box.innerHTML = `<span class="rg-no">${no}</span><button class="rg-del" title="이 영역 지우기 (Del)">✕</button>`
          + (selected ? ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<i data-h="${h}"></i>`).join('') : '');
        layer.append(box);
      });
      item.querySelector('.sheet').append(layer);
    });
  }

  // ---------- 본문에서 끌기 ----------
  bind() {
    const m = this.pane.main.el;
    m.addEventListener('pointerdown', (e) => {
      if (!this.editing || e.button !== 0) return;
      const item = e.target.closest('.pg-main');
      if (!item) return;
      const page = Number(item.dataset.index);
      if (!this.pane.vps[page]) return;
      e.preventDefault();
      e.stopPropagation();
      const del = e.target.closest('.rg-del');
      const boxEl = e.target.closest('.rg-box');
      if (del && boxEl) {
        this.draft[Number(boxEl.dataset.page)].splice(Number(boxEl.dataset.index), 1);
        this.sel = null;
        this.paint();
        return;
      }
      const sheet = item.querySelector('.sheet');
      const r = sheet.getBoundingClientRect();
      const pos = (ev) => [clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)];
      const [px, py] = pos(e);
      const handle = e.target.dataset && e.target.dataset.h;
      let mode = 'new';
      let index = -1;
      if (boxEl && Number(boxEl.dataset.page) === page) {
        index = Number(boxEl.dataset.index);
        mode = handle ? 'resize' : 'move';
        this.sel = { page, index };
        this.paint();
      }
      const old = index >= 0 ? this.toFrac(page, this.draft[page][index]) : null;
      try { m.setPointerCapture(e.pointerId); } catch { /* 합성 이벤트(점검)에는 포인터가 없다 */ }
      let moved = false;
      const move = (ev) => {
        const [x, y] = pos(ev);
        if (Math.abs(x - px) > 0.002 || Math.abs(y - py) > 0.002) moved = true;
        if (!moved) return;
        let f;
        if (mode === 'new') {
          f = { x0: Math.min(px, x), y0: Math.min(py, y), x1: Math.max(px, x), y1: Math.max(py, y) };
          if (index < 0) {
            this.draft[page].push(this.toPdf(page, f));
            index = this.draft[page].length - 1;
            this.sel = { page, index };
          }
        } else if (mode === 'move') {
          const w = old.x1 - old.x0;
          const h = old.y1 - old.y0;
          const nx = clamp(old.x0 + x - px, 0, 1 - w);
          const ny = clamp(old.y0 + y - py, 0, 1 - h);
          f = { x0: nx, y0: ny, x1: nx + w, y1: ny + h };
        } else {
          const s = { ...old };
          if (handle.includes('w')) s.x0 = x;
          if (handle.includes('e')) s.x1 = x;
          if (handle.includes('n')) s.y0 = y;
          if (handle.includes('s')) s.y1 = y;
          f = { x0: Math.min(s.x0, s.x1), y0: Math.min(s.y0, s.y1), x1: Math.max(s.x0, s.x1), y1: Math.max(s.y0, s.y1) };
        }
        this.draft[page][index] = this.toPdf(page, f);
        this.paint();
      };
      const up = (ev) => {
        m.removeEventListener('pointermove', move);
        m.removeEventListener('pointerup', up);
        move(ev);
        if (mode === 'new') {
          if (index < 0) { this.sel = null; this.paint(); return; } // 빈 곳 클릭: 고른 것 풀기
          const f = this.toFrac(page, this.draft[page][index]);
          if (f.x1 - f.x0 < MIN_FRAC || f.y1 - f.y0 < MIN_FRAC) { // 너무 작으면 버림
            this.draft[page].splice(index, 1);
            this.sel = null;
            this.paint();
          }
        }
      };
      m.addEventListener('pointermove', move);
      m.addEventListener('pointerup', up);
    });
  }
}
