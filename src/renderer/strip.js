// 쪽 목록 하나(축소판 또는 본문): 쪽 상자 배치, 보이는 쪽만 그리기, 끌어다 놓을 자리 계산
import { pdfjs } from './pdfjs.js';

export class Strip {
  /** kind: 'thumb' | 'main' */
  constructor(pane, el, kind) {
    this.pane = pane;
    this.el = el;
    this.kind = kind;
    this.items = [];
    this.gen = 0; // 문서/배율이 바뀔 때마다 증가 → 늦게 끝난 렌더는 버림
    this.near = new Set(); // 화면 근처(미리 그릴 쪽 포함)
    this.seen = new Set(); // 실제로 화면에 보이는 쪽
    this.dropMark = document.createElement('div');
    this.dropMark.className = 'drop-mark';
    el.append(this.dropMark);
    // 근처: 그리기 요청/취소
    this.nearObserver = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const i = Number(e.target.dataset.index);
        if (e.isIntersecting) { this.near.add(i); this.request(i); } else { this.near.delete(i); this.pane.queue.drop(this, i); }
      }
    }, { root: el, rootMargin: kind === 'main' ? '600px 0px' : '300px 0px' });
    // 화면 안: 우선순위만 바뀐다
    this.seenObserver = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const i = Number(e.target.dataset.index);
        if (e.isIntersecting) this.seen.add(i); else this.seen.delete(i);
      }
    }, { root: el });
  }

  build() {
    this.gen++;
    this.pane.queue.clear(this);
    this.nearObserver.disconnect();
    this.seenObserver.disconnect();
    this.near.clear();
    this.seen.clear();
    this.items.forEach((el) => el.remove());
    this.items = this.pane.sizes.map((_, i) => {
      const el = document.createElement('div');
      el.className = `pg pg-${this.kind}`;
      el.dataset.index = i;
      if (this.kind === 'thumb') {
        el.draggable = true;
        el.innerHTML = '<div class="frame"><div class="sheet"></div><span class="rg-badge" hidden></span><span class="ans-thumb-badge" hidden></span><span class="ink-thumb-badge" hidden><svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z" fill="currentColor"/></svg></span></div><div class="num"></div>';
        el.querySelector('.num').textContent = `${i + 1}`;
      } else {
        el.innerHTML = '<div class="sheet"></div>';
      }
      this.el.append(el);
      return el;
    });
    this.layout();
    this.items.forEach((el) => { this.nearObserver.observe(el); this.seenObserver.observe(el); });
  }

  layout() {
    this.items.forEach((el, i) => {
      const k = this.pane.scaleFor(this.kind, i);
      const [w, h] = this.pane.sizes[i];
      const sheet = el.querySelector('.sheet');
      sheet.style.width = `${Math.round(w * k)}px`;
      sheet.style.height = `${Math.round(h * k)}px`;
      // 글자 층은 비율로 놓여 있으므로 배율만 바꾸면 그대로 맞는다 (고르던 글자도 유지)
      const tl = sheet.querySelector(':scope > .textLayer');
      if (tl) tl.style.setProperty('--total-scale-factor', k);
    });
    this.gen++;
    this.near.forEach((i) => this.request(i));
  }

  /** 아직 지금 배율로 그리지 않았으면 그리기 순서에 넣는다 */
  request(i) {
    const el = this.items[i];
    if (!el || !this.pane.pdf || el._gen === this.gen) return;
    this.pane.queue.want(this, i);
  }

  cancel(i) {
    const el = this.items[i];
    if (el && el._task) el._task.cancel();
  }

  /** 그리기 (RenderQueue 가 부른다) */
  async draw(i) {
    const el = this.items[i];
    const pdf = this.pane.pdf;
    if (!el || !pdf || el._gen === this.gen) return;
    const gen = this.gen;
    const page = await pdf.getPage(i + 1);
    if (gen !== this.gen || !this.near.has(i)) return;
    const dpr = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale: this.pane.scaleFor(this.kind, i) * dpr });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const t = page.render({ canvasContext: canvas.getContext('2d'), viewport });
    el._task = t;
    try {
      await t.promise;
    } catch (err) {
      if (err && err.name === 'RenderingCancelledException') return; // 화면 밖으로 나감: 다음에 다시
      throw err;
    } finally {
      if (el._task === t) el._task = null;
    }
    // 새 그림이 다 그려진 뒤에 바꿔 끼운다 → 깜빡임 없음. 그림 위에 얹은 표시(자르기 영역 등)는 그대로 둔다
    if (gen !== this.gen) return;
    el._gen = gen;
    const sheet = el.querySelector('.sheet');
    const old = sheet.querySelector(':scope > canvas');
    if (old) old.replaceWith(canvas); else sheet.prepend(canvas);
    if (this.kind === 'main' && !sheet.querySelector(':scope > .textLayer')) await this.drawText(i, page, gen);
  }

  /** 글자 고르기용 투명 글자 층 (본문만, 쪽마다 한 번) */
  async drawText(i, page, gen) {
    const sheet = this.items[i].querySelector('.sheet');
    const k = this.pane.scaleFor(this.kind, i);
    const div = document.createElement('div');
    div.className = 'textLayer';
    div.style.setProperty('--total-scale-factor', k);
    const viewport = page.getViewport({ scale: k });
    const layer = new pdfjs.TextLayer({
      textContentSource: page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }),
      container: div,
      viewport,
    });
    // pdf.js 는 크기를 내림하지만 쪽 상자는 반올림(layout) → 같은 방식으로 맞춘다 (회전 전 크기)
    const { pageWidth, pageHeight } = viewport.rawDims;
    div.style.width = `round(var(--total-scale-factor) * ${pageWidth}px, 1px)`;
    div.style.height = `round(var(--total-scale-factor) * ${pageHeight}px, 1px)`;
    try {
      await layer.render();
    } catch {
      return; // 취소되었거나 글자를 읽지 못함: 그림만 보인다
    }
    // 그 사이 문서가 바뀌었거나(쪽 상자가 새로 만들어짐) 다른 그리기가 먼저 얹었으면 버린다
    if (!sheet.isConnected || sheet.querySelector(':scope > .textLayer')) return;
    // 글자 없는 곳으로 끌어도 고른 범위가 튀지 않게 (pdf.js 뷰어와 같은 방법)
    const end = document.createElement('div');
    end.className = 'endOfContent';
    div.append(end);
    div.style.setProperty('--total-scale-factor', this.pane.scaleFor(this.kind, i));
    sheet.querySelector(':scope > canvas').after(div);
  }

  /** 보이는 쪽만 [사각형, 쪽 번호] 로 (한 페이지 보기에서는 현재 쪽 하나) */
  shown(selector = null) {
    return this.items
      .map((el, i) => [(selector ? el.querySelector(selector) : el).getBoundingClientRect(), i])
      .filter(([r]) => r.width > 0 && r.height > 0);
  }

  /** 화면 좌표 → 끼워 넣을 위치(0..count) */
  insertIndexAt(x, y) {
    const list = this.shown();
    if (!list.length) return this.items.length ? this.pane.current : 0;
    const sameRow = (a, b) => Math.abs(a.top - b.top) < 2;
    if (list.length < 2 || !sameRow(list[0][0], list[1][0])) {
      const hit = list.find(([r]) => y < r.top + r.height / 2);
      return hit ? hit[1] : list[list.length - 1][1] + 1;
    }
    // 격자: 마우스가 있는 줄을 찾고, 그 줄 안에서 좌우로 판단
    let rowTop = list[0][0].top;
    for (const [r] of list) if (r.top <= y) rowTop = r.top;
    const row = list.filter(([r]) => Math.abs(r.top - rowTop) < 2);
    const hit = row.find(([r]) => x < r.left + r.width / 2);
    return hit ? hit[1] : row[row.length - 1][1] + 1;
  }

  showDropMark(idx) {
    const m = this.dropMark;
    const list = this.shown('.sheet');
    if (!list.length) { m.style.display = 'none'; return; }
    const cr = this.el.getBoundingClientRect();
    const ox = this.el.scrollLeft - cr.left;
    const oy = this.el.scrollTop - cr.top;
    const oneColumn = list.length < 2 || Math.abs(list[0][0].top - list[1][0].top) >= 2;
    // idx 쪽이 보이면 그 앞, 아니면 보이는 마지막 쪽 뒤
    const k = list.findIndex(([, i]) => i === idx);
    const after = k < 0;
    const ref = (after ? list[list.length - 1] : list[k])[0];
    const gap = this.kind === 'main' ? 8 : 6;
    if (oneColumn) {
      const w = Math.max(ref.width, 60);
      Object.assign(m.style, {
        left: `${ref.left + (ref.width - w) / 2 + ox}px`, width: `${w}px`, height: '3px',
        top: `${(after ? ref.bottom + gap : ref.top - gap - 3) + oy}px`,
      });
      if (this.kind === 'thumb' && !after) {
        // 축소판은 번호 줄이 있어 위쪽 간격 기준을 상자로 잡는다
        const box = this.items[idx].getBoundingClientRect();
        m.style.top = `${box.top - 2 + oy}px`;
      }
    } else {
      Object.assign(m.style, {
        top: `${ref.top + oy}px`, height: `${ref.height}px`, width: '3px',
        left: `${(after ? ref.right + gap : ref.left - gap - 3) + ox}px`,
      });
    }
    m.style.display = 'block';
  }

  clearDrop() {
    this.dropMark.style.display = 'none';
    this.el.classList.remove('drop-target');
  }
}
