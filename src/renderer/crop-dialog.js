// 페이지 상자 설정 (Acrobat 의 자르기 대화상자): 여백·단위·흰 여백 제거·미리 보기·페이지 범위
import * as ops from './pdfops.mjs';
import { openPdf } from './pdfjs.js';
import { filterPages } from './layout.mjs';
import { rangesLabel } from './context.js';

const PT_PER = { mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pt: 1 }; // 단위 하나가 몇 pt
const STEP = { mm: 1, cm: 0.1, in: 0.05, pt: 1 };
const DIGITS = { mm: 3, cm: 3, in: 3, pt: 2 };
const SIDES = ['top', 'bottom', 'left', 'right'];
const PREVIEW = { w: 290, h: 280 }; // 미리 보기 쪽이 들어가는 칸(px)
const UNIT_KEY = 'crop.unit';

const dlg = document.getElementById('crop-dlg');
const $ = (s) => dlg.querySelector(s);
const radio = (name) => dlg.querySelector(`input[name="${name}"]:checked`)?.value;
const setRadio = (name, value) => {
  const el = dlg.querySelector(`input[name="${name}"][value="${value}"]`);
  if (el) el.checked = true;
};
const fmt = (pt, unit) => String(Number((pt / PT_PER[unit]).toFixed(DIGITS[unit])));

// 라벨 글자와 밑줄 글자가 flex 배치에서 떨어지지 않도록 묶는다 (인쇄 창과 같은 처리)
dlg.querySelectorAll('label').forEach((label) => {
  let run = null;
  for (const node of [...label.childNodes]) {
    const isText = node.nodeType === Node.TEXT_NODE || (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'U');
    if (!isText) { run = null; continue; }
    if (node.nodeType === Node.TEXT_NODE && !node.textContent.trim() && !run) continue;
    if (!run) { run = document.createElement('span'); label.insertBefore(run, node); }
    run.append(node);
  }
});

/**
 * 대화상자를 연다.
 * opts: { page: 미리 보기 쪽, boxes: ops.getPageBoxes 결과, margins: 처음 여백(화면 방향 pt, 미디어 상자 기준),
 *         targets: 범위 기본값으로 쓸 쪽들(여럿이면 "선택한 페이지") }
 * 돌려주는 값: { margins, pages } 또는 취소하면 null
 */
export async function openCropDialog(pane, { page, boxes, margins, targets = [page] }) {
  const count = boxes.length;
  const media = boxes[page].media;
  let unit = PT_PER[localStorage.getItem(UNIT_KEY)] ? localStorage.getItem(UNIT_KEY) : 'mm';
  const initial = { ...margins };
  let m = { ...margins };
  let beforeWhite = null;

  // 미리 보기: 자르기 상자 없이 쪽 전체를 그린다
  const pageEl = $('#cd-page');
  const k = Math.min(PREVIEW.w / media.w, PREVIEW.h / media.h); // px/pt
  pageEl.style.width = `${Math.round(media.w * k)}px`;
  pageEl.style.height = `${Math.round(media.h * k)}px`;
  pageEl.querySelector('canvas')?.remove();
  let previewPdf = null;
  let inkCanvas = null; // 흰 여백 찾기용 (조금 더 크게)
  const previewReady = (async () => {
    previewPdf = await openPdf(await ops.uncroppedPage(await pane.getBytes(), page));
    const p = await previewPdf.getPage(1);
    const render = async (scalePx) => {
      // 자르기 없는 쪽이므로 배율 1 의 크기가 곧 미디어 상자(화면 방향)
      const vp = p.getViewport({ scale: scalePx / Math.max(media.w, media.h) });
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(vp.width));
      c.height = Math.max(1, Math.round(vp.height));
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      await p.render({ canvasContext: g, viewport: vp }).promise;
      return c;
    };
    const dpr = window.devicePixelRatio || 1;
    const shown = await render(Math.max(media.w, media.h) * k * dpr);
    if (!dlg.hidden) pageEl.prepend(shown);
    inkCanvas = await render(1200);
  })();

  $('#cd-doc').textContent = `${pane.label} · ${page + 1}쪽 기준`;
  $('#cd-unit').value = unit;
  $('#cd-lock').checked = false;
  $('#cd-white').checked = false;
  $('#cd-count').textContent = `/ ${count}`;
  for (const id of ['#cd-from', '#cd-to']) $(id).max = String(count);
  const sel = [...new Set(targets)].sort((a, b) => a - b);
  $('#cd-sel-row').hidden = sel.length < 2;
  $('#cd-sel-label').textContent = `선택한 페이지 (${rangesLabel(sel)})`;
  $('#cd-from').value = String(page + 1);
  $('#cd-to').value = String(page + 1);
  $('#cd-subset').value = 'all';
  setRadio('cd-range', sel.length > 1 ? 'selected' : 'range');

  const writeInputs = (except = null) => {
    for (const s of SIDES) {
      const el = $(`#cd-${s}`);
      el.step = String(STEP[unit]);
      if (el !== except) el.value = fmt(m[s], unit);
    }
    dlg.querySelectorAll('.cd-u').forEach((u) => { u.textContent = unit; });
  };

  const pagesNow = () => {
    const which = radio('cd-range');
    let base;
    if (which === 'all') base = [...Array(count).keys()];
    else if (which === 'selected') base = sel;
    else {
      const a = Number($('#cd-from').value);
      const b = Number($('#cd-to').value);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b > count || a > b) throw new Error(`시작·끝은 1 ~ ${count} 사이, 시작 ≤ 끝`);
      base = Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i);
    }
    const out = filterPages(base, { subset: $('#cd-subset').value });
    if (!out.length) throw new Error('적용할 페이지가 없습니다');
    return out;
  };

  /** 미리 보기·크기 글·오류 갱신. 문제가 없으면 적용할 쪽 목록 */
  const update = () => {
    $('#cd-from').disabled = $('#cd-to').disabled = radio('cd-range') !== 'range';
    const crop = $('#cd-crop');
    crop.style.left = `${m.left * k}px`;
    crop.style.top = `${m.top * k}px`;
    crop.style.width = `${Math.max(0, media.w - m.left - m.right) * k}px`;
    crop.style.height = `${Math.max(0, media.h - m.top - m.bottom) * k}px`;
    const w = media.w - m.left - m.right;
    const h = media.h - m.top - m.bottom;
    const mm = (pt) => (pt * 25.4 / 72).toFixed(2);
    $('#cd-size').textContent = `자른 페이지 크기: ${mm(Math.max(0, w))} x ${mm(Math.max(0, h))} mm`;
    let pages = null;
    let error = '';
    try {
      pages = pagesNow();
      // 쪽마다 크기가 다를 수 있으니 적용할 쪽 모두 확인
      const bad = pages.find((i) => boxes[i].media.w - m.left - m.right < ops.MIN_CROP_PT || boxes[i].media.h - m.top - m.bottom < ops.MIN_CROP_PT);
      if (bad !== undefined) { error = `${bad + 1}쪽: 여백이 쪽보다 커서 남는 부분이 없습니다`; pages = null; }
    } catch (e) {
      error = e.message;
    }
    $('#cd-error').textContent = error;
    $('#cd-ok').disabled = !pages;
    return pages;
  };

  const setSide = (side, pt) => {
    const v = Math.max(0, Number.isFinite(pt) ? pt : 0);
    if ($('#cd-lock').checked) SIDES.forEach((s) => { m[s] = v; });
    else m[side] = v;
  };

  const whiteMargins = async () => {
    await previewReady;
    if (!inkCanvas) return null;
    const g = inkCanvas.getContext('2d');
    const box = ops.inkBounds(g.getImageData(0, 0, inkCanvas.width, inkCanvas.height));
    if (!box) return null;
    const pad = 1; // 글자 가장자리가 잘리지 않도록 1pt 남긴다
    return {
      top: Math.max(0, box.y0 * media.h - pad),
      bottom: Math.max(0, (1 - box.y1) * media.h - pad),
      left: Math.max(0, box.x0 * media.w - pad),
      right: Math.max(0, (1 - box.x1) * media.w - pad),
    };
  };

  writeInputs();
  update();
  dlg.hidden = false;
  $('#cd-ok').focus();

  return new Promise((resolve) => {
    const finish = (value) => {
      dlg.hidden = true;
      dlg.removeEventListener('input', onInput);
      dlg.removeEventListener('change', onChange);
      dlg.removeEventListener('click', onClick);
      dlg.removeEventListener('keydown', onKey, true);
      dlg.querySelectorAll('input[data-side]').forEach((el) => el.removeEventListener('blur', onBlur));
      previewReady.finally(() => previewPdf && previewPdf.loadingTask.destroy());
      resolve(value);
    };
    const ok = () => {
      const pages = update();
      if (!pages) return;
      localStorage.setItem(UNIT_KEY, unit);
      finish({ margins: { ...m }, pages });
    };
    const onInput = (e) => {
      const side = e.target.dataset.side;
      if (side) {
        setSide(side, Number(e.target.value) * PT_PER[unit]);
        writeInputs(e.target); // 비율 제한이면 나머지 칸도 따라 바뀐다
      }
      if (e.target.id === 'cd-from' || e.target.id === 'cd-to') setRadio('cd-range', 'range');
      update();
    };
    const onBlur = () => writeInputs();
    const onChange = async (e) => {
      if (e.target.id === 'cd-unit') { unit = e.target.value; writeInputs(); }
      if (e.target.id === 'cd-lock' && e.target.checked) { const v = m.top; SIDES.forEach((s) => { m[s] = v; }); writeInputs(); }
      if (e.target.id === 'cd-white') {
        if (e.target.checked) {
          beforeWhite = { ...m };
          const w = await whiteMargins();
          if (w) m = w; else $('#cd-error').textContent = '쪽에 내용이 없어 흰 여백을 찾지 못했습니다';
        } else if (beforeWhite) m = beforeWhite;
        writeInputs();
      }
      update();
    };
    const onClick = (e) => {
      const id = e.target.closest('button')?.id;
      if (id === 'cd-ok') ok();
      else if (id === 'cd-cancel' || id === 'cd-x') finish(null);
      else if (id === 'cd-zero') { m = { top: 0, right: 0, bottom: 0, left: 0 }; $('#cd-white').checked = false; writeInputs(); update(); }
      else if (id === 'cd-revert') { m = { ...initial }; $('#cd-white').checked = false; writeInputs(); update(); }
    };
    const ALT = {
      n: () => $('#cd-unit').focus(),
      o: () => $('#cd-top').focus(),
      b: () => $('#cd-bottom').focus(),
      l: () => $('#cd-left').focus(),
      r: () => $('#cd-right').focus(),
      p: () => $('#cd-lock').click(),
      w: () => $('#cd-white').click(),
      z: () => $('#cd-zero').click(),
      v: () => $('#cd-revert').click(),
      a: () => { setRadio('cd-range', 'all'); update(); },
      f: () => { setRadio('cd-range', 'range'); update(); $('#cd-from').focus(); },
      t: () => { setRadio('cd-range', 'range'); update(); $('#cd-to').focus(); },
      y: () => $('#cd-subset').focus(),
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(null); }
      else if (e.key === 'Enter' && !['SELECT', 'BUTTON'].includes(e.target.tagName)) {
        e.preventDefault();
        if (e.target.dataset.side) e.target.blur();
        ok();
      } else if (e.altKey && ALT[e.key.toLowerCase()]) {
        e.preventDefault();
        ALT[e.key.toLowerCase()]();
      }
      e.stopPropagation();
    };
    dlg.addEventListener('input', onInput);
    dlg.addEventListener('change', onChange);
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('keydown', onKey, true);
    dlg.querySelectorAll('input[data-side]').forEach((el) => el.addEventListener('blur', onBlur));
  });
}
