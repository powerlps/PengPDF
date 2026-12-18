// 단축키: 기능 목록·기본 키, 키 이름 만들기, 사용자 설정 읽기/쓰기 (계산만, 화면 없음)
//
// 키 이름 형식: "Ctrl+Alt+Shift+키"  (예: "Ctrl+S", "Ctrl+Shift+S", "F5", "PageDown", "Space", "+")
// scope: 'main' = 평소 화면, 'present' = 발표 화면, 'ink' = 발표 화면에서 판서 중 (발표 화면 키보다 먼저)

/** 바꿀 수 있는 기능. input: 글자 입력 칸에 있어도 동작 */
export const ACTIONS = [
  { id: 'open', scope: 'main', group: '파일', label: '열기', keys: ['Ctrl+O'], input: true },
  { id: 'new', scope: 'main', group: '파일', label: '빈 PDF 만들기', keys: [] },
  { id: 'save', scope: 'main', group: '파일', label: '저장', keys: ['Ctrl+S'], input: true },
  { id: 'saveAs', scope: 'main', group: '파일', label: '다른 이름으로 저장', keys: ['Ctrl+Shift+S'], input: true },
  { id: 'print', scope: 'main', group: '파일', label: '인쇄', keys: ['Ctrl+P'], input: true },

  { id: 'undo', scope: 'main', group: '편집', label: '되돌리기', keys: ['Ctrl+Z'], input: true },
  { id: 'copyText', scope: 'main', group: '편집', label: '고른 글자 복사', keys: ['Ctrl+C'] },
  { id: 'selectAll', scope: 'main', group: '편집', label: '모든 쪽 선택', keys: ['Ctrl+A'] },
  { id: 'clearSel', scope: 'main', group: '편집', label: '선택 풀기', keys: ['Escape'] },
  { id: 'delete', scope: 'main', group: '편집', label: '쪽 삭제', keys: ['Delete'] },
  { id: 'rotL', scope: 'main', group: '편집', label: '왼쪽으로 회전', keys: [] },
  { id: 'rotR', scope: 'main', group: '편집', label: '오른쪽으로 회전', keys: [] },
  { id: 'autoRotate', scope: 'main', group: '편집', label: '자동 회전', keys: [] },
  { id: 'crop', scope: 'main', group: '편집', label: '자르기', keys: [] },
  { id: 'extract', scope: 'main', group: '편집', label: '추출', keys: [] },
  { id: 'send', scope: 'main', group: '편집', label: '반대쪽으로 보내기', keys: [] },

  { id: 'nextPage', scope: 'main', group: '보기', label: '다음 쪽', keys: ['PageDown', 'ArrowRight'] },
  { id: 'prevPage', scope: 'main', group: '보기', label: '이전 쪽', keys: ['PageUp', 'ArrowLeft'] },
  { id: 'firstPage', scope: 'main', group: '보기', label: '첫 쪽', keys: ['Ctrl+Home'] },
  { id: 'lastPage', scope: 'main', group: '보기', label: '마지막 쪽', keys: ['Ctrl+End'] },
  { id: 'zoomIn', scope: 'main', group: '보기', label: '확대', keys: ['Ctrl+=', 'Ctrl++'] },
  { id: 'zoomOut', scope: 'main', group: '보기', label: '축소', keys: ['Ctrl+-'] },
  { id: 'fitWidth', scope: 'main', group: '보기', label: '폭 맞춤', keys: [] },
  { id: 'fitPage', scope: 'main', group: '보기', label: '쪽 맞춤', keys: [] },
  { id: 'dual', scope: 'main', group: '보기', label: '2단 보기 켜기/끄기', keys: [] },
  { id: 'swap', scope: 'main', group: '보기', label: '좌우 바꾸기', keys: [] },
  { id: 'shortcuts', scope: 'main', group: '보기', label: '단축키 설정', keys: ['F1'], input: true },

  { id: 'present', scope: 'main', group: '발표', label: '발표 시작', keys: ['F5', 'Ctrl+L'], input: true },
  { id: 'regions', scope: 'main', group: '발표', label: '발표 영역 지정', keys: [] },
  { id: 'answers', scope: 'main', group: '발표', label: '정답 효과 편집', keys: [] },

  { id: 'pNext', scope: 'present', group: '발표 화면', label: '다음', keys: ['ArrowRight', 'ArrowDown', 'PageDown', 'Space', 'Enter'] },
  { id: 'pPrev', scope: 'present', group: '발표 화면', label: '이전', keys: ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'] },
  { id: 'pFirst', scope: 'present', group: '발표 화면', label: '처음', keys: ['Home'] },
  { id: 'pLast', scope: 'present', group: '발표 화면', label: '마지막', keys: ['End'] },
  { id: 'pZoomIn', scope: 'present', group: '발표 화면', label: '확대', keys: ['+', '='] },
  { id: 'pZoomOut', scope: 'present', group: '발표 화면', label: '축소', keys: ['-'] },
  { id: 'pFit', scope: 'present', group: '발표 화면', label: '화면에 맞춤', keys: ['0', 'R'] },
  { id: 'pEnd', scope: 'present', group: '발표 화면', label: '발표 끝', keys: ['Escape'] },
  { id: 'pInk', scope: 'present', group: '발표 화면', label: '판서 켜기/끄기', keys: ['P'] },
  { id: 'pAnswers', scope: 'present', group: '발표 화면', label: '이 화면 정답 모두 보이기/가리기', keys: ['A'] },

  { id: 'iPen', scope: 'ink', group: '판서 중', label: '펜', keys: ['1'] },
  { id: 'iMarker', scope: 'ink', group: '판서 중', label: '형광펜', keys: ['2'] },
  { id: 'iEraser', scope: 'ink', group: '판서 중', label: '지우개', keys: ['3', 'E'] },
  { id: 'iHand', scope: 'ink', group: '판서 중', label: '손 (넘기기·이동)', keys: ['4', 'H'] },
  { id: 'iText', scope: 'ink', group: '판서 중', label: '글자', keys: ['5', 'T'] },
  { id: 'iSmaller', scope: 'ink', group: '판서 중', label: '가늘게', keys: ['['] },
  { id: 'iBigger', scope: 'ink', group: '판서 중', label: '굵게', keys: [']'] },
  { id: 'iUndo', scope: 'ink', group: '판서 중', label: '되돌리기', keys: ['Ctrl+Z'] },
  { id: 'iRedo', scope: 'ink', group: '판서 중', label: '다시 하기', keys: ['Ctrl+Y', 'Ctrl+Shift+Z'] },
  { id: 'iClear', scope: 'ink', group: '판서 중', label: '이 쪽 판서 모두 지우기', keys: ['Delete'] },
  { id: 'iLock', scope: 'ink', group: '판서 중', label: '화면 고정 (확대·이동 막기)', keys: ['L'] },
  { id: 'iOff', scope: 'ink', group: '판서 중', label: '판서 끄기', keys: ['Escape'] },
];

/** 바꿀 수 없는 키·마우스 (설정 창에 안내만) */
export const FIXED = [
  ['발표 편집 중', 'Enter 완료 · Esc 취소 · Del 고른 것 지우기 · 글자 정답은 두 번 눌러 고치기'],
  ['발표 화면 정답 효과', '클릭·다음 키 = 다음 정답(다 보이면 다음 화면) · 이전 키 = 마지막 정답 다시 가리기 · 정답 자리를 직접 클릭하면 그것만 보이기'],
  ['자르기 중', 'Enter 자르기 설정 · Esc 취소'],
  ['본문', 'Ctrl+휠 확대/축소 · 끌어서 글자 고르기'],
  ['발표 화면', '휠 확대/축소 · Ctrl+휠 미세 조절 · 끌어서 이동 · 클릭 다음 · 오른쪽 클릭 이전'],
  ['판서 중', 'Shift 누른 채 끌기 직선(수평·수직·45° 맞춤) · C 누른 채 끌기 원 · R 누른 채 끌기 사각형'],
  ['판서 글자', 'Enter 넣기 · Shift+Enter 줄 바꿈 · Esc 취소'],
  ['판서 글자 고르기', '글자 도구로 쓴 글자 누르기 → 끌어서 옮기기 · 휠 크기 · 색 칸 색 바꾸기 · 두 번 누르기(Enter) 고치기 · Delete 지우기 · Esc 풀기'],
  ['판서 색', '색 칸을 꾹 누르기(오른쪽 클릭) → 팔레트에서 그 칸 색 바꾸기 (펜·형광펜·글자 따로)'],
  ['판서 지우개', '한 번 지우면 쓰던 도구로 돌아감'],
  ['판서 글자 설정', 'A(글자) 버튼을 꾹 누르기(오른쪽 클릭) → 글꼴·줄 간격 (고른 글자에도 적용)'],
  ['판서 굵기·글자 크기', '펜·형광펜 굵기는 따로 기억 · 글자 도구에서는 굵기 칸이 글자 크기 칸 (꾹 누르면 그 칸 크기 바꾸기)'],
];

const BY_ID = new Map(ACTIONS.map((a) => [a.id, a]));
export const actionById = (id) => BY_ID.get(id);

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'ScrollLock', 'Process', 'Unidentified', 'Dead', 'HangulMode', 'HanjaMode']);
/** 키로 쓸 수 없는 것 (Windows·앱이 먼저 씀) */
const BLOCKED = new Set(['Tab', 'Shift+Tab', 'Alt+F4', 'Alt+Tab', 'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Meta']);

/**
 * 키 누름 → 키 이름. 수식 키만 눌렀으면 ''.
 * 글자·숫자는 e.code 로 읽어 한글 입력 상태에서도 같은 이름이 된다.
 * 기호(+ = - / 등)는 Shift 를 빼고 나온 글자 그대로 (Shift+= → "+").
 */
export function comboFromEvent(e) {
  const k = e.key;
  if (!k || MODIFIER_KEYS.has(k)) return '';
  let name;
  let symbol = false;
  const code = e.code || '';
  const m = /^Key([A-Z])$/.exec(code) || /^Digit([0-9])$/.exec(code);
  if (m) name = m[1];
  else if (k === ' ' || code === 'Space') name = 'Space';
  else if (k.length === 1) { name = k.toUpperCase(); symbol = !/[A-Z0-9]/.test(name); }
  else name = k; // ArrowRight, PageDown, F5, Delete, Escape, Enter, Home ...
  const mods = [];
  if (e.ctrlKey || e.metaKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey && !symbol) mods.push('Shift');
  return [...mods, name].join('+');
}

const PRETTY = {
  ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓',
  PageDown: 'PgDn', PageUp: 'PgUp', Delete: 'Del', Escape: 'Esc', Insert: 'Ins',
};
/** 화면에 보일 이름 ("Ctrl+→", "PgDn", "Esc") */
export function prettyCombo(combo) {
  const parts = combo.split('+');
  // "Ctrl++" 처럼 + 키 자체가 끝에 오는 경우
  const key = combo.endsWith('++') || combo === '+' ? '+' : parts.pop();
  const mods = combo.endsWith('++') ? combo.slice(0, -2).split('+').filter(Boolean) : (combo === '+' ? [] : parts);
  return [...mods, PRETTY[key] || key].join('+');
}

export function isAssignable(combo) {
  return !!combo && !BLOCKED.has(combo);
}

/** 기본 설정: { id: [키...] } */
export function defaultBindings() {
  return Object.fromEntries(ACTIONS.map((a) => [a.id, [...a.keys]]));
}

/** 저장된 설정(바꾼 것만)을 기본값에 덮어 읽는다. 모르는 기능·틀린 값은 버린다 */
export function loadBindings(stored) {
  const b = defaultBindings();
  let obj = stored;
  if (typeof stored === 'string') { try { obj = JSON.parse(stored); } catch { obj = null; } }
  if (!obj || typeof obj !== 'object') return b;
  for (const [id, keys] of Object.entries(obj)) {
    if (!BY_ID.has(id) || !Array.isArray(keys)) continue;
    b[id] = [...new Set(keys.filter((k) => typeof k === 'string' && isAssignable(k)))];
  }
  // 같은 화면에서 한 키가 두 기능에 걸려 있으면 앞의 것만 남긴다
  for (const scope of ['main', 'present', 'ink']) {
    const seen = new Set();
    for (const a of ACTIONS.filter((x) => x.scope === scope)) {
      b[a.id] = b[a.id].filter((k) => (seen.has(k) ? false : (seen.add(k), true)));
    }
  }
  return b;
}

/** 저장할 것: 기본값과 다른 기능만 */
export function diffBindings(b) {
  const out = {};
  for (const a of ACTIONS) {
    const cur = b[a.id] || [];
    if (cur.length !== a.keys.length || cur.some((k, i) => k !== a.keys[i])) out[a.id] = [...cur];
  }
  return out;
}

export function isDefault(b, id) {
  return !(id in diffBindings({ ...defaultBindings(), [id]: b[id] }));
}

/** 같은 화면에서 그 키를 쓰는 기능 id (없으면 null) */
export function ownerOf(b, combo, scope, exceptId = null) {
  for (const a of ACTIONS) {
    if (a.scope !== scope || a.id === exceptId) continue;
    if ((b[a.id] || []).includes(combo)) return a.id;
  }
  return null;
}

/**
 * 기능에 키를 더한다. 같은 화면의 다른 기능이 쓰던 키면 거기서 빼고 옮긴다.
 * 돌려줌: { bindings, movedFrom }  (movedFrom: 키를 뺏긴 기능 id 또는 null)
 */
export function assignKey(b, id, combo) {
  const a = BY_ID.get(id);
  const next = Object.fromEntries(Object.entries(b).map(([k, v]) => [k, [...v]]));
  if (!a || !isAssignable(combo)) return { bindings: next, movedFrom: null };
  const movedFrom = ownerOf(next, combo, a.scope, id);
  if (movedFrom) next[movedFrom] = next[movedFrom].filter((k) => k !== combo);
  if (!next[id].includes(combo)) next[id].push(combo);
  return { bindings: next, movedFrom };
}

export function removeKey(b, id, combo) {
  return { ...b, [id]: (b[id] || []).filter((k) => k !== combo) };
}

/** 빨리 찾기용: scope → (키 → 기능 id) */
export function buildKeymap(b) {
  const map = { main: new Map(), present: new Map(), ink: new Map() };
  for (const a of ACTIONS) for (const k of b[a.id] || []) if (!map[a.scope].has(k)) map[a.scope].set(k, a.id);
  return map;
}

/** 도움말용: "F5 · Ctrl+L" (키가 없으면 '') */
export function keysLabel(b, id) {
  return (b[id] || []).map(prettyCombo).join(' · ');
}
