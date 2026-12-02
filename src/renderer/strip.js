// 쪽 목록 하나(축소판 또는 본문): 쪽 상자 배치, 보이는 쪽만 그리기, 끌어다 놓을 자리 계산
export class Strip {
  /** kind: 'thumb' | 'main' */
  constructor(pane, el, kind) {
    this.pane = pane;
    this.el = el;
    this.kind = kind;
    this.items = [];
    this.gen = 0; // 문서/배율이 바뀔 때마다 증가 → 늦게 끝난 렌더는 버림
    this.visible = new Set();
    this.dropMark = document.createElement('div');
    this.dropMark.className = 'drop-mark';
    el.append(this.dropMark);
    this.observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const i = Number(e.target.dataset.index);
        if (e.isIntersecting) { this.visible.add(i); this.render(i); } else this.visible.delete(i);
      }
    }, { root: el, rootMargin: kind === 'main' ? '800px 0px' : '400px 0px' });
  }

  build() {
    this.gen++;
    this.observer.disconnect();
    this.visible.clear();
    this.items.forEach((el) => el.remove());
    this.items = this.pane.sizes.map((_, i) => {
      const el = document.createElement('div');
      el.className = `pg pg-${this.kind}`;
      el.dataset.index = i;
      if (this.kind === 'thumb') {
        el.draggable = true;
        el.innerHTML = '<div class="frame"><div class="sheet"></div></div><div class="num"></div>';
        el.querySelector('.num').textContent = `${i + 1}`;
      } else {
        el.innerHTML = '<div class="sheet"></div>';
      }
      this.el.append(el);
      return el;
    });
    this.layout();
    this.items.forEach((el) => this.observer.observe(el));
  }

  layout() {
    this.items.forEach((el, i) => {
      const k = this.pane.scaleFor(this.kind, i);
      const [w, h] = this.pane.sizes[i];
      const sheet = el.querySelector('.sheet');
      sheet.style.width = `${Math.round(w * k)}px`;
      sheet.style.height = `${Math.round(h * k)}px`;
    });
    this.gen++;
    this.visible.forEach((i) => this.render(i));
  }

  async render(i) {
    const el = this.items[i];
    const pdf = this.pane.pdf;
    if (!el || !pdf || el._gen === this.gen) return;
    const gen = this.gen;
    el._gen = gen;
    const page = await pdf.getPage(i + 1);
    if (gen !== this.gen) return;
    const dpr = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale: this.pane.scaleFor(this.kind, i) * dpr });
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
    if (gen === this.gen) el.querySelector('.sheet').replaceChildren(canvas);
  }

  /** 화면 좌표 → 끼워 넣을 위치(0..count) */
  insertIndexAt(x, y) {
    const rects = this.items.map((el) => el.getBoundingClientRect());
    if (!rects.length) return 0;
    const sameRow = (a, b) => Math.abs(a.top - b.top) < 2;
    if (rects.length < 2 || !sameRow(rects[0], rects[1])) {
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
    const m = this.dropMark;
    if (!this.items.length) { m.style.display = 'none'; return; }
    const cr = this.el.getBoundingClientRect();
    const ox = this.el.scrollLeft - cr.left;
    const oy = this.el.scrollTop - cr.top;
    const rects = this.items.map((el) => el.querySelector('.sheet').getBoundingClientRect());
    const oneColumn = rects.length < 2 || Math.abs(rects[0].top - rects[1].top) >= 2;
    const after = idx >= rects.length;
    const ref = rects[Math.min(idx, rects.length - 1)];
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
