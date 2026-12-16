// 판서: 그림 자료(선·도형·글자), 되돌리기, 지우개 판정, 그리기 (화면 없음, 계산 위주)
//
// 좌표는 모두 "쪽 좌표"(발표 화면의 world = 배율 1 viewport, pt). 화면 = 쪽 좌표 × z + o.
// 그래서 확대·이동해도 판서는 쪽에 붙어 함께 움직인다. 굵기·글자 크기도 쪽 좌표 단위로 둔다.

/** 패널의 색 칸 6개 (기본값). 칸을 꾹 누르면 팔레트에서 바꿀 수 있다 */
export const PEN_COLORS = ['#ff5a5a', '#111111', '#2f6fe4', '#20b39b', '#ffd43b', '#ffffff'];
export const MARKER_COLORS = ['#fff200', '#7cff3a', '#ff5edb', '#ffa31a', '#3de8ff', '#c39bff']; // 형광
export const TEXT_COLORS = ['#111111', '#ff5a5a', '#2f6fe4', '#20b39b', '#ff8a00', '#ffffff']; // 글자 (기본 검정)
export const COLORS = PEN_COLORS;
/** 꾹 눌렀을 때 나오는 팔레트 */
export const PEN_PALETTE = [
  '#000000', '#3a3a3a', '#7a7a7a', '#b5b5b5', '#ffffff', '#8b4513',
  '#d0021b', '#ff5a5a', '#ff8a00', '#ffd43b', '#f8e71c', '#c8e600',
  '#20b39b', '#2e9e44', '#7ed321', '#00bcd4', '#4fc3f7', '#2f6fe4',
  '#1a3a8f', '#6a3fd1', '#9013fe', '#bd10e0', '#e91e63', '#ff7eb6',
];
export const MARKER_PALETTE = [
  '#fff200', '#ffe14d', '#ffd000', '#ffa31a', '#ff7a45', '#ff5c5c',
  '#ff5edb', '#ff8fd8', '#e06bff', '#c39bff', '#9d8cff', '#7aa8ff',
  '#3de8ff', '#5cf2d6', '#40ffb0', '#7cff3a', '#b8ff3a', '#e4ff3a',
];
export const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
/** 굵기 4단계 (화면 px, 그 순간의 배율로 쪽 좌표로 바꿔 저장) */
export const PEN_PX = [2, 4, 7, 12];
export const MARKER_PX = [4, 7, 11, 18]; // 펜보다 살짝 굵게 (굵기 단계는 펜과 따로 기억)
export const ERASER_PX = [8, 14, 24, 40]; // 지우개 반지름
export const FONT = '"Malgun Gothic", "맑은 고딕", sans-serif';
/** 글자 글꼴 (A 버튼을 꾹 누르면 고름). 글자마다 번호로 저장 */
export const FONTS = [
  { name: '맑은 고딕', family: FONT },
  { name: '굴림', family: 'Gulim, "굴림", sans-serif' },
  { name: '돋움', family: 'Dotum, "돋움", sans-serif' },
  { name: '바탕', family: 'Batang, "바탕", serif' },
  { name: '궁서', family: 'Gungsuh, "궁서", serif' },
];
export const fontCss = (font, px) => `${px}px ${(FONTS[font] || FONTS[0]).family}`;
/** 줄 간격 (글자 크기의 몇 배) */
export const LINE_HEIGHT = 1.25;
export const LINE_HEIGHTS = [1, 1.15, 1.25, 1.5, 1.75, 2];
export const LH_MIN = 0.8;
export const LH_MAX = 3;
const lhOf = (it) => it.lh || LINE_HEIGHT;
/** 글자 크기 칸 4개 (화면 px, 글자 도구일 때 굵기 칸 자리에 나옴). 칸을 꾹 누르면 바꿀 수 있다 */
export const TEXT_PX = [18, 26, 36, 52];
export const TEXT_SIZES = [12, 14, 16, 18, 20, 22, 24, 26, 28, 32, 36, 40, 44, 48, 52, 60, 72, 96]; // 꾹 눌렀을 때 고르는 값
export const TEXT_MIN_PX = 8;
export const TEXT_MAX_PX = 200;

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
  g.globalAlpha = 1; // 형광펜은 곱하기(multiply) 층에 진하게 그린다 → 아래 글씨가 비쳐 보임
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
    g.font = fontCss(it.font, it.size * z);
    g.textBaseline = 'top';
    const [sx, sy] = toScreen(view, it.x, it.y);
    it.text.split('\n').forEach((line, i) => g.fillText(line, sx, sy + i * it.size * lhOf(it) * z));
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
export function textBox(text, size, measure, font = 0, lh = LINE_HEIGHT) {
  const lines = text.split('\n');
  const wd = Math.max(...lines.map((l) => measure(fontCss(font, size), l)), size * 0.3);
  return { wd, ht: lines.length * size * lh };
}

/** 글자 그림을 새 내용·크기로 (상자 크기도 다시) */
export function withText(it, props, measure) {
  const nu = { ...it, ...props };
  return { ...nu, ...textBox(nu.text, nu.size, measure, nu.font, lhOf(nu)) };
}

/** (x, y) 에 있는 맨 위 글자 (없으면 null) */
export function textAt(items, x, y, pad = 0) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.type === 'text' && hitItem(it, x, y, pad)) return it;
  }
  return null;
}

// ---------- PDF 에 저장 ----------
// 쪽마다 JSON 글: { v: 1, items: [...] }. 좌표는 PDF 기본 좌표(쪽 회전·자르기와 상관없음)로 바꿔 둔다.
// conv(x, y) → [x, y] : 저장할 때는 쪽 좌표 → PDF, 읽을 때는 PDF → 쪽 좌표
const r2 = (v) => Math.round(v * 100) / 100;
const KEEP = ['type', 'tool', 'color', 'w', 'size', 'font', 'lh', 'text', 'wd', 'ht'];

function mapItem(it, conv, round) {
  const out = {};
  for (const k of KEEP) if (it[k] !== undefined) out[k] = typeof it[k] === 'number' && round ? r2(it[k]) : it[k];
  const P = (x, y) => conv(x, y).map((v) => (round ? r2(v) : v));
  if (it.type === 'stroke') {
    out.pts = [];
    for (let i = 0; i + 1 < it.pts.length; i += 2) out.pts.push(...P(it.pts[i], it.pts[i + 1]));
  } else if (it.type === 'text') {
    [out.x, out.y] = P(it.x, it.y);
  } else {
    out.a = P(it.a[0], it.a[1]);
    out.b = P(it.b[0], it.b[1]);
  }
  return out;
}

export function serializeInk(items, toPdf) {
  if (!items || !items.length) return null;
  return JSON.stringify({ v: 1, items: items.map((it) => mapItem(it, toPdf, true)) });
}

const num = (v) => typeof v === 'number' && Number.isFinite(v);
function validItem(it) {
  if (!it || typeof it !== 'object' || !isColor(it.color)) return false;
  if (it.type === 'stroke') return Array.isArray(it.pts) && it.pts.length >= 2 && it.pts.length % 2 === 0 && it.pts.every(num) && num(it.w);
  if (it.type === 'text') {
    return typeof it.text === 'string' && it.text && [it.x, it.y, it.size, it.wd, it.ht].every(num)
      && (it.font === undefined || (Number.isInteger(it.font) && it.font >= 0 && it.font < FONTS.length))
      && (it.lh === undefined || (num(it.lh) && it.lh >= LH_MIN && it.lh <= LH_MAX));
  }
  if (['line', 'rect', 'ellipse'].includes(it.type)) return [...(it.a || []), ...(it.b || [])].length === 4 && [...it.a, ...it.b].every(num) && num(it.w);
  return false;
}

/** 저장된 글 → 쪽 판서 (틀린 것은 버림) */
export function parseInk(str, toView) {
  const ink = newPageInk();
  try {
    const d = JSON.parse(str);
    if (d && Array.isArray(d.items)) {
      for (const it of d.items) {
        if (!validItem(it)) continue;
        const nu = mapItem(it, toView, false);
        if (nu.type !== 'text' && nu.tool !== 'marker') nu.tool = 'pen';
        ink.items.push(makeItem(nu));
      }
    }
  } catch { /* 틀린 글 */ }
  return ink;
}
