// 인쇄 대화상자: 프린터·매수·인쇄할 쪽·용지·크기 조정·양면·흑백
import { parsePageRanges } from './pdfops.mjs';
import { rangesLabel } from './context.js';

export const PAPERS = {
  A4: { w: 210, h: 297, label: 'A4 (210×297mm)' },
  B4: { w: 257, h: 364, label: 'B4 (257×364mm)' },
  A3: { w: 297, h: 420, label: 'A3 (297×420mm)' },
  B5: { w: 182, h: 257, label: 'B5 (182×257mm)' },
  Letter: { w: 215.9, h: 279.4, label: 'Letter (8.5×11in)' },
  Legal: { w: 215.9, h: 355.6, label: 'Legal (8.5×14in)' },
};

const STORE = 'printOptions';
const DEFAULTS = { printer: '', copies: 1, paper: 'A4', fit: true, autoRotate: true, duplex: 'simplex', gray: false, showDialog: false };

const dlg = document.getElementById('print-dlg');
const $ = (s) => dlg.querySelector(s);

function loadOptions() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE) || '{}') }; } catch { return { ...DEFAULTS }; }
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
      o.textContent = p.isDefault ? `${p.displayName} (기본)` : p.displayName;
      o.dataset.default = p.isDefault ? '1' : '';
      sel.append(o);
    }
    if (!list.length) sel.innerHTML = '<option value="">(프린터 없음)</option>';
    printersLoaded = true;
  }
  const opts = [...sel.options];
  const pick = opts.find((o) => o.value === saved) || opts.find((o) => o.dataset.default) || opts[0];
  if (pick) sel.value = pick.value;
}

/** 지금 대화상자 값으로 인쇄할 쪽 계산 (틀리면 Error) */
function pagesFor(pane) {
  const which = dlg.querySelector('input[name="pd-range"]:checked').value;
  if (which === 'current') return [pane.current];
  if (which === 'selected') return pane.selection;
  if (which === 'custom') return parsePageRanges($('#pd-range-text').value, pane.count);
  return [...Array(pane.count).keys()];
}

function updateSummary(pane) {
  const err = $('#pd-error');
  try {
    const pages = pagesFor(pane);
    const copies = Math.max(1, Number($('#pd-copies').value) || 1);
    $('#pd-summary').textContent = `${pages.length}쪽${copies > 1 ? ` × ${copies}부` : ''} 인쇄`;
    err.textContent = '';
    $('#pd-ok').disabled = !pages.length;
  } catch (e) {
    err.textContent = e.message;
    $('#pd-summary').textContent = '';
    $('#pd-ok').disabled = true;
  }
}

/** 대화상자를 열고, [인쇄] 를 누르면 인쇄 설정을, 취소하면 null 을 돌려준다 */
export async function openPrintDialog(pane) {
  const o = loadOptions();
  await fillPrinters(o.printer);
  $('#pd-copies').value = o.copies;
  $('#pd-paper').value = PAPERS[o.paper] ? o.paper : 'A4';
  dlg.querySelector(`input[name="pd-fit"][value="${o.fit ? 'fit' : 'actual'}"]`).checked = true;
  $('#pd-autorotate').checked = o.autoRotate;
  $('#pd-duplex').value = o.duplex;
  $('#pd-gray').checked = o.gray;
  $('#pd-showdialog').checked = o.showDialog;

  // 인쇄할 쪽: 축소판에서 고른 쪽이 있으면 그것을 기본으로
  const sel = pane.selection;
  const selRadio = dlg.querySelector('input[name="pd-range"][value="selected"]');
  selRadio.disabled = !sel.length;
  $('#pd-selected-label').textContent = sel.length ? `선택한 쪽 (${rangesLabel(sel)})` : '선택한 쪽';
  $('#pd-current-label').textContent = `현재 쪽 (${pane.current + 1})`;
  $('#pd-all-label').textContent = `모두 (${pane.count}쪽)`;
  dlg.querySelector(`input[name="pd-range"][value="${sel.length > 1 ? 'selected' : 'all'}"]`).checked = true;
  $('#pd-range-text').value = '';
  $('#pd-doc').textContent = pane.label;
  updateSummary(pane);

  dlg.hidden = false;
  $('#pd-ok').focus();

  return new Promise((resolve) => {
    const onInput = (e) => {
      if (e.target.id === 'pd-range-text') dlg.querySelector('input[name="pd-range"][value="custom"]').checked = true;
      updateSummary(pane);
    };
    const finish = (value) => {
      dlg.hidden = true;
      dlg.removeEventListener('input', onInput);
      dlg.removeEventListener('change', onInput);
      dlg.removeEventListener('keydown', onKey);
      $('#pd-ok').onclick = null;
      $('#pd-cancel').onclick = null;
      resolve(value);
    };
    const ok = () => {
      let pages;
      try { pages = pagesFor(pane); } catch (e) { $('#pd-error').textContent = e.message; return; }
      if (!pages.length) return;
      const v = {
        printer: $('#pd-printer').value,
        copies: Math.max(1, Math.min(99, Number($('#pd-copies').value) || 1)),
        paper: $('#pd-paper').value,
        fit: dlg.querySelector('input[name="pd-fit"]:checked').value === 'fit',
        autoRotate: $('#pd-autorotate').checked,
        duplex: $('#pd-duplex').value,
        gray: $('#pd-gray').checked,
        showDialog: $('#pd-showdialog').checked,
      };
      localStorage.setItem(STORE, JSON.stringify(v));
      finish({ ...v, pages });
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(null); }
      else if (e.key === 'Enter' && e.target.tagName !== 'SELECT') { e.preventDefault(); ok(); }
      e.stopPropagation();
    };
    dlg.addEventListener('input', onInput);
    dlg.addEventListener('change', onInput);
    dlg.addEventListener('keydown', onKey);
    $('#pd-ok').onclick = ok;
    $('#pd-cancel').onclick = () => finish(null);
  });
}
