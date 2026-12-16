// 판서: 그림 자료(선·도형·글자), 되돌리기, 지우개 판정, 그리기 (화면 없음, 계산 위주)
//
// 좌표는 모두 "쪽 좌표"(발표 화면의 world = 배율 1 viewport, pt). 화면 = 쪽 좌표 × z + o.
// 그래서 확대·이동해도 판서는 쪽에 붙어 함께 움직인다. 굵기·글자 크기도 쪽 좌표 단위로 둔다.

export const COLORS = ['#ff5a5a', '#111111', '#2f6fe4', '#20b39b', '#ffd43b', '#ffffff'];
export const COLOR_NAMES = ['빨강', '검정', '파랑', '초록', '노랑', '흰색'];
/** 굵기 4단계 (화면 px, 그 순간의 배율로 쪽 좌표로 바꿔 저장) */
export const PEN_PX = [2, 4, 7, 12];
export const MARKER_PX = [10, 16, 24, 34];
export const ERASER_PX = [8, 14, 24, 40]; // 지우개 반지름
export const TEXT_PX = [18, 26, 36, 52]; // 글자 크기
export const MARKER_ALPHA = 0.35;
export const FONT = '"Malgun Gothic", "맑은 고딕", sans-serif';

let nextId = 1;

/** 쪽 하나의 판서 */
export function newPageInk() {
  return { items: [], undo: [], redo: [] };
}

export function makeItem(props) {
  return { id: nextId++, ...props };
}

function applyOp(ink, op, reverse) {
  const add = reverse ? op.remove : op.add;
  const remove = reverse ? op.add : op.remove;
  if (remove && remove.length) {
    const gone = new Set(remove.map((it) => it.id));
    ink.items = ink.items.filter((it) => !gone.has(it.id));
  }
  if (add && add.length) {
    ink.items.push(...add);
    ink.items.sort((a, b) => a.id - b.id); // 지웠다 되살려도 원래 겹침 순서
  }
}

/** 바꾸기를 하고 되돌리기 기록에 넣는다. op: { add?: [...], remove?: [...] } */
export function commit(ink, op) {
  if (!(op.add && op.add.length) && !(op.remove && op.remove.length)) return false;
  applyOp(ink, op, false);
  ink.undo.push(op);
  ink.redo = [];
  return true;
}

export function undo(ink) {
  const op = ink.undo.pop();
  if (!op) return false;
  applyOp(ink, op, true);
  ink.redo.push(op);
  return true;
}

export function redo(ink) {
  const op = ink.redo.pop();
  if (!op) return false;
  applyOp(ink, op, false);
  ink.undo.push(op);
  return true;
}

// ---------- 좌표 ----------
export const toWorld = (view, x, y) => [(x - view.ox) / view.z, (y - view.oy) / view.z];
export const toScreen = (view, x, y) => [x * view.z + view.ox, y * view.z + view.oy];

/** Shift 직선: 수평·수직·45° 근처(±4°)면 그 방향으로 맞춘다 */
export function snapLine(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (!len) return b;
  const ang = Math.atan2(dy, dx);
  const step = Math.PI / 4;
  const near = Math.round(ang / step) * step;
  if (Math.abs(ang - near) > (4 * Math.PI) / 180) return b;
  return [a[0] + Math.cos(near) * len, a[1] + Math.sin(near) * len];
}

// ---------- 지우개 판정 ----------
function distToSeg(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x0) * dx + (py - y0) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

/** 그림 하나의 둘레 점들 (선분으로 이어짐) */
function outline(it) {
  if (it.type === 'stroke') return it.pts;
  const [ax, ay] = it.a;
  const [bx, by] = it.b;
  if (it.type === 'line') return [ax, ay, bx, by];
  if (it.type === 'rect') return [ax, ay, bx, ay, bx, by, ax, by, ax, ay];
  if (it.type === 'ellipse') {
    const cx = (ax + bx) / 2; const cy = (ay + by) / 2;
    const rx = Math.abs(bx - ax) / 2; const ry = Math.abs(by - ay) / 2;
    const pts = [];
    for (let k = 0; k <= 48; k++) { const t = (k / 48) * Math.PI * 2; pts.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t)); }
    return pts;
  }
  return [];
}

/** (x, y) 에서 반지름 r 안에 닿는가 (모두 쪽 좌표) */
export function hitItem(it, x, y, r) {
  if (it.type === 'text') {
    return x >= it.x - r && x <= it.x + it.wd + r && y >= it.y - r && y <= it.y + it.ht + r;
  }
  const pts = outline(it);
  const reach = r + (it.w || 0) / 2;
  if (pts.length === 2) return Math.hypot(x - pts[0], y - pts[1]) <= reach;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    if (distToSeg(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]) <= reach) return true;
  }
  return false;
}

// ---------- 그리기 ----------
function strokeStyle(g, it, z) {
  g.lineWidth = Math.max(0.5, it.w * z);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = it.color;
  g.globalAlpha = it.tool === 'marker' ? MARKER_ALPHA : 1;
}

/** 점들을 부드럽게 (가운데 점을 지나는 2차 곡선) */
function smoothPath(g, pts, view) {
  const S = (i) => toScreen(view, pts[i], pts[i + 1]);
  const n = pts.length / 2;
  g.beginPath();
  const [x0, y0] = S(0);
  g.moveTo(x0, y0);
  if (n === 1) { g.lineTo(x0 + 0.01, y0); return; }
  if (n === 2) { const [x1, y1] = S(2); g.lineTo(x1, y1); return; }
  for (let i = 1; i < n - 1; i++) {
    const [cx, cy] = S(i * 2);
    const [nx, ny] = S(i * 2 + 2);
    g.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
  }
  const [lx, ly] = S((n - 1) * 2);
  g.lineTo(lx, ly);
}

export function drawItem(g, it, view) {
  const { z } = view;
  g.save();
  if (it.type === 'text') {
    g.globalAlpha = 1;
    g.fillStyle = it.color;
    g.font = `${it.size * z}px ${FONT}`;
    g.textBaseline = 'top';
    const [sx, sy] = toScreen(view, it.x, it.y);
    it.text.split('\n').forEach((line, i) => g.fillText(line, sx, sy + i * it.size * 1.25 * z));
  } else {
    strokeStyle(g, it, z);
    if (it.type === 'stroke') smoothPath(g, it.pts, view);
    else {
      const [ax, ay] = toScreen(view, it.a[0], it.a[1]);
      const [bx, by] = toScreen(view, it.b[0], it.b[1]);
      g.beginPath();
      if (it.type === 'line') { g.moveTo(ax, ay); g.lineTo(bx, by); }
      else if (it.type === 'rect') g.rect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
      else if (it.type === 'ellipse') g.ellipse((ax + bx) / 2, (ay + by) / 2, Math.abs(bx - ax) / 2, Math.abs(by - ay) / 2, 0, 0, Math.PI * 2);
    }
    g.stroke();
  }
  g.restore();
}

/** 글자 상자 크기 (쪽 좌표). measure(font, text) → 폭(px) */
export function textBox(text, size, measure) {
  const lines = text.split('\n');
  const wd = Math.max(...lines.map((l) => measure(`${size}px ${FONT}`, l)), size * 0.3);
  return { wd, ht: lines.length * size * 1.25 };
}
