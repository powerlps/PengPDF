// 인쇄 대화상자 (Acrobat 인쇄 창 배치): 왼쪽 설정, 오른쪽 미리 보기
import { parsePageRanges } from './pdfops.mjs';
import { placement, filterPages, MM_PER_PT } from './layout.mjs';
import { rangesLabel } from './context.js';

export const PAPERS = {
  A4: { w: 210, h: 297, label: 'A4 (210 × 297 mm)' },
  B4: { w: 257, h: 364, label: 'B4 (257 × 364 mm)' },
  A3: { w: 297, h: 420, label: 'A3 (297 × 420 mm)' },
  B5: { w: 182, h: 257, label: 'B5 (182 × 257 mm)' },
  Letter: { w: 215.9, h: 279.4, label: 'Letter (8.5 × 11 in)' },
  Legal: { w: 215.9, h: 355.6, label: 'Legal (8.5 × 14 in)' },
};

// 용지: 'printer' = 프린터에 설정된 용지 따르기(Acrobat 처럼, 기본), 아니면 PAPERS 중 하나를 직접 고름
export const FOLLOW_PRINTER = 'printer';

// 기억하는 것: 프린터·용지·방향. 나머지는 매번 기본값(복사본 1, 컬러, 맞추기, 양면)으로 시작
const STORE = 'print.remember';
const OLD_STORES = ['printOptions.v2', 'printOptions'];
const DEFAULTS = {
  printer: '', copies: 1, gray: false, sizing: 'fit', custom: 100,
  duplex: true, edge: 'longEdge', orientation: 'auto', paperChoice: FOLLOW_PRINTER,
};
// paperChoice: 예전의 'paper'(고르지 않아도 늘 A4 로 저장됨)는 이어받지 않는다
const REMEMBER = ['printer', 'paperChoice', 'orientation'];
const PREVIEW_BOX = { w: 326, h: 296 }; // 미리 보기 용지가 들어가는 칸(px)

const dlg = document.getElementById('print-dlg');
const $ = (s) => dlg.querySelector(s);
const radio = (name) => dlg.querySelector(`input[name="${name}"]:checked`)?.value;
const setRadio = (name, value) => {
  const el = dlg.querySelector(`input[name="${name}"][value="${value}"]`);
  if (el) el.checked = true;
};

// 라벨이 flex 배치라 글자와 밑줄 글자(<u>)가 따로 떨어져 보이지 않도록, 이어진 글자 조각을 span 하나로 묶는다
dlg.querySelectorAll('label, summary').forEach((label) => {
  let run = null;
  for (const node of [...label.childNodes]) {
    const isText = node.nodeType === Node.TEXT_NODE || (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'U');
    if (!isText) { run = null; continue; }
    if (node.nodeType === Node.TEXT_NODE && !node.textContent.trim() && !run) continue;
    if (!run) { run = document.createElement('span'); label.insertBefore(run, node); }
    run.append(node);
  }
});

let pane = null;
let pages = [];
let previewAt = 0;
let paperKey = FOLLOW_PRINTER;
const printerPapers = new Map(); // 프린터 이름 → { name, w, h } | null(읽지 못함) | Promise(읽는 중)
let paperLoading = false;
let renderToken = 0;
const previewCache = new Map(); // `${쪽}:${폭px}` → canvas

function readStore(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}

function loadOptions() {
  // 예전 저장 형식에 남은 프린터·용지도 이어받는다
  const saved = readStore(STORE) || OLD_STORES.map(readStore).find(Boolean) || {};
  const kept = Object.fromEntries(REMEMBER.filter((k) => saved[k] !== undefined).map((k) => [k, saved[k]]));
  return { ...DEFAULTS, ...kept };
}

function remember(values) {
  const cur = readStore(STORE) || {};
  for (const k of REMEMBER) if (values[k] !== undefined) cur[k] = values[k];
  localStorage.setItem(STORE, JSON.stringify(cur));
}

function readOptions() {
  return {
    printer: $('#pd-printer').value,
    copies: Math.max(1, Math.min(99, Number($('#pd-copies').value) || 1)),
    gray: $('#pd-gray').checked,
    sizing: radio('pd-sizing'),
    custom: Math.max(1, Math.min(1000, Number($('#pd-custom').value) || 100)),
    duplex: $('#pd-duplex').checked,
    edge: radio('pd-edge') || 'longEdge',
    orientation: radio('pd-orient'),
    paper: paperKey,
  };
}

/** 이 프린터에 지금 설정된 용지를 Windows 에서 읽는다 (fresh: 다시 읽기) */
async function loadPrinterPaper(name, { fresh = false } = {}) {
  if (!name) return null;
  if (fresh) printerPapers.delete(name);
  if (!printerPapers.has(name)) {
    printerPapers.set(name, window.api.printerPaper(name).catch(() => null).then((r) => {
      printerPapers.set(name, r);
      return r;
    }));
  }
  return printerPapers.get(name);
}

/** 프린터 용지를 (다시) 읽는 동안 인쇄 버튼을 잠시 끈다 */
async function refreshPrinterPaper(opts) {
  const name = $('#pd-printer').value;
  paperLoading = true;
  update();
  await loadPrinterPaper(name, opts);
  if ($('#pd-printer').value !== name) return; // 그 사이 다른 프린터를 골랐다
  paperLoading = false;
  update();
}

/** 지금 쓸 용지: { w, h, label, fromPrinter } */
export function currentPaper(o = readOptions()) {
  if (o.paper !== FOLLOW_PRINTER) {
    const p = PAPERS[o.paper] || PAPERS.A4;
    return { w: p.w, h: p.h, label: o.paper, fromPrinter: false };
  }
  const got = printerPapers.get(o.printer);
  if (got && !(got instanceof Promise)) {
    // 표준 용지와 거의 같으면 표준 치수로 (1/100 인치 반올림 오차 없애기)
    const std = Object.entries(PAPERS).find(([, v]) => Math.abs(v.w - got.w) < 1 && Math.abs(v.h - got.h) < 1);
    return std
      ? { w: std[1].w, h: std[1].h, label: std[0], fromPrinter: true }
      : { w: got.w, h: got.h, label: got.name || '사용자 정의', fromPrinter: true };
  }
  return { ...PAPERS.A4, label: 'A4', fromPrinter: true, unknown: true }; // 읽지 못하면 A4
}

let printersLoaded = false;
async function fillPrinters(saved) {
  const sel = $('#pd-printer');
  if (!printersLoaded) {
    let list = [];
    try { list = await window.api.printers(); } catch { list = []; }
    sel.innerHTML = '';
    for (const p of list) {
      const o = document.createElement('option');
      o.value = p.name;
      o.textContent = p.displayName;
      o.dataset.default = p.isDefault ? '1' : '';
      sel.append(o);
    }
    if (!list.length) sel.innerHTML = '<option value="">(설치된 프린터 없음)</option>';
    printersLoaded = true;
  }
  const opts = [...sel.options];
  const pick = opts.find((o) => o.value === saved) || opts.find((o) => o.dataset.default) || opts[0];
  if (pick) sel.value = pick.value;
}

/** 지금 설정으로 인쇄할 쪽 (틀리면 Error) */
function computePages() {
  const which = radio('pd-range');
  let base;
  if (which === 'current') base = [pane.current];
  else if (which === 'selected') base = pane.selection;
  else if (which === 'custom') base = parsePageRanges($('#pd-range-text').value, pane.count);
  else base = [...Array(pane.count).keys()];
  return filterPages(base, { subset: $('#pd-subset').value, reverse: $('#pd-reverse').checked });
}

function update() {
  const o = readOptions();
  $('#pd-range-text').disabled = radio('pd-range') !== 'custom';
  $('#pd-custom').disabled = o.sizing !== 'custom';
  dlg.querySelectorAll('input[name="pd-edge"]').forEach((r) => { r.disabled = !o.duplex; });
  $('#pd-props').disabled = !o.printer;

  const err = $('#pd-error');
  try {
    pages = computePages();
    err.textContent = pages.length ? '' : '인쇄할 페이지가 없습니다';
  } catch (e) {
    pages = [];
    err.textContent = e.message;
  }
  $('#pd-ok').disabled = !pages.length || paperLoading;
  previewAt = Math.min(previewAt, Math.max(0, pages.length - 1));
  const slider = $('#pd-slider');
  slider.max = String(Math.max(1, pages.length));
  slider.value = String(previewAt + 1);
  slider.disabled = pages.length < 2;
  $('#pd-prev').disabled = previewAt <= 0;
  $('#pd-next').disabled = previewAt >= pages.length - 1;
  $('#pd-pos').textContent = pages.length ? `${previewAt + 1}/${pages.length}페이지` : '';
  drawPreview(o);
}

/** 오른쪽 미리 보기: 용지(검은 테두리) 위에 쪽을 실제 배치대로 */
async function drawPreview(o) {
  const sheet = $('#pd-sheet');
  const box = $('#pd-img');
  if (!pages.length) {
    $('#pd-ratio').textContent = '';
    $('#pd-paper-size').textContent = '';
    sheet.style.visibility = 'hidden';
    return;
  }
  sheet.style.visibility = 'visible';
  const i = pages[previewAt];
  const [wPt, hPt] = pane.sizes[i];
  const paper = currentPaper(o);
  const place = placement([wPt * MM_PER_PT, hPt * MM_PER_PT], paper, o);
  $('#pd-ratio').textContent = `${Math.round(place.scale * 100)}%`;
  const from = paperLoading ? ' · 프린터 용지 확인 중…'
    : paper.unknown ? ' · 프린터 용지를 읽지 못해 A4'
      : paper.fromPrinter ? ' · 프린터 설정' : ' · 직접 고름';
  $('#pd-paper-size').textContent = `${paper.label}  ${place.paperW.toFixed(2)} x ${place.paperH.toFixed(2)} mm${from}`;
  const k = Math.min(PREVIEW_BOX.w / place.paperW, PREVIEW_BOX.h / place.paperH); // px/mm
  sheet.style.width = `${Math.round(place.paperW * k)}px`;
  sheet.style.height = `${Math.round(place.paperH * k)}px`;
  const wPx = Math.max(1, Math.round(place.w * k));
  const hPx = Math.max(1, Math.round(place.h * k));
  box.style.width = `${wPx}px`;
  box.style.height = `${hPx}px`;
  box.style.filter = o.gray ? 'grayscale(1)' : '';

  const key = `${i}:${wPx}`;
  let canvas = previewCache.get(key);
  if (!canvas) {
    const token = ++renderToken;
    const page = await pane.pdf.getPage(i + 1);
    if (token !== renderToken) return;
    const dpr = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale: (wPx * dpr) / wPt });
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    if (token !== renderToken) return;
    previewCache.set(key, canvas);
  }
  box.replaceChildren(canvas);
}

/** 대화상자를 열고, [인쇄] 를 누르면 인쇄 설정을, 취소하면 null 을 돌려준다 */
export async function openPrintDialog(p) {
  pane = p;
  previewCache.clear();
  previewAt = 0;
  const o = loadOptions();
  await fillPrinters(o.printer);
  $('#pd-copies').value = o.copies;
  $('#pd-gray').checked = o.gray;
  setRadio('pd-sizing', o.sizing);
  $('#pd-custom').value = o.custom;
  $('#pd-duplex').checked = o.duplex;
  setRadio('pd-edge', o.edge);
  setRadio('pd-orient', o.orientation);
  paperKey = PAPERS[o.paperChoice] ? o.paperChoice : FOLLOW_PRINTER;
  $('#pd-subset').value = 'all';
  $('#pd-reverse').checked = false;
  $('#pd-more').open = false;
  $('#pd-doc').textContent = p.label;

  // 인쇄할 페이지: 축소판에서 여러 쪽을 골라 두었으면 그것을 기본으로
  const sel = p.selection;
  $('#pd-sel-row').hidden = !sel.length;
  $('#pd-sel-label').textContent = `선택한 페이지 (${rangesLabel(sel)})`;
  $('#pd-range-text').value = p.count > 1 ? `1 - ${p.count}` : '1';
  setRadio('pd-range', sel.length > 1 ? 'selected' : 'all');
  $('#pd-setup-panel').hidden = true;
  update();

  dlg.hidden = false;
  $('#pd-ok').focus();
  // 프린터 설정 용지는 열 때마다 다시 읽는다 (그 사이 Windows 에서 바꿨을 수 있다)
  refreshPrinterPaper({ fresh: true });
  // [속성] 창을 닫고 돌아오면 바뀐 용지를 다시 읽는다
  const onFocus = () => refreshPrinterPaper({ fresh: true });
  window.addEventListener('focus', onFocus);

  return new Promise((resolve) => {
    const finish = (value) => {
      dlg.hidden = true;
      window.removeEventListener('focus', onFocus);
      dlg.removeEventListener('input', onChange);
      dlg.removeEventListener('change', onChange);
      dlg.removeEventListener('keydown', onKey, true);
      dlg.removeEventListener('click', onClick);
      pane = null;
      resolve(value);
    };
    const ok = () => {
      update();
      if (!pages.length || paperLoading) return;
      const v = readOptions();
      remember({ ...v, paperChoice: v.paper });
      const paper = currentPaper(v);
      finish({ ...v, paperSize: { w: paper.w, h: paper.h }, duplex: v.duplex ? v.edge : 'simplex', pages: [...pages] });
    };
    const onChange = (e) => {
      if (e.target.id === 'pd-range-text') setRadio('pd-range', 'custom');
      if (e.target.id === 'pd-slider') previewAt = Number(e.target.value) - 1;
      if (e.target.id === 'pd-custom') setRadio('pd-sizing', 'custom');
      // 프린터는 고르는 즉시 기억 (취소해도 다음에 이 프린터로)
      if (e.target.id === 'pd-printer' && e.type === 'change') {
        remember({ printer: e.target.value });
        refreshPrinterPaper();
      }
      update();
    };
    // [속성] 창을 닫으면 바뀐 용지를 다시 읽는다
    const openProps = async () => {
      if (await window.api.printerProps($('#pd-printer').value)) refreshPrinterPaper({ fresh: true });
    };
    const openSetup = () => {
      const sel2 = $('#pd-paper');
      const fromPrinter = currentPaper({ ...readOptions(), paper: FOLLOW_PRINTER });
      const now = fromPrinter.unknown ? '확인 못 함' : fromPrinter.label;
      sel2.innerHTML = `<option value="${FOLLOW_PRINTER}">프린터 설정 따르기 (지금: ${now})</option>`
        + Object.entries(PAPERS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
      sel2.value = paperKey;
      $('#pd-setup-panel').hidden = false;
      sel2.focus();
    };
    const closeSetup = (apply) => {
      if (apply) { paperKey = $('#pd-paper').value; remember({ paperChoice: paperKey }); }
      $('#pd-setup-panel').hidden = true;
      update();
    };
    const onClick = (e) => {
      const id = e.target.closest('button')?.id;
      if (id === 'pd-ok') ok();
      else if (id === 'pd-cancel' || id === 'pd-x') finish(null);
      else if (id === 'pd-prev') { previewAt = Math.max(0, previewAt - 1); update(); }
      else if (id === 'pd-next') { previewAt = Math.min(pages.length - 1, previewAt + 1); update(); }
      else if (id === 'pd-setup') openSetup();
      else if (id === 'pd-setup-ok') closeSetup(true);
      else if (id === 'pd-setup-cancel') closeSetup(false);
      else if (id === 'pd-props') openProps();
    };
    // Alt+밑줄 글자 (Acrobat 과 같은 글자)
    const ALT = {
      n: () => $('#pd-printer').focus(),
      c: () => $('#pd-copies').focus(),
      y: () => { $('#pd-gray').checked = !$('#pd-gray').checked; },
      a: () => setRadio('pd-range', 'all'),
      u: () => setRadio('pd-range', 'current'),
      g: () => { setRadio('pd-range', 'custom'); update(); $('#pd-range-text').focus(); },
      f: () => setRadio('pd-sizing', 'fit'),
      b: () => { $('#pd-duplex').checked = !$('#pd-duplex').checked; },
      l: () => { if ($('#pd-duplex').checked) setRadio('pd-edge', 'longEdge'); },
      r: () => setRadio('pd-orient', 'auto'),
      s: () => openSetup(),
      p: () => { if ($('#pd-printer').value) openProps(); },
    };
    const onKey = (e) => {
      const setupOpen = !$('#pd-setup-panel').hidden;
      if (e.key === 'Escape') { e.preventDefault(); if (setupOpen) closeSetup(false); else finish(null); }
      else if (e.key === 'Enter' && e.target.tagName !== 'SELECT' && e.target.tagName !== 'SUMMARY' && e.target.tagName !== 'BUTTON') {
        e.preventDefault();
        if (setupOpen) closeSetup(true); else ok();
      } else if (e.altKey && !setupOpen && ALT[e.key.toLowerCase()]) {
        e.preventDefault();
        ALT[e.key.toLowerCase()]();
        update();
      }
      e.stopPropagation();
    };
    dlg.addEventListener('input', onChange);
    dlg.addEventListener('change', onChange);
    dlg.addEventListener('keydown', onKey, true);
    dlg.addEventListener('click', onClick);
  });
}
