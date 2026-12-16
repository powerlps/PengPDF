// 발표 설정 창: 영역만/주변도, 영역 밖 색, 영역 없는 쪽. 작은 그림으로 어떻게 보일지 바로 보여 준다
import { normalizeOptions } from './present.mjs';

const dlg = document.getElementById('present-dlg');
const $ = (s) => dlg.querySelector(s);
const radio = (name) => dlg.querySelector(`input[name="${name}"]:checked`)?.value;
const setRadio = (name, value) => {
  const el = dlg.querySelector(`input[name="${name}"][value="${value}"]`);
  if (el) el.checked = true;
};

function read() {
  return normalizeOptions({ show: radio('ps-show'), mask: radio('ps-mask'), emptyPages: radio('ps-empty') });
}

function update() {
  const o = read();
  const regionOnly = o.show === 'region';
  $('#ps-mask-box').disabled = !regionOnly;
  const pv = $('#ps-preview');
  pv.dataset.show = o.show;
  pv.dataset.mask = o.mask;
}

/** 설정 창을 연다. 확인하면 새 설정, 취소하면 null */
export function openPresentDialog(options) {
  const o = normalizeOptions(options);
  setRadio('ps-show', o.show);
  setRadio('ps-mask', o.mask);
  setRadio('ps-empty', o.emptyPages);
  update();
  dlg.hidden = false;
  $('#ps-ok').focus();
  return new Promise((resolve) => {
    const finish = (value) => {
      dlg.hidden = true;
      dlg.removeEventListener('change', update);
      dlg.removeEventListener('click', onClick);
      dlg.removeEventListener('keydown', onKey, true);
      resolve(value);
    };
    const onClick = (e) => {
      const id = e.target.closest('button')?.id;
      if (id === 'ps-ok') finish(read());
      else if (id === 'ps-cancel' || id === 'ps-x') finish(null);
    };
    const ALT = {
      r: () => setRadio('ps-show', 'region'),
      c: () => setRadio('ps-show', 'context'),
      b: () => setRadio('ps-mask', 'black'),
      w: () => setRadio('ps-mask', 'white'),
      s: () => setRadio('ps-empty', 'show'),
      k: () => setRadio('ps-empty', 'skip'),
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(null); } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
        e.preventDefault();
        finish(read());
      } else if (e.altKey && ALT[e.key.toLowerCase()]) {
        e.preventDefault();
        ALT[e.key.toLowerCase()]();
        update();
      }
      e.stopPropagation();
    };
    dlg.addEventListener('change', update);
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('keydown', onKey, true);
  });
}
