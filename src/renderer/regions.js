// 발표 편집: PDF 에서 읽기, 축소판 배지(영역 개수·정답 효과·판서 있는 쪽), 본문에서 지정(끌어서 추가·고르기·옮기기·크기·지우기)
// 도구: 영역(발표할 때 크게 보여 줄 부분) / 정답 효과 — 가리기·형광펜·동그라미·글자 (발표 중 클릭하면 하나씩 보임)
// 모두 PDF 기본 좌표 [x0, y0, x1, y1] 로 다룬다 (쪽 회전·자르기와 상관없이 그 자리). 화면에는 보이는 쪽 비율로 바꿔 그린다.
import * as ops from './pdfops.mjs';
import { PRESENT_DEFAULTS, normRect, toViewportRect } from './present.mjs';
import { ctx, clamp } from './context.js';
import { openPresentDialog } from './present-dialog.js';

const MIN_FRAC = 0.01; // 이보다 작게 끌면 영역으로 보지 않음 (클릭)
const MIN_FRAC_ANS = 0.004; // 정답 효과는 작아도 됨 (선택지 번호 하나 등)
const clone = (regions) => regions.map((list) => list.map((r) => [...r]));
const cloneAns = (answers) => answers.map((list) => list.map((a) => ({ ...a, r: [...a.r] })));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 도구: 이름, 도움말 */
export const TOOLS = {
  region: { label: '영역', help: '끌어서 발표 영역 추가 · 클릭해 고르기(옮기기·크기) · Del 지우기 · 번호 순서대로 발표' },
  cover: { label: '가리기', help: '정답 위를 끌어서 가리기 → 발표 중 클릭하면 걷힘' },
  mark: { label: '형광펜', help: '정답(객관식 번호·선택형 낱말) 위를 끌기 → 발표 중 클릭하면 형광펜이 그어짐' },
  circle: { label: '동그라미', help: '정답 위를 끌기 → 발표 중 클릭하면 동그라미가 그려짐' },
  text: { label: '글자', help: '빈칸을 끌어서 고른 뒤 정답 글자 입력 → 발표 중 클릭하면 써짐 (두 번 눌러 고치기)' },
};
const ANSWER_HELP = ' · 쪽마다 번호 순서대로 하나씩 보임';

/** 글자 효과의 대강 글자 폭 (한글 1, 영문·숫자 0.6) → 편집 화면 글자 크기 맞춤용 */
export function textWidthEm(s) {
  return Math.max(1, ...String(s).split('\n').map((line) => [...line].reduce((k, ch) => k + (/[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(ch) ? 1 : 0.6), 0)));
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Regions {
  constructor(pane) {
    this.pane = pane;
    this.data = null; // 문서의 영역·정답 효과·설정 { regions, answers, options } (읽기 전 null)
    this.inkPages = []; // 쪽마다 PDF 에 저장된 판서가 있는가 (축소판 배지)
    this.ready = Promise.resolve();
    this.token = 0;
    this.editing = false;
    this.tool = 'region';
    this.lastAnswerTool = 'cover';
    this.draft = null; // 지정 중인 영역 (쪽마다 목록)
    this.draftAnswers = null; // 지정 중인 정답 효과 (쪽마다 목록)
    this.draftOptions = null;
    this.sel = null; // { kind: 'rg'|'ans', page, index } 고른 것
    this.editor = null; // 글자 입력 칸
    this.bar = pane.root.querySelector('.region-bar');
  }

  get answerTool() { return this.tool !== 'region'; }

  // ---------- 읽기 / 배지 ----------
  /** 문서가 바뀌면 다시 읽는다. 파일 전체를 읽는 건 영역·정답 효과가 있다고 표시된 문서뿐 */
  reload() {
    const p = this.pane;
    const token = ++this.token;
    this.data = null;
    this.inkPages = [];
    this.paintBadges();
    this.ready = (async () => {
      const empty = { regions: p.sizes.map(() => []), answers: p.sizes.map(() => []), options: { ...PRESENT_DEFAULTS } };
      let data = empty;
      let inkPages = [];
      try {
        const pdf = p.pdf;
        if (pdf) {
          const meta = await pdf.getMetadata().catch(() => null);
          const custom = meta && meta.info && meta.info.Custom;
          const has = (key) => custom && (custom instanceof Map ? custom.get(key) : custom[key]);
          const marked = has(ops.REGION_COUNT_INFO) || has(ops.ANSWER_COUNT_INFO);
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
      if (!data.answers || data.answers.length !== p.count) data = { ...data, answers: p.sizes.map(() => []) };
      this.data = data;
      this.inkPages = inkPages.length === p.count ? inkPages : [];
      this.paintBadges();
    })();
    return this.ready;
  }

  /** 지금 보여 줄 것: 지정 중이면 그것, 아니면 문서의 것 */
  get current() {
    if (this.editing) return { regions: this.draft, answers: this.draftAnswers, options: this.draftOptions };
    return this.data;
  }

  /** 축소판: 영역이 있는 쪽에 개수 배지, 정답 효과가 있는 쪽에 정답 배지 */
  paintBadges() {
    const cur = this.current;
    this.pane.thumbs.items.forEach((el, i) => {
      const badge = el.querySelector('.rg-badge');
      if (!badge) return;
      const n = cur && cur.regions[i] ? cur.regions[i].length : 0;
      badge.hidden = !n;
      badge.textContent = n ? String(n) : '';
      const a = cur && cur.answers && cur.answers[i] ? cur.answers[i].length : 0;
      const ab = el.querySelector('.ans-thumb-badge');
      if (ab) { ab.hidden = !a; ab.textContent = a ? `✓${a}` : ''; }
      const inked = !!this.inkPages[i];
      const ib = el.querySelector('.ink-thumb-badge');
      if (ib) ib.hidden = !inked;
      const parts = [n ? `발표 영역 ${n}개` : '', a ? `정답 효과 ${a}개` : '', inked ? '판서 있음' : ''].filter(Boolean);
      el.title = parts.length ? `${i + 1}쪽 · ${parts.join(' · ')}` : '';
    });
  }

  // ---------- 지정 모드 ----------
  /** 켜기 (tool: 처음 고를 도구). 켜져 있을 때: 같은 무리 도구면 끄기(완료), 다른 무리면 도구만 바꾸기 */
  async start(tool = 'region') {
    const p = this.pane;
    if (!p.count || ctx.busy) return;
    if (tool === 'answer') tool = this.lastAnswerTool;
    if (this.editing) {
      if ((tool === 'region') === !this.answerTool) { this.finish(); return; }
      this.setTool(tool);
      return;
    }
    p.endCrop();
    ctx.status('발표 편집을 읽는 중…', 'busy');
    await this.ready;
    if (!this.data) await this.reload();
    this.draft = clone(this.data.regions);
    this.draftAnswers = cloneAns(this.data.answers);
    this.draftOptions = { ...this.data.options };
    this.sel = null;
    this.editing = true;
    p.root.classList.add('region-mode');
    this.setTool(tool);
    ctx.refresh();
  }

  setTool(tool) {
    if (!TOOLS[tool]) return;
    this.closeEditor();
    this.tool = tool;
    if (tool !== 'region') this.lastAnswerTool = tool;
    // 고른 것이 다른 도구의 것이면 풀기
    if (this.sel && (this.sel.kind === 'ans' ? this.draftAnswers[this.sel.page][this.sel.index].t : 'region') !== tool) this.sel = null;
    const root = this.pane.root;
    root.classList.toggle('ans-tool', this.answerTool);
    root.dataset.rgTool = tool;
    this.bar.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
    const help = TOOLS[tool].help + (this.answerTool ? ANSWER_HELP : '');
    const h = this.bar.querySelector('.rg-help');
    h.textContent = help;
    h.title = help;
    this.bar.querySelector('[data-act="rgClear"] .lbl').textContent = this.answerTool ? '정답 모두 지우기' : '영역 모두 지우기';
    this.paint();
    ctx.status(`발표 편집 · ${TOOLS[tool].label}: ${TOOLS[tool].help}. 완료는 Enter, 취소는 Esc`);
    ctx.refresh();
  }

  /** 끝내기. apply: 바뀐 것을 문서에 넣는다 (되돌리기 가능, 저장하면 PDF 에 들어감) */
  async finish({ apply = true } = {}) {
    if (!this.editing) return;
    this.closeEditor();
    const p = this.pane;
    const draft = { regions: this.draft, answers: this.draftAnswers.map((list) => list.filter((a) => a.t !== 'text' || a.s.trim())), options: this.draftOptions };
    const changed = !same(draft.regions, this.data.regions) || !same(draft.answers, this.data.answers) || !same(draft.options, this.data.options);
    this.stop();
    if (!apply) { ctx.status('발표 편집을 취소했습니다.'); return; }
    if (!changed) { ctx.status('발표 편집: 바뀐 것이 없습니다.'); return; }
    await ctx.task('발표 편집', async () => {
      await p.edit(await ops.setPresentation(await p.getBytes(), draft), { select: p.selection });
      const n = draft.regions.reduce((k, r) => k + r.length, 0);
      const a = draft.answers.reduce((k, r) => k + r.length, 0);
      ctx.status(`발표 영역 ${n}개, 정답 효과 ${a}개를 넣었습니다. 저장하면 PDF 에 함께 저장됩니다. (Ctrl+Z 로 되돌리기)`);
    });
  }

  /** 화면에서 지정 모드만 끈다 (문서가 바뀔 때 등) */
  stop() {
    if (!this.editing) return;
    this.closeEditor();
    this.editing = false;
    this.draft = null;
    this.draftAnswers = null;
    this.draftOptions = null;
    this.sel = null;
    this.pane.root.classList.remove('region-mode', 'ans-tool');
    this.paint();
    this.paintBadges();
    ctx.refresh();
  }

  async settings() {
    if (!this.editing) return;
    const o = await openPresentDialog(this.draftOptions);
    if (o) { this.draftOptions = o; ctx.status('발표 설정을 바꿨습니다. 완료하면 문서에 들어갑니다.'); }
  }

  /** 지금 도구 무리(영역 / 정답 효과)를 모두 지우기 */
  clearAll() {
    if (!this.editing) return;
    this.closeEditor();
    if (this.answerTool) this.draftAnswers = this.draftAnswers.map(() => []);
    else this.draft = this.draft.map(() => []);
    this.sel = null;
    this.paint();
  }

  removeSelected() {
    if (!this.editing || !this.sel) return false;
    this.listOf(this.sel.kind, this.sel.page).splice(this.sel.index, 1);
    this.sel = null;
    this.paint();
    return true;
  }

  // ---------- 목록 ----------
  listOf(kind, page) { return kind === 'ans' ? this.draftAnswers[page] : this.draft[page]; }
  rectOf(kind, page, index) {
    const it = this.listOf(kind, page)[index];
    return kind === 'ans' ? it.r : it;
  }
  setRect(kind, page, index, rect) {
    const list = this.listOf(kind, page);
    if (kind === 'ans') list[index].r = rect;
    else list[index] = rect;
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
    const totalAns = this.draftAnswers.reduce((k, r) => k + r.length, 0);
    count.textContent = `${total ? `영역 ${total}개` : '영역 없음 (쪽 전체로 발표)'} · 정답 ${totalAns}개`;
    const handles = () => ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<i data-h="${h}"></i>`).join('');
    const place = (box, f) => Object.assign(box.style, {
      left: `${f.x0 * 100}%`, top: `${f.y0 * 100}%`, width: `${(f.x1 - f.x0) * 100}%`, height: `${(f.y1 - f.y0) * 100}%`,
    });
    this.draft.forEach((list, page) => {
      const answers = this.draftAnswers[page] || [];
      const item = p.main.items[page];
      if (!item || (!list.length && !answers.length) || !p.vps[page]) { no += list.length; return; }
      const layer = document.createElement('div');
      layer.className = 'rg-layer';
      list.forEach((rect, index) => {
        no++;
        const box = document.createElement('div');
        const selected = this.sel && this.sel.kind === 'rg' && this.sel.page === page && this.sel.index === index;
        box.className = `rg-box kind-rg${selected ? ' selected' : ''}`;
        Object.assign(box.dataset, { kind: 'rg', page, index });
        place(box, this.toFrac(page, rect));
        box.innerHTML = `<span class="rg-no">${no}</span><button class="rg-del" title="이 영역 지우기 (Del)">✕</button>${selected ? handles() : ''}`;
        layer.append(box);
      });
      answers.forEach((a, index) => {
        const box = document.createElement('div');
        const selected = this.sel && this.sel.kind === 'ans' && this.sel.page === page && this.sel.index === index;
        box.className = `rg-box ans-box ans-${a.t}${selected ? ' selected' : ''}`;
        Object.assign(box.dataset, { kind: 'ans', page, index });
        place(box, this.toFrac(page, a.r));
        let inner = '';
        if (a.t === 'cover') inner = '<svg class="ans-q" viewBox="0 0 10 10" preserveAspectRatio="xMidYMid meet"><text x="5" y="8.6" text-anchor="middle" font-size="9.5" font-weight="bold">?</text></svg>';
        else if (a.t === 'circle') inner = '<svg class="ans-ring" viewBox="0 0 100 100" preserveAspectRatio="none"><ellipse cx="50" cy="50" rx="47" ry="45"/></svg>';
        else if (a.t === 'text') {
          const s = a.s || '';
          box.style.setProperty('--n', textWidthEm(s || '정답'));
          box.style.setProperty('--lines', Math.max(1, s.split('\n').length));
          inner = `<span class="ans-t${s ? '' : ' empty'}">${esc(s || '정답 입력')}</span>`;
        }
        box.innerHTML = `${inner}<span class="ans-no">${index + 1}</span><button class="rg-del" title="지우기 (Del)">✕</button>${selected ? handles() : ''}`;
        box.title = `${TOOLS[a.t].label} ${index + 1}${a.t === 'text' ? ' · 두 번 눌러 글자 고치기' : ''}`;
        layer.append(box);
      });
      item.querySelector('.sheet').append(layer);
    });
  }

  // ---------- 글자 입력 ----------
  /** 글자 효과의 정답 입력 칸 열기. isNew: 막 만든 것(비워 두면 지움) */
  editText(page, index, { isNew = false } = {}) {
    this.closeEditor();
    const a = this.draftAnswers[page] && this.draftAnswers[page][index];
    const item = this.pane.main.items[page];
    if (!a || a.t !== 'text' || !item) return;
    const f = this.toFrac(page, a.r);
    const ta = document.createElement('textarea');
    ta.className = 'ans-editor';
    ta.value = a.s || '';
    ta.placeholder = '정답 (Enter 넣기 · Shift+Enter 줄 바꿈 · Esc 취소)';
    ta.rows = Math.max(1, ta.value.split('\n').length);
    Object.assign(ta.style, { left: `${f.x0 * 100}%`, top: `${f.y1 * 100}%` });
    item.querySelector('.sheet').append(ta);
    const done = (keep) => {
      if (this.editor !== ed) return;
      this.editor = null;
      ta.remove();
      const list = this.draftAnswers && this.draftAnswers[page];
      if (!list || list[index] !== a) return;
      if (keep) a.s = ta.value.replace(/\s+$/, '');
      if (!a.s.trim() && (keep || isNew)) { list.splice(index, 1); this.sel = null; }
      this.paint();
    };
    const ed = { ta, done };
    this.editor = ed;
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); done(true); }
      else if (e.key === 'Escape') { e.preventDefault(); done(false); }
    });
    ta.addEventListener('input', () => { ta.rows = Math.max(1, ta.value.split('\n').length); });
    ta.addEventListener('blur', () => done(true));
    ta.addEventListener('pointerdown', (e) => e.stopPropagation());
    requestAnimationFrame(() => { ta.focus(); ta.select(); });
  }

  closeEditor() {
    if (this.editor) this.editor.done(true);
  }

  // ---------- 본문에서 끌기 ----------
  bind() {
    const m = this.pane.main.el;
    this.bar.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tool]');
      if (b && this.editing) this.setTool(b.dataset.tool);
    });
    m.addEventListener('dblclick', (e) => {
      if (!this.editing) return;
      const boxEl = e.target.closest('.ans-box.ans-text');
      if (!boxEl) return;
      e.preventDefault();
      this.editText(Number(boxEl.dataset.page), Number(boxEl.dataset.index));
    });
    m.addEventListener('pointerdown', (e) => {
      if (!this.editing || e.button !== 0) return;
      if (e.target.closest('.ans-editor')) return;
      const item = e.target.closest('.pg-main');
      if (!item) return;
      const page = Number(item.dataset.index);
      if (!this.pane.vps[page]) return;
      e.preventDefault();
      e.stopPropagation();
      if (this.editor) { this.closeEditor(); return; } // 글자 입력 중 바깥 클릭: 넣기만
      const del = e.target.closest('.rg-del');
      // 지금 도구 무리의 것만 고르고 옮긴다 (다른 무리는 화면에 보이기만)
      const wantKind = this.answerTool ? 'ans' : 'rg';
      let boxEl = e.target.closest('.rg-box');
      if (boxEl && boxEl.dataset.kind !== wantKind) boxEl = null;
      if (del && boxEl) {
        this.listOf(boxEl.dataset.kind, Number(boxEl.dataset.page)).splice(Number(boxEl.dataset.index), 1);
        this.sel = null;
        this.paint();
        return;
      }
      const sheet = item.querySelector('.sheet');
      const r = sheet.getBoundingClientRect();
      const pos = (ev) => [clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)];
      const [px, py] = pos(e);
      const handle = boxEl && e.target.dataset && e.target.dataset.h;
      let mode = 'new';
      let index = -1;
      const kind = boxEl ? boxEl.dataset.kind : wantKind;
      if (boxEl && Number(boxEl.dataset.page) === page) {
        index = Number(boxEl.dataset.index);
        mode = handle ? 'resize' : 'move';
        this.sel = { kind, page, index };
        // 다른 종류의 정답 효과를 고르면 도구도 그 종류로
        if (kind === 'ans') {
          const t = this.draftAnswers[page][index].t;
          if (t !== this.tool) this.setTool(t);
        }
        this.paint();
      }
      const old = index >= 0 ? this.toFrac(page, this.rectOf(kind, page, index)) : null;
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
            const rect = this.toPdf(page, f);
            if (kind === 'ans') this.draftAnswers[page].push(this.tool === 'text' ? { t: 'text', r: rect, s: '' } : { t: this.tool, r: rect });
            else this.draft[page].push(rect);
            index = this.listOf(kind, page).length - 1;
            this.sel = { kind, page, index };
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
        this.setRect(kind, page, index, this.toPdf(page, f));
        this.paint();
      };
      const up = (ev) => {
        m.removeEventListener('pointermove', move);
        m.removeEventListener('pointerup', up);
        move(ev);
        if (mode === 'new') {
          if (index < 0) { this.sel = null; this.paint(); return; } // 빈 곳 클릭: 고른 것 풀기
          const f = this.toFrac(page, this.rectOf(kind, page, index));
          const min = kind === 'ans' ? MIN_FRAC_ANS : MIN_FRAC;
          if (f.x1 - f.x0 < min || f.y1 - f.y0 < min) { // 너무 작으면 버림
            this.listOf(kind, page).splice(index, 1);
            this.sel = null;
            this.paint();
            return;
          }
          if (kind === 'ans' && this.tool === 'text') this.editText(page, index, { isNew: true });
        }
      };
      m.addEventListener('pointermove', move);
      m.addEventListener('pointerup', up);
    });
  }
}
