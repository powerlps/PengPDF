// 단축키: 지금 설정(저장·불러오기), 키 누름 → 기능 찾기, 버튼 도움말, 설정 창
import {
  ACTIONS, FIXED, actionById, comboFromEvent, prettyCombo, isAssignable, loadBindings, diffBindings,
  isDefault, assignKey, removeKey, defaultBindings, buildKeymap, keysLabel,
} from './shortcuts.mjs';

const STORE = 'shortcuts';
let bindings = loadBindings(localStorage.getItem(STORE));
let keymap = buildKeymap(bindings);
const listeners = new Set();

function changed() {
  keymap = buildKeymap(bindings);
  updateTooltips();
  listeners.forEach((fn) => fn(bindings));
}

export const shortcuts = {
  get bindings() { return bindings; },
  /** 키 누름 → 기능 id (없으면 null). scope: 'main' | 'present' */
  actionFor(e, scope = 'main') {
    const c = comboFromEvent(e);
    return (c && keymap[scope].get(c)) || null;
  },
  label: (id) => keysLabel(bindings, id),
  action: actionById,
  set(b) {
    bindings = loadBindings(diffBindings(b));
    const diff = diffBindings(bindings);
    if (Object.keys(diff).length) localStorage.setItem(STORE, JSON.stringify(diff));
    else localStorage.removeItem(STORE);
    changed();
  },
  onChange(fn) { listeners.add(fn); },
};

// 다른 창(추출 창 등)에서 바꾸면 따라간다
window.addEventListener('storage', (e) => {
  if (e.key !== STORE && e.key !== null) return;
  bindings = loadBindings(localStorage.getItem(STORE));
  changed();
});

// ---------- 버튼 도움말에 지금 키 붙이기 ----------
const ACT_TO_ID = {
  open: 'open', new: 'new', save: 'save', saveAs: 'saveAs', print: 'print', undo: 'undo',
  rotL: 'rotL', rotR: 'rotR', autoRotate: 'autoRotate', delete: 'delete', crop: 'crop',
  regions: 'regions', present: 'present', rgPresent: 'present', extract: 'extract', send: 'send',
  dual: 'dual', swap: 'swap', shortcuts: 'shortcuts',
  prev: 'prevPage', next: 'nextPage', zoomIn: 'zoomIn', zoomOut: 'zoomOut', fitWidth: 'fitWidth', fitPage: 'fitPage',
};
export function updateTooltips(root = document) {
  root.querySelectorAll('button[data-act]').forEach((b) => {
    const id = ACT_TO_ID[b.dataset.act];
    if (!id) return;
    if (b.dataset.tip === undefined) b.dataset.tip = b.title;
    const k = keysLabel(bindings, id);
    b.title = k ? `${b.dataset.tip} (${k})` : b.dataset.tip;
  });
}

// ---------- 설정 창 ----------
const dlg = document.getElementById('keys-dlg');
const $ = (s) => dlg.querySelector(s);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let work = null; // 창에서 고치는 중인 설정 (확인해야 반영)
let capturing = null; // 키를 기다리는 기능 id

function render() {
  const list = $('#ks-list');
  const keep = list.scrollTop;
  let html = '';
  let group = '';
  for (const a of ACTIONS) {
    if (a.group !== group) { group = a.group; html += `<div class="ks-group">${esc(group)}</div>`; }
    const keys = work[a.id] || [];
    const chips = capturing === a.id
      ? '<span class="ks-wait">쓸 키를 누르세요… (Esc 취소)</span>'
      : (keys.length
        ? keys.map((k) => `<span class="ks-key">${esc(prettyCombo(k))}<button class="ks-del" data-k="${esc(k)}" title="이 키 빼기" tabindex="-1">✕</button></span>`).join('')
        : '<span class="ks-none">없음</span>');
    html += `<div class="ks-row${capturing === a.id ? ' capturing' : ''}" data-id="${a.id}">`
      + `<span class="ks-label">${esc(a.label)}</span><span class="ks-keys">${chips}</span>`
      + `<button class="btn ks-add" title="키 더하기">+</button>`
      + `<button class="btn ks-def" title="이 기능만 기본값으로"${isDefault(work, a.id) ? ' disabled' : ''}>기본값</button></div>`;
  }
  html += '<div class="ks-group">바꿀 수 없는 키·마우스</div>';
  for (const [where, what] of FIXED) html += `<div class="ks-row fixed"><span class="ks-label">${esc(where)}</span><span class="ks-fixed">${esc(what)}</span></div>`;
  list.innerHTML = html;
  list.scrollTop = keep;
}

function note(msg = '', kind = '') {
  const el = $('#ks-note');
  el.textContent = msg;
  el.className = `ks-note ${kind}`;
}

function startCapture(id) {
  capturing = id;
  note(`'${actionById(id).label}' 에 쓸 키를 누르세요. Ctrl·Alt·Shift 와 함께 눌러도 됩니다.`);
  render();
  $('#ks-list').focus({ preventScroll: true }); // 버튼에 초점이 남으면 Space·Enter 가 버튼을 다시 누름
  $(`.ks-row[data-id="${id}"]`).scrollIntoView({ block: 'nearest' });
}

function capture(e) {
  e.preventDefault();
  if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) { capturing = null; note(); render(); return; }
  const combo = comboFromEvent(e);
  if (!combo) return; // Ctrl·Shift 만 눌렀으면 다음 키를 기다림
  const id = capturing;
  if (!isAssignable(combo)) { note(`${prettyCombo(combo)} 은(는) 쓸 수 없습니다. 다른 키를 누르세요.`, 'warn'); return; }
  const r = assignKey(work, id, combo);
  work = r.bindings;
  capturing = null;
  if (r.movedFrom) note(`${prettyCombo(combo)} 을(를) '${actionById(r.movedFrom).label}' 에서 빼서 '${actionById(id).label}' 에 넣었습니다.`, 'warn');
  else note(`'${actionById(id).label}' 에 ${prettyCombo(combo)} 을(를) 넣었습니다.`);
  render();
}

/** 단축키 설정 창을 연다. 확인하면 true (설정 반영), 취소하면 false */
export function openShortcutsDialog() {
  work = loadBindings(diffBindings(bindings));
  capturing = null;
  note();
  render();
  dlg.hidden = false;
  $('#ks-list').scrollTop = 0;
  $('#ks-ok').focus();
  return new Promise((resolve) => {
    const finish = (ok) => {
      dlg.hidden = true;
      capturing = null;
      dlg.removeEventListener('click', onClick);
      dlg.removeEventListener('keydown', onKey, true);
      if (ok) shortcuts.set(work);
      resolve(ok);
    };
    const onClick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const row = b.closest('.ks-row');
      const id = row && row.dataset.id;
      if (b.id === 'ks-ok') finish(true);
      else if (b.id === 'ks-cancel' || b.id === 'ks-x') finish(false);
      else if (b.id === 'ks-reset') { work = defaultBindings(); capturing = null; note('모두 기본값으로 돌렸습니다. 확인을 누르면 반영됩니다.'); render(); }
      else if (b.classList.contains('ks-add')) startCapture(id);
      else if (b.classList.contains('ks-del')) { work = removeKey(work, id, b.dataset.k); capturing = null; note(); render(); }
      else if (b.classList.contains('ks-def')) {
        // 기본 키를 다른 기능이 쓰고 있으면 거기서 빼 온다
        work = { ...work, [id]: [] };
        const moved = [];
        for (const k of actionById(id).keys) {
          const r = assignKey(work, id, k);
          work = r.bindings;
          if (r.movedFrom) moved.push(`${prettyCombo(k)} ← '${actionById(r.movedFrom).label}'`);
        }
        capturing = null;
        note(moved.length ? `기본값으로 돌리면서 옮긴 키: ${moved.join(', ')}` : '', moved.length ? 'warn' : '');
        render();
      }
    };
    const onKey = (e) => {
      e.stopPropagation();
      if (capturing) { capture(e); return; }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); finish(true); }
    };
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('keydown', onKey, true);
  });
}
