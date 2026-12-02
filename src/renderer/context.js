// 창(Pane)들과 앱 전체가 함께 쓰는 상태·도우미
export const ctx = {
  panes: {}, // { left, right }
  active: null, // 지금 도구 모음이 적용되는 창
  busy: false, // 문서를 바꾸는 작업 진행 중
  drag: null, // { from: Pane, indices: number[] } 쪽 끌기 중
  // app.js 가 채운다
  task: null,
  status: null,
  refresh: null,
  updateWindow: null,
  showMenu: null,
  setActive: null,
  setDual: null,
};

export const PX_PER_PT = 96 / 72;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const baseName = (name) => (name || '문서').replace(/\.pdf$/i, '');

/** [0,1,2,4] → "1-3,5" */
export function rangesLabel(indices) {
  const s = [...indices].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? `${s[i] + 1}` : `${s[i] + 1}-${s[j] + 1}`);
    i = j;
  }
  return out.join(',');
}
